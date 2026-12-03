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
// F13 red-number rule
// ---------------------------------------------------------------------------
function testRedNumbers() {
  section('F13 — 6 AND 8 NEVER TOUCH');
  const sorted = (a) => [...a].sort((x, y) => x - y).join(',');
  for (const extended of [false, true]) {
    const label = extended ? '5-6 board' : 'base board';
    let apart = 0;
    let tokensOk = 0;
    let deserts = 0;
    const N = 300;
    const t0 = Date.now();
    let firstTokens = null;
    for (let i = 0; i < N; i++) {
      const game = GameLogic.createGame('R', { id: 'A', name: 'A' }, extended, false);
      if (GameLogic.redNumbersApart(game.hexes)) apart++;
      const tokens = sorted(Object.values(game.hexes).map((h) => h.number).filter((n) => n));
      firstTokens ??= tokens;
      if (tokens === firstTokens) tokensOk++;
      const d = Object.values(game.hexes).filter((h) => h.terrain === 'desert');
      if (d.every((h) => h.number === null) && game.hexes[game.robber]?.terrain === 'desert') deserts++;
    }
    const ms = (Date.now() - t0) / N;
    assert(apart === N, `${label}: ${apart}/${N} boards keep 6s and 8s apart`);
    assert(tokensOk === N, `${label}: every board uses the same set of number tokens`);
    assert(deserts === N, `${label}: deserts have no number and the robber starts on one`);
    assert(ms < 20, `${label}: ${ms.toFixed(2)} ms per board`);
  }

  // The check itself: a 6 next to an 8 is caught.
  const game = GameLogic.createGame('R', { id: 'A', name: 'A' }, false, false);
  const a = game.hexes['0,0'];
  const b = game.hexes['1,0'];
  a.number = 6;
  b.number = 8;
  assert(!GameLogic.redNumbersApart(game.hexes), 'a 6 beside an 8 is detected');
  b.number = 6;
  assert(!GameLogic.redNumbersApart(game.hexes), 'two 6s side by side are detected');

  // Shuffle in the lobby follows the same rule.
  let ok = 0;
  for (let i = 0; i < 100; i++) {
    GameLogic.shuffleBoard(game);
    if (GameLogic.redNumbersApart(game.hexes)) ok++;
  }
  assert(ok === 100, 'shuffling the board in the lobby keeps 6s and 8s apart');
}

// ---------------------------------------------------------------------------
// F14 / F33 trade rules
// ---------------------------------------------------------------------------
function testTradeRules() {
  section('F14 / F33 — TRADE RULES');
  const setup = () => {
    const game = mainGame();
    game.players[0].resources = { brick: 2, lumber: 2, wool: 0, grain: 0, ore: 0 };
    game.players[1].resources = { brick: 0, lumber: 0, wool: 2, grain: 2, ore: 1 };
    return game;
  };
  {
    const game = setup();
    const me = game.players[0].id;
    const gift = GameLogic.proposeTrade(game, me, { brick: 1 }, {});
    assert(!gift.success && gift.error === 'A trade must give at least one card and ask for at least one', 'a gift (nothing asked) is refused');
    const beg = GameLogic.proposeTrade(game, me, {}, { ore: 1 });
    assert(!beg.success, 'asking for cards for nothing is refused');
    const same = GameLogic.proposeTrade(game, me, { brick: 1, lumber: 1 }, { brick: 1, wool: 1 });
    assert(!same.success && same.error === "A trade can't give and ask for the same resource", 'brick on both sides is refused');
    assert(game.tradeOffer === null, 'no offer was recorded');
    const ok = GameLogic.proposeTrade(game, me, { brick: 1 }, { wool: 1 });
    assert(ok.success, 'one brick for one sheep is fine');
  }
  {
    // F33: the proposer plays a Knight; while they move the robber the
    // offer can't be accepted.
    const game = setup();
    const me = game.players[0].id;
    GameLogic.proposeTrade(game, me, { brick: 1 }, { wool: 1 });
    game.players[0].developmentCards = ['knight'];
    const k = GameLogic.playDevCard(game, me, 'knight');
    assert(k.success && game.turnPhase === 'robber', 'the proposer plays a Knight');
    const before = JSON.stringify(game);
    const acc = GameLogic.respondToTrade(game, game.players[1].id, true);
    assert(!acc.success && acc.error === `${game.players[0].name} can't trade right now`, `accepting during the robber move is refused (${acc.error})`);
    assert(JSON.stringify(game) === before, 'the refused accept changed nothing');
    const target = Object.keys(game.hexes).find((h) => h !== game.robber);
    GameLogic.moveRobber(game, me, target, null);
    assert(game.turnPhase === 'main', 'back in the main phase after the robber');
    const acc2 = GameLogic.respondToTrade(game, game.players[1].id, true);
    assert(acc2.success && acc2.traded, 'now the offer can be accepted');
  }
}

// ---------------------------------------------------------------------------
// F15 mandatory steal
// ---------------------------------------------------------------------------
function testMandatorySteal() {
  section('F15 — STEALING IS NOT OPTIONAL');
  const robberGame = () => {
    const game = mainGame();
    game.turnPhase = 'robber';
    const key = Object.keys(game.hexes).find((k) => k !== game.robber);
    const { q, r } = game.hexes[key];
    game.vertices[`v_${q}_${r}_0`] = { building: 'settlement', owner: 1 };
    game.vertices[`v_${q}_${r}_3`] = { building: 'settlement', owner: 2 };
    game.players[1].resources = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
    game.players[2].resources = { brick: 2, lumber: 0, wool: 0, grain: 0, ore: 0 };
    return { game, key, me: game.players[0].id };
  };
  {
    const { game, key, me } = robberGame();
    const before = JSON.stringify(game);
    const r = GameLogic.moveRobber(game, me, key, null);
    assert(!r.success && r.error === 'Pick a player on this hex to steal from', `skipping the steal is refused (${r.error})`);
    const r2 = GameLogic.moveRobber(game, me, key, game.players[1].id);
    assert(!r2.success && /has no cards; pick someone who does/.test(r2.error), `picking the empty hand while another has cards is refused (${r2.error})`);
    assert(JSON.stringify(game) === before, 'both refusals changed nothing');
    const r3 = GameLogic.moveRobber(game, me, key, game.players[2].id);
    assert(r3.success && r3.stolenInfo?.resource === 'brick', 'stealing from the player with cards works');
    assert(game.players[0].resources.brick === 1 && game.players[2].resources.brick === 1, 'one card moved');
  }
  {
    const { game, key, me } = robberGame();
    game.players[2].resources.brick = 0; // nobody on the hex has a card
    const r = GameLogic.moveRobber(game, me, key, null);
    assert(r.success && !r.stolenInfo, 'nobody with cards: the robber moves and nothing is stolen');
  }
  {
    const game = mainGame();
    game.turnPhase = 'robber';
    const empty = Object.keys(game.hexes).find((k) => k !== game.robber);
    const r = GameLogic.moveRobber(game, game.players[0].id, empty, null);
    assert(r.success, 'a hex with no buildings needs no steal');
  }
}

// ---------------------------------------------------------------------------
// F18 / F30 5-6 player deck and harbors
// ---------------------------------------------------------------------------
function testExtendedComponents() {
  section('F18 / F30 — 5-6 PLAYER DECK AND HARBORS');
  const count = (arr) => arr.reduce((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {});
  const ext = GameLogic.createGame('R', { id: 'A', name: 'A' }, true, false);
  const deck = count(ext.devCardDeck);
  assert(ext.devCardDeck.length === 34, `5-6 deck has 34 cards (${ext.devCardDeck.length})`);
  assert(deck.knight === 20, `20 Knights (${deck.knight})`);
  assert(deck.victoryPoint === 5, '5 Victory Points');
  assert(deck.roadBuilding === 3 && deck.yearOfPlenty === 3 && deck.monopoly === 3, '3 each of Road Building, Year of Plenty, Monopoly');
  const ports = count(ext.ports.map((p) => p.type));
  assert(ext.ports.length === 11, '11 harbors');
  assert(ports.GENERIC === 5, `5 generic 3:1 harbors (${ports.GENERIC})`);
  assert(ports.WOOL === 2, `2 sheep harbors (${ports.WOOL})`);
  assert(['BRICK', 'LUMBER', 'GRAIN', 'ORE'].every((t) => ports[t] === 1), 'one each for brick, wood, hay and ore');
  const ports2 = new Set(ext.ports.flatMap((p) => p.vertices));
  assert(ports2.size === 22 && [...ports2].every((v) => ext.vertices[v]), 'every harbor sits on two real board corners, none shared');

  const base = GameLogic.createGame('R', { id: 'A', name: 'A' }, false, false);
  const bdeck = count(base.devCardDeck);
  assert(base.devCardDeck.length === 25 && bdeck.knight === 14 && bdeck.yearOfPlenty === 2, 'base deck unchanged: 25 cards, 14 Knights');
  const bports = count(base.ports.map((p) => p.type));
  assert(base.ports.length === 9 && bports.GENERIC === 4, 'base harbors unchanged: 9, 4 generic');
}

// ---------------------------------------------------------------------------
// U10 colours fixed from the lobby
// ---------------------------------------------------------------------------
function testFixedColours() {
  section('U10 — A PLAYER KEEPS THE LOBBY COLOUR');
  const game = GameLogic.createGame('R', { id: 'A', name: 'Ada' }, false, false);
  for (const [id, name] of [['B', 'Bea'], ['C', 'Cal']]) GameLogic.addPlayer(game, { id, name });
  const slot = (id) => game.players.find((p) => p.id === id).colorIndex;
  assert(slot('A') === 0 && slot('B') === 1 && slot('C') === 2, 'colours in join order: 0, 1, 2');
  GameLogic.removePlayer(game, 'B');
  assert(slot('A') === 0 && slot('C') === 2, 'leaving does not recolour the others');
  GameLogic.addPlayer(game, { id: 'D', name: 'Dee' });
  assert(slot('D') === 1, 'the next to join takes the freed colour');
  const before = Object.fromEntries(game.players.map((p) => [p.id, [p.colorIndex, p.color]]));
  let moved = 0;
  for (let i = 0; i < 20; i++) {
    const g = structuredClone(game);
    GameLogic.startGame(g);
    const same = g.players.every((p) => before[p.id][0] === p.colorIndex && before[p.id][1] === p.color);
    if (!same) moved++;
  }
  assert(moved === 0, 'starting the game (seats shuffled) keeps every colour, 20 of 20 starts');
  GameLogic.startGame(game);
  const view = GameLogic.getPlayerView(game, 'A');
  assert(view.players.every((p) => Number.isInteger(p.colorIndex)), 'views carry colorIndex');
  const legacy = GameLogic.createGame('R', { id: 'A', name: 'Ada' }, false, false);
  GameLogic.addPlayer(legacy, { id: 'B', name: 'Bea' });
  for (const p of legacy.players) delete p.colorIndex; // a lobby saved before this change
  GameLogic.startGame(legacy);
  assert(legacy.players.every((p) => Number.isInteger(p.colorIndex)), 'an older saved lobby gets colours at start');
}

// ---------------------------------------------------------------------------
// U34 what a dev card did
// ---------------------------------------------------------------------------
function testDevCardDetails() {
  section('U34 — PLAYS REPORT WHAT THEY DID');
  const game = mainGame();
  const [me, b, c] = game.players;
  b.resources.ore = 3;
  c.resources.ore = 2;
  me.developmentCards = ['monopoly', 'yearOfPlenty', 'roadBuilding'];
  const m = GameLogic.playDevCard(game, me.id, 'monopoly', { resource: 'ore' });
  assert(m.success && m.played?.monopoly?.resource === 'ore' && m.played.monopoly.total === 5, 'Monopoly reports the resource and total');
  const from = Object.fromEntries(m.played.monopoly.takenFrom.map((t) => [t.playerId, t.amount]));
  assert(from[b.id] === 3 && from[c.id] === 2 && Object.keys(from).length === 2, 'and how many came from each player');
  game.devCardPlayedThisTurn = false;
  const y = GameLogic.playDevCard(game, me.id, 'yearOfPlenty', { resources: ['wool', 'grain'] });
  assert(y.success && y.played?.resources?.join() === 'wool,grain', 'Year of Plenty reports both picks');
  game.devCardPlayedThisTurn = false;
  const r = GameLogic.playDevCard(game, me.id, 'roadBuilding');
  assert(r.success && r.played?.freeRoads === 2, 'Road Building reports 2 free roads');
}

// ---------------------------------------------------------------------------
// Phase 2.5 table settings
// ---------------------------------------------------------------------------
function testSettingsModel() {
  section('PHASE 2.5 — TABLE SETTINGS');
  const g = GameLogic.createGame('R', { id: 'A', name: 'Ada' }, false, false);
  assert(JSON.stringify(g.settings) === JSON.stringify(GameLogic.DEFAULT_SETTINGS), 'a new game uses the official rules');
  const h = GameLogic.createGame('R', { id: 'A', name: 'Ada' }, false, false, { dice: 'balanced', victoryPoints: 12 });
  assert(h.settings.dice === 'balanced' && h.settings.victoryPoints === 12 && h.settings.discardLimit === 7, 'house rules on create, the rest official');
  const bad = GameLogic.createGame('R', { id: 'A', name: 'Ada' }, false, false, { victoryPoints: 99 });
  assert(bad.settings.victoryPoints === 10, 'invalid settings on create fall back to official');
  GameLogic.addPlayer(h, { id: 'B', name: 'Bea' });

  const before = JSON.stringify(h);
  const guest = GameLogic.updateSettings(h, 'B', { hideBank: true });
  assert(!guest.success && guest.error === 'Only the host can change the rules', 'only the host can change the rules');
  const unknown = GameLogic.updateSettings(h, 'A', { turbo: true });
  assert(!unknown.success && unknown.error === 'Unknown setting: turbo', 'unknown setting refused');
  const range = GameLogic.updateSettings(h, 'A', { victoryPoints: 7 });
  assert(!range.success, 'points to win below 8 refused');
  assert(JSON.stringify(h) === before, 'refused changes leave the game untouched');
  const ok = GameLogic.updateSettings(h, 'A', { hideBank: true, victoryPoints: 8 });
  assert(ok.success && h.settings.hideBank && h.settings.victoryPoints === 8 && h.settings.dice === 'balanced', 'the host changes two rules; the others stay');

  GameLogic.startGame(h);
  const late = GameLogic.updateSettings(h, h.hostId, { hideBank: false });
  assert(!late.success && late.error === 'The rules are fixed once the game starts', 'no changes after Start');
  assert(GameLogic.getPlayerView(h, 'A').settings.victoryPoints === 8, 'views carry the settings');

  const legacy = GameLogic.createGame('R', { id: 'A', name: 'Ada' }, false, false);
  delete legacy.settings; // a game saved before Phase 2.5
  assert(GameLogic.settingsOf(legacy).discardLimit === 7 && GameLogic.settingsOf(legacy).dice === 'random', 'older saved games read as official rules');
}

// ---------------------------------------------------------------------------
// Points to win
// ---------------------------------------------------------------------------
function testPointsToWin() {
  section('SETTING — POINTS TO WIN');
  const at = (target, vp) => {
    const game = mainGame();
    game.settings = { ...GameLogic.DEFAULT_SETTINGS, victoryPoints: target };
    game.players[0].victoryPoints = vp - 1;
    game.players[0].resources = { brick: 0, lumber: 0, wool: 1, grain: 1, ore: 1 };
    game.devCardDeck = ['victoryPoint'];
    GameLogic.buyDevCard(game, game.players[0].id); // +1 hidden VP
    return game;
  };
  assert(at(8, 8).phase === 'finished', '8-point table: 8 points wins');
  assert(at(12, 10).phase === 'playing', '12-point table: 10 points is not a win');
  assert(at(12, 11).phase === 'playing', '12-point table: 11 points is not a win');
  assert(at(12, 12).phase === 'finished', '12-point table: 12 points wins');
  assert(at(10, 10).phase === 'finished', 'official table: 10 points wins');
}

// ---------------------------------------------------------------------------
// Discard limit and robber-free opening rounds
// ---------------------------------------------------------------------------
function testDiscardAndRestingRobber() {
  section('SETTING — DISCARD LIMIT AND ROBBER-FREE OPENING');
  const sevenWith = (settings, hand, turnNumber) => {
    const game = mainGame();
    game.settings = { ...GameLogic.DEFAULT_SETTINGS, ...settings };
    if (turnNumber !== undefined) game.turnNumber = turnNumber;
    game.players[1].resources = { brick: hand, lumber: 0, wool: 0, grain: 0, ore: 0 };
    const r = rollUntil(game, 7);
    return { game, r };
  };
  {
    const { game } = sevenWith({}, 8);
    assert(game.turnPhase === 'discard' && game.discardingPlayers[0]?.cardsToDiscard === 4, 'official: 8 cards on a 7 discards 4');
  }
  {
    const { game } = sevenWith({ discardLimit: 9 }, 8);
    assert(game.turnPhase === 'robber' && game.discardingPlayers.length === 0, 'limit 9: 8 cards are safe');
  }
  {
    const { game } = sevenWith({ discardLimit: 9 }, 10);
    assert(game.turnPhase === 'discard' && game.discardingPlayers[0]?.cardsToDiscard === 5, 'limit 9: 10 cards discards 5');
  }
  {
    const { game, r } = sevenWith({ robberFreeRounds: 2 }, 10, 1);
    assert(r.robberRested && game.turnPhase === 'main' && game.discardingPlayers.length === 0, 'opening round: a 7 has no discard and no robber');
  }
  {
    const players = 3; // mainGame() seats three
    const { game, r } = sevenWith({ robberFreeRounds: 2 }, 10, 2 * players);
    assert(r.robberRested, 'the last turn of round 2 still rests the robber');
    const later = sevenWith({ robberFreeRounds: 2 }, 10, 2 * players + 1);
    assert(!later.r.robberRested && later.game.turnPhase === 'discard', 'round 3: a 7 works normally again');
    void game;
  }
  {
    const { r } = sevenWith({ robberFreeRounds: 2 }, 0, undefined);
    assert(!r.robberRested, 'a game with no turn count (saved before this) is unaffected');
  }
  {
    const game = mainGame();
    game.turnNumber = 1;
    GameLogic.endTurn(game, game.players[0].id);
    assert(game.turnNumber === 2, 'End Turn counts turns');
  }
}

// ---------------------------------------------------------------------------
// Balanced dice
// ---------------------------------------------------------------------------
function testBalancedDice() {
  section('SETTING — BALANCED DICE');
  const game = mainGame();
  for (const k of Object.keys(game.hexes)) game.hexes[k].number = null; // rolls pay nothing
  game.settings = { ...GameLogic.DEFAULT_SETTINGS, dice: 'balanced' };
  const me = game.players[0].id;
  const roll = () => {
    game.turnPhase = 'roll';
    game.hasRolledThisTurn = false;
    game.discardingPlayers = [];
    const r = GameLogic.rollDice(game, me);
    return `${r.roll.die1}${r.roll.die2}`;
  };
  const first = roll();
  assert(game.diceDeck.length === 35, 'the first roll draws from a fresh 36-roll deck');
  const seen = new Set([first]);
  let repeats = 0;
  for (let i = 1; i < 36 - GameLogic.BALANCED_RESHUFFLE_AT; i++) {
    const r = roll();
    if (seen.has(r)) repeats++;
    seen.add(r);
  }
  assert(repeats === 0 && seen.size === 31, '31 rolls before the reshuffle: no exact roll repeats');
  assert(game.diceDeck.length === GameLogic.BALANCED_RESHUFFLE_AT, '5 rolls left in the deck');
  roll();
  assert(game.diceDeck.length === 35, 'with 5 left, the deck is reshuffled for the next roll');

  // Over many decks, each total turns up at its true rate.
  const totals = {};
  for (let i = 0; i < 3100; i++) {
    const r = roll();
    const t = Number(r[0]) + Number(r[1]);
    totals[t] = (totals[t] ?? 0) + 1;
  }
  assert(Math.abs(totals[7] / 3100 - 6 / 36) < 0.02, `7s at ${(100 * totals[7] / 3100).toFixed(1)}% (expected 16.7%)`);

  const view = GameLogic.getPlayerView(game, me);
  assert(!('diceDeck' in view), 'no view carries the dice deck');
  const r2 = mainGame();
  r2.turnPhase = 'roll';
  GameLogic.rollDice(r2, r2.players[0].id);
  assert(r2.diceDeck === undefined, 'random dice use no deck');
}

// ---------------------------------------------------------------------------
// Friendly robber
// ---------------------------------------------------------------------------
function testFriendlyRobber() {
  section('SETTING — FRIENDLY ROBBER');
  const setup = (friendly) => {
    const game = mainGame();
    game.settings = { ...GameLogic.DEFAULT_SETTINGS, friendlyRobber: friendly };
    game.turnPhase = 'robber';
    const keys = Object.keys(game.hexes).filter((k) => k !== game.robber);
    const [small, big] = keys;
    const at = (k, dir, owner) => {
      const { q, r } = game.hexes[k];
      game.vertices[`v_${q}_${r}_${dir}`] = { building: 'settlement', owner };
    };
    at(small, 0, 1); // seat 1: 2 points, protected
    at(big, 0, 2);   // seat 2: 3 points, fair game
    game.players[1].victoryPoints = 2;
    game.players[2].victoryPoints = 3;
    game.players[1].resources.ore = 1;
    game.players[2].resources.ore = 1;
    return { game, small, big, me: game.players[0].id };
  };
  {
    const { game, small, big, me } = setup(true);
    const blocked = GameLogic.robberBlockedHexes(game);
    assert(blocked.includes(small) && !blocked.includes(big), "hexes next to a 2-point player are blocked; a 3-point player's are not");
    assert(GameLogic.getPlayerView(game, me).robberBlocked.includes(small), 'the view lists blocked hexes for the board highlights');
    const before = JSON.stringify(game);
    const r = GameLogic.moveRobber(game, me, small, game.players[1].id);
    assert(!r.success && r.error === `Friendly robber: ${game.players[1].name} has 2 points or fewer`, `blocked hex refused (${r.error})`);
    assert(JSON.stringify(game) === before, 'the refusal changed nothing');
    const ok = GameLogic.moveRobber(game, me, big, game.players[2].id);
    assert(ok.success, "the 3-point player's hex is allowed");
  }
  {
    // The mover's own low score never shields a hex from themselves.
    const game = mainGame();
    game.settings = { ...GameLogic.DEFAULT_SETTINGS, friendlyRobber: true };
    const mine = Object.keys(game.hexes).find((k) => k !== game.robber);
    const { q, r } = game.hexes[mine];
    game.vertices[`v_${q}_${r}_0`] = { building: 'settlement', owner: 0 };
    game.players[0].victoryPoints = 1;
    assert(!GameLogic.robberBlockedHexes(game).includes(mine), "the mover's own 1-point settlement doesn't block its hex for them");
  }
  {
    // Everyone is small early on: if every hex is blocked, nothing is.
    const game = mainGame();
    game.settings = { ...GameLogic.DEFAULT_SETTINGS, friendlyRobber: true };
    for (const k of Object.keys(game.hexes)) {
      const { q, r } = game.hexes[k];
      game.vertices[`v_${q}_${r}_0`] = { building: 'settlement', owner: 1 };
      game.vertices[`v_${q}_${r}_3`] = { building: 'settlement', owner: 1 };
    }
    game.players[1].victoryPoints = 2;
    assert(GameLogic.robberBlockedHexes(game).length === 0, 'when every hex would be blocked, none is');
  }
  {
    const { game, small, me } = setup(false);
    assert(GameLogic.robberBlockedHexes(game).length === 0, 'rule off: nothing blocked');
    assert(GameLogic.moveRobber(game, me, small, game.players[1].id).success, 'rule off: the small player can be robbed');
  }
}

// ---------------------------------------------------------------------------
// Hidden bank
// ---------------------------------------------------------------------------
function testHiddenBank() {
  section('SETTING — HIDE BANK CARDS');
  const game = mainGame();
  const me = game.players[0].id;
  assert('bank' in GameLogic.getPlayerView(game, me), 'official: views carry the bank counts');
  game.settings = { ...GameLogic.DEFAULT_SETTINGS, hideBank: true };
  const view = GameLogic.getPlayerView(game, me);
  assert(!('bank' in view), 'hidden: no view carries the bank counts');
  assert(!('bank' in GameLogic.getPlayerView(game, '__spectator__')), 'hidden for spectators too');
  game.players[1].resources.ore = 19;
  const ratio = GameLogic.getTradeRatio(game, 0, 'brick');
  game.players[0].resources.brick = ratio;
  const r = GameLogic.bankTrade(game, me, 'brick', ratio, 'ore');
  assert(!r.success && r.error === 'The bank has no ore left', 'an empty resource is still refused when asked for');
  game.phase = 'finished';
  assert('bank' in GameLogic.getPlayerView(game, me), 'after the game everything is shown');
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------
try {
  testFiniteBank();
  testRedNumbers();
  testTradeRules();
  testMandatorySteal();
  testExtendedComponents();
  testFixedColours();
  testDevCardDetails();
  testSettingsModel();
  testPointsToWin();
  testDiscardAndRestingRobber();
  testBalancedDice();
  testFriendlyRobber();
  testHiddenBank();
} catch (err) {
  console.log(`${C.red}\nTest error: ${err.stack}${C.reset}`);
  failed++;
}
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
