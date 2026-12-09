-- FOMO backend schema (Postgres, written for Supabase).
-- Privacy is enforced here in the database, not only in the app:
--   * nobody can read another person's check-ins or plans directly
--   * crowd levels come only from crowd_for_city(), which never returns a number below the minimum crowd
--   * names come only from friends_out(), which returns accepted close friends who are not in ghost mode
-- Status: see backend/README.md.

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  handle text unique check (handle ~ '^[a-z0-9._]{3,20}$'),
  is_public boolean not null default false,                      -- profile visible to everyone, or friends only
  share_live text not null default 'close' check (share_live in ('close', 'friends')),  -- who sees where I am tonight
  ghost boolean not null default false,
  checkout_mode text not null default 'close' check (checkout_mode in ('close', 'hours')),  -- check-ins end at closing time, or after checkin_hours
  checkin_hours int not null default 3 check (checkin_hours between 2 and 4),
  confirmed_adult boolean not null default false,
  created_at timestamptz not null default now()
);

create table friendships (
  requester uuid not null references profiles on delete cascade,
  addressee uuid not null references profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  requester_close boolean not null default false,   -- close friends are mutual: both sides must mark it
  addressee_close boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);

create table blocks (
  blocker uuid not null references profiles on delete cascade,
  blocked uuid not null references profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);

create table reports (
  id bigint generated always as identity primary key,
  reporter uuid not null references profiles on delete cascade,
  reported uuid not null references profiles on delete cascade,
  reason text,
  created_at timestamptz not null default now()
);

create table venues (
  id text primary key,
  name text not null,
  type text not null check (type in ('bar', 'club', 'afters', 'event')),  -- 'event' = a location that only exists for events (festival grounds, a park, a studio)
  city text not null,
  lat double precision not null,
  lng double precision not null,
  source text not null default 'manual',
  takes_tables boolean not null default false,
  closing_time time,                      -- local closing time; null when unknown
  tz text not null default 'America/New_York',
  claimed_by uuid references profiles on delete set null
);
create index venues_city on venues (city);

create table events (
  id bigint generated always as identity primary key,
  venue_id text not null references venues on delete cascade,
  title text not null,
  lineup text[] not null default '{}',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  featured boolean not null default false,   -- paid placement: labeled in the app, never affects crowd levels
  ticket_url text,
  category text not null default 'party' check (category in ('party', 'dj', 'festival', 'wellness', 'live', 'other'))
);
create index events_venue_time on events (venue_id, starts_at);

-- One active check-in per person. A new check-in replaces the old one.
create table checkins (
  user_id uuid primary key references profiles on delete cascade,
  venue_id text not null references venues on delete cascade,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index checkins_venue on checkins (venue_id, expires_at);

create table plans (
  user_id uuid not null references profiles on delete cascade,
  venue_id text not null references venues on delete cascade,
  day date not null,
  primary key (user_id, venue_id, day)
);
create index plans_venue_day on plans (venue_id, day);

-- One row per person, per place, per night, written when they check in. Each row is one entry in that month's drawing (capped at 30 in the app).
-- A night runs until 6 AM local time, so a 1 AM check-in counts toward the evening it belongs to.
create table checkin_nights (
  user_id uuid not null references profiles on delete cascade,
  day date not null,
  venue_id text references venues on delete set null,
  unique (user_id, day, venue_id)
);
create index checkin_nights_user_day on checkin_nights (user_id, day);

create table table_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles on delete cascade,
  venue_id text not null references venues on delete cascade,
  day date not null,
  party_size int not null check (party_size between 1 and 30),
  created_at timestamptz not null default now()
);

-- One row per "Get tickets" tap, so sales a partner reports can be matched to what FOMO sent them.
create table ticket_clicks (
  id bigint generated always as identity primary key,
  user_id uuid references profiles on delete set null,
  event_id bigint not null references events on delete cascade,
  clicked_at timestamptz not null default now()
);

-- Helpers -----------------------------------------------------------------

create function is_blocked(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a));
$$;

create function are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from friendships
    where status = 'accepted'
      and ((requester = a and addressee = b) or (requester = b and addressee = a))
  ) and not is_blocked(a, b);
$$;

create function are_close_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from friendships
    where status = 'accepted' and requester_close and addressee_close
      and ((requester = a and addressee = b) or (requester = b and addressee = a))
  ) and not is_blocked(a, b);
$$;

-- Crowd levels for a city. The minimum-crowd rule lives here: below 8 people a venue is
-- 'Quiet' and no number is ever returned, so one person can never be singled out.
create function crowd_for_city(p_city text, p_day date default current_date)
returns table (venue_id text, level text, going int)
language sql stable security definer set search_path = public as $$
  select v.id,
         case when h.n < 8 then 'Quiet' when h.n < 25 then 'Lively' when h.n < 60 then 'Busy' else 'Packed' end,
         case when g.n < 8 then null else g.n end
  from venues v
  cross join lateral (select count(*)::int as n from checkins c where c.venue_id = v.id and c.expires_at > now()) h
  cross join lateral (select count(*)::int as n from plans p where p.venue_id = v.id and p.day = p_day) g
  where v.city = p_city;
$$;

-- Where my friends are, by venue only. Live check-ins: close friends, or friends who share with all friends.
-- Plans: all friends. Ghost mode and blocks are respected.
create function friends_out(p_day date default current_date)
returns table (friend_id uuid, display_name text, venue_id text, status text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, c.venue_id, 'here'
  from profiles p join checkins c on c.user_id = p.id and c.expires_at > now()
  where not p.ghost and (are_close_friends(auth.uid(), p.id) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id)))
  union all
  select p.id, p.display_name, pl.venue_id, 'going'
  from profiles p join plans pl on pl.user_id = p.id and pl.day = p_day
  where not p.ghost and are_friends(auth.uid(), p.id);
$$;

-- Check in: lasts until the venue's next closing time, or for the person's chosen number of hours
-- (also the fallback when the closing time is unknown, capped at 12 hours either way). Replaces any earlier check-in.
create function check_in(p_venue text) returns void
language sql security definer set search_path = public as $$
  insert into checkins (user_id, venue_id, expires_at)
  select auth.uid(), v.id,
         least(now() + interval '12 hours',
           case when pr.checkout_mode = 'close' and v.closing_time is not null then
             ((date_trunc('day', now() at time zone v.tz) + v.closing_time
               + case when v.closing_time <= (now() at time zone v.tz)::time then interval '1 day' else interval '0' end)
              at time zone v.tz)
           else now() + make_interval(hours => pr.checkin_hours) end)
  from profiles pr, venues v
  where pr.id = auth.uid() and v.id = p_venue
  on conflict (user_id) do update set venue_id = excluded.venue_id, started_at = now(), expires_at = excluded.expires_at;
  insert into checkin_nights (user_id, day, venue_id)
  select auth.uid(), ((now() at time zone v.tz) - interval '6 hours')::date, v.id from venues v, profiles pr where v.id = p_venue and pr.id = auth.uid()
  on conflict (user_id, day, venue_id) do nothing;
$$;

-- Look someone up by exact username to send a request. Returns only name and username.
create function find_profile(p_handle text) returns table (id uuid, display_name text, handle text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.handle from profiles p
  where p.handle = lower(p_handle) and p.id <> auth.uid() and not is_blocked(auth.uid(), p.id);
$$;

-- Who has asked to be my friend (their profiles are otherwise hidden until I accept).
create function incoming_requests() returns table (id uuid, display_name text, handle text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.handle from friendships f join profiles p on p.id = f.requester
  where f.addressee = auth.uid() and f.status = 'pending' and not is_blocked(auth.uid(), p.id);
$$;

-- Each side of a friendship may only change its own half: the addressee accepts, and each person
-- sets only their own close flag. Nobody can mark the other person as close on their behalf.
create function friendships_guard() returns trigger
language plpgsql as $$
begin
  if new.requester <> old.requester or new.addressee <> old.addressee then
    raise exception 'friendship parties cannot change';
  end if;
  if new.status = 'pending' and old.status = 'accepted' then
    raise exception 'an accepted friendship cannot go back to pending';
  end if;
  if auth.uid() = old.requester and (new.status <> old.status or new.addressee_close <> old.addressee_close) then
    raise exception 'only the other person can accept or set their own close flag';
  end if;
  if auth.uid() = old.addressee and new.requester_close <> old.requester_close then
    raise exception 'only the other person can set their own close flag';
  end if;
  return new;
end;
$$;
create trigger friendships_guard before update on friendships for each row execute function friendships_guard();

-- Row-level security --------------------------------------------------------

alter table profiles enable row level security;
alter table friendships enable row level security;
alter table blocks enable row level security;
alter table reports enable row level security;
alter table venues enable row level security;
alter table events enable row level security;
alter table checkins enable row level security;
alter table plans enable row level security;
alter table table_requests enable row level security;
alter table ticket_clicks enable row level security;
alter table checkin_nights enable row level security;

create policy profiles_read on profiles for select using (id = auth.uid() or are_friends(auth.uid(), id) or (is_public and not is_blocked(auth.uid(), id)));
create policy profiles_insert on profiles for insert with check (id = auth.uid());
create policy profiles_update on profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy friendships_read on friendships for select using (auth.uid() in (requester, addressee));
create policy friendships_request on friendships for insert with check (requester = auth.uid() and status = 'pending' and not addressee_close and not is_blocked(requester, addressee));
create policy friendships_update on friendships for update using (auth.uid() in (requester, addressee)) with check (auth.uid() in (requester, addressee));
create policy friendships_remove on friendships for delete using (auth.uid() in (requester, addressee));

create policy blocks_own on blocks for all using (blocker = auth.uid()) with check (blocker = auth.uid());
create policy reports_insert on reports for insert with check (reporter = auth.uid());

create policy venues_read on venues for select using (true);
create policy events_read on events for select using (true);

create policy checkins_own on checkins for all using (user_id = auth.uid()) with check (user_id = auth.uid());
-- Read-only for the person themselves; rows are written only by check_in(), so a night cannot be added by hand.
create policy checkin_nights_own on checkin_nights for select using (user_id = auth.uid());
create policy plans_own on plans for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy table_requests_own on table_requests for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy ticket_clicks_insert on ticket_clicks for insert with check (user_id = auth.uid());

-- API access ---------------------------------------------------------------
-- The project is created with automatic API access for new tables turned off, so every grant is explicit.
-- Only signed-in users get access; visitors who are not signed in (anon) get nothing.
grant usage on schema public to authenticated;
grant select, insert, update on profiles to authenticated;
grant select, insert, update, delete on friendships to authenticated;
grant select, insert, delete on blocks to authenticated;
grant insert on reports to authenticated;
grant select on venues, events to authenticated;
grant select, insert, update, delete on checkins, plans to authenticated;
grant select, insert, delete on table_requests to authenticated;
grant insert on ticket_clicks to authenticated;
grant select on checkin_nights to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on function is_blocked(uuid, uuid), are_friends(uuid, uuid), are_close_friends(uuid, uuid),
  crowd_for_city(text, date), friends_out(date), check_in(text), find_profile(text), incoming_requests() to authenticated;
