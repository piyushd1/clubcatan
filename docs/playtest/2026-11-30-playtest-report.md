# Playtest report — 2026-11-30

Ten agents played and reviewed ClubCatan in parallel: eight bot-driven live games covering every supported configuration, one official-rules audit, and one walkthrough of the phone client. They raised 99 raw findings, which merged into **41 distinct issues**. Each was handed to one or two independent reviewers who tried to disprove it with their own repro. **All 41 survived**, a few with adjusted severity. I re-checked the critical ones against the code by hand.

The headline: **the server's rules engine is solid at what it enforces, but four bugs can wreck a real game night**, and three of them live in the client, where the bots can't see them.

- Across roughly 30 live games and thousands more simulated ones, every one of 1,000+ illegal moves was rejected. No turn-order, phase, resource or piece-count invariant ever broke. Dice are fair in every configuration.
- **5–6 player games with Special Building on freeze after the first End Turn.** The phone UI has no Special Building controls at all (F02).
- **A phone that sleeps or switches apps comes back logged out of its seat.** The board freezes and every tap fails with "Not in a game" until a full reload (F03).
- **Leaving, even by accident, orphans the seat forever** and the game stalls on that player's turn (F04). A transient reconnect timeout does the same (F11).
- **Anyone with the room code can take over another player's seat.** Every player's ID is broadcast to all clients, and that ID is the only reconnect credential (F01).

The engine also has a cluster of Longest Road and win-timing bugs that change winners in real games (F05–F07, F09).

Full evidence, repro paths and reviewer reasoning: [`2026-11-30-findings.json`](2026-11-30-findings.json). Per-agent learnings and every suggested improvement: [`2026-11-30-agent-notes.json`](2026-11-30-agent-notes.json). Harness docs: [`playtest/README.md`](../../playtest/README.md).

> **Status:** F01 (seat takeover) was fixed with per-seat reconnect secrets in Phase 1 (PR #156, deployed 2026-12-02) before this report was published.

---

## How the playtest ran

| Agent | What it did |
|---|---|
| 8 × case players | Each ran `node playtest/run.mjs --only <case> --repeat 2–4` against local `wrangler dev`, read the transcripts, wrote engine repros under `/tmp`, and ran in-process simulations (up to 400 games) for statistics |
| Rules auditor | Read all of `shared/gameLogic.js` against the official base and 5–6 extension rules and wrote a repro for every claim |
| Client UX reviewer | Walked a full phone session through `client/src`: create, join, setup, every turn action, Special Building, win, spectate, reconnect |
| Dedup + 52 verifiers | Merged the overlapping reports, then tried to refute each finding: two reviewers with different lenses for critical/high, one for medium/low |

Cases: 2p, 3p and 4p on the standard board; 4p random play with a 15% illegal-move rate; 4 greedy builders; 5p and 6p on the extended board with Special Building on; 6p with Special Building off.

---

## Fix first (critical and high)

| ID | Severity | Problem | Where | Fix |
|---|---|---|---|---|
| F02 | critical | No Special Building UI. With 5–6 players and the option on, `endTurn` enters `turnPhase:'specialBuild'` and only `endSpecialBuild` moves it on, but nothing in `client/src` sends it. The stuck state is persisted, so the room is dead until the 7-day TTL | `client/src/pages/Board.jsx`; `shared/gameLogic.js:2053`; `CreateExpeditionForm.jsx:45-54` | Quick fix: hide the toggle and force `enableSpecialBuild:false` (also fixes F29). Real fix: a "Build / Pass" panel for the slot player, plus an auto-pass timeout |
| F03 | critical | Phone wake or app switch: partysocket reconnects the same client and fires `open` again, but the reconnect effect dedupes on `roomCode:playerId`, which hasn't changed, so `reconnect` is never re-sent. The new socket is unbound | `client/src/App.jsx:106-113` (key only reset in `handleLeave`, :238) | Reset `reconnectKeyRef` whenever `status !== 'open'`, or re-bind on every `open` |
| F04 | critical | The back arrow and "Leave expedition" wipe the session with no confirmation. The server has no leave, skip or kick, so the ghost seat stalls setup or turns forever. Rejoining in the lobby creates a duplicate seat | `Board.jsx:323,727-737`; `Lobby.jsx:34-41`; `App.jsx:235-242` | Confirm dialog. Server-side `leaveGame` (lobby: remove the seat; in game: mark it absent and auto-skip). Host "skip player" control |
| F01 | high | Seat takeover: `getPlayerView` spreads `...p`, so every player's UUID reaches every client and spectator. `reconnect` accepts any known UUID and unbinds the real owner | `shared/gameLogic.js:2480-2493`; `party/server.js:313-328` | Issue a per-seat secret on create/join, require it on `reconnect`, and stop using the secret as the public ID. The 2026-11-26 audit (M8) assumed UUIDs stay private; they don't |
| F05 | high | Longest Road over-counts forks: the DFS expands from both endpoints of every edge, so a Y of 3 roads counts as 3 (I confirmed this independently: engine 3, official 2). It changed winners in simulations | `shared/gameLogic.js:2203-2257` | Trail search that continues from the arrival vertex only; replace the `>=` assertions in `tests/test-longest-road-rigorous.js` with exact values (F28) |
| F06 | high | A settlement that cuts an opponent's road never triggers a recount, so the holder keeps the card and its 2 VP and can win on them | `placeSettlement` (1309-1355) never calls `updateLongestRoad` (only caller: 1567) | Recount after non-setup settlements and broadcast `achievementChanged`. Ship together with F07 |
| F07 | high | `checkWinner` crowns any seat at 10+ VP. Players win during someone else's Special Building slot or when a recount hands them Longest Road. The harness caught a live case: *"Bea won during Ada's turn (special build), triggered by Bea's placeRoad"* | `shared/gameLogic.js:2432-2449` | Only the player whose turn it is can win. Check again at the start of each player's turn |
| F08 | high | A failed trade accept ("Offer no longer valid") sets `game.tradeOffer = null` inside a failed call. The server only persists and broadcasts on success, so clients sit on a dead, undismissable offer modal, and hibernation reloads the stale offer | `shared/gameLogic.js:1949-1956`; `party/server.js:548-562` | Engine calls must not mutate on failure; or return `{success:false, mutated:true}` and have the server persist and broadcast |
| F09 | high | Roads can be built through an opponent's settlement or city. Connectivity checks own roads at a vertex without checking for an opponent building there. This happens in about 45% of simulated games | `shared/gameLogic.js:1459-1492` | A vertex carrying an opponent building can't be used to connect |
| F11 | high | Any reconnect error, including the 8-second timeout on a cold Durable Object, wipes the session: "Your expedition ended while you were away", and the seat is lost | `client/src/App.jsx:115-133` | Clear the session only on `Game not found` / `Player not found in game`; retry otherwise |
| F10 | medium | Dev cards bought during someone else's Special Building slot stay locked through the buyer's whole next turn. At 5–6 players about 63% of dev cards are bought in Special Building | `shared/gameLogic.js:1652, 2040-2043` | Tag each card with the turn it was bought, or unlock everyone's new cards at every turn end |

## Rules fidelity (medium)

| ID | Deviation from official rules | Where |
|---|---|---|
| F12 | Unlimited bank: no 19-per-resource supply (24 for 5–6p) and no shortage rule in production, Year of Plenty or bank trades | `gameLogic.js:849-898, 1088-1124, 1754-1780, 1835-1879` |
| F13 | No red-number rule: 6 and 8 tokens touch on about 86% of standard and 96.5% of extended boards | `gameLogic.js:796-820, 985-1008` |
| F14 | The server accepts one-sided gifts and begs, and like-for-like trades (the client only blocks one-sided ones) | `gameLogic.js:1899-1905` |
| F15 | Stealing is optional even when an adjacent opponent has cards ("Steal nothing") | `gameLogic.js:1213-1225` |
| F16 | The first player to accept takes the trade. The proposer can't see responses or choose a partner | `gameLogic.js:1946-1977` |
| F18 | The 34-card extended deck has 23 knights and 2/2/2 progress cards; official is 20 knights and 3/3/3 | `gameLogic.js:792-794` |
| F19 | Special Building needs an explicit pass from every other player every turn, with no auto-skip for idle or disconnected seats | `gameLogic.js:2053-2109` |
| F17 (medium → low) | 2-player games run on unchanged rules (about 1.7× as many own turns to win), and the 5–6 board is allowed with 2–4 players | `gameLogic.js:938-945, 789` |
| F20 (medium → low) | Year of Plenty picks can be held across the roll and a 7, used during discard or robber phases, and are silently lost at End Turn | `gameLogic.js:1729-1780, 2048` |
| F30 (low) | Extended harbors are 6 generic + 1 wool; official is 5 generic + 2 wool | `gameLogic.js:252-268` |
| F33 (low) | An open offer can still be accepted after the proposer has moved into the robber phase | `gameLogic.js:1927-1946` |

## Phone UX (medium)

| ID | Problem | Where |
|---|---|---|
| F21 | A new invite link is ignored while an old session sits in localStorage | `App.jsx:53,107-133` |
| F22 | Board tap targets are about half the 44 px the design claims, pinch-zoom is disabled, and legal spots are never highlighted | `HexBoard.jsx:75-81,183-239` |
| F23 | In robber mode, tapping a hex on its number token does nothing | `HexBoard.jsx:114-117,243-311` |
| F24 | On small phones the Roll / End Turn / Confirm button starts hidden under the fixed nav and HUD | `Board.jsx:317-378,566-603` |
| F25 | The UI blocks playing a Knight before rolling, which both the rules and the engine allow | `Board.jsx:1216,1241,1279-1304` |
| F26 | Most events give no feedback: monopoly and knight losses, trade results, your turn, resources received, spectators | `gameStore.js:74-119` |
| F27 | Nothing shows that another player, or your own socket, is offline | `server.js:86-96`; `Lobby.jsx`; `Board.jsx:642,661` |

## Low / polish

F28 the Longest Road tests encode the over-count · F29 server defaults `enableSpecialBuild:true`, the UI defaults false · F31 `turnEnded` after Special Building names the wrong player · F32 "You do not have this card" for a card bought this turn · F34 message types named after `Object.prototype` members get no ack, and `__proto__` throws inside `onMessage` · F35 inconsistent out-of-turn error wording · F36 (harness) some probes were stopped by an earlier guard — **fixed** · F37 no "free roads remaining" indicator after Road Building · F38 the discard dialog can be submitted twice, and its title is wrong for non-rollers · F39 game-over standings coloured by rank, not seat · F40 tapping the board during the roll phase leaves a ghost build that hides Roll · F41 chat and board shuffle have server support but no UI, your own hidden VP isn't shown, and the player strip overflows at 5–6 players.

---

## Learnings: how the game actually plays

These come from live games plus in-process simulations (well over 1,500 games in total). The bots are greedy heuristics, not humans, so read balance numbers as directional.

**Engine robustness**
- 1,000+ illegal probes (out-of-turn, wrong phase, wrong ratio, malformed payloads, `__proto__` keys, off-board keys) were all rejected with specific messages. Zero desyncs: the server never rejected a move the engine called legal.
- Concurrency is safe: three simultaneous `endTurn` calls give `ok | Not your turn | Not your turn`, because the Durable Object serializes messages.
- Dice are fair everywhere (chi-square below the 5% cutoff in every case; 7s at 16.5–16.8% over large samples; `crypto.getRandomValues`). Individual games still swing widely, with 7s ranging from 9% to 25% per game.
- Setup snake order, second-settlement resources, discard floor(n/2), the pre-roll knight returning to the roll phase, and Special Building seat order (correct in all 169 windows checked) all match the rules.

**Pacing**
- 4p standard: about 21 rounds (85 turns) with mixed bots; about 24 rounds with four builders. 6p extended: about 14–15 rounds, roughly 2 hours of human play by one agent's estimate (60 s per turn, 5 s per pass).
- 2p needs about 38 own turns to win vs about 22 in 4p (each player only collects on half the rolls).
- Special Building **does not shorten** 6p games (15.0 vs 14.9 rounds over 150 games each) but **doubles the prompts** (926 vs 465 per game); only 8.3% of Special Building windows are used. Without it, 7s hurt 51% more (6.7 vs 4.4 cards lost per 7).

**How games are won** (4 builders, 400 games): city 42%, settlement 31%, Longest Road claim 12.5%, VP card 9.5%, Largest Army claim 5%. Longest Road is held at game end in 99% of games and winners hold it 56% of the time, which makes the F05/F06 bugs matter. Margin is 1 VP in 24% of games. **No seat advantage** (wins by seat 101/99/97/103).

**Robber and trades by player count**
- 2p: every well-chosen robber move hits the only opponent (8–9 cards stolen per player per game vs about 5 in 4p). Trade acceptance is 20–22% vs 52–56% in 4p, and Monopoly hauls about 1 card vs about 4.
- Knights played before the roll ended 2 of 3 live competitive games, by claiming Largest Army with the robber still unmoved; the client handles this.

**Board**: the extended board's terrain, tokens and robber start are correct; only the dev deck (F18) and harbors (F30) are off. Settlement spots don't really run out (about 19 open legal corners remain at game end).

---

## Improvements, in priority order

**Before the next game night**
1. Hide the Special Building toggle (or build its UI) and default it to off on the server (F02, F29).
2. Re-bind on every socket `open` and stop clearing the session on transient errors (F03, F11).
3. Confirm before leaving; add server-side leave and host "skip player" (F04, F19).
4. Per-seat reconnect secret, with player IDs no longer usable as credentials (F01).

**Rules engine** (one PR, with exact-value tests)
5. Trail-based Longest Road, a recount on settlement placement, wins only on your own turn (F05, F06, F07, F28).
6. Block roads through opponent buildings (F09).
7. No state mutation in failed engine calls (F08).
8. Unlock Special Building dev-card purchases on the buyer's next turn (F10).

**Rules fidelity** (house-rule toggles are fine; just make them deliberate): finite bank (F12), red-number rule (F13), trade rules (F14), mandatory steal (F15), proposer picks a partner (F16), official extended deck and harbors (F18, F30), Year of Plenty as a single action (F20).

**Phone UX**: legal-spot highlights and bigger hit targets (F22), robber taps on number tokens (F23), always-visible primary action (F24), pre-roll knight (F25), event toasts and presence (F26, F27), invite link overrides a stale session (F21).

**Testing**: the client has 22 unit tests, all of them pure helpers. F02, F03, F04 and F11 can only be caught by driving the real PWA. A Playwright test that plays one 5p game and toggles network offline/online would have caught all four.

---

## Playtest harness status

Fixed after this run, based on the agents' notes:
- **Independent Longest Road check** (`playtest/lib/oracle.js`): a trail search per official rules, checked against known shapes (path, ring, Y fork, cut path). It now flags F05/F06 live: 201 mismatches across 16 games.
- **Win-on-own-turn check**: caught F07 live in a 5p Special Building game.
- **Road-through-opponent-building check**: caught F09 live 11 times.
- Probes are retargeted (host-only probes come from the host; phase-specific probes fire in their phase; new Special Building probes) and tagged with the error they expect. The misfire rate went from 22% to under 1%.
- The builder bot no longer treats "can't afford a settlement" as "nowhere to settle" (it used to spam random roads).
- Stats now count Special Building purchases, include the winning turn, and report rounds, wins by strategy and finding totals. Transcripts record dice totals, cards drawn and steals.

Known blind spots:
- **Client-only dead ends** (F02, F03, F04, F11): the bots speak the protocol directly. These need browser-driven tests.
- **Side effects of failed actions** (F08): bots settle every trade offer immediately, and nothing compares state after a rejection.
- **Bot realism**: setup ignores ports, the random bot never trades, and bots rarely cut roads on purpose. Balance numbers lean toward the trader bot, because bots accept 1:1 trades they don't need 30% of the time.

Baseline with the upgraded harness (`node playtest/run.mjs --repeat 2`): 16/16 games finished, 0 desyncs, 0 accepted illegal probes. Findings reflect only the known engine bugs above.
