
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
