/**
 * Official-rules suite (Phase 2). Each section pins one rule the 2026-11-30
 * playtest found the engine bending (docs/playtest/2026-11-30-findings.json),
 * with exact expected values.
 */
import * as GameLogic from '../shared/gameLogic.js';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', cyan: '\x1b[36m' };
let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`${C.green}  ✓ ${msg}${C.reset}`); }
  else { failed++; console.log(`${C.red}  ✗ ${msg}${C.reset}`); }
}
function section(title) {
  console.log('\n' + '═'.repeat(70));
  console.log(`${C.cyan}  ${title}${C.reset}`);
  console.log('═'.repeat(70));
}

/** Started game in the main phase, seat 0 to move, no setup pieces. */
function mainGame({ players = 3, extended = false } = {}) {
  const game = GameLogic.createGame('ROOM', { id: 'A', name: 'Ada' }, extended, false);
  const names = ['Bea', 'Cal', 'Dee', 'Eve', 'Fay'];
  for (let i = 1; i < players; i++) GameLogic.addPlayer(game, { id: 'ABCDEF'[i], name: names[i - 1] });
  GameLogic.startGame(game);
  game.phase = 'playing';
  game.setupTurn = null;
  game.currentPlayerIndex = 0;
  game.turnPhase = 'main';
  game.hasRolledThisTurn = true;
  return game;
}

/** Roll until the dice show `total` (other hexes carry no number, so other rolls pay nothing). */
function rollUntil(game, total) {
  for (let i = 0; i < 2000; i++) {
    game.turnPhase = 'roll';
    game.hasRolledThisTurn = false;
    game.discardingPlayers = [];
    const r = GameLogic.rollDice(game, game.players[game.currentPlayerIndex].id);
    if (r.roll.total === total) return r;
  }
  throw new Error(`never rolled ${total}`);
}

// ---------------------------------------------------------------------------
// F12 finite bank
// ---------------------------------------------------------------------------
function testFiniteBank() {
  section('F12 — FINITE BANK AND THE SHORTAGE RULE');

  {
    const game = mainGame();
    assert(GameLogic.bankSupply(game) === 19, 'base game: 19 of each resource');
    assert(Object.values(GameLogic.bankCounts(game)).every((n) => n === 19), 'the bank starts full');
    const ext = mainGame({ players: 5, extended: true });
    assert(GameLogic.bankSupply(ext) === 24, '5-6 player game: 24 of each resource');
    game.players[1].resources.ore = 4;
    assert(GameLogic.bankCounts(game).ore === 15, 'cards in hands are out of the bank');
    assert(GameLogic.getPlayerView(game, game.players[0].id).bank.ore === 15, 'every player sees the bank counts');
  }

  /** One producing hex numbered 8 with settlements of seats 0 and 1 on it. */
  function oneHex({ city0 = false, seat1 = true } = {}) {
    const game = mainGame();
    const key = Object.keys(game.hexes).find((k) => game.hexes[k].resource && k !== game.robber);
    for (const k of Object.keys(game.hexes)) game.hexes[k].number = k === key ? 8 : null;
    const { q, r, resource } = game.hexes[key];
    game.vertices[`v_${q}_${r}_0`] = { building: city0 ? 'city' : 'settlement', owner: 0 };
    if (seat1) game.vertices[`v_${q}_${r}_3`] = { building: 'settlement', owner: 1 };
    return { game, resource };
  }

  {
    const { game, resource } = oneHex();
    game.players[2].resources[resource] = 18; // one left in the bank
    const r = rollUntil(game, 8);
    assert(game.players[0].resources[resource] === 0 && game.players[1].resources[resource] === 0,
      'two players owed 1 each, bank has 1: nobody gets any');
    assert(r.shortages?.length === 1 && r.shortages[0].resource === resource && r.shortages[0].paid === 0,
      'the roll reports the shortage');
    assert(GameLogic.bankCounts(game)[resource] === 1, 'the last card stays in the bank');
  }

  {
    const { game, resource } = oneHex({ city0: true, seat1: false });
    game.players[2].resources[resource] = 18;
    const r = rollUntil(game, 8);
    assert(game.players[0].resources[resource] === 1, 'a single player owed 2 with 1 left takes the 1');
    assert(r.shortages?.[0]?.paid === 1 && r.shortages[0].owed === 2, 'reported as owed 2, paid 1');
  }

  {
    const { game, resource } = oneHex();
    game.players[2].resources[resource] = 17; // exactly enough
    const r = rollUntil(game, 8);
    assert(game.players[0].resources[resource] === 1 && game.players[1].resources[resource] === 1, 'enough in the bank: both are paid');
    assert(!r.shortages?.length, 'no shortage reported');
  }

  {
    const game = mainGame();
    game.players[0].resources = { brick: 4, lumber: 0, wool: 0, grain: 0, ore: 0 };
    game.players[1].resources.ore = 19;
    const ratio = GameLogic.getTradeRatio(game, 0, 'brick');
    game.players[0].resources.brick = ratio;
    const before = JSON.stringify(game);
    const r = GameLogic.bankTrade(game, game.players[0].id, 'brick', ratio, 'ore');
    assert(!r.success && r.error === 'The bank has no ore left', `bank trade for an empty resource is refused (${r.error})`);
    assert(JSON.stringify(game) === before, 'the refused trade changed nothing');
  }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------
try {
  testFiniteBank();
} catch (err) {
  console.log(`${C.red}\nTest error: ${err.stack}${C.reset}`);
  failed++;
}
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
