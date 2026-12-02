# ClubCatan

A mobile-first, installable PWA of the classic Settlers of Catan board game. Built for a friend group — no accounts, no monetization, just a share link and a phone.

**Live:** [catan.piyushdev.com](https://catan.piyushdev.com)

## How to play

1. Open the link on your phone
2. **Plan an Expedition** → enter a name → you get a 6-letter code
3. Tap **Copy Link** and share. Friends open the link, enter a name, and are dropped into your lobby
4. Host taps **Start Expedition** once 2–6 players are in
5. Place two settlements + two roads each, then roll, trade, and build your way to 10 VP

Already-started games let late arrivals **spectate** — up to four people can watch read-only.

## Features

- **Complete Catan ruleset** — setup phase, resource distribution, robber + discard, 4:1 / 3:1 / 2:1 port trades, player-to-player trades, all five development cards, longest road, largest army, win at 10 VP
- **5-6 player extended board** — optional, with the Special Building Phase when enabled
- **Server-authoritative** — turn order, phase, resource counts and every placement are validated on the server; the client is a view
- **Games survive restarts** — state lives in Durable Object storage, so a deploy, an idle eviction or a phone reboot never loses a game. Rooms idle for 7 days are recycled
- **Mobile-first UI** — designed for one-handed portrait play on a phone, with a glassmorphic HUD and tap-friendly hit targets
- **Installable PWA** — Android Chromium shows an install prompt; iOS Safari gets a Share-sheet hint. Launches standalone, works offline for the app shell
- **Fast reconnect** — session + game snapshot cached to IndexedDB, so a reload rehydrates the board instantly while the WebSocket catches up
- **Screen stays on** — uses the Screen Wake Lock API during a live game so the phone doesn't dim mid-negotiation

## Tech stack

| Layer | What |
|---|---|
| UI | Preact via `preact/compat` alias, Vite, Tailwind CSS |
| State | Zustand + `mutative` for identity-preserving reducers; `idb` for IndexedDB |
| Realtime | [PartyServer](https://github.com/cloudflare/partykit) on Cloudflare Workers + Durable Objects, `partysocket` on the client |
| PWA | `vite-plugin-pwa` + Workbox |
| Fonts / icons | `@fontsource-variable/manrope`, inline-SVG icon set |

Client and server ship as **one Cloudflare Worker**: the Vite-built client in `client/dist/` is served as static assets, and `/parties/main/<ROOM>` routes to the room's Durable Object. One `wrangler deploy`, one domain.

## Repo layout

```
party/          Cloudflare Worker. server.js is the room (one Durable Object
                per game, JSON-envelope protocol over WebSocket); validate.js
                checks every payload before the engine sees it.
shared/         gameLogic.js — the rules engine. Pure functions, no I/O.
client/         Preact + Vite PWA. src/pages for screens, src/components for
                primitives, src/lib for the socket client, IndexedDB cache,
                hex math and UI helpers.
tests/          Engine suites (rules, edge cases, longest road, special build,
                server authority, payload validation, failure purity,
                official rules) plus two live WebSocket smoke tests.
e2e/            Playwright specs that drive the built PWA on phone profiles.
playtest/       Bot fleet (run.mjs) and the UI playtest harness (ui/).
wrangler.jsonc  Worker config: Durable Object binding, static assets, domain.
.github/        CI on every branch; deploy to Cloudflare on push to main.
docs/           Design doc, audit, phase plans, and real-phone checklists.
```

## Local development

```bash
npm ci
npm ci --prefix client
npm run dev          # builds the client, then `wrangler dev` on http://127.0.0.1:8787
```

Open `http://127.0.0.1:8787` in two tabs → two players. The dev server listens on this machine only. To try the layout at phone sizes, use the browser's device mode (Chrome DevTools → Toggle device toolbar, or Safari → Develop → Responsive Design Mode); `npm run test:e2e` covers real Chromium and WebKit phone profiles. Don't bind the dev server to `0.0.0.0`: anyone on the same Wi-Fi could reach it.

For client hot-reload, run `npm run dev:client` (Vite on :5173) alongside `npx wrangler dev` (:8787); the client points its WebSocket at :8787 automatically when served from :5173.

### Running tests

```bash
npm test               # unit: client helpers + all engine suites (~570 assertions, a few seconds)
npm run test:smoke     # two real WebSocket clients against a running `npm run dev` (:8787)
npm run test:restart   # starts wrangler dev, plays a game, kills and restarts it, checks the game survived
npm run test:bots      # bot fleet plays two full games against a running `npm run dev`
                       # (another server: SERVER=ws://127.0.0.1:PORT npm run test:bots)
npm run test:e2e       # Playwright drives the built PWA on Pixel 7 (Chromium) and iPhone SE (WebKit)
                       # with bot opponents; builds the client and starts its own wrangler dev on :8788
npm run check:wrangler # wrangler deploy --dry-run: catches a broken Worker config
```

First e2e run: `npx playwright install chromium webkit`. Run one browser with `npm run test:e2e -- --project=webkit`. Each e2e spec reproduces a bug a playtest found; specs live in `e2e/`, shared helpers in `e2e/fixtures.js` and `playtest/ui/lib/`.

Real-phone checklists for each release are in `docs/verification/`.

## Releases

Each phase ends with a release. The last task of a phase bumps `version` in `package.json` and adds that version's section to [CHANGELOG.md](CHANGELOG.md); CI fails if the section is missing. After the merge deploys and the phone checklist in `docs/verification/` passes, the owner tags the merge commit:

```bash
git tag -a v1.2.0 <merge commit> -m "ClubCatan 1.2.0"
git push origin v1.2.0
```

`.github/workflows/release.yml` checks the tag matches `package.json` and publishes the changelog section as a [GitHub Release](https://github.com/piyushd1/clubcatan/releases). The home screen footer shows the version and commit each phone is running. `node scripts/release-notes.mjs [version]` prints a release's notes.

## Deploy

Pushing to `main` deploys to production. `.github/workflows/deploy.yml` builds, runs the unit suites, then runs `wrangler deploy` with two repo secrets: `CLOUDFLARE_API_TOKEN` (Workers edit + DNS edit on the zone) and `CLOUDFLARE_ACCOUNT_ID`. `ci.yml` runs the same build and tests on every branch and PR, plus a `wrangler deploy --dry-run` so a broken config fails before it reaches `main`.

To deploy by hand: `npm run build && npx wrangler deploy` (after `npx wrangler login`).

## Quick rules reference

| Build | Cost | VP |
|---|---|---|
| Road | 🧱 🪵 | 0 |
| Settlement | 🧱 🪵 🐑 🌾 | 1 |
| City | ⛏️⛏️⛏️ 🌾🌾 | 2 |
| Dev card | ⛏️ 🌾 🐑 | varies |

Longest Road (5+ connected) = 2 VP. Largest Army (3+ knights played) = 2 VP. First to 10 wins.

## Credits

Inspired by and originally forked from [Viral-Doshi/catan](https://github.com/Viral-Doshi/catan). The rules engine in `shared/gameLogic.js` is ported from that project — huge thanks to [@doshi-viral](https://www.linkedin.com/in/doshi-viral/) for the Catan implementation.

Everything else — the Preact frontend, the PartyServer/Cloudflare server, the PWA shell, the design system, the deploy pipeline — was rebuilt for this project.

## License

MIT — see [LICENSE](LICENSE).

## Disclaimer

Independent fan-made project for a friend group. Not affiliated with, endorsed by, or connected to Catan GmbH, Catan Studio, or Asmodee. "Catan" is a registered trademark of Catan GmbH. Buy the real game at [catan.com](https://www.catan.com/).
