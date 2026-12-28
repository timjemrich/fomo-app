create or replace function public.here_ping_for(p_user uuid, p_lat double precision, p_lng double precision, p_device boolean)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare uid uuid := p_user; c checkins%rowtype; pr presence%rowtype; prof profiles%rowtype; target text; v venues%rowtype; entry boolean := false; planned boolean := false;
begin
  if uid is null or p_lat is null or p_lng is null then return jsonb_build_object('state', 'none'); end if;
  select * into prof from profiles where id = uid;
  if prof.id is null then return jsonb_build_object('state', 'none'); end if;
  select * into c from checkins where user_id = uid and expires_at > now();
  select * into pr from presence where user_id = uid;
  if c.user_id is not null and metres_to(c.venue_id, p_lat, p_lng) <= (case when pr.confirmed and pr.venue_id = c.venue_id then 92 else 61 end) then target := c.venue_id;
  elsif pr.user_id is not null and pr.confirmed and metres_to(pr.venue_id, p_lat, p_lng) <= 92 then target := pr.venue_id;
  else
    -- A place I checked in to for today comes before a neighbour that happens to be a little closer.
    select vv.id into target from venues vv
    where vv.lat between p_lat - 0.0007 and p_lat + 0.0007 and vv.lng between p_lng - 0.0009 and p_lng + 0.0009 and metres_to(vv.id, p_lat, p_lng) <= 61
    order by exists (select 1 from plans pl where pl.user_id = uid and pl.venue_id = vv.id
        and pl.day in (((now() at time zone vv.tz) - interval '6 hours')::date, (now() at time zone vv.tz)::date)) desc,
      metres_to(vv.id, p_lat, p_lng) limit 1;
  end if;
  if target is null then
    delete from presence where user_id = uid;
    if c.verified then delete from checkins where user_id = uid; end if;
    return jsonb_build_object('state', 'none');
  end if;
  select * into v from venues where id = target;
  -- Checked in ahead of time, for today. After midnight the night before still counts.
  planned := exists (select 1 from plans pl where pl.user_id = uid and pl.venue_id = target
    and pl.day in (((now() at time zone v.tz) - interval '6 hours')::date, (now() at time zone v.tz)::date));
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
    if (c.user_id is not null and c.venue_id = target and not c.verified) or (planned and not coalesce(c.verified and c.venue_id = target, false)) then
      insert into checkins (user_id, venue_id, expires_at, verified)
      values (uid, target, least(now() + interval '12 hours',
        case when prof.checkout_mode = 'close' and v.closing_time is not null then
          ((date_trunc('day', now() at time zone v.tz) + v.closing_time
            + case when v.closing_time <= (now() at time zone v.tz)::time then interval '1 day' else interval '0' end) at time zone v.tz)
        else now() + make_interval(hours => prof.checkin_hours) end), true)
      on conflict (user_id) do update set verified = true,
        started_at = case when checkins.venue_id = excluded.venue_id then checkins.started_at else now() end,
        expires_at = case when checkins.venue_id = excluded.venue_id and checkins.expires_at > now() then checkins.expires_at else excluded.expires_at end,
        venue_id = excluded.venue_id;
      insert into checkin_nights (user_id, day, venue_id) values (uid, ((now() at time zone v.tz) - interval '6 hours')::date, v.id)
      on conflict (user_id, day, venue_id) do nothing;
      entry := found;   -- one entry per place per night, however often I come and go
    end if;
    perform notify_watchers(uid, 'here', target);
  end if;
  return jsonb_build_object('state', case when pr.confirmed then 'here' else 'waiting' end, 'venue_id', target,
    'venue', v.name, 'entry', entry,
    'wait', greatest(0, 180 - extract(epoch from now() - pr.since))::int,
    'checked_in', (planned or coalesce(c.venue_id = target, false)));
end $function$;
