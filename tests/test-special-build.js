// Test suite for canSpecialBuild in the shared game engine.
import * as GameLogic from '../shared/gameLogic.js';

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
};

let passed = 0;
let failed = 0;

function log(msg, color = 'reset') {
  console.log(`${COLORS[color]}${msg}${COLORS.reset}`);
}

function assert(condition, message) {
  if (condition) {
    log(`  ✓ ${message}`, 'green');
    passed++;
  } else {
    log(`  ✗ ${message}`, 'red');
    failed++;
  }
}

function logSection(title) {
  console.log('\n' + '═'.repeat(70));
  log(`  ${title}`, 'cyan');
  console.log('═'.repeat(70));
}

/**
 * Five-player table is the only configuration where special building applies
 * (it's a 5-6 player expansion rule). The 4th argument to createGame enables
 * it explicitly.
 */
function createTestGame() {
  const hostPlayer = { id: 'p1', name: 'Alice' };
  const game = GameLogic.createGame('game-123', hostPlayer, true, true);
  GameLogic.addPlayer(game, { id: 'p2', name: 'Bob' });
  GameLogic.addPlayer(game, { id: 'p3', name: 'Charlie' });
  GameLogic.addPlayer(game, { id: 'p4', name: 'Diana' });
  GameLogic.addPlayer(game, { id: 'p5', name: 'Eve' });
  return game;
}

function testCanSpecialBuild() {
  logSection('TESTING canSpecialBuild');

  log('\n--- Scenario: Special Building Phase is inactive ---', 'magenta');
  {
    const game = createTestGame();
    game.specialBuildingPhase = false;
    assert(GameLogic.canSpecialBuild(game, 'p1') === false, 'Returns false for p1 when phase is inactive');
    assert(GameLogic.canSpecialBuild(game, 'p2') === false, 'Returns false for p2 when phase is inactive');
  }

  log('\n--- Scenario: Special Building Phase is active ---', 'magenta');
  {
    const game = createTestGame();
    game.specialBuildingPhase = true;
    game.specialBuildIndex = 1; // Bob's turn
    assert(GameLogic.canSpecialBuild(game, 'p1') === false, 'Alice (index 0) cannot build when it is Bob\'s turn');
    assert(GameLogic.canSpecialBuild(game, 'p2') === true, 'Bob (index 1) can build when it is his turn');
    assert(GameLogic.canSpecialBuild(game, 'p3') === false, 'Charlie (index 2) cannot build when it is Bob\'s turn');
  }

  log('\n--- Scenario: Non-existent player ---', 'magenta');
  {
    const game = createTestGame();
    game.specialBuildingPhase = true;
    game.specialBuildIndex = 0;
    assert(GameLogic.canSpecialBuild(game, 'non-existent') === false, 'Returns false for non-existent player ID');
  }

  log('\n--- Scenario: Player ID is null / undefined ---', 'magenta');
  {
    const game = createTestGame();
    game.specialBuildingPhase = true;
    game.specialBuildIndex = 0;
    assert(GameLogic.canSpecialBuild(game, null) === false, 'Returns false for null player ID');
    assert(GameLogic.canSpecialBuild(game, undefined) === false, 'Returns false for undefined player ID');
  }
}

/**
 * F10: a card bought in someone else's Special Building slot is playable on
 * the buyer's own next turn, not one turn later. F32: playing a card bought
 * this turn says why it is refused.
 */
function testSpecialBuildDevCards() {
  logSection('TESTING dev cards bought during Special Building (F10, F32)');

  const game = createTestGame();
  GameLogic.startGame(game);
  game.phase = 'playing';
  game.setupTurn = null;
  game.currentPlayerIndex = 0;
  game.turnPhase = 'main';
  game.hasRolledThisTurn = true;
  const id = (i) => game.players[i].id;

  const r = GameLogic.endTurn(game, id(0));
  assert(r.success && r.specialBuildingPhase && game.specialBuildIndex === 1, 'seat 0 ends; seat 1 has the first Special Building slot');
  game.players[1].resources = { brick: 0, lumber: 0, wool: 1, grain: 1, ore: 1 };
  game.devCardDeck.push('knight');
  const buy = GameLogic.buyDevCard(game, id(1));
  assert(buy.success && buy.card === 'knight', 'seat 1 buys a Knight in its slot');
  assert(game.players[1].newDevCards.includes('knight'), 'the Knight is marked new while the slot lasts');

  for (const seat of [1, 2, 3, 4]) GameLogic.endSpecialBuild(game, id(seat));
  assert(game.currentPlayerIndex === 1 && game.turnPhase === 'roll', "Special Building ends; it is seat 1's turn");
  assert(game.players[1].newDevCards.length === 0 && game.players[1].developmentCards.includes('knight'), 'the Knight is playable now');
  const play = GameLogic.playDevCard(game, id(1), 'knight');
  assert(play.success, 'seat 1 plays the Knight on its own next turn (it used to stay locked a turn longer)');

  // F32: a card bought on your own turn gets a clear refusal.
  const g2 = createTestGame();
  GameLogic.startGame(g2);
  g2.phase = 'playing';
  g2.setupTurn = null;
  g2.currentPlayerIndex = 0;
  g2.turnPhase = 'main';
  g2.players[0].newDevCards = ['monopoly'];
  g2.players[0].developmentCards = [];
  const early = GameLogic.playDevCard(g2, g2.players[0].id, 'monopoly', { resource: 'ore' });
  assert(!early.success && early.error === 'A card bought this turn can be played from your next turn', `bought-this-turn refusal says why (${early.error})`);
  const none = GameLogic.playDevCard(g2, g2.players[0].id, 'knight');
  assert(!none.success && none.error === 'You do not have this card', 'a card you never had keeps the old message');
}

async function runTests() {
  try {
    testCanSpecialBuild();
    testSpecialBuildDevCards();
  } catch (error) {
    log(`\nTest Error: ${error.message}`, 'red');
    console.error(error.stack);
  }

  console.log('\n' + '═'.repeat(70));
  log('  TEST SUMMARY', 'cyan');
  console.log('═'.repeat(70));
  log(`\n  ✓ Tests Passed: ${passed}`, 'green');
  log(`  ✗ Tests Failed: ${failed}`, failed > 0 ? 'red' : 'green');

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
