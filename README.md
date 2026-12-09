# FOMO app (version 0.1)

A working first version of the app, built with React, TypeScript and Vite. It runs in a browser now and
can be wrapped for iPhone with Capacitor, the same way Wake is.

## What works
- Explore: live map with crowd glow, Map/List switch, Now/Tonight switch, list sorting.
- Venue sheet: crowd level, going-later count, close friends there, check in, going later.
- Friends: who is out, who is planning ahead, accept or decline a request.
- You: ghost mode, appearance (match phone, light, dark).
- Honey Olive theme in light and dark (colors live in src/theme.css).

## What is sample data
All venues, friends and counts are in src/data.ts. Nothing is saved to a server yet, and there are no
accounts. The safety rule (no numbers or levels below a minimum crowd) is already in src/data.ts.

## Not built yet
Accounts and phone sign-up, a backend, real venue and event data, real location, search for any city,
the custom-colored map. Block, report, delete account, add friend and the date picker work on sample data only.

## iPhone build (TestFlight)
The iPhone project is in ios/ (Capacitor 8, the same setup Wake uses). On the Mac:

    npm install
    npm run build
    npx cap sync ios
    npx cap open ios

Then in Xcode: set the team and a real bundle ID (replace app.fomo.placeholder in capacitor.config.ts first,
it cannot change after the first upload), then Product > Archive > Distribute to TestFlight.

## Run it
    npm install
    npm run dev
