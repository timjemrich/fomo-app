
-- ---------------------------------------------------------------------------
-- 2026-12-10: profile photos, one-way close friends, invite links, friends feed.
-- Written so it can be run on its own against an existing database, and also runs at the end of a fresh install.

-- A small square photo, stored with the profile so the same rules that hide a profile hide its photo.
alter table profiles add column if not exists avatar text;
alter table profiles drop constraint if exists profiles_avatar_small;
alter table profiles add constraint profiles_avatar_small check (avatar is null or (avatar like 'data:image/jpeg;base64,%' and char_length(avatar) <= 60000));

-- Close friends are one-way: when I mark you close, YOU can see where I am and where I am going.
-- I see you only once you mark me back. shares_with(sharer, viewer) is that rule.
create or replace function shares_with(sharer uuid, viewer uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from friendships
    where status = 'accepted'
      and ((requester = sharer and addressee = viewer and requester_close) or (addressee = sharer and requester = viewer and addressee_close))
  ) and not is_blocked(sharer, viewer);
$$;

-- Where people who share with me are: live check-ins and plans for one day. Ghost mode and blocks are respected.
create or replace function friends_out(p_day date default current_date)
returns table (friend_id uuid, display_name text, venue_id text, status text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, c.venue_id, 'here'
  from profiles p join checkins c on c.user_id = p.id and c.expires_at > now()
  where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id)))
  union all
  select p.id, p.display_name, pl.venue_id, 'going'
  from profiles p join plans pl on pl.user_id = p.id and pl.day = p_day
  where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id)));
$$;

-- The same people's activity as one list: who is out right now and what they have planned for the next month.
create or replace function friends_feed()
returns table (friend_id uuid, display_name text, venue_id text, venue_name text, city text, day date, status text, at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, v.id, v.name, v.city, ((now() at time zone v.tz) - interval '6 hours')::date, 'here', c.started_at
  from profiles p join checkins c on c.user_id = p.id and c.expires_at > now() join venues v on v.id = c.venue_id
  where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id)))
  union all
  select p.id, p.display_name, v.id, v.name, v.city, pl.day, 'going', null::timestamptz
  from profiles p join plans pl on pl.user_id = p.id and pl.day >= current_date - 1 and pl.day < current_date + 31 join venues v on v.id = pl.venue_id
  where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id)));
$$;

-- Invites. Each person who joins through my link is one entry in that month's drawing for me.
-- Rows are written only by claim_invite(), once per new person, so credits cannot be added by hand.
create table if not exists invite_credits (
  invitee uuid primary key references profiles on delete cascade,
  inviter uuid not null references profiles on delete cascade,
  day date not null default current_date,
  check (inviter <> invitee)
);
create index if not exists invite_credits_inviter on invite_credits (inviter, day);
alter table invite_credits enable row level security;
drop policy if exists invite_credits_own on invite_credits;
create policy invite_credits_own on invite_credits for select using (inviter = auth.uid());
grant select on invite_credits to authenticated;

-- Called once by a brand-new profile that arrived through someone's link (their username).
-- Credits the inviter and sends them a friend request from the new person.
create or replace function claim_invite(p_handle text) returns boolean
language plpgsql security definer set search_path = public as $$
declare me profiles%rowtype; who uuid; n int;
begin
  select * into me from profiles where id = auth.uid();
  if me.id is null or me.created_at < now() - interval '1 day' then return false; end if;
  select id into who from profiles where handle = lower(trim(leading '@' from trim(p_handle))) and id <> me.id;
  if who is null or is_blocked(me.id, who) then return false; end if;
  insert into invite_credits (invitee, inviter, day) values (me.id, who, (now() at time zone 'America/New_York')::date)
  on conflict (invitee) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  if not exists (select 1 from friendships where (requester = me.id and addressee = who) or (requester = who and addressee = me.id)) then
    insert into friendships (requester, addressee) values (me.id, who);
  end if;
  return true;
end $$;

revoke execute on function shares_with(uuid, uuid), friends_feed(), claim_invite(text) from public, anon;
grant execute on function shares_with(uuid, uuid), friends_feed(), claim_invite(text) to authenticated;
