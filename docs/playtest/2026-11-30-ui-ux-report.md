# Mobile UI/UX report — 2026-11-30

## 1. Summary

ClubCatan looks good and plays smoothly on a portrait Android phone, but it is not yet safe for a full game night on iPhones or on patchy Wi-Fi. The painted board, the tap-then-Confirm placement and the fast first load (about 1 second to interactive on a throttled Pixel 7) all work well. A game night breaks on five things, and these are the five changes that matter most. (1) After any network blip the phone reconnects, but the server no longer knows which seat it is, so every tap silently fails; the fix is to re-register the seat on every reconnect and to refuse taps while offline instead of queueing them (U04, with U41 and U21). (2) One tap on the back arrow, or one failed reconnect, throws away the player's seat on that phone; the game then waits forever on that player's turn. Confirm before leaving, keep the session on temporary errors, and offer "Rejoin" on the home screen (U03, then U02). (3) On iPhones the Roll / End Turn / Confirm button sits under the resource bar, and the board opens scrolled so its top row is hidden under the header. Make the game screen a fixed-height layout so the board and the main button are always on screen together (U27), and fix the two one-line CSS bugs that make the header transparent and double the iPhone notch padding (U28, U29). (4) Nothing shows where you may place a piece, what building costs, or that the number disc in the middle of a hex ignores taps; highlight legal spots, show costs, and stop stray taps from hiding Roll (U07, U01, U08 part A). (5) Turning on "Special Building" freezes every 5-6 player game at the first End Turn, so hide that toggle until it has controls (U36, a few minutes of work).

The evaluation drove the real app in real browser engines: Playwright ran WebKit for the iPhone SE, iPhone 14 (portrait and landscape) and iPad mini, and Chromium for the Pixel 7 and Galaxy S8, all with touch input, against local `wrangler dev`, while bots filled the other seats. Fourteen scenario runs captured 201 screens in 4.5 minutes. Every screen was audited automatically for tap-target size, text size, board hit-area size, whether the main button was visible or covered, how much of the screen fixed bars take, and axe-core WCAG 2.2 AA accessibility rules (axe is an automated accessibility checker; WCAG is the web accessibility standard). A throttled load test and install/offline checks ran as well. Ten reviewer lenses then read the screenshots and the code and proposed changes: thumb ergonomics, readability, game-state feedback, flows and onboarding, resilience and connectivity, accessibility, layout across devices, performance and PWA, delight and polish, and a first-time player's think-aloud. A skeptic pass tried to disprove each of the 67 proposals against the screenshots and source. Six were kept as written, 60 were kept with corrections (usually a lower impact or a narrower fix), and one was rejected. I re-checked the screenshots and code lines cited below myself. The harness is documented in [playtest/ui/README.md](../../playtest/ui/README.md). To re-run it, start `npm run dev` at the repo root, then run `cd playtest/ui && npm install && node run.mjs` (about 10-20 minutes; `node run.mjs --quick` covers only the iPhone SE and Pixel 7). Results land in `playtest/ui/reports/run-<stamp>/`, which is git-ignored (`.gitignore:55`), so the screenshot paths in this report only open on a machine that has this run. The server and rules findings from the same day are in [2026-11-30-playtest-report.md](2026-11-30-playtest-report.md).

---

## 2. Fix before the next game night

Each item says what a player experiences, where I saw it, and the concrete fix. Screenshot paths are relative to the repo root. Proposal IDs (U04 and so on) point to the detail in section 3.

### 2.1 After any network drop, every action silently fails — blocker (U04, with U41 and U21)

**Problem.** When a phone's connection blips (a Wi-Fi handoff, the screen locking, switching to WhatsApp and back), the live connection to the game server reconnects on its own. The server, however, no longer knows which seat that new connection belongs to (it is "unbound"). Every tap from then on, End Turn included, is rejected with no message. The screen looks completely normal, so players keep tapping and blame the app. The only cure is a manual reload, which nobody will think of. Taps made while offline are also queued and replayed later, out of context.

**Evidence.**
- `summary.md` lists `reconnect-leaves-seat-unbound` as critical on all 6 devices, with "toast: none".
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/021-DEADEND-end-turn-after-reconnect.png` shows a normal "Your move / Last roll: 8 / END TURN" card after End Turn was tapped. Nothing happened and no error appeared.
- `client/src/App.jsx:106-113` builds a de-duplication key from `roomCode:playerId`. That key never changes when the socket library reconnects internally, so line 112 returns early and `reconnect` is never sent again.
- `party/server.js:217` answers every action from an unbound connection with "Not in a game". `client/src/lib/partykit-client.js:35` waits 8 seconds and `:105` then rejects with "Timed out waiting for …", which drops the late answer.
- partysocket sends its queued messages before it fires 'open' and allows an unlimited queue (`client/node_modules/partysocket/dist/ws.js`, around lines 62 and 389-392), so a queued tap always reaches the server before any re-registration.

**Fix.**
1. In `createClient`, send `reconnect` (or `joinAsSpectator`) as the first message inside the client's own 'open' listener, on every open, not only the first.
2. Pass `maxEnqueuedMessages: 0` to PartySocket so nothing typed while offline is replayed later.
3. Track a `bound` flag: false on 'close', true when the reconnect reply arrives. Use it instead of `reconnectKeyRef`.
4. In `call()`, if the socket is not open or not bound, reject at once with "Offline — reconnecting" and show it, rather than waiting 8 seconds for "Timed out".
5. If a reply ever says "Not in a game" while a playerId is stored, re-register and retry once.
6. On the board, show a "Reconnecting… your seat is safe" pill after 2 seconds unbound and disable Roll, End Turn, Confirm, Trade and Discard until bound (U21).

Acceptance check: re-run the network-drop scenario. End Turn after the reconnect must advance the turn on all 6 devices.

### 2.2 A seat can be stranded, and the whole table stalls on that player's turn — blocker (U03, lobby part of U02)

**Problem.** The header back arrow and Settings > "Leave expedition" both leave in one tap, with no confirmation, and delete the player's ID from the phone. A failed reconnect for any reason, including an 8-second timeout on bad signal, also deletes it. The server still holds the seat, so when that player's turn comes the game waits forever and no one can take over. The home screen has no "Rejoin" option. In the lobby, a friend who goes back and reopens the link takes a second seat, so one back-and-rejoin can fill a 4-player room.

**Evidence.**
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/galaxy-s8/032-after-leave.png`: after one tap on the in-game back arrow, the player lands on a bare home screen ("Plan an Expedition / Join One") with no message and no way back.
- `client/src/pages/Board.jsx:323` (back arrow) and `:735` (Settings "Leave expedition") call `onLeave` directly.
- `client/src/App.jsx:235-242`: `handleLeave` clears the session and the stored player ID.
- `client/src/App.jsx:123-132`: the reconnect `catch` treats every error as "your expedition ended" and wipes the session. Only "Game not found" and "Player not found in game" really mean the seat is gone.
- `client/src/lib/cache.js:10`: recent rooms are stored as `{ code, joinedAt, host }` with no player ID, and `getRecentRooms` (`:61`) has no callers.
- `party/server.js:272`: every join creates a new random ID. The server has no leave handler.

**Fix.**
1. In the `App.jsx:123-132` catch, clear the session only for "Game not found" or "Player not found in game". For anything else, keep the session, reset `reconnectKeyRef`, retry after 2, 4 and 8 seconds, and show "Still trying to reach the table…" with a Retry button.
2. Put a confirm sheet in front of both leave buttons: "Leave the game? Your seat stays and you can rejoin from the home screen. Nobody can play your turns while you're away."
3. Save `{ code, playerId, name, host }` to recent rooms on create and join, and keep it on leave. On the home screen, show "Your games: CODE [Rejoin as Name]". Tapping it restores the session and the existing reconnect code does the rest.
4. Lobby only: add a server `leaveGame` action, allowed while the game is still `waiting`, that removes the seat and hands host to the next player (U02 step 1).

Host tools for an absent player (skip turn, auto-discard) are a later ticket that needs real online/offline data first (U20, U02 step 3). Caveat: rejoining relies on the player ID staying secret. The engine report (F01 in [2026-11-30-playtest-report.md](2026-11-30-playtest-report.md)) found that every player's ID is broadcast to all clients, so fix F01 before adding any "claim this seat from another phone" feature.

### 2.3 Turning on Special Building freezes 5-6 player games — major, small fix (U36)

**Problem.** The create form offers a "Special Building phase" toggle with a reassuring description. The game screen has no Build or Pass control for that phase, so a 5-6 player game freezes at the first End Turn.

**Evidence.**
- `summary.md` reports `no-control-for-special-build` as critical: "it is this player's Special Building slot, but the UI offers no Build/Pass control".
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/042-special-build-my-slot.png` is the browser player's own special-build slot. The card says "Esme is planning" and offers no button at all.
- `shared/gameLogic.js:2053` enters the phase when the board is extended, there are more than 4 players and the flag is on.
- `party/server.js:250` defaults `enableSpecialBuild = true` when a client leaves it out.
- `client/src/components/landing/CreateExpeditionForm.jsx:21` sends the toggle value.

**Fix.** Remove the toggle, or disable it with "Coming soon". Always send `false`, and change the server default at `party/server.js:250` to `false`. Bring it back only once `Board.jsx` has Build and Pass buttons wired to `endSpecialBuild`.

### 2.4 The main button is hidden under the resource bar and the board opens under the header — major (U27, U28, U29, U30 step 1)

**Problem.** On iPhones the game page is taller than the screen. It opens already scrolled down (the scroll position carries over from the lobby), so the top row of hexes sits under the header. The Roll the Dice, Confirm and End Turn buttons land under the floating resource bar or the bottom nav, depending on scroll position. On the Galaxy S8 the resource bar overlaps Roll too. The header background is meant to be 96% opaque but is actually transparent, so the room code prints on top of hexes. The Add-to-Home-Screen card also covers buttons until dismissed.

**Evidence.**
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png`: ROLL THE DICE is half covered by the BRI/WOD/SHP bar.
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/046-setup-ready-to-confirm.png`: CONFIRM and RESET sit behind the resource bar and the nav.
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/galaxy-s8/014-turn-roll-mine.png`: the same overlap on Android, which the automated audit missed.
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14/016-turn-main-mine.png`: the room code "B43MQ" is drawn over the hexes, and the player chips float over the board.
- `states.json`, iPhone SE turn-main-mine: the page is 828px tall on a 667px screen (1.24 screens) and opens scrolled 161px, with 122px of board hidden under the 116px header. Fixed bars take 224px, which is 34% of the screen.
- `states.json` turn-roll-mine: Roll is at 81% of screen height and is covered by "Resources" on the iPhone SE and iPhone 14.
- `client/src/pages/Board.jsx:317`: `<main>` uses `min-h-dvh` plus bottom padding and is not a flex container, so `flex-1` on the board section does nothing.
- `client/src/pages/Board.jsx:320`, `ResourceHUD.jsx:25`, `BottomNav.jsx:21` and `PWAInstallHint.jsx:100` use `bg-surface/96` and `/92`. Tailwind 3 only generates opacity steps of 5, so these classes produce no CSS.
- `client/src/index.css:24-27` pads `#root` by the top and bottom safe-area insets (the iPhone notch and home-bar zones). Every page then adds the same insets again.

**Fix.**
1. Today: change the four `/96` and `/92` classes to `/95` (U28). Delete the `#root` padding at `index.css:24-27` (U29). Render `PWAInstallHint` only when there is no active room (`App.jsx:303`, U30). Scroll to the top when the board mounts. As a stop-gap, give the turn-card section bottom padding equal to the real height of the bars (88px nav, 40px resource bar, 8px gap, plus the safe area), and add `pointer-events-none` to the resource bar.
2. Next: build a fixed-height game shell (U27). `<main>` becomes `flex h-dvh flex-col overflow-hidden`. The header shrinks to 96px or less and stops being sticky. The board section becomes `flex min-h-0 flex-1` with the SVG at full height; remove `max-h-[min(58dvh,640px)]` at `HexBoard.jsx:75`. A bottom dock in normal page flow holds a one-line status, the main button, the resource strip and the nav. Panels then scroll inside themselves (U18).

The budget works out: the iPhone SE has 383px for a board that needs 336px.

### 2.5 In landscape, Discard's Confirm is unreachable and sheets are only 156px tall — major (U18, with U19)

**Problem.** Rolling a 7 in landscape shows a discard dialog taller than the screen, with no scrolling, so Confirm can't be reached and the game waits on that player. The Trade and Status sheets subtract the nav height twice, so in landscape they show only a title and tabs.

**Evidence.**
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14-landscape/027-discard-dialog.png`: the title is cut off at the top, the five rows fill the screen and there is no Confirm.
- `states.json` puts that Confirm at 1.11 of the viewport height, 60px below the screen.
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14-landscape/019-panel-trade-bank.png`: the Marketplace sheet shows only the title, the Bank / With Players tabs and one sentence.
- `client/src/pages/Board.jsx:815`: `max-h-[min(calc(100dvh-88px-…-96px),720px)]` sits inside a wrapper that already reserves 96px. The discard Card at `:1743` has no max height.

**Fix.**
1. Extract one `<Sheet>` component with a scrolling body (`min-h-0 flex-1 overflow-y-auto`) and a pinned footer for Confirm, Propose, Buy and Accept/Decline. Use it for Trade, Cards, Status, Discard, Incoming offer and Game over.
2. Drop the duplicated 88px.
3. Cap centred dialogs at `max-h-[calc(100dvh-2rem)]`.
4. Separately, add a short-landscape breakpoint (`(orientation: landscape) and (max-height: 500px)`) that shows "Rotate your phone to portrait" over the board without disconnecting (U19). The manifest's portrait lock only applies to installed Android apps, so iPhone Safari tabs still reach landscape.

### 2.6 Join failures are silent, and a new invite link is thrown away — major, small fix (U22, U23)

**Problem.** Every failed create or join (a mistyped code, a full game, a timeout, being offline) drops the player on the bare two-button home screen with no message. The invite code has already been cleared, so they can't simply retry. Creating a game while offline shows "Reconnecting…" with a green dot for a room that never existed. Separately, a friend who still has last week's session and taps this week's WhatsApp link is put back into last week's room with no prompt, and the new code is deleted from the address bar.

**Evidence.**
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/99-offline-create-attempt.png`: "EXPEDITION R9KXYV", a solid green dot and "Reconnecting…". perf.json records the text "EXPEDITION R9KXYV Reconnecting… Cancel".
- `summary.md`: `late-arrival-cannot-spectate` on all 6 devices, "[form error: none; toast: none]".
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/061-second-invite.png`: the invite was for UIQY0X, but the screen shows the old room UI1LZW mid-turn ("Your move", Roll the Dice). `summary.md` lists `invite-link-ignored-with-old-session`.
- Code:
  - `client/src/App.jsx:141` makes up a room code before connecting.
  - `App.jsx:279` clears the invite code as soon as any session exists.
  - `Landing.jsx:17` picks the form from the invite code, so after a failure no form shows.
  - The error renders only inside the forms (`JoinExpeditionForm.jsx:44`).
  - `App.jsx:399` maps a closed socket to "Reconnecting…". `App.jsx:441` gives up after 5 seconds.
  - `shared/gameLogic.js:904-905` returns "Game is full" before it checks "already started", so the spectate offer at `App.jsx:190` never fires for a full game.

**Fix.**
1. Show errors as a banner on the home screen, in plain words: "Bram's game already has 4 players. [Watch instead]", "No game with code UIQY0X. Check the code.", "Couldn't reach the game. Check your connection. [Retry]".
2. Keep the invite code and the form open after a failure.
3. When `navigator.onLine` is false, disable Create and Join and say a connection is needed. Don't make up a code.
4. Show "Connecting…" for a socket that never opened and "Reconnecting…" only for one that dropped, with a neutral dot.
5. Raise the timeout to about 12 seconds.
6. On the server, check "already started" before "full".
7. When an invite code differs from the stored session, ask first: "You were invited to UIQY0X. You're still seated in UI1LZW. [Open the new game] [Stay]". Remove `?room` from the address bar only after the player chooses.

### 2.7 Players can't see where to place pieces, what building costs, or why taps fail — major (U01 step 1, U07, U08 part A)

**Problem.**
- **Setup.** The prompt says "Tap a vertex and an edge — then Confirm", but nothing marks the legal corners. The ghost piece after a tap is so faint that players can't tell whether the tap registered.
- **After rolling.** The card shows only "Your move" and End Turn, and nothing anywhere says building exists or what it costs.
- **Stray taps.** A stray tap during the roll phase creates a pending build that hides Roll the Dice until Reset.
- **Robber.** Tapping the number disc in the middle of a hex does nothing, so players conclude the app is broken.

**Evidence.**
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/012-setup-my-turn-empty.png`: no corners are marked.
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/018-turn-main-mine.png`: the player holds BRI 5, WOD 1, HAY 1 (enough for a road), and the only action is END TURN.
- `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/025-robber-mine.png`: "Move the robber: tap a hex", with no hexes marked and the robber a tiny arch beside the 3.
- `summary.md`: `robber-token-tap-ignored` on 5 devices.
- `client/src/components/board/HexBoard.jsx:46` accepts a `highlights` prop, but `Board.jsx:346-353` never passes it.
- `Board.jsx:350-351` passes the corner and side tap handlers whenever it is your turn, except during robber and discard, so the roll phase is included. Roll then shows only when nothing is pending (`:594`).
- `HexBoard.jsx:496`: the ghost piece group is drawn at 0.6 opacity.
- `Board.jsx:1264` is the only cost text in the client, and it covers dev cards only.

**Fix.**
1. Today (S):
   - Return early from the corner and side tap handlers unless `turnPhase === 'main'` (or setup), and stop passing them during 'roll'.
   - Add `pointerEvents="none"` to the number-token group, the robber and the harbour badges (around `HexBoard.jsx:114-117`, `:392`).
   - While moving the robber, pass `highlights={{ hexes: every hex except game.robber }}`.
2. Next (M):
   - Import `canPlaceSettlement` and `canPlaceRoad` from `shared/gameLogic.js` and compute legal spots. During setup, filter the road list to sides touching the pending corner.
   - Pass those spots as `highlights`, restyled as a cream dot with a dark ring so they show on forest, hills and mountains.
   - Draw ghost pieces at full opacity with the cream outline that placed pieces already have.
   - Add a Build row with costs from `BUILDING_COSTS` (`gameLogic.js:59-64`): Road 1 BRI 1 WOD; Settlement 1 BRI 1 WOD 1 SHP 1 HAY; City 2 HAY 3 ORE. Grey each chip out with "Need 1 SHP". Tapping a chip arms that build kind and lights its legal spots; Cancel and End Turn stay visible.
   - Disable Confirm when the pending spot is not legal.

### 2.8 A double tap can end your turn before you build — major, small fix (U37)

**Problem.** Roll and End Turn occupy the same spot, and a main-phase Confirm sits where a full-width End Turn appears the moment the build lands. None of these buttons locks while its request is in flight. A player who taps Roll again because nothing seemed to happen, or double-taps Confirm, ends their turn without building.

**Evidence.**
- `states.json` (Pixel 7): Roll and End Turn are both 332×44 at 0.77 of the screen height. On the Galaxy S8 both sit at 0.81.
- Compare `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png` with `…/iphone-se/018-turn-main-mine.png`: the same slot holds Roll, then End Turn.
- `client/src/pages/Board.jsx:599`: End Turn is guarded only by `disabled={!hasRolled}`. `:273` clears the pending build, which mounts End Turn immediately.

**Fix.** Add a busy flag around the calls behind Roll, Confirm and End Turn, and pass it as `disabled` with a small spinner. Ignore taps on End Turn for about 500ms after it first appears; show this as a quick fill animation so it reads as "arming", not broken. Do not add hold-to-confirm, because End Turn is the most frequent action in the game.

---

## 3. Roadmap

The order is: blockers, then major items (small effort first), then minor, then polish. Impact uses the skeptic-adjusted value. Effort: S is under a day, M is a few days, L is a week or more.

Device keys: SE = iPhone SE, 14 = iPhone 14, 14L = iPhone 14 landscape, P7 = Pixel 7, S8 = Galaxy S8, iPad = iPad mini. "all" means all six devices.

| # | ID | Change | Impact | Effort | Area | Devices |
|---|---|---|---|---|---|---|
| 1 | U04 | Re-register the seat on every reconnect; stop queueing taps while offline | blocker | M | resilience | all |
| 2 | U03 | Never strand a seat: keep the session on temporary errors, confirm leave, Rejoin from home | blocker | M | resilience | S8, iPad, SE |
| 3 | U36 | Hide the Special Building toggle until it has controls; server default off | major | S | onboarding-flows | S8, SE, P7 |
| 4 | U28 | Fix the four invalid `/92` `/96` background classes (transparent header and install hint) | major | S | visual-readability | SE, 14, 14L, S8, P7 |
| 5 | U22 | Show create/join errors on the home screen; keep the invite code; honest connecting screen | major | S | onboarding-flows | all |
| 6 | U23 | Ask before replacing an old session with a new invite link | major | S | onboarding-flows | SE |
| 7 | U37 | Lock Roll, Confirm and End Turn while in flight; arm End Turn after 500ms | major | S | turn-flow-feedback | SE, P7, S8, 14 |
| 8 | U41 | Fail fast when offline; plain wording for connection errors | major | S | resilience | P7, SE, S8 |
| 9 | U12 | Read the roll from `game.diceRoll`; show both dice and who rolled | major | S | turn-flow-feedback | iPad, 14L, P7, S8, SE |
| 10 | U29 | Fix safe-area handling for the installed app (doubled top/bottom, missing sides, white status bar) | major | S | layout | SE, 14, 14L, iPad |
| 11 | U38 | Replace 40-60% opacity text with a muted colour that passes contrast | major | S | accessibility | all |
| 12 | U34 | Announce Monopoly and other dev-card plays | major | S | turn-flow-feedback | all (code review) |
| 13 | U31 | Allow pinch-zoom now (`touch-action: manipulation`); in-app zoom later | major | S | board-interaction | all |
| 14 | U27 | Fixed-height game screen: header, board filling the rest, one bottom dock | major | M | layout | SE, 14, S8, P7 |
| 15 | U07 | Highlight legal placement spots; make ghost pieces visible | major | M | board-interaction | SE, 14, S8, P7, iPad |
| 16 | U01 | Discoverable building: gate stray taps, Build row with costs, armed build mode | major | M | board-interaction | SE, 14, P7, S8 |
| 17 | U18 | One height rule for every sheet and dialog: scrolling body, pinned action footer | major | M | layout | 14L, SE, S8 |
| 18 | U21 | Show connection state on the board; disable actions while unbound | major | M | resilience | all |
| 19 | U20 | Real presence: the server sets `player.connected`; the client shows offline players | major | M | resilience | P7, SE, iPad, S8 |
| 20 | U09 | Player strip as a grid that always fits, with an unclipped turn marker and hand sizes | major | M | visual-readability | SE, 14, S8, P7, iPad |
| 21 | U17 | Signal "your turn": tinted card, banner, Android vibration | major | M | turn-flow-feedback | SE, P7, S8, iPad |
| 22 | U14 | Show what each roll produced: "+N" on chips and a roll summary line | major | M | turn-flow-feedback | SE, S8, P7 |
| 23 | U25 | Keep the server's events: one-line ticker, game log, chat tab | major | M | turn-flow-feedback | S8, iPad, SE |
| 24 | U24 | Player colours that don't match terrain or the brand green | major | M | visual-readability | SE, S8, P7, iPad |
| 25 | U13 | Game-over finale: see the final board, VP breakdown, rematch in the same room | major | M | social-delight | SE, 14, P7 |
| 26 | U32 | Bigger effective tap targets: one target kind at a time, snap to the nearest legal spot | major | M | board-interaction | all |
| 27 | U05 | "Choose from list" placement sheet for VoiceOver, keyboard and Switch Control | major | M | accessibility | all |
| 28 | U40 | Make overlays real dialogs: role, focus in and back, Escape | major | M | accessibility | all |
| 29 | U08 | Robber: taps pass through tokens, target highlights, confirm step, tell the table (part A is S) | major | L | board-interaction | SE, P7, 14, S8, iPad |
| 30 | U02 | Server leave action plus host recovery tools (skip turn, auto-discard) | major | L | onboarding-flows | SE, S8, iPad |
| 31 | U30 | Install hint only outside a room; detect real iPads and Safari; drop "offline-ready" | minor | S | performance-pwa | SE, 14, 14L, iPad |
| 32 | U19 | Short landscape: "Rotate to portrait" overlay (two-pane layout deferred) | minor | S | layout | 14L |
| 33 | U06 | Game-over colours by seat, not rank; tied players share a rank | minor | S | visual-readability | SE, 14, P7 |
| 34 | U26 | Solid End Turn button; one neutral disabled style | minor | S | visual-readability | SE, S8, 14L |
| 35 | U16 | Terrain-coloured resource chips; consistent resource names | minor | S | visual-readability | SE, S8, P7, 14L, iPad |
| 36 | U43 | One toast stack below the player strip; hidden during game over | minor | S | turn-flow-feedback | P7, S8, 14, SE |
| 37 | U55 | Road Building: status cue and an End Turn warning | minor | S | turn-flow-feedback | SE |
| 38 | U50 | Discard dialog: cap the total, disable dead buttons, 44px steppers | minor | S | board-interaction | SE, S8, 14 |
| 39 | U33 | Announce turn changes, rolls, errors and steals to screen readers | minor | S | accessibility | all |
| 40 | U35 | How-to-play sheet led by building costs | minor | S | onboarding-flows | SE |
| 41 | U44 | Plain Catan words instead of "Expedition" copy | minor | S | onboarding-flows | SE, S8 |
| 42 | U47 | "Invite friends" opens the native share sheet | minor | S | onboarding-flows | SE |
| 43 | U42 | Prefill a returning guest's name on invite links; longer join timeout | minor | S | performance-pwa | SE, P7 |
| 44 | U45 | Wake lock: warn when the screen may lock; retry on tap | minor | S | resilience | SE, 14, P7, S8 |
| 45 | U48 | Player trades: tell the proposer who passed and who accepted | minor | S | social-delight | SE, S8 |
| 46 | U52 | Reconnect immediately on wake or network return; heartbeat | minor | S | resilience | SE, P7, S8 |
| 47 | U39 | 11-12px text minimum, written in rem | minor | S | accessibility | SE, 14L, S8, P7 |
| 48 | U54 | Expose control state to VoiceOver (pressed, counts, expanded) | minor | S | accessibility | SE, S8 |
| 49 | U46 | Harbour badges: larger text, the HUD's icons instead of emoji | minor | S | visual-readability | SE, S8, 14L, iPad |
| 50 | U61 | Home-screen icon: stop double padding so the hexagon fills the tile | minor | S | performance-pwa | SE, 14, P7, S8, iPad |
| 51 | U62 | Lobby map preview with host reshuffle; a cue when friends join | minor | S | social-delight | P7, SE |
| 52 | U11 | Turn-card status that names the phase and who the game waits on | minor | M | turn-flow-feedback | SE, P7, S8 |
| 53 | U15 | Sticky lobby action bar; "You're in" for guests | minor | M | onboarding-flows | SE, 14, S8, P7, 14L |
| 54 | U10 | Keep the lobby colour through game start; show turn order once | minor | M | onboarding-flows | SE, P7, S8 |
| 55 | U53 | Make joins idempotent so a timed-out join can't create a ghost seat | minor | M | resilience | all (code review) |
| 56 | U49 | Trade builder: one 5-row grid, 40px steppers, pinned Propose | minor | M | board-interaction | SE, S8, 14L |
| 57 | U63 | 44px chrome targets; move in-game leave behind Settings | polish | S | layout | all |
| 58 | U65 | Spectators: hide the Trade and Cards tabs | polish | S | layout | SE |
| 59 | U64 | Small accessibility fixes: h1, landmarks, Cancel size, error alerts, reduced motion | polish | S | accessibility | SE, iPad, P7 |
| 60 | U67 | A cached snapshot must never overwrite fresh server state | polish | S | resilience | P7, SE |
| 61 | U51 | Bank trade: keep the sheet open after a trade | polish | S | board-interaction | SE, P7, S8 |
| 62 | U66 | Precache: drop 32KB of unused fonts; immutable cache headers | polish | S | performance-pwa | P7, S8 |
| 63 | U56 | iPad: compact action card so the board can grow | polish | S | layout | iPad |
| 64 | U58 | Remove the unused `mutative` dependency; fix the misleading store comment | polish | S | performance-pwa | S8, P7 |
| 65 | U57 | Delete the dead grain filter; optional brick pattern | polish | S | performance-pwa | S8, P7, iPad |
| 66 | U59 | Send only occupied corners and sides in each game update | polish | M | performance-pwa | all |

### 3.1 Board interaction

**U01 · Make main-phase building discoverable** (major, M)
- Problem: after rolling, the card says only "Your move" with End Turn. Nothing says you can build, what it costs or where. In the roll phase a stray board tap creates a pending build that hides Roll until Reset. Any empty corner becomes a pending settlement, and "Not enough resources" appears only after Confirm.
- Fix:
  - Ship first: ignore corner and side taps unless `turnPhase === 'main'`.
  - Add a Build row above End Turn with Road / Settlement / City chips, costs taken from `BUILDING_COSTS` (`shared/gameLogic.js:59-64`). Grey a chip out with "Need 1 SHP".
  - Tapping a chip arms that build kind, lights its legal spots and keeps Cancel and End Turn visible.
  - Disable Confirm on illegal spots.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/018-turn-main-mine.png` (BRI 5 WOD 1, only END TURN); `client/src/pages/Board.jsx:350-351`, `:594`; `shared/gameLogic.js:1301` returns "Not enough resources" only after Confirm; `Board.jsx:1264` is the only cost text in the client.

**U07 · Highlight legal placement spots and make ghost pieces visible** (major, M)
- Problem: during setup nothing marks where a tap is allowed. Players aim at 21-23px invisible discs and learn the distance rule from error toasts. After a tap the ghost piece is so faint it disappears on similar terrain. Reset stays visible after the settlement is committed, even though it can't undo it.
- Fix: compute legal spots on the client with `canPlaceSettlement` and `canPlaceRoad`; the client doesn't import `shared/gameLogic.js` today, so wire that import first. Pass them as `highlights`, restyled as a cream dot with a dark ring. Draw ghosts at full opacity with a cream outline. Hide Reset once the settlement is committed. Reword the prompt to "Tap a glowing corner for your settlement".
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/012-setup-my-turn-empty.png` (no marks, "Tap a vertex and an edge"); `…/iphone-se/046-setup-ready-to-confirm.png` (the gold ghost road on hay is barely visible); `client/src/components/board/HexBoard.jsx:46` (`highlights` prop exists) and `:496` (ghost at 0.6 opacity).

**U08 · Robber flow** (major, L; part A is S)
- Problem: "Move the robber: tap a hex" marks no targets, and the number disc in a hex's centre swallows the tap. A tap that does land moves the robber and steals at once, with no confirm. The robber is a tiny arch. The steal chooser lists bare names with no card counts and offers "Steal nothing". Only the thief and the victim learn a robbery happened.
- Fix:
  - A (S, do first): `pointerEvents="none"` on tokens, the robber and harbour badges; highlight every hex except the robber's.
  - B (M): make the move pending with a Confirm. Show victims with colour and "holds N cards". Broadcast "Dax moved the robber to Ore 8 and robbed Cora" to everyone.
  - C (polish): a larger robber; dim and strike the blocked number.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/025-robber-mine.png`; `…/pixel-7/027-steal-chooser.png` (DAX / CORA / STEAL NOTHING); `summary.md` `robber-token-tap-ignored` on 5 devices; `party/server.js:418` broadcasts only `{ hexKey }`.

**U31 · Let players zoom the board** (major, S for step a)
- Problem: `touch-action: pan-y` on `<main>` and on the board blocks pinch-zoom on the whole game screen, even though the viewport tag allows it. In an installed iOS app, pinch is the only way to magnify. The landscape corner targets are only 13px.
- Fix: (a) change both to `touch-action: manipulation`, which allows pinch but not double-tap zoom, and verify on a real iPhone and Pixel. (b) Later (L): a magnifier button that zooms the SVG view to 2×, with one-finger pan and a reset button. Don't use a double-tap trigger.
- Evidence: `client/src/pages/Board.jsx:317` and `client/src/components/board/HexBoard.jsx:80` (`touchAction: 'pan-y'`); `client/index.html:5` doesn't block zoom; `states.json` reports `touchAction "pan-y"` (iPhone SE board audit).

**U32 · Enlarge the effective board tap targets** (major, M)
- Problem: corner discs are 21-24px on phones and 13px in landscape; side bands are 9-11px (6px in landscape). Corner discs are drawn over the sides, so on the iPhone SE only about 12×10px of each side is tappable. The code comment claims "~44px".
- Fix: show one target kind at a time: corners until a settlement is pending, then only the 2-3 sides next to it; in the main phase, follow the armed build kind (U01). Replace the per-shape handlers with one pointer handler that snaps to the nearest legal spot within 0.75 of a hex side. Enlarge discs only once the two kinds no longer overlap.
- Evidence: `summary.md` board ergonomics table (SE 22px / 10px, S8 21px / 9px, landscape 13px / 6px); `client/src/components/board/HexBoard.jsx:193` (radius 0.32×SIZE) and `:234` (stroke 0.28×SIZE); `states.json` lists 114 corner and 114 side targets for 54 and 72 real spots.

**U49 · Player-trade builder** (minor, M)
- Problem: building an offer means tapping 28px − and + buttons across ten stacked rows. Propose is far below the fold inside the sheet.
- Fix: one 5-row grid with Give steppers on the left, the resource in the middle and Want steppers on the right. Make steppers 40px or larger. Pin Propose in a footer with a summary such as "Give 2 Brick · Want 1 Ore". Make the Close hit area 44px.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/020-panel-trade-players.png` (only the YOU GIVE rows fit; no Propose); `client/src/pages/Board.jsx:1035` and `:1046` (`h-7 w-7`); `:1004` (Propose is the last child).

**U50 · Discard dialog: fewer taps, honest buttons** (minor, S)
- Problem: big hands mean many taps on 36px circles. "+" is never disabled: it looks live next to a resource you hold 0 of, and the total isn't capped.
- Fix: cap the total in `adjust()`. Disable "+" at the held count or once the total is reached, and "−" at 0. Make the steppers 44px. Optionally make the whole row a "+1" button. Show "Ready: 5 / 5" when done.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/059-discard-dialog.png` (live-looking "+" next to "Wood Have: 0" and "Ore Have: 0"); `client/src/pages/Board.jsx:1736` (caps each resource, not the total); `:1767` (`h-9 w-9`).

**U51 · Bank trade: keep the sheet open** (polish, S)
- Problem: the sheet closes after every bank trade, so two 4:1 trades take two full trips through tab, give, want and Complete.
- Fix: after a successful trade, keep the sheet open, clear only the "want" pick and keep the "give" pick while you still hold enough. Show "Traded 4 Brick for 1 Ore". Skip a quantity stepper: the engine requires the exact ratio.
- Evidence: `client/src/pages/Board.jsx:771-772` clear both picks before closing; `shared/gameLogic.js:1867` requires `giveAmount === requiredRatio`.

### 3.2 Onboarding and flows

**U02 · A real leave, plus host recovery tools** (major, L)
- Problem: the server has no leave, kick or skip action. A lobby back-tap leaves a ghost seat that counts toward the cap. If the host leaves, nobody can start. An absent current player or discarder blocks everyone.
- Fix:
  - (1) Add a server `leaveGame` while waiting, with host hand-off, and put a confirm sheet in front of the lobby back arrow.
  - (2) In-game, keep the stored ID and offer "Rejoin" (U03).
  - (3) Later: host-only `skipTurn` and `autoDiscard`, allowed only when the target has been offline for 60 seconds or more. This needs real presence data (U20).
- Evidence: `client/src/pages/Lobby.jsx:36` (one-tap `onLeave`); `party/server.js:272` (new ID per join); `shared/gameLogic.js:904` (every entry counts toward the cap).

**U10 · The lobby promises a colour that changes at game start** (minor, M)
- Problem: the lobby colours players by join order ("Faction: RED"). Starting the game shuffles seats and reassigns colours, so "red" Tess plays as dark green. The server sends the new turn order and the client drops it. "Ready" only means "connected".
- Fix: keep the colour assigned at join: delete the reassignment at `shared/gameLogic.js:958` and colour from the player's stored colour. Show a one-time "Turn order: Dax → Cora → Bram → You" banner from `gameStarted`. Rename "Ready" to "Online".
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/008-lobby-host-full.png` (Tess, FACTION: RED); `…/iphone-se/012-setup-my-turn-empty.png` (Tess's chip is dark green); `party/server.js:341` broadcasts `gameStarted` with `turnOrder`; `client/src/pages/Lobby.jsx:193`.

**U15 · Pin the lobby's main action; "You're in" for guests** (minor, M)
- Problem: Start Expedition is the last item in a long column and needs scrolling on every phone. A guest's first screen is a giant "SHARE TO INVITE", and their own row and "waiting for host" are off-screen.
- Fix: put the action in a sticky bottom bar with a safe-area inset. The host sees Start; the guest sees "You're in. Waiting for Bram to start." Keep it clear of the install hint. Shrink the guest's invite card to one line. Leave the home-screen buttons where they are.
- Evidence: `states.json` lobby-host-full: Start needs 225px of scrolling on the SE, 228px on the 14, 152px on the S8, 53px on the Pixel 7 and 552px in landscape, and none on the iPad; `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/040-lobby-guest.png`.

**U22 · Show create/join errors where the player can see them** (major, S) — see section 2.6.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/99-offline-create-attempt.png`; `client/src/App.jsx:141`, `:279`, `:399`, `:441`; `client/src/pages/Landing.jsx:17`; `shared/gameLogic.js:904-905`.

**U23 · Don't silently throw away a new invite link** (major, S) — see section 2.6.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/061-second-invite.png`; `client/src/App.jsx:279`. Also wait for the reconnect result before deciding, because an expired old room otherwise loses both the session and the new code.

**U35 · Rules help** (minor, S)
- Problem: the app has no "How to play", no building-cost card and no explanation of harbours, the robber or the 10-point goal. Settings holds only Leave.
- Fix: add "How to play" as the first Settings item. It opens a sheet with building costs first, then the goal (read from `game.victoryPointsToWin`), the turn sequence, the robber and the harbour badges. Add one line to the Bank tab built from `game.tradeRatios`. Skip a tutorial.
- Evidence: `client/src/pages/Board.jsx:708-741` (SettingsMenu, whose only item is "Leave expedition" at `:735`); `:1264` (dev-card cost is the only cost text).

**U36 · Hide the Special Building toggle until it works** (major, S) — see section 2.3.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/042-special-build-my-slot.png`; `party/server.js:250`; `shared/gameLogic.js:2053`.

**U44 · Use Catan words** (minor, S)
- Problem: players have to translate "Plan an Expedition / Join One", "Start Planning", "Expedition Charter", "Dax is planning", "Propose to Expedition" and "Back to Landing" (a route name). "THE TACTILE NATURALIST EDITION" is an internal design-system name, and it fails contrast.
- Fix: "Host a game / Join a game", "Create game & get invite link", "Game code", "Players (3/4)", "Start game", "Dax's turn", "Offer to all players", "Game over", "Back to home". Remove the tagline or replace it with "Catan with friends, one phone each". Darken the shared small-caps label style.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/galaxy-s8/032-after-leave.png` (tagline and buttons); `client/src/pages/Landing.jsx:23`; `client/src/pages/Board.jsx:1004`, `:1704`.

**U47 · "Invite friends" opens the share sheet** (minor, S)
- Problem: invites happen in a group chat, but the lobby only copies a bare URL, so the host has to switch apps, paste and explain.
- Fix: rename the button to "Invite friends" and call `navigator.share({ title, text: 'Join my Catan game: code XYZ', url })`. Fall back to the clipboard only when share is missing or fails with something other than the user cancelling. Don't repeat the URL inside `text`.
- Evidence: `client/src/App.jsx:248` (clipboard only); a grep of `client/src` finds no `navigator.share`; `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/008-lobby-host-full.png` ("SHARE TO INVITE" above "COPY LINK").

### 3.3 Resilience and connectivity

**U03 · Never strand a seat** (blocker, M) — see section 2.2.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/galaxy-s8/032-after-leave.png`; `client/src/App.jsx:123-132`, `:235-242`; `client/src/lib/cache.js:10`, `:61`; `client/src/lib/partykit-client.js:105`.

**U04 · Re-register the seat on every reconnect** (blocker, M) — see section 2.1.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/021-DEADEND-end-turn-after-reconnect.png`; `client/src/App.jsx:106-113`; `party/server.js:81` (`onConnect` binds nothing) and `:217`.

**U20 · Make presence real** (major, M)
- Problem: every avatar shows a green "online" dot and every lobby row says "Ready", whatever the truth, because nothing ever sets `player.connected`. When a friend's phone locks on their turn, the table sees "<name> is planning" with a green dot and waits.
- Fix: stamp `connected` and `disconnectedAt` on each player when the server sends a game update; skip the closing socket, as the existing guard at `party/server.js:92` does. Send an update after disconnects and reconnects. Show "<name> lost connection" on the turn card. Work out your own dot from your own socket status. Rename the lobby badge "Here" / "Offline".
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/008-lobby-host-full.png` (all "Ready"); `client/src/components/ui/PlayerAvatar.jsx:66` (green unless `connected` is false); `client/src/pages/Lobby.jsx:193`.

**U21 · Show connection state on the game screen** (major, M; after U04)
- Problem: the board never receives the socket status. During a drop it looks unchanged, your own dot stays green, and End Turn looks live.
- Fix: pass `status` and `bound` into Board. After 2 seconds unbound, show a `role="status"` pill: "Reconnecting… your seat is safe", or "You're offline" when `navigator.onLine` is false, with Reload after 30 seconds. Disable action buttons immediately while unbound. Move the "while you were away" recap into U25.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/021-DEADEND-end-turn-after-reconnect.png` (no indicator, green dots); `client/src/App.jsx:399` (status appears only on the connecting card); a grep of `client/src` finds no `navigator.onLine`.

**U41 · Fail fast when offline** (major, S)
- Problem: a tap while the socket is down is queued without limit. After 8 seconds the toast "Timed out waiting for endTurn" exposes an internal message name. The queued tap then replays on reconnect.
- Fix: reject at once with an `OFFLINE` error when the socket isn't open, and set `maxEnqueuedMessages: 0`. Map only the connection errors to plain words ("You're offline. Try again once you're reconnected."). The engine's own messages are already readable.
- Evidence: `client/src/lib/partykit-client.js:35` (8000ms) and `:105` (raw message); `client/src/stores/gameStore.js:35-39` (every toast is removed after 4000ms).

**U45 · Wake lock: warn when it isn't held** (minor, S)
- Problem: a phone that auto-locks drops its connection. App ignores whether the screen wake lock succeeded, so players on browsers that refuse it are never warned.
- Fix: keep the hook's result. If the API is unsupported or errors, show a one-time tip: "Your screen may lock during long turns. Turn up auto-lock or keep ClubCatan open." Retry on the next tap. Optionally release it after game over.
- Evidence: `client/src/App.jsx:73` (`useScreenWakeLock(...)` with the result discarded); `client/src/hooks/useScreenWakeLock.js:50`.

**U52 · Reconnect immediately on wake; detect dead sockets** (minor, S; after U04)
- Problem: after waking, the socket waits on the library's randomised 1-10 second backoff. Nothing reacts to the page becoming visible or the network returning. A half-open socket after a Wi-Fi to cellular handoff fails every call silently.
- Fix: on `visibilitychange` to visible and on `online`, send a quick ping. If it fails, call `socket.reconnect()`. Ping every 20 seconds while visible. Also reconnect whenever a call times out. Add a no-op `ping` handler on the server.
- Evidence: `client/src/lib/partykit-client.js:105` (the timeout path that should trigger a reconnect); the only `visibilitychange` listener is in `useScreenWakeLock.js`.

**U53 · Make joins idempotent** (minor, M)
- Problem: the server saves a new player before replying. If the reply is lost or slow, the client clears its session and the player taps Join again, which creates a second "Tess" seat. With no kick, two flaky joins can lock out the real fourth friend.
- Fix: send a per-room join token stored in localStorage. On a repeat join with the same token, the server returns the existing player and re-binds the socket. On a timeout, show "Checking whether you got in…" and retry with the same token.
- Evidence: `party/server.js:272` (a new UUID every time); `client/src/lib/partykit-client.js:35` (8-second wait); `shared/gameLogic.js:904` (cap check).

**U67 · A cached snapshot must never overwrite fresh state** (polish, S)
- Problem: on reload, App reads the cached game from IndexedDB and applies it whenever the read finishes, even if the server's fresh state has already arrived.
- Fix: apply the cached snapshot only when the store has no game yet (`!useGameStore.getState().game`). The store is reset to empty when the room opens (`useRoom.js:28`).
- Evidence: `client/src/hooks/useRoom.js:28`; `client/src/App.jsx:84-85` applies the cached snapshot unconditionally once the IndexedDB read finishes.

### 3.4 Turn flow and feedback

**U11 · Turn-card status that says what happens next** (minor, M)
- Problem: your own status reads "Your move" in both the roll and main phases. Everyone else's reads "<name> is planning" whatever is happening, because that check runs first. Nobody sees who the game is waiting on to discard. The discard dialog says "You rolled into a 7" to every discarder.
- Fix: check the phase first. Discard: "Cora rolled a 7. Waiting on Bram, Tess". Robber: "Dax is moving the robber". Roll: "Your turn: roll the dice". Setup: "corner / side" and "round 1 of 2". Discard title: "Cora rolled a 7", with "you hold 10 cards (more than 7), so discard 5".
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/059-discard-dialog.png` (Cora has the turn ring; the dialog says "You rolled into a 7"); `…/pixel-7/042-special-build-my-slot.png` ("Esme is planning"); `client/src/pages/Board.jsx:531` and `:555`; `:1745` (hard-coded title).

**U12 · Show the real roll, both dice and who rolled** (major, S)
- Problem: "Last roll: N" is small grey text with only the total. Before you roll, it shows the previous player's roll, which reads as if you already rolled. It never says who rolled, and it disappears after a reload.
- Fix: read `game.diceRoll`, which the server keeps and clears at the end of each turn (`shared/gameLogic.js:1045`). Label it "You rolled" or "Cora rolled", show both dice and the total in bold, and show "Roll to start your turn" when it is null. Die faces and a tumble animation are a separate polish ticket.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png` ("Your move · Last roll: 6" above ROLL THE DICE); `client/src/pages/Board.jsx:575`; `client/src/hooks/useRoom.js:28` (store reset on reload).

**U14 · Show what each roll produced** (major, M)
- Problem: after a roll the resource numbers change silently. Brick went from 3 to 5 with no "+2" and no sign of which hex paid. The server sends everyone's gains and the client drops them.
- Fix: store the gains events. Show a "+N" badge on each HUD chip for about a second, plus a summary line that lasts until the next roll: "5: You +2 Brick · Cora +1 Ore", or "nobody collected". Optionally add a non-interactive glow on producing hexes, which must not reuse the "tap here" highlight.
- Evidence: compare `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png` (BRI 3) with `…/iphone-se/018-turn-main-mine.png` (BRI 5); `client/src/stores/gameStore.js:74` (`resourcesDistributed` is ignored).

**U17 · Signal "your turn" when the phone is on the table** (major, M)
- Problem: the only cue that your turn started is a text change and a thin ring moving between chips. The card looks the same on everyone's turn. Nothing vibrates or plays a sound.
- Fix:
  - Phase A (S): on the change to your turn, show a 1.5-second banner in your colour, tint the turn card, say "Your turn: roll the dice", and call `navigator.vibrate` on Android (iOS ignores it).
  - Phase B: the same buzz and banner when robbed, when you must discard, and when a trade offer arrives.
  - Phase C: an optional sound with Settings toggles.
  - Skip the tab-title badge: the installed app has no tab.
- Evidence: `client/src/pages/Board.jsx:567` (`<Card tone="low">` on every turn); `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png`; a grep of `client/src` finds no `vibrate`.

**U25 · Keep the events the server already sends** (major, M)
- Problem: players can't tell what happened while they looked away. The server broadcasts rolls, gains, builds, robber moves, dev cards and trades, and the store drops them. Chat is fully built on the server and has no UI.
- Fix: (A) append events to a 60-entry log in the store. Show the latest as one line in the turn card; tapping it opens a log sheet. (B) Add a chat tab to the same sheet with the server's 300-character cap. (C) Defer reactions and a server-side log.
- Evidence: `client/src/stores/gameStore.js:74`, `:97`, `:105` (ignored events); `party/server.js:418`, `:499`.

**U34 · Announce Monopoly and other dev-card plays** (major, S; from code review)
- Problem: when someone plays Monopoly, everyone else loses all of one resource with no message. Knight, Road Building and Year of Plenty plays are invisible too.
- Fix: return `{ monopoly: { resource, total, takenFrom } }` from the engine and broadcast it. Handle `devCardPlayed` in the store as a toast: "Dax played Monopoly: took your 3 Ore" for victims, "took 5 Ore" for everyone else.
- Evidence: `shared/gameLogic.js:1743` (the Monopoly case ends without returning the amounts); `party/server.js:499` (broadcasts only `cardType` and `playerId`); `client/src/stores/gameStore.js:105` (ignored).

**U37 · Lock buttons in flight; arm End Turn** (major, S) — see section 2.8.
- Evidence: `client/src/pages/Board.jsx:273`, `:599`; `states.json` (Pixel 7 Roll and End Turn both at 0.77).

**U43 · One toast stack, kept off the player strip** (minor, S)
- Problem: steal results sit exactly over the player chips for 4 seconds, hiding the turn ring and VP. System toasts sit over the room code. Both draw above the game-over modal.
- Fix: one portal and one queue, anchored below the player strip or just above the action card, with `role="status"`. Show personal events for about 6 seconds and let a tap dismiss. Hide the stack while a modal is open. Clear it when moving from Lobby to Board. Map engine resource names ("lumber", "wool") through the client's labels.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/025-robber-mine.png` ("Cora stole 1 Hay from you" over the chips); `…/galaxy-s8/014-turn-roll-mine.png` ("Bram stole 1 Hay from you" hides three chips); `client/src/pages/Board.jsx:1664` (top +60px, z-65); `client/src/App.jsx:424` (top +12px, z-60).

**U55 · Road Building gives no on-board cue** (minor, S; from code review)
- Problem: after Road Building is played the panel closes and the card goes back to "Your move" with End Turn. Nothing says two free roads remain. Ending the turn silently throws them away.
- Fix: when `game.freeRoads > 0`, show "Road Building: tap a side, then Confirm (2 free left)". End Turn asks "You'll lose N free roads" but stays visible. Fix the card copy, which says "on your next two taps".
- Evidence: `client/src/pages/Board.jsx:1152` (the card definition); a grep of `client/src` finds no `freeRoads`.

### 3.5 Visual readability

**U06 · Game-over colours by seat, not by rank** (minor, S)
- Problem: the game-over list colours each disc by rank position, so the winner always gets red and every row contradicts the board. Tied players are ranked 1-4.
- Fix: keep the seat when sorting and colour with `factionBgForSeat(p.seat)`. Put the initial in the disc and the rank in plain text. Use competition ranks ("=1"). Raise the 9px stat labels to 11px.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/036-game-over.png` (Cora is blue in the strip and has the red "1" disc; Dax is red in the strip and gold in the list); `…/iphone-se/022-panel-status.png` (four players on 2 VP numbered 1-4); `client/src/pages/Board.jsx:1693` (`factionBgForSeat(i)`), `:1550`, `:1609`.

**U09 · Player strip as a grid that always fits** (major, M)
- Problem: the strip scrolls sideways with a hidden scrollbar and 88px-minimum chips. With 4 players the last chip, often your own, is cut to "YO". With 5 players a whole seat is hidden. The scroll container also clips the active-turn ring into "( )" arcs, and that ring uses the same green as seat 4. Names are 10px.
- Fix: a `grid` with one column per player and `py-1`. Under 400px, stack each chip: avatar, name at 11-12px, then VP. Use avatar-only chips at 5-6 players. Mark your own chip with a tint, not by moving it. Mark the turn with a bottom bar and the word "turn", not a green ring. Add a hand-size badge, tinted at 8 or more.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png` ("YO" cut off); `…/pixel-7/042-special-build-my-slot.png` (purple roads, no purple chip); `…/ipad-mini/018-turn-main-mine.png` (ring clipped despite spare width); `states.json` hidden strip width: SE 33px, 14 18px, S8 48px, Pixel 7 with 5 players 92px; `client/src/pages/Board.jsx:330`, `:652`, `:664`.

**U16 · Resource chips that read at a glance** (minor, S)
- Problem: the always-visible HUD uses made-up 10px codes (BRI / WOD / SHP / HAY / ORE) on identical grey chips. Wood and Sheep icons share one green, and zero counts look like non-zero ones. Names change between screens ("Hay", "lumber", "Wood").
- Fix: colour each chip with the board's own terrain fills (`TERRAIN_FILL` in HexBoard.jsx), drop the codes in favour of a larger icon and count with a full-name `aria-label`, dim zero counts, use the same resource names everywhere, and redraw the sheep icon.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/018-turn-main-mine.png`; `client/src/pages/Board.jsx:29` (`RESOURCE_SHORT`) and `:627` (`text-[10px]`).

**U24 · Player colours that don't match terrain or the brand** (major, M)
- Problem: three player colours equal terrain fills exactly: red equals hills, gold equals fields and dark green equals forest. Pieces blend into their own hexes, and seat 4's green is also the app's primary colour, used for the turn ring and the online dot.
- Fix: one shared palette module, used by HexBoard, PlayerAvatar, Board and the Tailwind config. Choose a brighter red, a non-wheat gold (or cream with a dark outline), and a green no tile uses. Turn ring and online dot in a neutral colour. Optional glyphs on cities and avatars only.
- Evidence: `client/src/components/board/HexBoard.jsx:44` (`#9c4323`, `#a48a2e`, `#154212` are the same values as the terrain fills); `client/tailwind.config.js:8` (primary `#154212`); `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14/016-turn-main-mine.png` (green pieces on forest).

**U26 · Make End Turn a solid button** (minor, S)
- Problem: after rolling, End Turn is the only action but uses the pale 15% brick tint, while disabled buttons are also pale pills, so End Turn looks disabled. axe measures its text at 3.99:1 (4.5:1 is required).
- Fix: render End Turn solid (`bg-secondary text-on-secondary`, about 6.5:1). Replace `disabled:opacity-40` with one neutral grey disabled look (`disabled:bg-none disabled:bg-surface-high`).
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/018-turn-main-mine.png`; `…/iphone-14-landscape/018-turn-main-mine.png`; `client/src/pages/Board.jsx:599` (`variant="secondary"`); `client/src/components/ui/Button.jsx:20` (`bg-secondary/15`).

**U28 · Invalid Tailwind opacity classes leave the header transparent** (major, S) — see section 2.4.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14/016-turn-main-mine.png` (room code over the hexes); `…/iphone-14/003-install-hint-over-create-form.png` (START PLANNING drawn straight through the hint text); grep finds exactly four uses (`Board.jsx:320`, `BottomNav.jsx:21`, `ResourceHUD.jsx:25`, `PWAInstallHint.jsx:100`). Add a CI grep for opacity steps not divisible by 5.

**U46 · Harbour badges** (minor, S)
- Problem: harbour ratio text renders at about 7px on the iPhone SE (4px in landscape). The icons are platform emoji: the ore pickaxe shows as an arrow, and the "2" spills past the pill.
- Fix: widen the pill. Set the text to about 0.26-0.28 of a hex side (9-10px on the SE), centred in the left part. Use the HUD's icons instead of emoji, and drop the anchor outline on 3:1 harbours.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png` ("2:1 ↖" for ore); `…/ipad-mini/018-turn-main-mine.png` ("2:1" past the outline); `client/src/components/board/HexBoard.jsx:371` (`fontSize 0.2×SIZE`).

### 3.6 Layout

**U18 · One height rule for every sheet and dialog** (major, M) — see section 2.5.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14-landscape/027-discard-dialog.png`; `…/iphone-14-landscape/019-panel-trade-bank.png`; `…/iphone-se/020-panel-trade-players.png`; `client/src/pages/Board.jsx:815`, `:1080`, `:1743`.

**U19 · Short landscape** (minor, S)
- Problem: the app has no breakpoints. In landscape (750×340) the portrait stack gives the board 640×197px with 13px corner targets. Fixed bars take 54% of the height, and the board, the turn button and the player strip are never on screen together.
- Fix: add a `short` screen (`(orientation: landscape) and (max-height: 500px)`) and show a full-screen "Rotate your phone to portrait" overlay on Board and Lobby without disconnecting. Defer a two-pane layout until the group asks for it.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14-landscape/018-turn-main-mine.png` ("Your move" behind Cora's chip, board scrolled away); `states.json` (doc 689px, 2.03 screens, scrolled 305px, 279px hidden); `client/vite.config.js:18` (the portrait lock only applies to installed Android apps).

**U27 · Fixed-height game shell** (major, M) — see section 2.4.
- Evidence: `states.json` (iPhone SE 828px page, 161px scroll, 122px hidden, 224px of chrome); `client/src/pages/Board.jsx:317`; `client/src/components/board/HexBoard.jsx:75` (`max-h-[min(58dvh,640px)]`). Keep a separate landscape variant (U19) and make panels scroll internally (U18).

**U29 · Safe-area handling for the installed app** (major, S)
- Problem: `#root` is padded by the top and bottom notch insets, and every header and page adds them again. In the installed iPhone app, every screen therefore scrolls by about 81px and content starts a second inset down. Nothing uses the left and right insets, so landscape content runs under the notch. `black-translucent` draws white clock and battery icons over the cream page.
- Fix: delete the `#root` padding. Add `env(safe-area-inset-left/right)` padding to the header, nav, dock and sheets. Switch the status-bar style to `default`, or keep `black-translucent` and draw a green strip behind the status bar. Verify on a real iPhone from the Home Screen.
- Evidence: `client/src/index.css:24-27`; `client/src/pages/Board.jsx:320` (adds the top inset again); `client/index.html:5` (`viewport-fit=cover`) and `:17` (`black-translucent`). The harness can't show this, because Playwright reports 0 for the insets.

**U56 · iPad: let the board use the height** (polish, S)
- Problem: on the iPad the board stops at 640×594 with cream side margins while the page still scrolls 62px. The resource bar sits flush under End Turn.
- Fix: at `md` width, put the status and the button side by side and drop the eyebrow label. Tighten the gap above the board. Then raise the board cap to about `md:max-h-[min(70dvh,760px)]` and add a gap under the action card.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/ipad-mini/018-turn-main-mine.png`; `states.json` iPad turn-roll-mine (doc 1086px on a 1024px screen); `summary.md` (iPad board 640×594).

**U63 · 44px chrome targets; leave behind Settings** (polish, S)
- Problem: Leave and Settings are 36px, sheet Close buttons 30px, the Bank / With Players tabs 28px tall, and dev-card Play buttons 36px. The header takes 116px, 17% of the SE screen.
- Fix: use `p-3` on Leave and Settings and 44px hit areas on Close. Make tabs at least 40px tall and dev-card Play buttons 44px. Remove the header back arrow (Settings already has Leave, with the U03 confirm) and move the room code into Settings. That gives a one-row header of about 68-80px.
- Evidence: `client/src/pages/Board.jsx:323` (`p-2`); `states.json` iPhone SE fixedChrome (header 116px); `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/022-panel-status.png` (small Close X).

**U65 · Spectator view** (polish, S)
- Problem: spectators get all four tabs, but Trade and Cards open empty sheets for them.
- Fix: show only Board and Status to spectators. Optionally fold the "Spectating — read only" banner into a compact "Watching" chip with a clear label.
- Evidence: `client/src/pages/Board.jsx:336` (the banner row, shown only for spectators); the tabs at `:448-453` are passed without a spectator check.

### 3.7 Accessibility

**U05 · "Choose from list" for VoiceOver, keyboard and Switch Control** (major, M)
- Problem: the board is one `<svg role="img">`, which hides everything inside it from assistive technology, and every target is a bare `<g onClick>` with no name. A VoiceOver (iOS screen reader) user can't place pieces or move the robber, so the table is stuck on their turn.
- Fix: add a visible "Choose from list" button whenever board taps are active. It opens a focus-managed dialog listing legal spots as buttons, labelled for example "Hills 5, Fields 4, Pasture 6 · 11 pips". Settlements, roads, cities and robber hexes all reuse the existing handlers. Use the same legal set for the `highlights` prop.
- Evidence: `client/src/components/board/HexBoard.jsx:70-72` (`role="img"`); a grep of `client/src` finds no `tabIndex`; `states.json` setup-my-turn-empty reports 6 interactive elements against 114 corner and 114 side targets.

**U33 · Announce turns, rolls and errors to screen readers** (minor, S)
- Problem: all feedback is visual. Toasts have no live region and disappear after 4 seconds, and turn changes are silent.
- Fix: always render the notification container with `role="status" aria-live="polite"`, plus a separate `role="alert"` region for errors caused by your own action. Raise the toast time to 6-8 seconds and let a tap dismiss. Add one hidden live region in Board for "Cora's turn", "Cora rolled 8" and "Your turn: roll the dice".
- Evidence: `client/src/App.jsx:424` (no role); `client/src/pages/Board.jsx:1652` (steal toast 4-second timer); a grep of `client/src` finds no `aria-live`.

**U38 · Fix low-contrast text** (major, S)
- Problem: labels use the text colour at 40-60% opacity, which gives 3.1-4.4:1 on cream (4.5:1 is required), mostly at 9-12px. That covers player names, VP, form labels, tab labels and the phase label.
- Fix: add a muted colour (`#5f625a`, about 6:1) or reuse `on-surface-variant` (`#44473f`, about 9:1, safer on the chip background). Replace the 23 opacity uses. Set `future.hoverOnlyWhenSupported: true` so tapped buttons don't stay in the 3.99:1 hover colour.
- Evidence: `summary.md` `a11y:color-contrast` high on 6 devices; `client/src/pages/Board.jsx:664` (`/55`); `client/src/components/ui/BottomNav.jsx:41` (`/50`); `client/src/pages/Landing.jsx:23` (`/50`); `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/022-panel-status.png` (washed-out tab and chip labels).

**U39 · A readable text minimum** (minor, S)
- Problem: VP, names, resource codes, nav labels and stat labels are fixed at 9-11px pixel sizes.
- Fix: raise 9px text to at least 11px and 10px text to 11-12px where it fits. Write the sizes in rem. Check the 5-column status grid at 360px. Don't apply iOS Dynamic Type to the whole app.
- Evidence: `client/src/pages/Board.jsx:669` ("VP" at `text-[9px]`), `:1609-1610`; `summary.md` `text-below-12px` on 6 devices.

**U40 · Make the overlays real dialogs** (major, M)
- Problem: none of the ten overlays has `role="dialog"`, a label, focus handling or Escape. When an incoming offer or discard appears on someone else's turn, VoiceOver focus stays on the page behind.
- Fix: build a Dialog primitive for blocking modals (Incoming offer, Discard, Year of Plenty, Monopoly, steal chooser, Game over, Spectate). It sets `role="dialog"` or `"alertdialog"` and `aria-modal`, moves focus in and back, and makes the rest of the page inert through a shared counter. Keep the Trade, Cards and Status tab sheets non-modal so the bottom nav still works.
- Evidence: a grep of `client/src` finds no `aria-modal`; `client/src/pages/Board.jsx:1080` and `:1743` are plain Cards in portals; `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/059-discard-dialog.png`.

**U54 · Expose control state to VoiceOver** (minor, S)
- Problem: bank trade picks show selection only by fill. Stepper counts aren't announced. Settings has no `aria-expanded`. The HUD claims `role="toolbar"` but holds no controls, and its codes ("Wod", "Shp") mean nothing when read aloud.
- Fix: add `aria-pressed` on trade tiles; `role="group"` plus a polite live count on steppers; `aria-expanded` and Escape on Settings; `role="list"` with labels such as "Wood 1" on the HUD; `aria-controls` with a tabpanel on the trade tabs.
- Evidence: `client/src/components/ui/ResourceHUD.jsx:34` (`role="toolbar"`); `client/src/pages/Board.jsx:29` (`RESOURCE_SHORT`); `:708` (SettingsMenu).

**U64 · Small accessibility fixes** (polish, S)
- Problem: the game screen has no h1, and toasts sit outside any landmark. Create and join errors aren't announced. The connecting screen's Cancel is a 47×20px link. Animations ignore reduced-motion settings.
- Fix: make the room code an `<h1>` or add a hidden one. Add `role="alert"` to the form errors. Make Cancel 44px. Add `motion-reduce` variants to the pulse and press animations. Unlock orientation only after the landscape fixes ship.
- Evidence: `summary.md` `a11y:page-has-heading-one` and `a11y:region` on 6 devices, `tap-target-below-wcag-24px` "Cancel 47×20"; `client/src/components/landing/JoinExpeditionForm.jsx:44`; `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/pixel-7/99-offline-create-attempt.png` (the bare Cancel link).

### 3.8 Social and delight

**U13 · Game-over finale** (major, M)
- Problem: the only action after a game is "Back to Landing", which wipes the session. Playing again means a new room, a new link and everyone re-entering their names. The overlay can't be dismissed to see the final board, and it shows only VP totals.
- Fix:
  - A (S): colour by seat (U06), add a "See final board" button that collapses the overlay to a chip, and add one breakdown line per player built from data the client already has (settlements, cities, LR/LA, revealed VP cards). Hide toasts after the game ends.
  - B (M): a host-only rematch that rebuilds the game in the same room with the same player IDs, so everyone lands in the lobby.
  - C: optional polish.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/036-game-over.png` (only BACK TO LANDING, totals only, Bram's LR badge visible behind); `client/src/pages/Board.jsx:1704`; `client/src/App.jsx:337` (phase `waiting` already routes everyone to the Lobby).

**U48 · Player-trade feedback for the proposer** (minor, S)
- Problem: after proposing, you get no message when the offer is accepted, declined by everyone or voided, and responders can't see who already passed.
- Fix: handle `tradeAccepted` and `tradeDeclined` in the store as toasts ("Cora took your deal", "No takers: offer withdrawn"). Show one avatar per opponent with "deciding" or a cross in the "your offer" panel. Add the proposer's avatar to the incoming modal.
- Evidence: `client/src/stores/gameStore.js:105` and the neighbouring cases drop trade events; `client/src/pages/Board.jsx:1080` (incoming modal card).

**U62 · Lobby ritual: map preview and join cue** (minor, S)
- Problem: the lobby is text only. The server already lets the host reshuffle the map, but nothing calls it, and a friend joining isn't marked.
- Fix: add a compact read-only HexBoard preview (about 150px) with a host-only "Reshuffle map" button, keeping Start reachable (pair with U15). Animate the newly joined row by comparing player lists.
- Evidence: `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/008-lobby-host-full.png` (text only); `client/src/stores/gameStore.js:97` (`playerJoined` ignored).

### 3.9 Performance and PWA

**U30 · Install hint: only outside a room, and honest** (minor, S)
- Problem: the Add-to-Home-Screen card shows on every screen, including the lobby and the board. A Home Screen app on iOS has its own storage and opens at `/`, so a friend who installs mid-session loses their seat. iPad detection misses real iPads. The Android text promises "offline-ready play".
- Fix: render the hint only when no room is active. Detect iPads with `maxTouchPoints > 1 && /Macintosh/`. Give non-Safari iOS browsers "Open in Safari to add it". Change the Android text to "Full-screen, launches like an app." Add "Add it before joining a game".
- Evidence: `client/src/App.jsx:303` (portalled unconditionally); `client/src/components/PWAInstallHint.jsx:4` (`/iPhone|iPad|iPod/`) and `:70` ("offline-ready play"); `client/vite.config.js:19` (`start_url: '/'`); `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14/003-install-hint-over-create-form.png`.

**U42 · Prefill a returning guest's name; give joins more time** (minor, S)
- Problem: on an invite link, the Join form reads the saved name before IndexedDB has returned it and never updates, so friends retype their name every week. A slow 4G join fails after 5 seconds with a raw "Timed out".
- Fix: copy a late-arriving `defaultName` into the field while it is untouched. Raise the timeout to about 12 seconds with plain wording. Measure the join round-trip before opening the socket early.
- Evidence: `client/src/components/landing/JoinExpeditionForm.jsx:6` (`useState(defaultName)` runs once); `client/src/App.jsx:441` (`timeoutMs = 5000`).

**U57 · Terrain art node count** (polish, S)
- Problem: painted tiles draw every brick as its own element, and an unused grain filter is defined. No measured performance cost was found.
- Fix: delete the unused `tt-grain` filter and correct its comment. Optionally draw hills bricks with one SVG pattern, which removes about 650 elements. Compare before-and-after screenshots.
- Evidence: `client/src/components/board/TerrainTile.jsx:54` (`tt-grain`, unreferenced); perf.json shows 0 long tasks, which is why this is polish.

**U58 · Remove `mutative`; fix the store comment** (polish, S)
- Problem: each game update replaces the whole state tree (`d.game = msg.state`), so the structural sharing the comment promises never happens, and the dependency adds about 6KB gzipped.
- Fix: use plain zustand `set()`, remove the package and correct the comment. Do reconciliation and stable click handlers only if a profile on a low-end Android shows slow board renders.
- Evidence: `client/src/stores/gameStore.js:62` (`d.game = msg.state`) and `:36` (`asDraft`).

**U59 · Smaller game updates** (polish, M)
- Problem: each update lists every corner and side twice (114 + 114 keys for 54 corners and 72 sides), about two thirds of a 13.7KB message, and the board renders 228 overlapping hit groups.
- Fix: in the per-player view, send only occupied spots. Build the corner and side geometry once on the client from `game.hexes`, de-duplicated. Do this together with U32. Keep the IndexedDB write on every update so iOS can resume.
- Evidence: `states.json` (`vertexTargets 114`, `edgeTargets 114` on the base board).

**U61 · Home-screen icon fills the tile** (minor, S)
- Problem: the source SVG already insets the hexagon, and the icon generator adds its default padding on top, so the hexagon covers only about 36% of the icon.
- Fix: set `padding: 0` in `client/pwa-assets.config.js` and scale the glyph in `icon-source.svg` to about `scale(1.35)`, which keeps it inside the maskable safe circle. Delete or fix the unused `icon-maskable-source.svg`. Regenerate, and check on maskable.app and a real iPhone.
- Evidence: `client/public/icons/icon-source.svg:3-4` (the polygon spans ±128 on a 512 canvas); `client/pwa-assets.config.js:7` (no padding override).

**U66 · Trim the precache; add immutable cache headers** (polish, S)
- Problem: right after load, the service worker (the offline cache) downloads all five Manrope font subsets, unused source SVGs and an unreferenced `catan.svg`. There is no `_headers` file for long-lived caching of hashed assets.
- Fix: add `globIgnores` for the cyrillic, greek and vietnamese subsets, the `*-source.svg` files and `catan.svg`; keep latin and latin-ext. Add `client/public/_headers` with `Cache-Control: public, max-age=31536000, immutable` for `/assets/*`.
- Evidence: the local build's `client/dist/sw.js` lists 27 entries for 20 unique files. The unused subsets are 14.5 + 9.4 + 8.5 = 32.4KB. perf.json `fontKB 25` (only latin is used at runtime). `client/public/_headers` does not exist.

---

## 4. Quick wins

These are major or minor items that take under a day (effort S).

**Major, effort S**
- **U36:** hide the Special Building toggle and default it off on the server (`CreateExpeditionForm.jsx:46-54`, `party/server.js:250`).
- **U28:** change four `bg-surface/96` and `/92` classes to `/95`.
- **U22:** show join and create errors on the home screen, keep the invite code, and check "started" before "full".
- **U23:** ask before replacing an old session with a new invite link.
- **U37:** busy-lock Roll, Confirm and End Turn; ignore End Turn taps for 500ms after it appears.
- **U41:** reject calls immediately when offline; `maxEnqueuedMessages: 0`; plain connection-error wording.
- **U12:** read `game.diceRoll`; "Cora rolled 3 + 5 = 8"; "Roll to start your turn" when null.
- **U29:** delete the `#root` safe-area padding; add left/right insets; fix the status-bar style.
- **U38:** one muted text colour for the 23 low-opacity labels; `hoverOnlyWhenSupported`.
- **U34:** return and broadcast Monopoly amounts; toast every dev-card play.
- **U31a:** `touch-action: manipulation` on `<main>` and the board to allow pinch-zoom.

**Minor, effort S**
- **U30:** install hint only when no room is active.
- **U19:** "Rotate to portrait" overlay for short landscape.
- **U06:** game-over discs coloured by seat; tie-aware ranks.
- **U26:** solid End Turn; neutral grey disabled buttons.
- **U16:** terrain-coloured resource chips with full names.
- **U43:** one toast stack below the player strip, hidden during game over.
- **U55:** Road Building status line and End Turn warning.
- **U50:** cap the discard total; disable dead steppers; 44px buttons.
- **U33:** permanent live regions for toasts and turn changes.
- **U35:** "How to play" sheet with building costs.
- **U44:** plain Catan wording; drop the design-system tagline.
- **U47:** native share sheet for invites.
- **U42:** prefill a returning guest's name; 12-second join timeout.
- **U45:** warn when the wake lock isn't held.
- **U48:** tell the proposer who passed and who accepted.
- **U52:** ping and reconnect on wake and on `online` (after U04).
- **U39:** raise 9-10px labels to 11-12px, in rem.
- **U54:** `aria-pressed`, `aria-expanded` and labelled HUD chips.
- **U46:** bigger harbour text and real icons.
- **U61:** `padding: 0` on the icon presets and a larger glyph.
- **U62:** lobby map preview with host reshuffle.

**Small first steps inside bigger items**
- U01 step 1: ignore board taps outside the main phase. This alone stops stray taps from hiding Roll.
- U08 part A: let token taps through and highlight robber targets.
- U27 interim: real bottom padding, plus scroll to top on mount.
- U09 step 1: `py-1` on the strip, which stops the turn-ring clipping on every device.
- U13 part A: "See final board" button and seat colours.

---

## 5. Device-specific notes

Board ergonomics per device, from `summary.md`:

| device | board (CSS px) | share of screen | hex side | vertex target | edge target | number text | Roll button |
|---|---|---|---|---|---|---|---|
| iPhone SE 3rd gen (375×667, WebKit) | 359×336 | 48% | 34px | 22px | 10px | 17px | 81% down, covered |
| iPhone 14 (390×664, WebKit) | 374×350 | 51% | 36px | 23px | 10px | 18px | 81% down, covered |
| Pixel 7 (412×839, Chromium) | 396×371 | 43% | 38px | 24px | 11px | 19px | 77% down |
| Galaxy S8 (360×740, Chromium) | 344×322 | 42% | 33px | 21px | 9px | 17px | 81% down |
| iPhone 14 landscape (750×340, WebKit) | 640×197 | 49% | 20px | 13px | 6px | 10px | 63% down, covered |
| iPad Mini (768×1024, WebKit) | 640×594 | 48% | 61px | 39px | 17px | 30px | 85% down |

A thumb needs about 44px (Apple's guideline; Google uses 48dp). WCAG 2.2's minimum is 24px. Only the iPad comes close for corner taps.

**Small iPhones (SE, 14).** These are the worst portrait devices, because the screens are short (664-667px).
- **Scroll and hidden board.** The game page is 828px (SE) and 842px (14) tall. In turn-main-mine it opens scrolled 161px and 178px, with 122px and 138px of board under the header. Fixed bars take 224px, which is 34% of the screen (header 116, resource bar 40, nav 68).
- **Covered buttons.** Roll sits at 81% of the height under the resource bar. Setup Confirm is under the bar and the nav (`playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/046-setup-ready-to-confirm.png`).
- **Player strip.** The strip hides 33px (SE) and 18px (14), so your own chip reads "YO".
- **Lobby.** Start Expedition needs 225px and 228px of scrolling.
- **Install hint.** It is transparent and overprints Start Planning (`…/iphone-14/003-install-hint-over-create-form.png`).
- **Installed app.** Doubled safe-area padding will cost about 47px more there (U29).
- **Priority:** U27, U28, U29, U30, U09.

**Narrow Android (Galaxy S8, 360px wide).** The S8 has the smallest portrait tap targets: 21px corners and 9px sides. Its taller screen (740px) means the board opens fully visible with nothing under the header, and fixed bars take 35%. Two problems remain:
- The resource bar still overlaps ROLL THE DICE (`playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/galaxy-s8/014-turn-roll-mine.png`), even though the automated audit reported no overlap.
- The strip hides 48px, so with a steal toast over it only "C…" and "T" are visible.

The lobby needs 152px of scrolling. The Pixel 7 behaves best of the phones: Roll at 77% and uncovered, and bars at 31%. But with 5 players the strip hides 92px, so a whole seat disappears (`…/pixel-7/042-special-build-my-slot.png` shows purple roads with no purple chip). Priority: U32 (target size), U27, U09.

**Landscape (iPhone 14, 750×340).** Landscape is effectively unusable. The board is 640×197px with 20px hex sides, 13px corners, 6px sides and 10px numbers. Fixed bars take 54% of the height. The page is 689px tall (2.03 screens) and opens scrolled 305px with 279px of board hidden.
- **Turn card.** "Your move" slides behind the player chips (`playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-14-landscape/018-turn-main-mine.png`).
- **Discard.** The discard Confirm sits at 1.11 of the screen height and can't be reached (`…/iphone-14-landscape/027-discard-dialog.png`).
- **Trade sheet.** The Trade sheet shows only its title and tabs (`…/iphone-14-landscape/019-panel-trade-bank.png`).
- **Lobby.** Start needs 552px of scrolling.

The manifest's portrait lock (`client/vite.config.js:18`) only affects installed Android apps; iPhone Safari tabs rotate freely. Recommendation: ship the "Rotate to portrait" overlay (U19) and the shared sheet rule (U18) now, and build a two-pane layout only if friends ask for it.

**Tablet (iPad mini portrait, 768×1024).** The iPad is the most comfortable device: 61px hex sides, 39px corners, 30px numbers, fixed bars at only 18%, and the lobby Start visible without scrolling.
- **Scroll.** The page is still 1086px tall (62px of scroll).
- **Resource bar.** It sits flush against the bottom of End Turn.
- **Turn ring.** The ring is clipped even though the strip has spare width (`playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/ipad-mini/018-turn-main-mine.png`).
- **Install hint.** A real iPad reports itself as a Mac, so the hint never appears there (`PWAInstallHint.jsx:4`); the Playwright profile did match.
- **Priority:** U09 step 1, U56, U30.

---

## 6. Performance and PWA

From `perf.json`:

| device | throttled | FCP | LCP | CLS | long tasks | DOMContentLoaded | load | interactive | requests | transfer | service worker | offline shell |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Pixel 7 (Chromium) | yes (Lighthouse-like mobile) | 732ms | 732ms | 0.001 | 0 (0ms) | 682ms | 971ms | 1017ms | 5 | 82KB (JS 48, CSS 9, fonts 25, images 0) | active | renders |
| iPhone 14 (WebKit) | no | 63ms | not reported | 0 | 0 | 50ms | 65ms | 85ms | 7 | 84KB (JS 49, CSS 9, fonts 25) | active | fails (harness limitation) |

FCP is when the first content paints; LCP is when the largest element paints; CLS measures layout jumps, where 0 means nothing shifted.

- **First load is fast and small.** A new guest can tap Join about one second after the page arrives on a throttled phone, with no long main-thread tasks and essentially no layout shift. Only the 25KB latin font file is fetched at runtime.
- **Manifest.** `ClubCatan`, standalone display, `start_url: '/'`, theme `#154212`, background `#fafaf3`, `portrait-primary`, icons 64, 192 and 512 plus a 512 maskable. It is installable.
- **Offline.** On Chromium the service worker renders the app shell offline. Trying to create a game offline shows "EXPEDITION R9KXYV Reconnecting… Cancel" for a room that never existed (U22).
- **Precache.** The local build's `client/dist/sw.js` precaches 27 entries for 20 unique files. That includes 32.4KB of font subsets the app never uses, two source SVGs and an unreferenced `catan.svg`. There is no `_headers` file for immutable caching (U66). The home-screen icons are padded twice (U61).

**Caveats.**
1. These numbers come from local `wrangler dev` on `127.0.0.1`. They include no real network latency, TLS handshake, CDN or Durable Object cold start (the server instance waking up), so production on 4G will be slower. The join round-trip itself was not measured (U42).
2. The iPhone 14 run was not throttled; its 63ms first paint only shows how fast a local machine is.
3. The "offline shell fails" result on the iPhone 14 is a Playwright WebKit service-worker limitation, not an app bug: Chromium passes the same check. To be sure, install the app on a real iPhone, switch on airplane mode and reopen it.

---

## 7. What already works well

- **The board.** The painted terrain tiles make each resource recognisable by its picture, not just its colour. The number discs are the most legible thing on screen: 17-19px on phones, with probability dots and red 6 and 8 (`summary.md`; `playtest/ui/reports/run-2026-11-30T07-54-39/screenshots/iphone-se/017-turn-roll-mine.png`).
- **Forgiving placement.** You tap, see a ghost piece, then Confirm or Reset. Setup Confirm stays disabled until the settlement and road touch (`client/src/pages/Board.jsx:560-562`), and the prompt ends with "Ready — tap Confirm to place both".
- **Fast, light first load.** 732ms first paint, about 1 second to interactive, 0 long tasks and 82KB on a throttled Pixel 7.
- **The server keeps games safe.** A manual reload restored the full board and hand on all six devices (`summary.md`, after-manual-reload covered on all six).
- **Invite links.** A link opens straight into Join with the code filled in (`client/src/pages/Landing.jsx:17`). A late arrival to a started game that isn't full gets a clear spectate offer (`App.jsx:190`).
- **Decision screens give reasons.** Bank tiles show what you have and your ratio. The discard dialog counts "Picked 0 / 5" and enables Confirm only at the exact number (`…/iphone-se/059-discard-dialog.png`). The incoming-offer dialog disables Accept and says why.
- **A useful scoreboard.** The Status panel shows VP against the 10-point target, pieces used out of supply, knights and hand size (`…/iphone-se/022-panel-status.png`).
- **Specific steal messages.** "Cora stole 1 Hay from you" names both the player and the resource (`…/pixel-7/025-robber-mine.png`). They only need a better position.
- **Comfortable bottom nav.** Tabs are at least 56px tall, sit in the thumb zone and clear the iPhone home indicator (`client/src/components/ui/BottomNav.jsx:19-35`).
- **The building blocks for many fixes already exist.**
  - HexBoard has a `highlights` prop (`HexBoard.jsx:46`).
  - The engine exports `canPlaceSettlement` and `canPlaceRoad`.
  - The viewport tag doesn't block zoom (`client/index.html:5`).
  - Chat is validated on the server.
  - The wake lock re-acquires when the page becomes visible.

---

## 8. First-time player walkthrough

Distilled from the think-aloud narration of a friend who has played Catan before but never this app.

1. On the home screen, "Plan an Expedition / Join One" and "The Tactile Naturalist Edition" meant nothing. They guessed Join, and the install card covered Start Planning.
2. From the WhatsApp link, the code was already filled in, so they only typed a name. Easy.
3. In the lobby, the big code and Copy Link were clear. They were told "Faction: RED" and "Ready" without pressing anything, and couldn't find Start without scrolling.
4. Arriving late with the code typed in, they were sent back to the home screen with no message.
5. In setup they were dark green, not red, and their own chip was cut to "YO". "Tap a vertex and an edge" made them guess "corner", and nothing was highlighted.
6. The ghost house was so faint they weren't sure the tap registered, and Confirm was half under the resource bar.
7. On their own turn, "Last roll: 6" before rolling read as if they had already rolled, and Roll was behind the resource bar.
8. After rolling, Brick went from 3 to 5 silently, and only End Turn was offered: "I have brick and wood; how do I build a road?"
9. With the robber they couldn't find the robber, no hexes were marked, and tapping the number circle twice did nothing: "Is it broken?" They also asked "Why would I steal nothing?"
10. They had to discard, but the dialog said "You rolled into a 7" while Cora had rolled, and never explained the 7-card rule. The counter helped.
11. After a network drop nothing looked different, End Turn did nothing, and only a reload fixed it.
12. At game over, "Cora won" sat next to a red disc (Dax's colour all game), and the only option was "Back to landing": "How do we play again?" Later, a new invite link dropped them into last week's game without asking.

---

## 9. Rejected proposals

- **U60, code-split Board and Lobby out of the single 48KB chunk.** Rejected. The run shows 0 long tasks, so there is almost no parse time to save. Splitting would add a second, dependent download on the already fragile reconnect path. With the auto-updating service worker, a deploy during a lobby could also make the Board chunk fail to load just as the host starts.
