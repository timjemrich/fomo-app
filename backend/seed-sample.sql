-- Sample venues and events (invented placeholders) so the live app has something to show.
insert into venues (id, name, type, city, lat, lng, source, takes_tables, closing_time, tz) values
('seventh', 'Seventh & Vine', 'club', 'tampa', 27.9602, -82.4372, 'sample', true, '03:00', 'America/New_York'),
('copper', 'The Copper Rail', 'bar', 'tampa', 27.9478, -82.4584, 'sample', false, '02:00', 'America/New_York'),
('palma', 'Palma', 'club', 'tampa', 27.9372, -82.4829, 'sample', true, '03:00', 'America/New_York'),
('bayline', 'Bayline', 'bar', 'tampa', 27.9365, -82.4440, 'sample', false, '01:00', 'America/New_York'),
('thevault', 'The Vault', 'afters', 'tampa', 27.9725, -82.4265, 'sample', false, '09:00', 'America/New_York'),
('nightshift', 'Night Shift', 'bar', 'tampa', 27.9712, -82.4596, 'sample', false, '02:00', 'America/New_York'),
('saltroom', 'Salt Room', 'club', 'miami', 25.7825, -80.1325, 'sample', true, '05:00', 'America/New_York'),
('casaverde', 'Casa Verde', 'bar', 'miami', 25.8012, -80.1992, 'sample', false, '03:00', 'America/New_York'),
('marea', 'Marea', 'bar', 'miami', 25.7632, -80.1930, 'sample', false, '02:00', 'America/New_York'),
('terrace', 'Terrace 11', 'afters', 'miami', 25.7790, -80.2010, 'sample', false, '12:00', 'America/New_York'),
('littlepalm', 'Little Palm', 'bar', 'miami', 25.8098, -80.1910, 'sample', false, '02:00', 'America/New_York'),
('anchor', 'The Anchor Room', 'bar', 'asbury', 40.2212, -74.0042, 'sample', false, '02:00', 'America/New_York'),
('sable', 'Sable', 'bar', 'asbury', 40.2168, -74.0078, 'sample', false, '02:00', 'America/New_York'),
('lowtide', 'Low Tide', 'bar', 'asbury', 40.2236, -74.0009, 'sample', false, '01:00', 'America/New_York'),
('juniper', 'Juniper Hall', 'club', 'asbury', 40.2151, -74.0124, 'sample', false, '03:00', 'America/New_York')
on conflict (id) do nothing;
insert into events (venue_id, title, lineup, starts_at, ends_at, featured, ticket_url)
select * from (values
('seventh', 'Low End Theory', array['Mara Voss', 'DJ Okuma', 'Halden'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', false, 'https://example.com/tickets/seventh'),
('palma', 'Palma Fridays', array['Sol Reyes', 'Kito'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', true, 'https://example.com/tickets/palma'),
('bayline', 'Sunset Sessions', array['Noa Lind'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', false, NULL),
('thevault', 'Sunrise Service', array['Halden', 'Ines Okafor', 'Special guest'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', false, 'https://example.com/tickets/thevault'),
('saltroom', 'Salt Room Saturdays', array['Ilan Mor', 'Vesper', 'Teo Arce'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', true, 'https://example.com/tickets/saltroom'),
('marea', 'Rooftop Disco', array['Camila Roux'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', false, NULL),
('terrace', 'Morning Terrace', array['Vesper', 'Ayo Lanre'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', false, NULL),
('juniper', 'Juniper Nights', array['Rhys Calder', 'Mina K'], date_trunc('day', now()) + interval '22 hours', date_trunc('day', now()) + interval '34 hours', false, NULL)
) as e(venue_id, title, lineup, starts_at, ends_at, featured, ticket_url)
where not exists (select 1 from events);
select (select count(*) from venues) as venues, (select count(*) from events) as events;
