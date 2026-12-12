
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
