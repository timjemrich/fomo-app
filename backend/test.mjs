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
for (let n = 1; n <= 7; n++) { await as(n); await db.exec(`select check_in('v1', (select lat from venues where id = 'v1'), (select lng from venues where id = 'v1')); insert into plans values (auth.uid(), 'v1', current_date);`); }
await as(12);
let c = (await q(`select * from crowd_for_city('tampa') where venue_id = 'v1'`))[0];
ok('7 people shows Quiet, no going number', c.level === 'Quiet' && c.going === null, JSON.stringify(c));
await as(8); await db.exec(`select check_in('v1', (select lat from venues where id = 'v1'), (select lng from venues where id = 'v1')); insert into plans values (auth.uid(), 'v1', current_date);`);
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
await as(9); await db.exec(`select check_in('v1')`);
f = await q(`select * from friends_out()`);
ok('the person I marked close sees where I am and where I am going', f.filter(x => x.status === 'here').length === 1 && f.filter(x => x.status === 'going').length === 1, JSON.stringify(f));
const feed = await q(`select * from friends_feed()`);
ok('the feed lists the same activity with the venue name', feed.length === 2 && feed.every(x => x.venue_name === 'Test Club'), JSON.stringify(feed));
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

// 11b. Drawing entries: each place checked into on a night is one entry, repeats at the same place do not add more, and nobody can add entries by hand.
await as(1);
const before = (await q(`select count(*)::int as n from checkin_nights where user_id = auth.uid()`))[0].n;
await db.exec(`select check_in('v2', (select lat from venues where id = 'v2'), (select lng from venues where id = 'v2')); select check_in('v2', (select lat from venues where id = 'v2'), (select lng from venues where id = 'v2')); select check_in('v1', (select lat from venues where id = 'v1'), (select lng from venues where id = 'v1')); select check_in('v2', (select lat from venues where id = 'v2'), (select lng from venues where id = 'v2'));`);
const after = (await q(`select count(*)::int as n, count(distinct venue_id)::int as v from checkin_nights where user_id = auth.uid()`))[0];
ok('one entry per place per night, repeats ignored', after.n === after.v && after.n === 2 && before <= 2);
ok('cannot add an entry by hand', await fails(`insert into checkin_nights values (auth.uid(), current_date - 3, 'v1')`));
await as(2);
ok("cannot see someone else's entries", (await q(`select count(*)::int as n from checkin_nights where user_id <> auth.uid()`))[0].n === 0);

// 11c. Checking in works from anywhere, but the drawing entry only lands once the phone is at the venue.
await as(3);
const ent = async () => (await q(`select count(*)::int as n from checkin_nights where user_id = auth.uid() and venue_id = 'v2'`))[0].n;
const e0 = await ent();
ok('can check in ahead without a location', !(await fails(`select check_in('v2')`)));
ok('an unverified check-in earns no entry', (await ent()) === e0);
await db.exec(`select verify_checkin((select lat from venues where id = 'v2') + 0.01, (select lng from venues where id = 'v2'))`);
ok('still no entry while far away', (await ent()) === e0);
await db.exec(`select verify_checkin((select lat from venues where id = 'v2') + 0.0005, (select lng from venues where id = 'v2'))`);
ok('arriving verifies the check-in and earns the entry', (await ent()) === e0 + 1 && (await q(`select verified from checkins where user_id = auth.uid()`))[0].verified === true);
ok('cannot mark a check-in verified by hand', await fails(`update checkins set verified = true where user_id = auth.uid()`));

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
