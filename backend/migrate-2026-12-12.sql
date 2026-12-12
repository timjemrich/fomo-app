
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
