// Runs schema.sql in a real Postgres (PGlite, in memory) and checks the privacy rules.
// Usage: node backend/test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); };
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const as = async n => { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${id(n)}', false); set role authenticated;`); };
const admin = async () => { await db.exec('reset role;'); };
const q = async (sql) => (await db.query(sql)).rows;
const fails = async (sql) => { try { await db.exec(sql); return false; } catch { return true; } };
// The phone reports from a venue, three minutes pass, it reports again: now the person counts as there.
const at = v => `(select lat from venues where id = '${v}'), (select lng from venues where id = '${v}')`;
const arrive = async (n, v) => { await as(n); await db.exec(`select here_ping(${at(v)})`); await admin(); await db.exec(`update presence set since = now() - interval '4 minutes' where user_id = '${id(n)}'`); await as(n); return (await q(`select here_ping(${at(v)}) as r`))[0].r; };

// Stand-ins for what Supabase provides.
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
`);
await db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
// No extra grants here: the schema's own grants must be enough for a signed-in user.
await db.exec(`grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;`);
for (let n = 1; n <= 12; n++) await db.exec(`insert into auth.users values ('${id(n)}'); insert into profiles (id, display_name, handle) values ('${id(n)}', 'User ${n}', 'user${n}');`);
await db.exec(`insert into venues (id, name, type, city, lat, lng, closing_time) values ('v1', 'Test Club', 'club', 'tampa', 27.95, -82.45, '03:00'), ('v2', 'No Hours Bar', 'bar', 'tampa', 27.96, -82.46, null);`);

// 1. Minimum crowd: 7 people is still Quiet, 8 is Lively; "going" is hidden below 8.
for (let n = 1; n <= 7; n++) { await as(n); await db.exec(`select check_in('v1'); insert into plans values (auth.uid(), 'v1', current_date);`); await arrive(n, 'v1'); }
await as(12);
let c = (await q(`select * from crowd_for_city('tampa') where venue_id = 'v1'`))[0];
ok('7 people shows Quiet, no going number', c.level === 'Quiet' && c.going === null, JSON.stringify(c));
await as(8); await db.exec(`select check_in('v1'); insert into plans values (auth.uid(), 'v1', current_date);`);
await as(12);
ok('checking in from the couch does not count as being there', (await q(`select * from crowd_for_city('tampa') where venue_id = 'v1'`))[0].level === 'Quiet');
await arrive(8, 'v1');
await as(12);
c = (await q(`select * from crowd_for_city('tampa') where venue_id = 'v1'`))[0];
ok('8 people shows Lively with going = 8', c.level === 'Lively' && c.going === 8, JSON.stringify(c));

// 2. Nobody can read other people's check-ins or plans directly.
ok('a stranger reads zero check-in rows', (await q(`select * from checkins`)).length === 0);
ok('a stranger reads zero plan rows', (await q(`select * from plans`)).length === 0);
await as(1);
ok('I can read my own check-in', (await q(`select * from checkins`)).length === 1);

// 3. Profiles: strangers cannot read a private profile; a public one is readable.
await as(12);
ok('stranger cannot read a private profile', (await q(`select * from profiles where id = '${id(1)}'`)).length === 0);
await as(1); await db.exec(`update profiles set is_public = true where id = auth.uid()`);
await as(12);
ok('stranger can read a public profile', (await q(`select * from profiles where id = '${id(1)}'`)).length === 1);

// 4. Friends (not close): see the profile, but not where the person is or where they are going.
await as(1); await db.exec(`insert into friendships (requester, addressee) values (auth.uid(), '${id(9)}')`);
await as(9);
ok('pending request shows nothing yet', (await q(`select * from friends_out()`)).length === 0);
await db.exec(`update friendships set status = 'accepted' where requester = '${id(1)}' and addressee = auth.uid()`);
let f = await q(`select * from friends_out()`);
ok('a plain friend sees neither the plan nor the live check-in', f.length === 0, JSON.stringify(f));
ok('friend can read the profile', (await q(`select * from profiles where id = '${id(1)}'`)).length === 1);

// 5. Share with all friends: live location and plans appear.
await as(1); await db.exec(`update profiles set share_live = 'friends' where id = auth.uid()`);
await as(9);
ok('friend sees live check-in when shared with all friends', (await q(`select * from friends_out() where status = 'here'`)).length === 1);
await as(1); await db.exec(`update profiles set share_live = 'close' where id = auth.uid()`);

// 6. Close friends are one-way: the person I mark sees me; I see them only once they mark me back. Nobody can set the other person's half.
await as(1);
ok('requester cannot mark the other side close', await fails(`update friendships set addressee_close = true where requester = auth.uid() and addressee = '${id(9)}'`));
await db.exec(`update friendships set requester_close = true where requester = auth.uid() and addressee = '${id(9)}'`);
await db.exec(`insert into plans values (auth.uid(), 'v2', current_date)`);
await arrive(9, 'v1'); await as(9);
f = await q(`select * from friends_out()`);
ok('the person I marked close sees where I am and where I am going', f.filter(x => x.status === 'here').length === 1 && f.filter(x => x.status === 'going').length === 1, JSON.stringify(f));
const feed = await q(`select * from friends_feed()`);
ok('the feed lists the same activity with the venue name', feed.some(x => x.status === 'here' && x.venue_name === 'Test Club') && feed.some(x => x.status === 'going' && x.venue_name === 'No Hours Bar'), JSON.stringify(feed));
await as(1);
ok('I do not see them until they mark me back', (await q(`select * from friends_out()`)).length === 0 && (await q(`select * from friends_feed()`)).length === 0);
await as(9);
ok('addressee cannot set the requester side', await fails(`update friendships set requester_close = false where addressee = auth.uid()`));
await db.exec(`update friendships set addressee_close = true where requester = '${id(1)}' and addressee = auth.uid()`);
await as(1);
ok('once they mark me back, I see them too', (await q(`select * from friends_out() where status = 'here'`)).length === 1);
await as(10);
ok('requester cannot create a request already marked accepted', await fails(`insert into friendships (requester, addressee, status) values (auth.uid(), '${id(11)}', 'accepted')`));
ok('requester cannot create a request with the other side marked close', await fails(`insert into friendships (requester, addressee, addressee_close) values (auth.uid(), '${id(11)}', true)`));
await db.exec(`insert into friendships (requester, addressee) values (auth.uid(), '${id(11)}')`);
ok('requester cannot accept their own request', await fails(`update friendships set status = 'accepted' where requester = auth.uid()`));

// 7. Ghost mode hides everything from friends, but still counts toward the crowd.
await as(1); await db.exec(`update profiles set ghost = true where id = auth.uid()`);
await as(9);
ok('ghost mode hides location and plans from close friends', (await q(`select * from friends_out()`)).length === 0);
c = (await q(`select * from crowd_for_city('tampa') where venue_id = 'v1'`))[0];
ok('ghost user still counts toward the crowd', c.level === 'Lively');
await as(1); await db.exec(`update profiles set ghost = false where id = auth.uid()`);

// 8. Blocking cuts everything off.
await as(9); await db.exec(`insert into blocks values (auth.uid(), '${id(1)}')`);
ok('after a block, nothing shows in friends_out', (await q(`select * from friends_out()`)).length === 0);
await as(1);
ok('blocked person cannot read the blocker profile', (await q(`select * from profiles where id = '${id(9)}'`)).length === 0);
await as(5); await db.exec(`insert into blocks values (auth.uid(), '${id(6)}')`);
await as(6);
ok('blocked person cannot send a new request', await fails(`insert into friendships (requester, addressee) values (auth.uid(), '${id(5)}')`));
ok('the same person can still send a request to someone else', !(await fails(`insert into friendships (requester, addressee) values (auth.uid(), '${id(7)}')`)));

// 9. Check-in length: until closing when known (never more than 12 hours), otherwise the chosen hours.
await as(2);
let e = (await q(`select extract(epoch from (expires_at - now())) / 3600 as h from checkins where user_id = auth.uid()`))[0].h;
ok('check-in at a venue with a closing time ends within 12 hours', Number(e) > 0 && Number(e) <= 12.01, String(e));
await db.exec(`select check_in('v2', (select lat from venues where id = 'v2'), (select lng from venues where id = 'v2'))`);
e = (await q(`select extract(epoch from (expires_at - now())) / 3600 as h, venue_id from checkins where user_id = auth.uid()`))[0];
ok('checking in elsewhere replaces the old check-in, default 3 hours when closing time is unknown', e.venue_id === 'v2' && Math.abs(Number(e.h) - 3) < 0.01, JSON.stringify(e));

// 10. Nobody can write rows for someone else.
await as(3);
ok('cannot check someone else in', await fails(`insert into checkins values ('${id(4)}', 'v2', now(), now() + interval '1 hour')`));
ok('cannot edit another profile', (await db.query(`update profiles set display_name = 'x' where id = '${id(4)}'`)).affectedRows === 0);

// 10b. Finding people and seeing incoming requests.
await as(3);
ok('can find someone by exact username', (await q(`select * from find_profile('user4')`)).length === 1);
ok('cannot find by partial username', (await q(`select * from find_profile('user')`)).length === 0);
await db.exec(`insert into friendships (requester, addressee) values (auth.uid(), '${id(4)}')`);
await as(4);
let inc = await q(`select * from incoming_requests()`);
ok('the person asked sees the incoming request with a name', inc.length === 1 && inc[0].display_name === 'User 3', JSON.stringify(inc));
await as(12);
ok('nobody else sees that request', (await q(`select * from incoming_requests()`)).length === 0);
await as(6);
ok('a blocked person cannot find the blocker', (await q(`select * from find_profile('user5')`)).length === 0);

// 11. Reports, table requests and ticket taps can be written by a signed-in user.
await admin(); await db.exec(`insert into events (venue_id, title, starts_at, ends_at) values ('v1', 'Test Night', now(), now() + interval '5 hours')`);
await as(3);
ok('can file a report', !(await fails(`insert into reports (reporter, reported, reason) values (auth.uid(), '${id(4)}', 'test')`)));
ok('can request a table', !(await fails(`insert into table_requests (user_id, venue_id, day, party_size) values (auth.uid(), 'v1', current_date, 4)`)));
ok('can log a ticket tap', !(await fails(`insert into ticket_clicks (user_id, event_id) select auth.uid(), id from events limit 1`)));
ok('cannot read reports', await fails(`select * from reports`));

// 11b. Drawing entries: checking in and then showing up is one entry per place per night; repeats add nothing; nobody can add entries by hand.
await as(1);
const before = (await q(`select count(*)::int as n from checkin_nights where user_id = auth.uid()`))[0].n;
await db.exec(`select check_in('v2')`); const first = await arrive(1, 'v2');
await db.exec(`select check_in('v2'); select here_ping(${at('v2')});`);
await db.exec(`select check_in('v1')`); await arrive(1, 'v1'); await as(1);
const after = (await q(`select count(*)::int as n, count(distinct venue_id)::int as v from checkin_nights where user_id = auth.uid()`))[0];
ok('one entry per place per night, repeats ignored', first.entry === true && after.n === after.v && after.n === 2 && before === 1, JSON.stringify([first, after, before]));
ok('cannot add an entry by hand', await fails(`insert into checkin_nights values (auth.uid(), current_date - 3, 'v1')`));
await as(2);
ok("cannot see someone else's entries", (await q(`select count(*)::int as n from checkin_nights where user_id <> auth.uid()`))[0].n === 0);

// 11c. Checking in works from anywhere and shows as going; the entry lands only after three minutes at the venue.
await as(3);
const ent = async () => (await q(`select count(*)::int as n from checkin_nights where user_id = auth.uid() and venue_id = 'v2'`))[0].n;
const e0 = await ent();
ok('can check in ahead without a location', !(await fails(`select check_in('v2')`)));
ok('a check-in by itself earns no entry', (await ent()) === e0);
let r = (await q(`select here_ping((select lat from venues where id = 'v2') + 0.01, (select lng from venues where id = 'v2')) as r`))[0].r;
ok('far away: not there, no entry', r.state === 'none' && (await ent()) === e0);
r = (await q(`select here_ping((select lat from venues where id = 'v2') + 0.0004, (select lng from venues where id = 'v2')) as r`))[0].r;
ok('at the door: waiting out the three minutes, no entry yet', r.state === 'waiting' && r.venue_id === 'v2' && (await ent()) === e0 && (await q(`select here_now() as v`))[0].v === null, JSON.stringify(r));
r = await arrive(3, 'v2');
ok('after three minutes: here, and the check-in earns the entry', r.state === 'here' && r.entry === true && (await ent()) === e0 + 1 && (await q(`select verified from checkins where user_id = auth.uid()`))[0].verified === true, JSON.stringify(r));
ok('cannot mark a check-in verified by hand', await fails(`update checkins set verified = true where user_id = auth.uid()`));
ok('cannot read or write presence directly', await fails(`select * from presence`) && await fails(`insert into presence (user_id, venue_id, confirmed) values (auth.uid(), 'v1', true)`));
r = (await q(`select here_ping((select lat from venues where id = 'v2') + 0.0007, (select lng from venues where id = 'v2')) as r`))[0].r;
ok('still counted a little past the door (about 250 ft)', r.state === 'here');
r = (await q(`select here_ping((select lat from venues where id = 'v2') + 0.002, (select lng from venues where id = 'v2')) as r`))[0].r;
ok('walking away ends it at once', r.state === 'none' && (await q(`select here_now() as v`))[0].v === null && (await q(`select * from checkins`)).length === 0);
// Showing up without checking in: on the map, no entry. Checking in after already being counted does not earn one either.
await as(4); const n0 = (await q(`select count(*)::int as n from checkin_nights where user_id = auth.uid()`))[0].n;
r = await arrive(4, 'v2');
ok('arriving without a check-in shows me there but earns no entry', r.state === 'here' && r.entry === false && (await q(`select here_now() as v`))[0].v === 'v2' && (await q(`select count(*)::int as n from checkin_nights where user_id = auth.uid()`))[0].n === n0, JSON.stringify(r));
await db.exec(`select check_in('v2')`); r = (await q(`select here_ping(${at('v2')}) as r`))[0].r;
ok('checking in after I am already counted earns no entry', r.entry === false && (await q(`select count(*)::int as n from checkin_nights where user_id = auth.uid()`))[0].n === n0);
// Two places side by side: the one I checked into wins over the nearer one.
await admin(); await db.exec(`insert into venues (id, name, type, city, lat, lng) values ('v3', 'Next Door', 'bar', 'tampa', (select lat from venues where id = 'v2') + 0.0003, (select lng from venues where id = 'v2'))`);
await as(5); await db.exec(`select check_in('v2')`);
r = (await q(`select here_ping((select lat from venues where id = 'v2') + 0.00025, (select lng from venues where id = 'v2')) as r`))[0].r;
ok('next-door venues: counted at the one I checked into', r.venue_id === 'v2', JSON.stringify(r));
await as(6); r = (await q(`select here_ping((select lat from venues where id = 'v2') + 0.00025, (select lng from venues where id = 'v2')) as r`))[0].r;
ok('next-door venues with no check-in: counted at the nearest', r.venue_id === 'v3', JSON.stringify(r));
await admin(); await db.exec(`update presence set seen_at = now() - interval '40 minutes' where user_id = '${id(4)}'`);
await as(4);
ok('a phone not heard from for 30 minutes stops counting', (await q(`select here_now() as v`))[0].v === null);

// 11d. Invites: a new person who joined through my link is one entry for me, once, and never by hand.
await as(11);
ok('a new profile can claim the invite it came through', (await q(`select claim_invite('@User2') as r`))[0].r === true);
ok('the same person cannot claim twice', (await q(`select claim_invite('user3') as r`))[0].r === false);
ok('nobody can invite themselves', await (async () => { await as(12); return (await q(`select claim_invite('user12') as r`))[0].r === false; })());
ok('an unknown username earns nothing', (await q(`select claim_invite('nobody.here') as r`))[0].r === false);
ok('cannot add an invite credit by hand', await fails(`insert into invite_credits (invitee, inviter) values (auth.uid(), '${id(2)}')`));
await as(2);
ok('the inviter sees one credit and a friend request from the new person', (await q(`select count(*)::int as n from invite_credits`))[0].n === 1 && (await q(`select * from incoming_requests()`)).some(r => r.display_name === 'User 11'));
await as(3);
ok("nobody else sees that credit", (await q(`select count(*)::int as n from invite_credits`))[0].n === 0);
await admin(); await db.exec(`update profiles set created_at = now() - interval '3 days' where id = '${id(12)}'`);
await as(12);
ok('an old profile cannot claim an invite', (await q(`select claim_invite('user2') as r`))[0].r === false);
ok('a profile photo must be a small JPEG', await fails(`update profiles set avatar = 'https://example.com/x.png' where id = auth.uid()`) && !(await fails(`update profiles set avatar = 'data:image/jpeg;base64,AAAA' where id = auth.uid()`)));

// 11e. A phone's own key: reports arrivals with nobody signed in; a wrong key learns nothing; the key itself is never stored.
await as(7); const dkey = (await q(`select register_device() as k`))[0].k;
ok('a signed-in phone gets a long key', typeof dkey === 'string' && dkey.length === 64);
ok('devices cannot be read directly', await fails(`select * from devices`));
await admin();
ok('only a hash of the key is stored', (await q(`select count(*)::int as n from devices where key_hash = '${dkey}'`))[0].n === 0 && (await q(`select count(*)::int as n from devices where user_id = '${id(7)}'`))[0].n === 1);
await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`);
r = (await q(`select device_ping('not-a-key', 27.96, -82.46) as r`))[0].r;
ok('a wrong key is told nothing', r.state === 'none' && r.known === false && (await q(`select * from device_venues('not-a-key', 27.96, -82.46)`)).length === 0);
ok('the right key gets the nearby venues to watch', (await q(`select * from device_venues('${dkey}', 27.96, -82.46)`)).length >= 2);
r = (await q(`select device_ping('${dkey}', 27.96, -82.46) as r`))[0].r;
ok('the phone reports with no one signed in: waiting', r.state === 'waiting' && r.venue_id === 'v2', JSON.stringify(r));
await admin(); await db.exec(`update presence set since = now() - interval '4 minutes' where user_id = '${id(7)}'`);
await db.exec(`reset role; set role anon;`);
r = (await q(`select device_ping('${dkey}', 27.96, -82.46) as r`))[0].r;
ok('three minutes later: here', r.state === 'here');
ok('a phone can save where its notifications go', (await q(`select device_token('${dkey}', 'abc123') as r`))[0].r === true && (await q(`select device_token('nope', 'zzz') as r`))[0].r === false);
ok('anonymous callers still cannot use the signed-in report', (await q(`select here_ping(27.96, -82.46) as r`).catch(() => [{ r: { state: 'denied' } }]))[0].r.state !== 'here');
await admin(); await db.exec(`update presence set seen_at = now() - interval '2 hours' where user_id = '${id(7)}'`);
await as(7);
ok('a place reported by the phone itself holds for hours, not 30 minutes', (await q(`select here_now() as v`))[0].v === 'v2');

// 11f. Notifications: queued for the people who can see me, once each, never in ghost mode, and only if they want that kind.
await admin(); await db.exec(`delete from push_outbox`);
const box = async (kind) => { await admin(); return q(`select user_id, kind, title, body from push_outbox where kind = '${kind}' order by id`); };
await as(7); await db.exec(`update friendships set status = 'accepted' where requester = '${id(6)}' and addressee = auth.uid()`);
await db.exec(`update friendships set addressee_close = true where requester = '${id(6)}' and addressee = auth.uid()`);
await admin(); await db.exec(`delete from push_outbox`);
await as(7); await db.exec(`select check_in('v1')`);
let out = await box('going');
ok('checking in tells the person I marked close, with the venue', out.length === 1 && out[0].user_id === id(6) && /Test Club/.test(out[0].body), JSON.stringify(out));
await as(7); await db.exec(`select check_in('v1')`);
ok('checking in again at the same place does not repeat it', (await box('going')).length === 1);
await arrive(7, 'v1');
out = await box('here');
ok('arriving tells them too', out.length === 1 && out[0].user_id === id(6) && /just got to Test Club/.test(out[0].title), JSON.stringify(out));
ok('outbox cannot be read by users', await (async () => { await as(6); return fails(`select * from push_outbox`); })());
await as(6); await db.exec(`update profiles set notify_going = false, notify_here = false where id = auth.uid()`);
await admin(); await db.exec(`delete from push_outbox`);
await as(7); await db.exec(`select check_in('v2')`); await arrive(7, 'v2');
ok('someone who switched those off gets neither', (await box('going')).length === 0 && (await box('here')).length === 0);
await as(6); await db.exec(`update profiles set notify_going = true, notify_here = true where id = auth.uid()`);
await as(7); await db.exec(`update profiles set ghost = true where id = auth.uid(); select check_in('v1');`);
ok('ghost mode sends nothing', (await box('going')).length === 0);
await as(7); await db.exec(`update profiles set ghost = false where id = auth.uid()`);
await admin(); await db.exec(`delete from push_outbox`);
await as(8); await db.exec(`insert into friendships (requester, addressee) values (auth.uid(), '${id(12)}')`);
out = await box('request');
ok('a friend request notifies the other person', out.length === 1 && out[0].user_id === id(12) && /User 8 sent you a friend request/.test(out[0].title), JSON.stringify(out));
await as(12); await db.exec(`update friendships set status = 'accepted' where requester = '${id(8)}' and addressee = auth.uid()`);
await db.exec(`update friendships set addressee_close = true where requester = '${id(8)}' and addressee = auth.uid()`);
out = await box('close');
ok('adding someone as a close friend notifies them', out.length === 1 && out[0].user_id === id(8) && /User 12 added you as a close friend/.test(out[0].title), JSON.stringify(out));

// 11g. Favorite spots: five at most, bars and clubs only, seen by friends, and they shape notifications.
await admin(); await db.exec(`insert into venues (id, name, type, city, lat, lng) select 'f' || g, 'Fav ' || g, 'bar', 'tampa', 28.2 + g * 0.01, -82.3 from generate_series(1, 6) g; insert into venues (id, name, type, city, lat, lng) values ('park', 'Some Park', 'event', 'tampa', 28.4, -82.3)`);
await as(6);
for (let g = 1; g <= 4; g++) await db.exec(`select set_favorite('f${g}', true)`);
ok('adding the same favorite twice counts once', (await q(`select set_favorite('f1', true) as n`))[0].n === 4);
ok('a fifth is allowed', (await q(`select set_favorite('v1', true) as n`))[0].n === 5);
ok('a sixth is refused', await fails(`select set_favorite('f5', true)`));
ok('removing one makes room', (await q(`select set_favorite('f4', false) as n`))[0].n === 4 && (await q(`select set_favorite('f5', true) as n`))[0].n === 5);
ok('an event location cannot be a favorite', await fails(`select set_favorite('park', true)`));
ok('favorites cannot be added by hand', await fails(`insert into favorites (user_id, venue_id) values (auth.uid(), 'f6')`));
await as(7);
ok('a friend sees my favorites', (await q(`select * from favorites where user_id = '${id(6)}'`)).length === 5);
await as(3);
ok('a stranger does not', (await q(`select * from favorites where user_id = '${id(6)}'`)).length === 0);
await admin(); await db.exec(`delete from push_outbox`);
await as(7); await db.exec(`select check_in('v1')`); await arrive(7, 'v2'); await arrive(7, 'v1');
out = await box('favorite');
ok('a close friend arriving at my favorite is worded that way, once', out.length === 1 && out[0].user_id === id(6) && /is at Test Club/.test(out[0].title) && (await box('here')).filter(x => /Test Club/.test(x.title)).length === 0, JSON.stringify(out));
await admin(); await db.exec(`delete from push_outbox; insert into events (venue_id, title, starts_at, ends_at) values ('f1', 'Rooftop Set', now() + interval '5 hours', now() + interval '9 hours'), ('f2', 'Next Week Thing', now() + interval '6 days', now() + interval '6 days 4 hours')`);
await db.exec(`select notify_favorite_events(); select notify_favorite_events();`);
out = await box('favorite');
ok('an event tonight at a favorite is announced once; next week is not', out.length === 1 && out[0].user_id === id(6) && /Tonight at Fav 1/.test(out[0].title) && /Rooftop Set/.test(out[0].body), JSON.stringify(out));
await as(6); await db.exec(`update profiles set notify_favorites = false where id = auth.uid()`);
ok('users cannot run the daily check themselves', await fails(`select notify_favorite_events()`));
await admin(); await db.exec(`delete from push_outbox; select notify_favorite_events();`);
ok('switching favorites notices off stops them', (await box('favorite')).length === 0);

// 12. Someone who is not signed in gets nothing.
await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`);
ok('not signed in: cannot read venues', await fails(`select * from venues`));
ok('not signed in: cannot read crowd levels', await fails(`select * from crowd_for_city('tampa')`));
ok('not signed in: cannot read profiles', await fails(`select * from profiles`));

// 13. The events inbox: only a valid key gets in, good events publish, repeats update, bad ones are held.
const ev = (o) => JSON.stringify([{ city: 'tampa', name: 'Test Fest', place: 'Test Park', date: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), start_time: '14:00', lat: 27.95, lng: -82.46, category: 'festival', source_url: 'https://example.org/fest', ...o }]).replace(/'/g, "''");
ok('inbox rejects a wrong key', await fails(`select submit_events('nope', '${ev({})}'::jsonb)`));
await admin();
await db.exec(`insert into ingest_keys (key_hash, label) values (encode(sha256(convert_to('test-key', 'utf8')), 'hex'), 'test')`);
await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`);
const r1 = (await q(`select submit_events('test-key', '${ev({})}'::jsonb) as r`))[0].r;
ok('inbox publishes a good event', r1.added === 1 && r1.held === 0);
const r2 = (await q(`select submit_events('test-key', '${ev({ start_time: '15:00' })}'::jsonb) as r`))[0].r;
ok('sending it again updates instead of duplicating', r2.updated === 1 && r2.added === 0);
const r3 = (await q(`select submit_events('test-key', '${ev({ name: 'No Link', source_url: '' })}'::jsonb) as r`))[0].r;
ok('an event with no source link is held, not published', r3.held === 1 && r3.added === 0);
const r4 = (await q(`select submit_events('test-key', '${ev({ name: 'Wrong Place', lat: 40.7, lng: -74 })}'::jsonb) as r`))[0].r;
ok('an event located outside its city is held', r4.held === 1);
ok('the key list cannot be read through the app', await fails(`select * from ingest_keys`) || (await q(`select count(*)::int as n from ingest_keys`))[0].n === 0);

await admin();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
