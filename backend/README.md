# FOMO backend

`schema.sql` is the database for accounts, profiles, two levels of friends, blocks and reports, venues,
events, check-ins, plans, table requests and ticket clicks, written for Supabase (Postgres). The privacy
rules are enforced in the database itself.

## Tested
`npm run test:db` runs the schema in a real Postgres engine in memory (PGlite) and checks the rules:
minimum crowd, no direct reads of other people's check-ins or plans, private and public profiles,
friends versus close friends, mutual close friendship, ghost mode, blocking, check-in length, and that
nobody can write rows for someone else.

The test uses stand-ins for Supabase's sign-in pieces (auth.users and auth.uid). It has not been run on
a live Supabase project.

## Not done yet
Phone sign-up, connecting the app to the database (the app still uses sample data in src/data.ts),
account deletion (needs a small server function), clearing expired check-ins, and venue time zones
beyond the default.
