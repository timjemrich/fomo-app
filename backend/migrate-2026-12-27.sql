-- Already applied on Dec 27 2026. Each event can carry a picture (the organizer's own), and submit_events accepts "image_url".
alter table public.events add column if not exists image_url text;
alter table public.events drop constraint if exists events_image_url_https;
alter table public.events add constraint events_image_url_https check (image_url is null or (image_url ~ '^https://' and length(image_url) <= 1000));
do $do$ declare d text; n text; begin
  select pg_get_functiondef('public.submit_events(text,jsonb)'::regprocedure) into d;
  if position('image_url' in d) = 0 then
    n := replace(d, 'category, source_id, source_url, checked_at)', 'category, source_id, source_url, checked_at, image_url)');
    n := replace(n, 'sid, e->>''source_url'', now())', 'sid, e->>''source_url'', now(), case when e->>''image_url'' ~ ''^https://'' and length(e->>''image_url'') <= 1000 then e->>''image_url'' end)');
    n := replace(n, 'source_url = excluded.source_url, checked_at = now();', 'source_url = excluded.source_url, checked_at = now(), image_url = coalesce(excluded.image_url, events.image_url);');
    if length(n) - length(d) < 150 then raise exception 'submit_events did not match, nothing changed'; end if;
    execute n;
  end if;
end $do$;
