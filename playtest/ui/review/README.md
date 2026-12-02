# Agent UI/UX review

The automated run (`node run.mjs`) measures what a script can measure: tap target sizes, occlusion, overflow, contrast, dead ends, load time. It can't judge whether a screen is *clear*, whether the game feels good to play one-handed, or what a first-time player will misread. That's this folder's job.

Each file in `lenses/` is a brief for one reviewer agent. The reviewer looks at every screenshot from a run (agents can read PNGs), the audit numbers in `states.json`, the automated findings, and the client code. It returns concrete, evidence-backed improvements.

## Running a review with Claude Code

1. Produce a run: `npm run dev` at the repo root, then `cd playtest/ui && node run.mjs`.
2. Ask Claude Code, for example:

   > Run the UI review in playtest/ui/review against the latest run in playtest/ui/reports. One agent per lens, verify each proposal against the screenshots and code, and write the report to docs/playtest/.

   With ultracode or "use a workflow", Claude fans out one agent per lens, merges duplicate proposals, has a skeptic check each one against the screenshot and the code, and writes a prioritised report.

## Output contract for every lens

Each proposal must include:
- **title**: the change, phrased as an action
- **problem**: what a player experiences today
- **evidence**: screenshot paths (`screenshots/<device>/<file>.png`), audit numbers from `states.json`, and/or `client/src/...:line`
- **devices**: where it shows up
- **impact**: blocker / major / minor / polish
- **effort**: S (hours) / M (a day or two) / L (a week+)
- **recommendation**: specific enough to implement: sizes, copy, component, behaviour

No generic advice ("improve contrast"). Name the element, the number, the fix.

## Lenses

| file | question it answers |
|---|---|
| `01-thumb-ergonomics.md` | Can you play the whole game one-handed on a small phone? |
| `02-readability-hierarchy.md` | Can you read the state of the game at a glance? |
| `03-game-state-feedback.md` | Do you always know whose turn it is, what just happened, and what to do next? |
| `04-flows-onboarding.md` | Can a first-time friend get from a shared link to playing without help? |
| `05-resilience-connectivity.md` | What happens when the phone sleeps, the network drops, or someone leaves? |
| `06-accessibility.md` | Can players with low vision, colour-blindness, or a screen reader play? |
| `07-layout-devices.md` | Does the layout hold up from a 360 px Android to landscape to a tablet? |
| `08-performance-pwa.md` | Is the first load fast on a mid-range phone on cellular, and does it install like an app? |
| `09-delight-polish.md` | What would make this feel like a great game rather than a working one? |
