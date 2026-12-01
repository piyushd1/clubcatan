/**
 * Failure purity (F08): an engine call that returns { success: false } must
 * leave the game exactly as it was. The server only saves and broadcasts on
 * success, so any mutation on a failure path silently desyncs every client
 * from the server's memory (and from storage after an eviction).
 *
 * Method: play many random games with a legal-move driver. Before each legal
 * move, fire a burst of probes — every mutator, from every seat, with valid,
 * random and garbage arguments — and assert that every rejected probe left
 * JSON.stringify(game) unchanged. Probes that happen to succeed are legal
 * moves; the game simply continues from there.
 *
 * Also pins the one known case by hand: accepting an offer the proposer can
 * no longer cover must not clear the offer inside a failed call; the result
 * carries `voided: true` so the server can clear, save and broadcast it.
 */
import * as G from '../shared/gameLogic.js';

const COLORS = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', cyan: '\x1b[36m', magenta: '\x1b[35m' };
let passed = 0;
let failed = 0;
const failures = new Map(); // dedupe by mutator + error
const log = (m, c = 'reset') => console.log(`${COLORS[c]}${m}${COLORS.reset}`);
function assert(cond, msg) {
  if (cond) { passed++; log(`  ✓ ${msg}`, 'green'); } else { failed++; log(`  ✗ ${msg}`, 'red'); }
}

// Deterministic PRNG so a failure is reproducible.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RES = G.RESOURCE_KEYS;
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

function randomResMap(r) {
  const m = {};
  const n = 1 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) m[pick(r, RES)] = Math.floor(r() * 4);
  return m;
}

/** Arguments for probes: mostly plausible, some garbage. */
function probeArgs(r, game, name) {
  const vKeys = Object.keys(game.vertices);
  const eKeys = Object.keys(game.edges);
  const hKeys = Object.keys(game.hexes);
  const ids = game.players.map((p) => p.id);
  const garbage = [undefined, null, '', 'gold', -1, 1.5, '__proto__', {}, [], 'v_99_99_9'];
  const g = () => pick(r, garbage);
  const maybe = (good) => (r() < 0.8 ? good : g());
  switch (name) {
    case 'placeSettlement': return [maybe(pick(r, vKeys))];
    case 'upgradeToCity': return [maybe(pick(r, vKeys))];
    case 'placeRoad': return [maybe(pick(r, eKeys))];
    case 'moveRobber': return [maybe(pick(r, hKeys)), r() < 0.5 ? maybe(pick(r, ids)) : undefined];
    case 'discardCards': return [r() < 0.8 ? randomResMap(r) : g()];
    case 'bankTrade': return [maybe(pick(r, RES)), maybe(Math.floor(r() * 5)), maybe(pick(r, RES))];
    case 'proposeTrade': return [r() < 0.8 ? randomResMap(r) : g(), r() < 0.8 ? randomResMap(r) : g()];
    case 'respondToTrade': return [r() < 0.5];
    case 'playDevCard': return [maybe(pick(r, Object.values(G.DEV_CARDS))), { resource: maybe(pick(r, RES)) }];
    case 'yearOfPlentyPick': return [maybe(pick(r, RES))];
    default: return [];
  }
}

const MUTATORS = [
  'rollDice', 'discardCards', 'moveRobber', 'placeSettlement', 'placeRoad', 'upgradeToCity',
  'buyDevCard', 'playDevCard', 'yearOfPlentyPick', 'bankTrade', 'proposeTrade', 'respondToTrade',
  'cancelTrade', 'endTurn', 'endSpecialBuild', 'startGame', 'shuffleBoard', 'removePlayer',
];

/** Fire probes; every rejection must leave the game untouched. */
function probeBurst(r, game, n) {
  const ids = [...game.players.map((p) => p.id), 'ghost'];
  for (let i = 0; i < n; i++) {
    const name = pick(r, MUTATORS);
    // A lobby removePlayer is a legal move that would empty the table under
    // the driver; probe it only once seats are dealt (where it must fail).
    if (name === 'removePlayer' && game.phase === 'waiting') continue;
    const who = pick(r, ids);
    const before = JSON.stringify(game);
    let res;
    try {
      if (name === 'startGame' || name === 'shuffleBoard') res = G[name](game);
      else res = G[name](game, who, ...probeArgs(r, game, name));
    } catch (err) {
      const key = `${name}: threw ${err.message}`;
      if (!failures.has(key)) failures.set(key, 0);
      failures.set(key, failures.get(key) + 1);
      continue;
    }
    if (res && res.success === false && JSON.stringify(game) !== before) {
      const key = `${name}: mutated on '${res.error}'`;
      failures.set(key, (failures.get(key) ?? 0) + 1);
      // Restore so the run can continue meaningfully.
      Object.assign(game, JSON.parse(before));
    }
  }
}

// ---------- a small legal-move driver ----------

function legalSetupMove(r, game) {
  const me = game.players[game.currentPlayerIndex];
  if (!game.setupTurn?.settlement) {
    const vs = Object.keys(game.vertices).filter((k) => G.canPlaceSettlement(game, me.id, k, true).valid);
    return G.placeSettlement(game, me.id, pick(r, vs));
  }
  const es = Object.keys(game.edges).filter((k) => G.canPlaceRoad(game, me.id, k).valid);
  return G.placeRoad(game, me.id, pick(r, es));
}

function legalPlayMove(r, game) {
  const me = game.players[game.currentPlayerIndex];
  if (game.turnPhase === 'roll') return G.rollDice(game, me.id);
  if (game.turnPhase === 'discard') {
    const d = game.discardingPlayers[0];
    const p = game.players[d.playerIndex];
    const hand = [];
    for (const [k, v] of Object.entries(p.resources)) for (let i = 0; i < v; i++) hand.push(k);
    const take = {};
    for (let i = 0; i < d.cardsToDiscard; i++) {
      const j = Math.floor(r() * hand.length);
      const k = hand.splice(j, 1)[0];
      take[k] = (take[k] ?? 0) + 1;
    }
    return G.discardCards(game, p.id, take);
  }
  if (game.turnPhase === 'robber') {
    const hex = pick(r, Object.keys(game.hexes).filter((h) => h !== game.robber));
    const victims = G.getPlayersOnHex(game, hex, game.currentPlayerIndex).filter((i) =>
      Object.values(game.players[i].resources).some((n) => n > 0));
    return G.moveRobber(game, me.id, hex, victims.length ? game.players[pick(r, victims)].id : undefined);
  }
  if (game.turnPhase === 'specialBuild') {
    return G.endSpecialBuild(game, game.players[game.specialBuildIndex].id);
  }
  // main: try a few builds, then end the turn
  if (game.tradeOffer) G.cancelTrade(game, game.players[game.tradeOffer.from].id);
  for (let k = 0; k < 3; k++) {
    const roll = r();
    if (roll < 0.25) {
      const es = Object.keys(game.edges).filter((e) => G.canPlaceRoad(game, me.id, e).valid);
      if (es.length) G.placeRoad(game, me.id, pick(r, es));
    } else if (roll < 0.45) {
      const vs = Object.keys(game.vertices).filter((v) => G.canPlaceSettlement(game, me.id, v).valid);
      if (vs.length) G.placeSettlement(game, me.id, pick(r, vs));
    } else if (roll < 0.55) {
      const mine = Object.entries(game.vertices).filter(([, v]) => v.building === 'settlement' && v.owner === game.currentPlayerIndex);
      if (mine.length) G.upgradeToCity(game, me.id, pick(r, mine)[0]);
    } else if (roll < 0.65) {
      G.buyDevCard(game, me.id);
    } else if (roll < 0.75) {
      // Open an offer so respond/cancel probes see one.
      G.proposeTrade(game, me.id, { [pick(r, RES)]: 1 }, { [pick(r, RES)]: 1 });
    }
    if (game.phase !== 'playing') return { success: true };
  }
  if (game.tradeOffer) G.cancelTrade(game, me.id);
  return G.endTurn(game, me.id);
}

function playOne(seed, { players = 4, extended = false, sbp = false } = {}) {
  const r = rng(seed);
  const game = G.createGame('PURE', { id: 'p0', name: 'P0', secret: 's0' }, extended, sbp);
  for (let i = 1; i < players; i++) G.addPlayer(game, { id: `p${i}`, name: `P${i}`, secret: `s${i}` });
  probeBurst(r, game, 40); // lobby
  G.startGame(game);
  let steps = 0;
  while (game.phase !== 'finished' && steps < 1500) {
    probeBurst(r, game, 6);
    if (game.phase === 'setup') legalSetupMove(r, game);
    else legalPlayMove(r, game);
    steps++;
  }
  probeBurst(r, game, 40); // finished (or stalled)
  return { steps, finished: game.phase === 'finished' };
}

// ---------- run ----------

log('\n' + '═'.repeat(70));
log('  FAILURE PURITY — rejected calls never change the game', 'cyan');
log('═'.repeat(70));

log('\n--- Known case: accept an offer the proposer can no longer cover ---', 'magenta');
{
  const game = G.createGame('PURE', { id: 'a', name: 'A' });
  G.addPlayer(game, { id: 'b', name: 'B' });
  G.startGame(game);
  game.phase = 'playing';
  game.turnPhase = 'main';
  game.setupTurn = null;
  const me = game.players[game.currentPlayerIndex];
  const other = game.players[1 - game.currentPlayerIndex];
  me.resources.brick = 1;
  other.resources.ore = 1;
  G.proposeTrade(game, me.id, { brick: 1 }, { ore: 1 });
  me.resources.brick = 0; // spent elsewhere
  const before = JSON.stringify(game);
  const res = G.respondToTrade(game, other.id, true);
  assert(res.success === false && res.error === 'Offer no longer valid', 'stale accept rejected');
  assert(res.voided === true, 'result flags the offer as voided so the server can clear it');
  assert(JSON.stringify(game) === before, 'the failed call itself left the game untouched');
}

log('\n--- Random games with probe bursts ---', 'magenta');
const configs = [
  { label: '2p standard', players: 2 },
  { label: '3p standard', players: 3 },
  { label: '4p standard', players: 4 },
  { label: '5p extended + Special Building', players: 5, extended: true, sbp: true },
  { label: '6p extended', players: 6, extended: true },
];
let games = 0;
let finishedGames = 0;
for (const c of configs) {
  for (let k = 0; k < 6; k++) {
    const res = playOne(1000 * (games + 1) + k, c);
    games++;
    if (res.finished) finishedGames++;
  }
}
assert(games === 30, `played ${games} random games (${finishedGames} reached 10 VP)`);
if (failures.size === 0) {
  assert(true, 'no rejected call mutated the game, and none threw');
} else {
  for (const [k, n] of failures) assert(false, `${k} (×${n})`);
}

console.log('\n' + '═'.repeat(70));
log('  TEST SUMMARY', 'cyan');
console.log('═'.repeat(70));
log(`\n  ✓ Tests Passed: ${passed}`, 'green');
log(`  ✗ Tests Failed: ${failed}`, failed > 0 ? 'red' : 'green');
console.log('');
process.exit(failed > 0 ? 1 : 0);
