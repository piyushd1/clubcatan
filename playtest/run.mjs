/**
 * ClubCatan autonomous playtest runner.
 *
 *   node playtest/run.mjs [--quick] [--repeat N] [--probe-rate 0.04]
 *
 * Targets a running local server (npm run dev → :8787) or SERVER env, e.g.
 *   SERVER=ws://127.0.0.1:8787 node playtest/run.mjs
 *
 * Spawns bot fleets with different strategies, plays full games across the
 * supported configurations (2–6 players, standard/extended board, special
 * build on/off), checks engine invariants after every mutation, fires
 * well-formed-but-illegal probes, and writes:
 *
 *   playtest/reports/run-<stamp>/summary.md        human-readable run summary
 *   playtest/reports/run-<stamp>/findings.json     every anomaly, deduped
 *   playtest/reports/run-<stamp>/games.jsonl       per-game stats
 *   playtest/reports/run-<stamp>/transcripts/*.jsonl  full action logs
 *
 * Needs Node >= 22.
 */

import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGame } from './lib/runner.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SERVER = process.env.SERVER || 'ws://127.0.0.1:8787';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const REPEAT = parseInt(opt('repeat', '1'), 10);
const PROBE_RATE = parseFloat(opt('probe-rate', '0.04'));

const roomCode = () =>
  'PT' + Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');

const P = (name, strategy, seed) => ({ name, strategy, seed });

const MATRIX = [
  {
    label: '2p-standard-duel',
    isExtended: false,
    players: [P('Ada', 'builder', 101), P('Bob', 'random', 102)],
  },
  {
    label: '3p-standard-mixed',
    isExtended: false,
    players: [P('Ada', 'builder', 201), P('Bea', 'trader', 202), P('Cal', 'random', 203)],
  },
  {
    label: '4p-standard-all-styles',
    isExtended: false,
    players: [P('Ada', 'builder', 301), P('Bea', 'aggro', 302), P('Cal', 'trader', 303), P('Dee', 'random', 304)],
  },
  {
    label: '4p-standard-chaos',
    isExtended: false,
    probeRate: Math.max(PROBE_RATE, 0.12),
    players: [P('Ran1', 'random', 401), P('Ran2', 'random', 402), P('Ran3', 'random', 403), P('Ran4', 'random', 404)],
  },
  {
    label: '4p-standard-competitive',
    isExtended: false,
    players: [P('Ada', 'builder', 501), P('Bea', 'builder', 502), P('Cal', 'builder', 503), P('Dee', 'builder', 504)],
  },
  {
    // Every Phase 2.5 house rule at once.
    label: '4p-house-rules',
    isExtended: false,
    settings: { dice: 'balanced', friendlyRobber: true, hideBank: true, victoryPoints: 12, discardLimit: 9, robberFreeRounds: 2 },
    players: [P('Ada', 'builder', 551), P('Bea', 'aggro', 552), P('Cal', 'trader', 553), P('Dee', 'random', 554)],
  },
  {
    label: '5p-extended-sbp-on',
    isExtended: true,
    enableSpecialBuild: true,
    gameDeadlineMs: 360_000,
    players: [P('Ada', 'builder', 601), P('Bea', 'aggro', 602), P('Cal', 'trader', 603), P('Dee', 'random', 604), P('Eve', 'builder', 605)],
  },
  {
    label: '6p-extended-sbp-on',
    isExtended: true,
    enableSpecialBuild: true,
    gameDeadlineMs: 420_000,
    players: [P('Ada', 'builder', 701), P('Bea', 'aggro', 702), P('Cal', 'trader', 703), P('Dee', 'random', 704), P('Eve', 'builder', 705), P('Fay', 'trader', 706)],
  },
  {
    label: '6p-extended-sbp-off',
    isExtended: true,
    enableSpecialBuild: false,
    gameDeadlineMs: 420_000,
    players: [P('Ada', 'builder', 801), P('Bea', 'builder', 802), P('Cal', 'aggro', 803), P('Dee', 'trader', 804), P('Eve', 'random', 805), P('Fay', 'builder', 806)],
  },
];

const QUICK = ['2p-standard-duel', '4p-standard-all-styles', '4p-house-rules'];
const only = opt('only', null); // comma-separated labels: run just those cases
const selected = only
  ? MATRIX.filter((m) => only.split(',').includes(m.label))
  : flag('quick')
    ? MATRIX.filter((m) => QUICK.includes(m.label))
    : MATRIX;
if (selected.length === 0) {
  console.error(`No matching cases. Available: ${MATRIX.map((m) => m.label).join(', ')}`);
  process.exit(1);
}

// ---------- preflight ----------
const httpBase = SERVER.replace(/^ws/, 'http');
try {
  await fetch(httpBase, { signal: AbortSignal.timeout(3000) });
} catch {
  console.error(`Cannot reach ${httpBase}. Start the server first:\n  npm run dev\nor set SERVER=ws://host:port`);
  process.exit(1);
}

const stamp =
  new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) +
  '-' +
  Math.random().toString(36).slice(2, 6); // unique even for concurrent runs
const outDir = join(ROOT, 'reports', `run-${stamp}`);
mkdirSync(join(outDir, 'transcripts'), { recursive: true });

console.log(`ClubCatan playtest → ${SERVER}`);
console.log(`output → ${outDir}\n`);

const allFindings = [];
const allStats = [];

for (let rep = 0; rep < REPEAT; rep++) {
  for (const game of selected) {
    const room = roomCode();
    const label = `${game.label}${REPEAT > 1 ? ` #${rep + 1}` : ''}`;
    console.log(`▶ ${label} (room ${room})`);
    const { stats, findings, transcript } = await runGame({
      serverBase: SERVER,
      room,
      probeRate: PROBE_RATE,
      ...game,
      players: game.players.map((p) => ({ ...p, seed: p.seed + rep * 10_000 })),
      log: (m) => console.log(m),
    });
    stats.label = label;
    allStats.push(stats);
    allFindings.push(...findings.map((f) => ({ ...f, game: label })));
    appendFileSync(join(outDir, 'games.jsonl'), JSON.stringify(stats) + '\n');
    writeFileSync(
      join(outDir, 'transcripts', `${label.replace(/[^a-z0-9#-]/gi, '_')}-${room}.jsonl`),
      transcript.map((t) => JSON.stringify(t)).join('\n')
    );
    const outcome = stats.winner
      ? `winner=${stats.winner} in ${stats.turns} turns`
      : `ABORTED (${stats.aborted})`;
    console.log(
      `  ${outcome} | actions=${stats.actions} rejections=${stats.rejections} probes=${stats.probes} findings=${findings.length} | ${(stats.durationMs / 1000).toFixed(1)}s\n`
    );
  }
}

writeFileSync(join(outDir, 'findings.json'), JSON.stringify(allFindings, null, 2));

// ---------- summary ----------
const sev = (s) => allFindings.filter((f) => f.severity === s).length;
const dice = {};
for (const s of allStats) for (const [k, v] of Object.entries(s.diceHistogram)) dice[k] = (dice[k] || 0) + v;
const totalRolls = Object.values(dice).reduce((a, b) => a + b, 0);

const summary = `# Playtest run ${stamp}

Server: ${SERVER}
Games: ${allStats.length} (${allStats.filter((s) => s.winner).length} finished, ${allStats.filter((s) => s.aborted).length} aborted)
Findings: ${allFindings.length} (critical: ${sev('critical')}, high: ${sev('high')}, medium: ${sev('medium')})

## Games

| game | winner | turns | rounds | actions | rejections | probes (misfired) | dev cards | SBP actions | duration |
|---|---|---|---|---|---|---|---|---|---|
${allStats
  .map(
    (s) =>
      `| ${s.label} | ${s.winner ? `${s.winner} (${s.winnerStrategy})` : `⚠ ${s.aborted}`} | ${s.turns} | ${s.rounds} | ${s.actions} | ${s.rejections} | ${s.probes} (${s.probeMisfires}) | ${s.devCardsBought} | ${s.sbpActions} | ${(s.durationMs / 1000).toFixed(0)}s |`
  )
  .join('\n')}

Wins by strategy: ${Object.entries(
  allStats.reduce((acc, s) => {
    if (s.winnerStrategy) acc[s.winnerStrategy] = (acc[s.winnerStrategy] || 0) + 1;
    return acc;
  }, {})
)
  .map(([k, v]) => `${k} ${v}`)
  .join(', ') || 'none'}

Finding occurrences (all games, including repeats beyond the 3 kept per game):
${(() => {
  const occ = {};
  for (const s of allStats) for (const [k, v] of Object.entries(s.findingOccurrences || {})) occ[k] = (occ[k] || 0) + v;
  const rows = Object.entries(occ).sort((a, b) => b[1] - a[1]);
  return rows.length ? rows.map(([k, v]) => `- ${k}: ${v}`).join('\n') : '- none';
})()}

## Dice distribution (${totalRolls} rolls)

${[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `- ${n}: ${dice[n] || 0} (${totalRolls ? (((dice[n] || 0) / totalRolls) * 100).toFixed(1) : 0}% vs expected ${((Math.min(n - 1, 13 - n) / 36) * 100).toFixed(1)}%)`).join('\n')}

## Findings

${allFindings.length === 0 ? '_None — all invariants held and every illegal probe was rejected._' : allFindings.map((f) => `- **[${f.severity}] ${f.type}** (${f.game}): ${f.detail}`).join('\n')}
`;
writeFileSync(join(outDir, 'summary.md'), summary);

console.log(`\nDone. ${allStats.length} games, ${allFindings.length} findings → ${join(outDir, 'summary.md')}`);
process.exit(allFindings.some((f) => f.severity === 'critical') ? 2 : 0);
