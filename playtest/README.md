# Playtest harness

Autonomous bot fleet that plays full ClubCatan games over the real WebSocket
protocol and reports bugs, rule violations, and protocol anomalies.

## How it works

- Each bot is a real WebSocket client (`lib/client.js`) speaking the same
  JSON-envelope protocol as the PWA (`{ type, ackId, payload }` → `_ack`).
- Bots import `shared/gameLogic.js` and run the engine's own `canPlace*`
  checks against their per-player view to enumerate legal moves
  (`lib/brain.js`). If the server rejects a move the engine called legal,
  that's recorded as a client/server **desync** finding.
- Four strategies: `builder` (greedy VP), `aggro` (dev cards + knights),
  `trader` (ports + player trades), `random` (uniform legal chaos).
- After every successful mutation an invariant checker (`lib/invariants.js`)
  validates piece conservation (5/4/15), VP accounting, achievement flags,
  hand privacy/masking, phase machine sanity, and physical-duplicate
  buildings on equivalent vertex/edge keys.
- Independent **rule oracles** (`lib/oracle.js`) re-derive facts from the
  raw board per official rules instead of trusting engine caches: longest
  road as a true trail (forks don't add up, opponent buildings break it),
  who should hold Longest Road, and whether a new road connects only
  through an opponent's building. Runner checks also flag any win that
  happens outside the winner's own turn.
- Random **probes** — well-formed but illegal messages (out-of-turn rolls,
  wrong-ratio bank trades, robber to the same hex, …) — are fired mid-game
  and must be rejected; an accepted probe is a critical finding. Each probe
  carries the error it expects, so a probe stopped by an earlier guard is
  counted as a misfire instead of a pass.
- A spectator socket joins every game to exercise the spectator path and
  verify the fully-masked view.
- Stall detection aborts and snapshots any game where the public state stops
  progressing (deadlock = critical finding).

## Running

```bash
npm run dev            # terminal 1 — server on :8787
node playtest/run.mjs  # terminal 2 — full matrix (8 cases, 2–6 players)

node playtest/run.mjs --quick                      # 2 fast cases
node playtest/run.mjs --only 6p-extended-sbp-on    # one case
node playtest/run.mjs --repeat 3                   # whole matrix ×3
node playtest/run.mjs --probe-rate 0.15            # heavier fuzzing
SERVER=wss://host node playtest/run.mjs            # remote target
```

Needs Node ≥ 22 (native WebSocket). Exit code 2 if any critical finding.

## Blind spots

Bots speak the protocol directly, so client-only dead ends (missing
buttons, reconnect handling in the PWA) are invisible here. The
[`ui/`](ui/README.md) subfolder covers them: it plays a seat through the
real PWA in mobile WebKit/Chromium, audits every screen, and feeds the
screenshots to agent UX reviewers.

## Output

Each run writes `playtest/reports/run-<stamp>/`:

- `summary.md` — results table, dice fairness, findings list
- `findings.json` — structured anomalies with state snapshots
- `games.jsonl` — per-game stats (turns, trades, dev cards, rejections)
- `transcripts/*.jsonl` — every action of every game, with ack results

Reports are git-ignored except curated writeups.
