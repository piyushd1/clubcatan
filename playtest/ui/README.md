# Mobile UI/UX evaluation

Plays ClubCatan in real mobile browsers (WebKit for iPhones, Chromium for Android) on phone-sized viewports with touch input. It captures every screen, audits each one against mobile guidelines, and hands the results to agent reviewers for heuristic UX evaluation.

It complements the protocol bots in `playtest/` (rules and server correctness). This folder covers what a person holding a phone actually sees and can do.

## How it works

- **One seat is played only through the PWA:** taps on the rendered board, buttons and dialogs. Bots (from `playtest/lib`) fill the other seats over WebSocket, so a game moves at a natural pace and the browser seat hits every real situation: setup placement, rolling, discarding on a 7, moving the robber, incoming trade offers, Special Building.
- **Dead-end detection:** whenever the browser seat owes an action (known from server state), the harness looks for the control a person would use. If it isn't there, is disabled, or is covered by something else, that's recorded with a screenshot.
- **Network drop:** the game socket is proxied (`page.routeWebSocket`) and dropped mid-game, like a phone sleeping. The harness then checks whether the player can still act after the automatic reconnect.
- **Audits on every captured screen** (`lib/audits.js`):
  - **Touch and reach:** tap target size (44 px HIG, 48 dp Material, 24 px WCAG 2.2 minimum), crowded targets, and board vertex and edge hit areas in CSS px.
  - **Primary actions:** whether Roll / End Turn / Confirm are visible without scrolling, covered by fixed bars, or out of thumb reach.
  - **Text and inputs:** text below 12 px, and inputs that make iOS zoom (below 16 px).
  - **Layout:** horizontal overflow, content hidden in horizontal scrollers, and how much of the screen fixed chrome takes.
  - **Zoom and accessibility:** pinch-zoom blocking, plus axe-core WCAG 2.2 AA checks.
- **Performance and PWA** (`lib/perf.js`):
  - **Load timing:** a cold load under Lighthouse-like mobile throttling (Chromium) measuring FCP, LCP, CLS, long tasks, time to interactive and bytes.
  - **Install and offline:** manifest, service worker, offline app shell, and what happens if you try to play offline.

## Devices

`lib/devices.js`: iPhone SE 3rd gen, iPhone 14, Pixel 7, Galaxy S8 (360 px), iPhone 14 landscape, iPad Mini.

## Scenarios

| id | what it does |
|---|---|
| `first-run` | landing, create form (both toggles), join form |
| `host-game` | create a room in the UI, 3 bots join, Copy Link, start, a late arrival tries the invite link, then play: setup taps, roll, end turn, discard, robber, trade offers, a tour of every bottom-nav panel, a network drop, and finally the header back arrow |
| `invite-join` | a bot hosts; open the invite link, join as a guest, a late arrival spectates, play two rounds, then open a second invite link while the old session is stored |
| `special-build` | 5-player extended board with Special Building on, played until the browser seat holds a Special Building slot |
| `perf` | throttled cold load on Pixel 7, PWA checks on Pixel 7 and iPhone 14 |

## Running

```bash
npm run dev                      # repo root: wrangler dev on :8787
cd playtest/ui && npm install    # once
node run.mjs                     # full matrix (~10–20 min)
node run.mjs --quick             # iPhone SE + Pixel 7, short games
node run.mjs --devices galaxy-s8,ipad-mini --scenarios first-run,host-game
APP_URL=http://127.0.0.1:8787 node run.mjs
```

`playwright` is pinned to 1.56.1 to match browsers already in `~/Library/Caches/ms-playwright`. On a new machine, run `npx playwright install chromium webkit`.

## Output

`reports/run-<stamp>/` (git-ignored):
- `summary.md`: dead ends, issues grouped by rule, board ergonomics per device, perf/PWA table, a screen × device coverage matrix
- `gallery.html`: every screen side by side across devices, with its issues; the fastest way to review by eye
- `findings.json`, `states.json` (full audit data per screen), `perf.json`
- `review-bundle.md`: the index the agent reviewers start from
- `screenshots/<device>/NNN-<screen>.png`

## Agent review

`review/` has one brief per UX lens (thumb ergonomics, readability, game-state feedback, flows, resilience, accessibility, layout, performance, delight). See `review/README.md` for running them with Claude Code against a run.
