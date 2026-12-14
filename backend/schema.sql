-- FOMO backend schema (Postgres, written for Supabase).
-- Privacy is enforced here in the database, not only in the app:
--   * nobody can read another person's check-ins or plans directly
--   * crowd levels come only from crowd_for_city(), which never returns a number below the minimum crowd
--   * names come only from friends_out() and friends_feed(), which return people who chose to share with me (marked me a close friend) and are not in ghost mode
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
  category text not null default 'party' check (category in ('party', 'dj', 'festival', 'wellness', 'live', 'run', 'community', 'other')),
  source_id text unique                       -- id from the feed an event was imported from, so a re-import updates instead of duplicating
);
create index events_venue_time on events (venue_id, starts_at);

-- One active check-in per person. A new check-in replaces the old one.
create table checkins (
  user_id uuid primary key references profiles on delete cascade,
  venue_id text not null references venues on delete cascade,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  verified boolean not null default false     -- true once the phone's location confirmed the person is at the venue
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
  where v.city = p_city and (h.n > 0 or g.n > 0);   -- only venues with any activity; the app treats the rest as Quiet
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
-- You can check in before you get there. The check-in is verified, and earns its drawing entry, once the phone's location
-- puts you within 200 m of the venue: at check-in if you are already there, or later through verify_checkin().
-- The position is used for that one comparison and never stored.
create function near_venue(p_venue text, p_lat double precision, p_lng double precision) returns boolean
language sql stable security definer set search_path = public as $$
  select p_lat is not null and p_lng is not null and
    2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - v.lat) / 2), 2) + cos(radians(v.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - v.lng) / 2), 2))) <= 200
  from venues v where v.id = p_venue;
$$;

create function check_in(p_venue text, p_lat double precision default null, p_lng double precision default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare v venues%rowtype; pr profiles%rowtype; here boolean;
begin
  select * into pr from profiles where id = auth.uid();
  select * into v from venues where id = p_venue;
  if pr.id is null or v.id is null then raise exception 'not_found'; end if;
  here := coalesce(near_venue(p_venue, p_lat, p_lng), false);
  insert into checkins (user_id, venue_id, expires_at, verified)
  values (pr.id, v.id,
         least(now() + interval '12 hours',
           case when pr.checkout_mode = 'close' and v.closing_time is not null then
             ((date_trunc('day', now() at time zone v.tz) + v.closing_time
               + case when v.closing_time <= (now() at time zone v.tz)::time then interval '1 day' else interval '0' end)
              at time zone v.tz)
           else now() + make_interval(hours => pr.checkin_hours) end), here)
  on conflict (user_id) do update set started_at = now(), expires_at = excluded.expires_at,
    verified = excluded.verified or (checkins.venue_id = excluded.venue_id and checkins.verified), venue_id = excluded.venue_id;
  if here then
    insert into checkin_nights (user_id, day, venue_id) values (pr.id, ((now() at time zone v.tz) - interval '6 hours')::date, v.id)
    on conflict (user_id, day, venue_id) do nothing;
  end if;
  return here;
end $$;

-- Called when the app is open and has a position: confirms my current check-in if I am now at the venue.
create function verify_checkin(p_lat double precision, p_lng double precision) returns boolean
language plpgsql security definer set search_path = public as $$
declare c checkins%rowtype; v venues%rowtype;
begin
  select * into c from checkins where user_id = auth.uid() and expires_at > now();
  if c.user_id is null then return false; end if;
  if c.verified then return true; end if;
  if not coalesce(near_venue(c.venue_id, p_lat, p_lng), false) then return false; end if;
  select * into v from venues where id = c.venue_id;
  update checkins set verified = true where user_id = c.user_id;
  insert into checkin_nights (user_id, day, venue_id) values (c.user_id, ((now() at time zone v.tz) - interval '6 hours')::date, v.id)
  on conflict (user_id, day, venue_id) do nothing;
  return true;
end $$;

-- Deleting my account removes the sign-in itself; everything tied to it (profile, friends, plans, check-ins, entries) goes with it.
create function delete_me() returns void
language sql security definer set search_path = public as $$
  delete from auth.users where id = auth.uid();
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
grant select, insert, update, delete on plans to authenticated;
grant select, delete on checkins to authenticated;   -- check-ins are written only by check_in() and verify_checkin(), so 'verified' cannot be set by hand
grant select, insert, delete on table_requests to authenticated;
grant insert on ticket_clicks to authenticated;
grant select on checkin_nights to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on function is_blocked(uuid, uuid), are_friends(uuid, uuid), are_close_friends(uuid, uuid),
  crowd_for_city(text, date), friends_out(date), check_in(text, double precision, double precision), verify_checkin(double precision, double precision), delete_me(), find_profile(text), incoming_requests() to authenticated;

-- The events inbox. Anything holding a valid key (an agent, a feed script, the admin form) can send events here.
-- Keys are stored only as hashes. With no key on file, nothing is accepted.
create table ingest_keys (
  key_hash text primary key,            -- sha256 of the key; the key itself is never stored
  label text not null,
  created_at timestamptz not null default now(),
  revoked boolean not null default false
);
alter table ingest_keys enable row level security;   -- no policies: unreadable through the API

create table event_holds (               -- submissions that failed a check, kept for review instead of being published
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  reason text not null,
  payload jsonb not null
);
alter table event_holds enable row level security;

alter table events add column if not exists source_url text;
alter table events add column if not exists checked_at timestamptz;

create function submit_events(p_key text, p_events jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e jsonb; added int := 0; updated int := 0; held int := 0; reasons jsonb := '[]'::jsonb;
  c record; v_id text; v_day date; v_start timestamptz; v_end timestamptz; v_lat double precision; v_lng double precision; why text; sid text; existed boolean;
begin
  if p_key is null or not exists (select 1 from ingest_keys where key_hash = encode(sha256(convert_to(p_key, 'utf8')), 'hex') and not revoked) then
    raise exception 'invalid_key';
  end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 200 then raise exception 'send an array of up to 200 events'; end if;
  for e in select * from jsonb_array_elements(p_events) loop
    why := null;
    begin
      select * into c from (values ('tampa', 27.9495, -82.4595), ('miami', 25.7830, -80.1700), ('nyc', 40.7265, -73.9870), ('la', 34.0750, -118.3300), ('austin', 30.2672, -97.7431), ('asbury', 40.2204, -74.0068), ('denver', 39.7480, -104.9900), ('phoenix', 33.4600, -112.0700), ('scottsdale', 33.4942, -111.9261), ('nola', 29.9560, -90.0700)) as t(id, lat, lng) where t.id = lower(e->>'city');
      v_day := (e->>'date')::date; v_lat := (e->>'lat')::double precision; v_lng := (e->>'lng')::double precision;
      if c.id is null then why := 'unknown city';
      elsif coalesce(trim(e->>'name'), '') = '' or coalesce(trim(e->>'place'), '') = '' then why := 'missing name or place';
      elsif v_day is null or v_day < current_date - 1 or v_day > current_date + 200 then why := 'date missing, past, or too far out';
      elsif coalesce(e->>'source_url', '') !~ '^https?://' then why := 'missing source link';
      elsif v_lat is null or v_lng is null or abs(v_lat - c.lat) > 0.6 or abs(v_lng - c.lng) > 0.7 then why := 'location missing or not near the city';
      elsif coalesce(e->>'category', 'other') not in ('party', 'dj', 'festival', 'wellness', 'live', 'run', 'community', 'other') then why := 'unknown category';
      end if;
      if why is null then
        v_start := ((v_day::text || ' ' || coalesce(nullif(e->>'start_time', ''), '20:00'))::timestamp at time zone (case c.id when 'la' then 'America/Los_Angeles' when 'austin' then 'America/Chicago' when 'nola' then 'America/Chicago' when 'denver' then 'America/Denver' when 'phoenix' then 'America/Phoenix' when 'scottsdale' then 'America/Phoenix' else 'America/New_York' end));
        v_end := coalesce(((v_day::text || ' ' || nullif(e->>'end_time', ''))::timestamp at time zone (case c.id when 'la' then 'America/Los_Angeles' when 'austin' then 'America/Chicago' when 'nola' then 'America/Chicago' when 'denver' then 'America/Denver' when 'phoenix' then 'America/Phoenix' when 'scottsdale' then 'America/Phoenix' else 'America/New_York' end)), v_start + interval '4 hours');
        if v_end <= v_start then v_end := v_end + interval '1 day'; end if;
        -- Put it on an existing venue's pin when the place is one we know (same city, within about 150 m, matching name).
        select id into v_id from venues v where v.city = c.id and abs(v.lat - v_lat) < 0.0014 and abs(v.lng - v_lng) < 0.0016
          and (lower(v.name) like '%' || lower(trim(e->>'place')) || '%' or lower(trim(e->>'place')) like '%' || lower(v.name) || '%') order by (v.type = 'event') limit 1;
        if v_id is null then
          v_id := 'ev-' || substr(md5(c.id || lower(trim(e->>'place')) || round(v_lat::numeric, 3) || round(v_lng::numeric, 3)), 1, 20);
          insert into venues (id, name, type, city, lat, lng, source, tz) values (v_id, left(trim(e->>'place'), 80), 'event', c.id, v_lat, v_lng, 'inbox', (case c.id when 'la' then 'America/Los_Angeles' when 'austin' then 'America/Chicago' when 'nola' then 'America/Chicago' when 'denver' then 'America/Denver' when 'phoenix' then 'America/Phoenix' when 'scottsdale' then 'America/Phoenix' else 'America/New_York' end)) on conflict (id) do nothing;
        end if;
        sid := 'in-' || md5(c.id || lower(trim(e->>'name')) || v_day::text);
        existed := exists (select 1 from events where source_id = sid);
        insert into events (venue_id, title, lineup, starts_at, ends_at, featured, category, source_id, source_url, checked_at)
        values (v_id, left(trim(e->>'name'), 120), case when coalesce(e->>'details', '') = '' then '{}'::text[] else array[left(e->>'details', 160)] end, v_start, v_end, false, coalesce(e->>'category', 'other'), sid, e->>'source_url', now())
        on conflict (source_id) do update set venue_id = excluded.venue_id, title = excluded.title, lineup = excluded.lineup, starts_at = excluded.starts_at, ends_at = excluded.ends_at, category = excluded.category, source_url = excluded.source_url, checked_at = now();
        if existed then updated := updated + 1; else added := added + 1; end if;
      end if;
    exception when others then why := 'could not read this event: ' || sqlerrm;
    end;
    if why is not null then
      insert into event_holds (reason, payload) values (why, e); held := held + 1;
      reasons := reasons || jsonb_build_object('name', e->>'name', 'reason', why);
    end if;
  end loop;
  return jsonb_build_object('added', added, 'updated', updated, 'held', held, 'held_details', reasons);
end $$;
revoke execute on function submit_events(text, jsonb) from public;
grant execute on function submit_events(text, jsonb) to anon, authenticated;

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

-- ---------------------------------------------------------------------------
-- 2026-12-11: being there is detected, not declared.
--   * Checking in now means "I'm going". It shows as a plan to the people I share with and counts toward "going".
--   * "Here now" comes only from the phone: within about 200 ft (61 m) of a venue for 3 minutes. It ends once the phone is
--     about 300 ft (92 m) away, or has not been heard from for 30 minutes.
--   * Which venue: the one I checked into if I am at it, otherwise the nearest.
--   * A drawing entry is earned only when I had checked in first and then showed up. Showing up without checking in still
--     puts me on the map, with no entry.
-- Runs on its own against an existing database, and at the end of a fresh install.

-- Where a phone is right now, by venue only. Coordinates are compared and thrown away, never stored.
-- No policies and no grants: only the functions below read or write it.
create table if not exists presence (
  user_id uuid primary key references profiles on delete cascade,
  venue_id text not null references venues on delete cascade,
  since timestamptz not null default now(),       -- when this stretch near the venue began
  seen_at timestamptz not null default now(),     -- last time the phone reported from there
  confirmed boolean not null default false        -- true after 3 minutes there
);
create index if not exists presence_venue on presence (venue_id) where confirmed;
alter table presence enable row level security;
revoke all on presence from anon, authenticated;

create or replace function metres_to(p_venue text, p_lat double precision, p_lng double precision) returns double precision
language sql stable security definer set search_path = public as $$
  select 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - v.lat) / 2), 2) + cos(radians(v.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - v.lng) / 2), 2)))
  from venues v where v.id = p_venue;
$$;

-- Is this person counted as at this venue right now?
create or replace function is_here(p_user uuid, p_venue text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from presence where user_id = p_user and venue_id = p_venue and confirmed and seen_at > now() - interval '30 minutes');
$$;

-- Crowd levels: "here" is phones actually at the venue; "going" is plans for the day plus tonight's check-ins that have not arrived yet.
create or replace function crowd_for_city(p_city text, p_day date default current_date)
returns table (venue_id text, level text, going int)
language sql stable security definer set search_path = public as $$
  select v.id,
         case when h.n < 8 then 'Quiet' when h.n < 25 then 'Lively' when h.n < 60 then 'Busy' else 'Packed' end,
         case when g.n < 8 then null else g.n end
  from venues v
  cross join lateral (select count(*)::int as n from presence pr where pr.venue_id = v.id and pr.confirmed and pr.seen_at > now() - interval '30 minutes') h
  cross join lateral (select count(distinct x.u)::int as n from (
      select p.user_id as u from plans p where p.venue_id = v.id and p.day = p_day
      union all
      select c.user_id from checkins c where c.venue_id = v.id and c.expires_at > now()
        and abs(p_day - (now() at time zone v.tz)::date) <= 1 and not is_here(c.user_id, c.venue_id)) x) g
  where v.city = p_city and (h.n > 0 or g.n > 0);
$$;

-- People who share with me: "here" only when their phone is there; "going" for plans and for check-ins that have not arrived.
create or replace function friends_out(p_day date default current_date)
returns table (friend_id uuid, display_name text, venue_id text, status text)
language sql stable security definer set search_path = public as $$
  with vis as (select p.id, p.display_name from profiles p where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id))))
  select s.id, s.display_name, pr.venue_id, 'here' from vis s join presence pr on pr.user_id = s.id and pr.confirmed and pr.seen_at > now() - interval '30 minutes'
  union all
  select s.id, s.display_name, pl.venue_id, 'going' from vis s join plans pl on pl.user_id = s.id and pl.day = p_day where not is_here(s.id, pl.venue_id)
  union all
  select s.id, s.display_name, c.venue_id, 'going' from vis s join checkins c on c.user_id = s.id and c.expires_at > now() join venues v on v.id = c.venue_id
  where abs(p_day - (now() at time zone v.tz)::date) <= 1 and not is_here(s.id, c.venue_id)
    and not exists (select 1 from plans pl where pl.user_id = s.id and pl.venue_id = c.venue_id and pl.day = p_day);
$$;

create or replace function friends_feed()
returns table (friend_id uuid, display_name text, venue_id text, venue_name text, city text, day date, status text, at timestamptz)
language sql stable security definer set search_path = public as $$
  with vis as (select p.id, p.display_name from profiles p where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id))))
  select s.id, s.display_name, v.id, v.name, v.city, ((now() at time zone v.tz) - interval '6 hours')::date, 'here', pr.since
  from vis s join presence pr on pr.user_id = s.id and pr.confirmed and pr.seen_at > now() - interval '30 minutes' join venues v on v.id = pr.venue_id
  union all
  select s.id, s.display_name, v.id, v.name, v.city, pl.day, 'going', null::timestamptz
  from vis s join plans pl on pl.user_id = s.id and pl.day >= current_date - 1 and pl.day < current_date + 31 join venues v on v.id = pl.venue_id
  where not (is_here(s.id, pl.venue_id) and pl.day = ((now() at time zone v.tz) - interval '6 hours')::date)
  union all
  select s.id, s.display_name, v.id, v.name, v.city, ((now() at time zone v.tz) - interval '6 hours')::date, 'going', c.started_at
  from vis s join checkins c on c.user_id = s.id and c.expires_at > now() join venues v on v.id = c.venue_id
  where not is_here(s.id, c.venue_id)
    and not exists (select 1 from plans pl where pl.user_id = s.id and pl.venue_id = c.venue_id and pl.day = ((now() at time zone v.tz) - interval '6 hours')::date);
$$;

-- Check in = "I'm going". Lasts until the venue's next closing time or the person's chosen hours (12 at most). Replaces an earlier check-in.
-- It never marks anyone as there and never earns the entry by itself: that happens in here_ping() when the phone arrives.
-- (The position arguments are kept so older copies of the app keep working; they are ignored.)
create or replace function check_in(p_venue text, p_lat double precision default null, p_lng double precision default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare v venues%rowtype; pr profiles%rowtype;
begin
  select * into pr from profiles where id = auth.uid();
  select * into v from venues where id = p_venue;
  if pr.id is null or v.id is null then raise exception 'not_found'; end if;
  insert into checkins (user_id, venue_id, expires_at, verified)
  values (pr.id, v.id,
         least(now() + interval '12 hours',
           case when pr.checkout_mode = 'close' and v.closing_time is not null then
             ((date_trunc('day', now() at time zone v.tz) + v.closing_time
               + case when v.closing_time <= (now() at time zone v.tz)::time then interval '1 day' else interval '0' end)
              at time zone v.tz)
           else now() + make_interval(hours => pr.checkin_hours) end), false)
  on conflict (user_id) do update set
    started_at = case when checkins.venue_id = excluded.venue_id then checkins.started_at else now() end,
    expires_at = excluded.expires_at,
    verified = (checkins.venue_id = excluded.venue_id and checkins.verified),
    venue_id = excluded.venue_id;
  return coalesce((select verified from checkins where user_id = pr.id), false);
end $$;

-- The phone reports where it is. Returns what that means: nothing nearby, waiting out the 3 minutes, or here.
-- 'entry' is true on the one call where a check-in made beforehand turns into an arrival.
create or replace function here_ping(p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c checkins%rowtype; pr presence%rowtype; target text; v venues%rowtype; entry boolean := false;
begin
  if uid is null or p_lat is null or p_lng is null or not exists (select 1 from profiles where id = uid) then return jsonb_build_object('state', 'none'); end if;
  select * into c from checkins where user_id = uid and expires_at > now();
  select * into pr from presence where user_id = uid;
  -- Which venue: the one I checked into if I am at it; else stay where I am already counted until I am clearly gone; else the nearest.
  if c.user_id is not null and metres_to(c.venue_id, p_lat, p_lng) <= (case when pr.confirmed and pr.venue_id = c.venue_id then 92 else 61 end) then target := c.venue_id;
  elsif pr.user_id is not null and pr.confirmed and metres_to(pr.venue_id, p_lat, p_lng) <= 92 then target := pr.venue_id;
  else
    select vv.id into target from venues vv
    where vv.lat between p_lat - 0.0007 and p_lat + 0.0007 and vv.lng between p_lng - 0.0009 and p_lng + 0.0009 and metres_to(vv.id, p_lat, p_lng) <= 61
    order by metres_to(vv.id, p_lat, p_lng) limit 1;
  end if;
  if target is null then
    delete from presence where user_id = uid;
    if c.verified then delete from checkins where user_id = uid; end if;      -- came, was counted, left
    return jsonb_build_object('state', 'none');
  end if;
  if pr.user_id is null or pr.venue_id <> target
     or (not pr.confirmed and pr.seen_at < now() - interval '10 minutes') or (pr.confirmed and pr.seen_at < now() - interval '30 minutes') then
    insert into presence (user_id, venue_id, since, seen_at, confirmed) values (uid, target, now(), now(), false)
    on conflict (user_id) do update set venue_id = excluded.venue_id, since = now(), seen_at = now(), confirmed = false;
    if c.verified and c.venue_id <> target then delete from checkins where user_id = uid; c := null; end if;   -- moved on from the place I was counted at
    select * into pr from presence where user_id = uid;
  else
    update presence set seen_at = now() where user_id = uid;
  end if;
  if not pr.confirmed and now() - pr.since >= interval '3 minutes' then
    update presence set confirmed = true where user_id = uid; pr.confirmed := true;
    if c.user_id is not null and c.venue_id = target and not c.verified then
      select * into v from venues where id = target;
      update checkins set verified = true where user_id = uid;
      insert into checkin_nights (user_id, day, venue_id) values (uid, ((now() at time zone v.tz) - interval '6 hours')::date, v.id)
      on conflict (user_id, day, venue_id) do nothing;
      entry := true;
    end if;
  end if;
  return jsonb_build_object('state', case when pr.confirmed then 'here' else 'waiting' end, 'venue_id', target,
    'venue', (select name from venues where id = target), 'entry', entry,
    'wait', greatest(0, 180 - extract(epoch from now() - pr.since))::int,
    'checked_in', (c.user_id is not null and c.venue_id = target));
end $$;

-- "I've left", for the app to call when the phone says so (or the person does).
create or replace function here_leave() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from presence where user_id = auth.uid();
  delete from checkins where user_id = auth.uid() and verified;
end $$;

-- Where I am counted right now, if anywhere.
create or replace function here_now() returns text
language sql stable security definer set search_path = public as $$
  select venue_id from presence where user_id = auth.uid() and confirmed and seen_at > now() - interval '30 minutes';
$$;

-- Older copies of the app call this when they have a position. It now just reports the position like here_ping().
create or replace function verify_checkin(p_lat double precision, p_lng double precision) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform here_ping(p_lat, p_lng);
  return coalesce((select verified from checkins where user_id = auth.uid() and expires_at > now()), false);
end $$;

revoke execute on function metres_to(text, double precision, double precision), is_here(uuid, text), here_ping(double precision, double precision), here_leave(), here_now() from public, anon;
grant execute on function here_ping(double precision, double precision), here_leave(), here_now() to authenticated;

-- ---------------------------------------------------------------------------
-- 2026-12-12: the iPhone app reports arrivals with the app closed, and close friends can be notified.
--   * A phone gets its own key (register_device). With it the app can report its position and receive notifications without
--     a signed-in session, so background reports keep working for weeks. Only a hash of the key is stored.
--   * A place reported by the phone itself stays valid for 5 hours without another report (the phone reports the moment it
--     leaves); a place reported by an open web page still lapses after 30 minutes.
--   * Notifications are queued in push_outbox and sent by the "push" server function. Each kind has its own switch on the profile.
-- Runs on its own against an existing database, and at the end of a fresh install.

alter table profiles add column if not exists notify_going boolean not null default true;     -- a close friend says they are going out
alter table profiles add column if not exists notify_here boolean not null default true;      -- a close friend arrives somewhere
alter table profiles add column if not exists notify_friends boolean not null default true;   -- friend requests and close-friend adds
alter table presence add column if not exists device boolean not null default false;          -- reported by the phone itself, not an open page

create table if not exists devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles on delete cascade,
  key_hash text not null unique,
  push_token text,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index if not exists devices_user on devices (user_id);
alter table devices enable row level security;
revoke all on devices from anon, authenticated;

create table if not exists push_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles on delete cascade,     -- who receives it
  kind text not null,
  title text not null,
  body text not null,
  dedupe text unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists push_outbox_unsent on push_outbox (id) where sent_at is null;
alter table push_outbox enable row level security;
revoke all on push_outbox from anon, authenticated;

-- Small settings the database needs, such as the address of the function that sends notifications.
create table if not exists app_config (key text primary key, value text not null);
alter table app_config enable row level security;
revoke all on app_config from anon, authenticated;

create or replace function fresh(p_seen timestamptz, p_device boolean) returns boolean
language sql stable as $$ select p_seen > now() - (case when p_device then interval '5 hours' else interval '30 minutes' end); $$;

create or replace function is_here(p_user uuid, p_venue text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from presence where user_id = p_user and venue_id = p_venue and confirmed and fresh(seen_at, device));
$$;

-- Queue one notification, if the receiver wants that kind and has not already had this exact one. Then nudge the sender.
create or replace function notify(p_to uuid, p_kind text, p_title text, p_body text, p_dedupe text) returns void
language plpgsql security definer set search_path = public as $$
declare pr profiles%rowtype; u text; n int;
begin
  select * into pr from profiles where id = p_to;
  if pr.id is null then return; end if;
  if (p_kind = 'going' and not pr.notify_going) or (p_kind = 'here' and not pr.notify_here) or (p_kind in ('request', 'close') and not pr.notify_friends) then return; end if;
  insert into push_outbox (user_id, kind, title, body, dedupe) values (p_to, p_kind, p_title, p_body, p_dedupe) on conflict (dedupe) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return; end if;
  select value into u from app_config where key = 'push_url';
  if u is not null then
    begin perform net.http_post(url := u, body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when others then null; end;                      -- the queue still holds it; the next nudge sends it
  end if;
end $$;

-- Tell everyone who can see where this person is going. Never for someone in ghost mode.
create or replace function notify_watchers(p_actor uuid, p_kind text, p_venue text) returns void
language plpgsql security definer set search_path = public as $$
declare a profiles%rowtype; v venues%rowtype; w record; night text;
begin
  select * into a from profiles where id = p_actor; select * into v from venues where id = p_venue;
  if a.id is null or v.id is null or a.ghost then return; end if;
  night := (((now() at time zone v.tz) - interval '6 hours')::date)::text;
  for w in select p.id from profiles p where p.id <> a.id and (shares_with(a.id, p.id) or (a.share_live = 'friends' and are_friends(p.id, a.id))) loop
    perform notify(w.id, p_kind,
      case when p_kind = 'here' then a.display_name || ' just got to ' || v.name else a.display_name || ' is going out' end,
      case when p_kind = 'here' then 'Open FOMO to see who else is there.' else a.display_name || ' is going to ' || v.name || ' tonight.' end,
      p_kind || '|' || a.id || '|' || w.id || '|' || v.id || '|' || night);
  end loop;
end $$;

create or replace function crowd_for_city(p_city text, p_day date default current_date)
returns table (venue_id text, level text, going int)
language sql stable security definer set search_path = public as $$
  select v.id,
         case when h.n < 8 then 'Quiet' when h.n < 25 then 'Lively' when h.n < 60 then 'Busy' else 'Packed' end,
         case when g.n < 8 then null else g.n end
  from venues v
  cross join lateral (select count(*)::int as n from presence pr where pr.venue_id = v.id and pr.confirmed and fresh(pr.seen_at, pr.device)) h
  cross join lateral (select count(distinct x.u)::int as n from (
      select p.user_id as u from plans p where p.venue_id = v.id and p.day = p_day
      union all
      select c.user_id from checkins c where c.venue_id = v.id and c.expires_at > now()
        and abs(p_day - (now() at time zone v.tz)::date) <= 1 and not is_here(c.user_id, c.venue_id)) x) g
  where v.city = p_city and (h.n > 0 or g.n > 0);
$$;

create or replace function friends_out(p_day date default current_date)
returns table (friend_id uuid, display_name text, venue_id text, status text)
language sql stable security definer set search_path = public as $$
  with vis as (select p.id, p.display_name from profiles p where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id))))
  select s.id, s.display_name, pr.venue_id, 'here' from vis s join presence pr on pr.user_id = s.id and pr.confirmed and fresh(pr.seen_at, pr.device)
  union all
  select s.id, s.display_name, pl.venue_id, 'going' from vis s join plans pl on pl.user_id = s.id and pl.day = p_day where not is_here(s.id, pl.venue_id)
  union all
  select s.id, s.display_name, c.venue_id, 'going' from vis s join checkins c on c.user_id = s.id and c.expires_at > now() join venues v on v.id = c.venue_id
  where abs(p_day - (now() at time zone v.tz)::date) <= 1 and not is_here(s.id, c.venue_id)
    and not exists (select 1 from plans pl where pl.user_id = s.id and pl.venue_id = c.venue_id and pl.day = p_day);
$$;

create or replace function friends_feed()
returns table (friend_id uuid, display_name text, venue_id text, venue_name text, city text, day date, status text, at timestamptz)
language sql stable security definer set search_path = public as $$
  with vis as (select p.id, p.display_name from profiles p where not p.ghost and (shares_with(p.id, auth.uid()) or (p.share_live = 'friends' and are_friends(auth.uid(), p.id))))
  select s.id, s.display_name, v.id, v.name, v.city, ((now() at time zone v.tz) - interval '6 hours')::date, 'here', pr.since
  from vis s join presence pr on pr.user_id = s.id and pr.confirmed and fresh(pr.seen_at, pr.device) join venues v on v.id = pr.venue_id
  union all
  select s.id, s.display_name, v.id, v.name, v.city, pl.day, 'going', null::timestamptz
  from vis s join plans pl on pl.user_id = s.id and pl.day >= current_date - 1 and pl.day < current_date + 31 join venues v on v.id = pl.venue_id
  where not (is_here(s.id, pl.venue_id) and pl.day = ((now() at time zone v.tz) - interval '6 hours')::date)
  union all
  select s.id, s.display_name, v.id, v.name, v.city, ((now() at time zone v.tz) - interval '6 hours')::date, 'going', c.started_at
  from vis s join checkins c on c.user_id = s.id and c.expires_at > now() join venues v on v.id = c.venue_id
  where not is_here(s.id, c.venue_id)
    and not exists (select 1 from plans pl where pl.user_id = s.id and pl.venue_id = c.venue_id and pl.day = ((now() at time zone v.tz) - interval '6 hours')::date);
$$;

create or replace function here_now() returns text
language sql stable security definer set search_path = public as $$
  select venue_id from presence where user_id = auth.uid() and confirmed and fresh(seen_at, device);
$$;

-- Checking in now also tells the people who can see it (once per place per night).
create or replace function check_in(p_venue text, p_lat double precision default null, p_lng double precision default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare v venues%rowtype; pr profiles%rowtype; was text;
begin
  select * into pr from profiles where id = auth.uid();
  select * into v from venues where id = p_venue;
  if pr.id is null or v.id is null then raise exception 'not_found'; end if;
  select venue_id into was from checkins where user_id = pr.id and expires_at > now();
  insert into checkins (user_id, venue_id, expires_at, verified)
  values (pr.id, v.id,
         least(now() + interval '12 hours',
           case when pr.checkout_mode = 'close' and v.closing_time is not null then
             ((date_trunc('day', now() at time zone v.tz) + v.closing_time
               + case when v.closing_time <= (now() at time zone v.tz)::time then interval '1 day' else interval '0' end)
              at time zone v.tz)
           else now() + make_interval(hours => pr.checkin_hours) end), false)
  on conflict (user_id) do update set
    started_at = case when checkins.venue_id = excluded.venue_id then checkins.started_at else now() end,
    expires_at = excluded.expires_at,
    verified = (checkins.venue_id = excluded.venue_id and checkins.verified),
    venue_id = excluded.venue_id;
  if was is distinct from v.id and not is_here(pr.id, v.id) then perform notify_watchers(pr.id, 'going', v.id); end if;
  return coalesce((select verified from checkins where user_id = pr.id), false);
end $$;

-- The arrival rules, for one person. p_device says the report came from the phone itself with the app closed or open,
-- as opposed to an open web page.
create or replace function here_ping_for(p_user uuid, p_lat double precision, p_lng double precision, p_device boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := p_user; c checkins%rowtype; pr presence%rowtype; target text; v venues%rowtype; entry boolean := false;
begin
  if uid is null or p_lat is null or p_lng is null or not exists (select 1 from profiles where id = uid) then return jsonb_build_object('state', 'none'); end if;
  select * into c from checkins where user_id = uid and expires_at > now();
  select * into pr from presence where user_id = uid;
  if c.user_id is not null and metres_to(c.venue_id, p_lat, p_lng) <= (case when pr.confirmed and pr.venue_id = c.venue_id then 92 else 61 end) then target := c.venue_id;
  elsif pr.user_id is not null and pr.confirmed and metres_to(pr.venue_id, p_lat, p_lng) <= 92 then target := pr.venue_id;
  else
    select vv.id into target from venues vv
    where vv.lat between p_lat - 0.0007 and p_lat + 0.0007 and vv.lng between p_lng - 0.0009 and p_lng + 0.0009 and metres_to(vv.id, p_lat, p_lng) <= 61
    order by metres_to(vv.id, p_lat, p_lng) limit 1;
  end if;
  if target is null then
    delete from presence where user_id = uid;
    if c.verified then delete from checkins where user_id = uid; end if;
    return jsonb_build_object('state', 'none');
  end if;
  if pr.user_id is null or pr.venue_id <> target
     or (not pr.confirmed and pr.seen_at < now() - interval '10 minutes') or (pr.confirmed and not fresh(pr.seen_at, pr.device)) then
    insert into presence (user_id, venue_id, since, seen_at, confirmed, device) values (uid, target, now(), now(), false, p_device)
    on conflict (user_id) do update set venue_id = excluded.venue_id, since = now(), seen_at = now(), confirmed = false, device = excluded.device;
    if c.verified and c.venue_id <> target then delete from checkins where user_id = uid; c := null; end if;
    select * into pr from presence where user_id = uid;
  else
    update presence set seen_at = now(), device = (device or p_device) where user_id = uid;
  end if;
  if not pr.confirmed and now() - pr.since >= interval '3 minutes' then
    update presence set confirmed = true where user_id = uid; pr.confirmed := true;
    if c.user_id is not null and c.venue_id = target and not c.verified then
      select * into v from venues where id = target;
      update checkins set verified = true where user_id = uid;
      insert into checkin_nights (user_id, day, venue_id) values (uid, ((now() at time zone v.tz) - interval '6 hours')::date, v.id)
      on conflict (user_id, day, venue_id) do nothing;
      entry := true;
    end if;
    perform notify_watchers(uid, 'here', target);
  end if;
  return jsonb_build_object('state', case when pr.confirmed then 'here' else 'waiting' end, 'venue_id', target,
    'venue', (select name from venues where id = target), 'entry', entry,
    'wait', greatest(0, 180 - extract(epoch from now() - pr.since))::int,
    'checked_in', (c.user_id is not null and c.venue_id = target));
end $$;

create or replace function here_ping(p_lat double precision, p_lng double precision) returns jsonb
language sql security definer set search_path = public as $$ select here_ping_for(auth.uid(), p_lat, p_lng, false); $$;

-- A phone's own key. Made once per install by the signed-in app; the app keeps it and the database keeps only its hash.
create or replace function register_device() returns text
language plpgsql security definer set search_path = public as $$
declare k text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null or not exists (select 1 from profiles where id = auth.uid()) then raise exception 'not_found'; end if;
  insert into devices (user_id, key_hash) values (auth.uid(), encode(sha256(convert_to(k, 'UTF8')), 'hex'));
  delete from devices d where d.user_id = auth.uid() and d.id not in (select id from devices where user_id = auth.uid() order by created_at desc limit 5);
  return k;
end $$;

create or replace function device_user(p_key text) returns uuid
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  update devices set seen_at = now() where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') returning user_id into u;
  return u;
end $$;

-- Called by the phone with its key; no sign-in needed. A wrong key gets the same answer as "nothing nearby".
create or replace function device_ping(p_key text, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := device_user(p_key);
begin
  if u is null then return jsonb_build_object('state', 'none', 'known', false); end if;
  return here_ping_for(u, p_lat, p_lng, true) || jsonb_build_object('known', true);
end $$;

-- The venues closest to the phone, so it knows which doorways to watch.
create or replace function device_venues(p_key text, p_lat double precision, p_lng double precision)
returns table (id text, lat double precision, lng double precision)
language sql security definer set search_path = public as $$
  select v.id, v.lat, v.lng from venues v
  where device_user(p_key) is not null and v.lat between p_lat - 0.25 and p_lat + 0.25 and v.lng between p_lng - 0.3 and p_lng + 0.3
  order by power(v.lat - p_lat, 2) + power((v.lng - p_lng) * cos(radians(p_lat)), 2) limit 19;
$$;

-- Where to send this phone's notifications. An empty token turns them off for this phone.
create or replace function device_token(p_key text, p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update devices set push_token = nullif(p_token, ''), seen_at = now() where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  get diagnostics n = row_count;
  if n > 0 and coalesce(p_token, '') <> '' then update devices set push_token = null where push_token = p_token and key_hash <> encode(sha256(convert_to(p_key, 'UTF8')), 'hex'); end if;
  return n > 0;
end $$;

-- Signing out on a phone: forget its key, so it stops reporting and stops getting notifications.
create or replace function device_forget(p_key text) returns void
language sql security definer set search_path = public as $$
  delete from devices where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
$$;

-- Friend requests and close-friend adds notify the other person.
create or replace function friendships_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      select display_name into who from profiles where id = new.requester;
      perform notify(new.addressee, 'request', coalesce(who, 'Someone') || ' sent you a friend request', 'Open FOMO to accept.', 'request|' || new.requester || '|' || new.addressee);
    end if;
  elsif new.status = 'accepted' then
    if new.requester_close and not old.requester_close then
      select display_name into who from profiles where id = new.requester;
      perform notify(new.addressee, 'close', coalesce(who, 'Someone') || ' added you as a close friend', 'You can now see where they are going. Add them back so they can see you.', 'close|' || new.requester || '|' || new.addressee);
    end if;
    if new.addressee_close and not old.addressee_close then
      select display_name into who from profiles where id = new.addressee;
      perform notify(new.requester, 'close', coalesce(who, 'Someone') || ' added you as a close friend', 'You can now see where they are going. Add them back so they can see you.', 'close|' || new.addressee || '|' || new.requester);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists friendships_notify on friendships;
create trigger friendships_notify after insert or update on friendships for each row execute function friendships_notify();

revoke execute on function fresh(timestamptz, boolean), notify(uuid, text, text, text, text), notify_watchers(uuid, text, text), here_ping_for(uuid, double precision, double precision, boolean), device_user(text), friendships_notify(), register_device(), is_here(uuid, text) from public, anon;
revoke execute on function here_ping_for(uuid, double precision, double precision, boolean), notify(uuid, text, text, text, text), notify_watchers(uuid, text, text), device_user(text) from authenticated;
grant execute on function register_device() to authenticated;
grant execute on function device_ping(text, double precision, double precision), device_venues(text, double precision, double precision), device_token(text, text), device_forget(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2026-12-13: favorite spots. Each person picks up to five bars or clubs. Friends see them on the profile, and the person
-- can be told when something is on at one tonight or when a close friend shows up at one.
-- Runs on its own against an existing database, and at the end of a fresh install.

create table if not exists favorites (
  user_id uuid not null references profiles on delete cascade,
  venue_id text not null references venues on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, venue_id)
);
create index if not exists favorites_venue on favorites (venue_id);
alter table favorites enable row level security;
drop policy if exists favorites_read on favorites;
create policy favorites_read on favorites for select using (user_id = auth.uid() or (are_friends(auth.uid(), user_id) and not is_blocked(auth.uid(), user_id)));
revoke all on favorites from anon, authenticated;
grant select on favorites to authenticated;          -- changes go through set_favorite(), which keeps the limit

alter table profiles add column if not exists notify_favorites boolean not null default true;   -- events and close friends at my favorite spots

-- Add or remove a favorite. Bars and clubs only, five at most. Returns how many I have now.
create or replace function set_favorite(p_venue text, p_on boolean) returns int
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n int;
begin
  if uid is null or not exists (select 1 from profiles where id = uid) then raise exception 'not_found'; end if;
  if p_on then
    if not exists (select 1 from venues where id = p_venue and type in ('bar', 'club', 'afters')) then raise exception 'not_a_spot'; end if;
    if not exists (select 1 from favorites where user_id = uid and venue_id = p_venue) then
      select count(*) into n from favorites where user_id = uid;
      if n >= 5 then raise exception 'favorite_limit'; end if;
      insert into favorites (user_id, venue_id) values (uid, p_venue);
    end if;
  else
    delete from favorites where user_id = uid and venue_id = p_venue;
  end if;
  select count(*) into n from favorites where user_id = uid;
  return n;
end $$;

-- Queue one notification, if the receiver wants that kind and has not already had this exact one. Then nudge the sender.
create or replace function notify(p_to uuid, p_kind text, p_title text, p_body text, p_dedupe text) returns void
language plpgsql security definer set search_path = public as $$
declare pr profiles%rowtype; u text; n int;
begin
  select * into pr from profiles where id = p_to;
  if pr.id is null then return; end if;
  if (p_kind = 'going' and not pr.notify_going) or (p_kind = 'here' and not pr.notify_here) or (p_kind in ('request', 'close') and not pr.notify_friends)
     or (p_kind = 'favorite' and not pr.notify_favorites) then return; end if;
  insert into push_outbox (user_id, kind, title, body, dedupe) values (p_to, p_kind, p_title, p_body, p_dedupe) on conflict (dedupe) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return; end if;
  select value into u from app_config where key = 'push_url';
  if u is not null then
    begin perform net.http_post(url := u, body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when others then null; end;
  end if;
end $$;

-- Tell everyone who can see where this person is going. Never for someone in ghost mode.
-- An arrival at one of the watcher's favorite spots is worded that way, and counts as a "favorite" notice for their switches.
create or replace function notify_watchers(p_actor uuid, p_kind text, p_venue text) returns void
language plpgsql security definer set search_path = public as $$
declare a profiles%rowtype; v venues%rowtype; w record; night text; fav boolean;
begin
  select * into a from profiles where id = p_actor; select * into v from venues where id = p_venue;
  if a.id is null or v.id is null or a.ghost then return; end if;
  night := (((now() at time zone v.tz) - interval '6 hours')::date)::text;
  for w in select p.id, p.notify_favorites from profiles p where p.id <> a.id and (shares_with(a.id, p.id) or (a.share_live = 'friends' and are_friends(p.id, a.id))) loop
    fav := p_kind = 'here' and w.notify_favorites and exists (select 1 from favorites f where f.user_id = w.id and f.venue_id = v.id);
    perform notify(w.id, case when fav then 'favorite' else p_kind end,
      case when fav then a.display_name || ' is at ' || v.name when p_kind = 'here' then a.display_name || ' just got to ' || v.name else a.display_name || ' is going out' end,
      case when fav then 'One of your favorite spots. Open FOMO to see who else is there.' when p_kind = 'here' then 'Open FOMO to see who else is there.' else a.display_name || ' is going to ' || v.name || ' tonight.' end,
      p_kind || '|' || a.id || '|' || w.id || '|' || v.id || '|' || night);
  end loop;
end $$;

-- Once a day: tell people about events starting in the next 14 hours at their favorite spots. One notice per person per event.
create or replace function notify_favorite_events() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in
    select f.user_id, e.id as event_id, e.title, v.name, to_char(e.starts_at at time zone v.tz, 'FMHH12:MI AM') as at
    from favorites f join events e on e.venue_id = f.venue_id and e.starts_at > now() and e.starts_at < now() + interval '14 hours' join venues v on v.id = f.venue_id
  loop
    perform notify(r.user_id, 'favorite', 'Tonight at ' || r.name, r.title || ' · ' || r.at, 'favevent|' || r.user_id || '|' || r.event_id);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function set_favorite(text, boolean), notify_favorite_events() from public, anon;
revoke execute on function notify_favorite_events() from authenticated;
grant execute on function set_favorite(text, boolean) to authenticated;

-- Run the daily check at 3 PM Eastern (20:00 UTC). Skipped quietly where the scheduler is not available.
do $cron$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule('fomo-favorite-events') where exists (select 1 from cron.job where jobname = 'fomo-favorite-events');
  perform cron.schedule('fomo-favorite-events', '0 20 * * *', 'select public.notify_favorite_events()');
exception when others then null;
end $cron$;
