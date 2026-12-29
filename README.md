# Backpiece

A Next.js tattoo network and studio workspace. This build is for evaluation. All checkouts are simulated; the assistant uses local rules to read artist records, and approved reminders are delivered only to the in-app inbox. No card details, email or SMS integrations are used.

## Run

Use Node 22, `npm ci`, then `env -u DATABASE_URL npm run dev`. Open `http://localhost:3000`. The first visit creates a private demo network. Switch between Alex (collector), Ren (artist) and Still Life Tattoo (studio) with **Demo** on a phone or the account selector at the bottom of the desktop sidebar. The phone menu opens workspace, calendars, projects, boards and settings. On HTTPS, use your browser's **Add to Home Screen** or **Install app**.

Try **Flash → Night Watch → Claim flash**. Confirm the test deposit, book a date, then buy a two-hour block in the project’s Hour Bank. Switch to Artist, open the same piece in Projects, record the session and apply those hours, then complete the project. Undertow shows a longer timeline with revision and progress images. Workspace includes clients, waitlist, analytics, reminders and the assistant. A studio can manage only calendars explicitly shared by the artist.

For a shared test, use **Demo → Create account** in two browser profiles. Register artist and collector accounts, publish flash as the artist, then search for it as the collector. Registered members use a common network with its own copies of the fictional catalog; they cannot switch into another registered identity. The fictional profiles do not receive human replies. New posts and messages appear after refresh, window focus, or an automatic refresh within 16 seconds. Public profile and post links work without login; only post work you have permission to share. Synthetic demo imagery is documented in `public/art/CREDITS.md` and `public/flash/CREDITS.md`.

## Storage and hosting

`npm run build` compiles the app and applies additive SQL migrations; `npm start` serves it. On the managed host, `cursor-app.json` requests PostgreSQL. The app requires `DATABASE_URL` there and uses `DATABASE_URL_UNPOOLED` for migrations if supplied. No other credentials are needed. Local development uses disk-backed PGlite under `.pglite/`; **only one server per data directory**. For a second local server set both `BACKPIECE_DB=.pglite-eval` and `BACKPIECE_OUTPUT=.next-eval` during build and start.

Email/password accounts use salted scrypt and hashed 30-day session tokens in HttpOnly cookies. Each browser demo has a separate network key. Mutations lock a PostgreSQL network row before validation and commit. This keeps flash inventory, project changes, appointments and signed ledger entries atomic for the evaluation cohort. The server returns role-specific projections. Uploads are resized, re-encoded without metadata and stored in PostgreSQL; private media is read only after checking the current viewer's access. Only deliberately public images from the registered network can appear on a public share page. The service worker caches only static catalog art and fonts.

The evaluation caps registered accounts at 250, active sessions per account at eight, and demo networks at 500. The registered network has a 2 MiB record and 256 MiB media budget (64 MiB per account); each demo has a 256 KiB record budget, with 64 MiB of media across all demos (16 MiB per demo identity). Each group allows up to 3,000 photos, no more than 150 per identity. Excess writes fail without committing changes.

This is not a large-scale production design. The public network uses one JSONB record and full projection refreshes; split high-volume records and media into indexed tables and object storage before scaling. No password recovery, email verification, content moderation, consent records, real payments, external notifications, calendar sync or hosted language model are configured. Use non-sensitive test data. A real launch needs operational controls, legal and privacy review, backup and restore procedures, and production integrations.

## Verification

`npm test` exercises booking, payment, privacy, studio and assistant policies. `node tests/restart.mjs` checks an isolated PGlite database across processes. Browser tests require Chrome and Playwright. Use a separate local test server because they create persistent accounts and uploads:

```sh
export BACKPIECE_DB=.pglite-test BACKPIECE_OUTPUT=.next-test
unset DATABASE_URL
npm run build
npm start -- --port 3300
```

From another terminal:

```sh
export BASE_URL=http://localhost:3300
node tests/accounts.mjs
node tests/phone.mjs
node tests/screens.mjs
node tests/journey.mjs
```

For a recording, install Playwright's video encoder (`npx playwright install ffmpeg`) plus system `ffmpeg`, and run `RECORD=1 node tests/journey.mjs`. Local evidence is written under `test-results/` and excluded from version control.
