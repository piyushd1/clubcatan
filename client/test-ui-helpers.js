/**
 * Unit tests for the pure UI helpers in client/src/lib/game-ui.js.
 * Run: node client/test-ui-helpers.js
 */
import {
  FACTIONS,
  FACTION_BG,
  factionForSeat,
  factionBgForSeat,
  findWinner,
  shouldShowTradeDialog,
  rollSummary,
  bankShortageMessage,
  unofficialNote,
  colorSeat,
  turnOrderMessage,
  devCardMessage,
  DEFAULT_TABLE_SETTINGS,
  settingsSummary,
  houseRuleCount,
  settingsPatch,
  tableSettings,
} from './src/lib/game-ui.js';
import { DEFAULT_SETTINGS, settingsError } from '../shared/gameLogic.js';
import { describeEntryError, isRoomTaken, OFFLINE_HINT } from './src/lib/entry-errors.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.log(`  ✗ ${msg}`); }
}

console.log('\nfactionForSeat / factionBgForSeat');
assert(FACTIONS.length === 6, 'six factions defined');
assert(FACTIONS.every((f) => FACTION_BG[f]?.startsWith('bg-faction-')), 'every faction has a Tailwind bg class');
assert(factionForSeat(0) === 'red' && factionForSeat(3) === 'green', 'first four seats keep their original colours');
assert(factionForSeat(4) === 'purple' && factionForSeat(5) === 'teal', 'seats 5 and 6 get distinct colours (not red)');
assert(factionForSeat(4) !== factionForSeat(0), 'seat 5 is no longer a duplicate of seat 1');
assert(factionForSeat(undefined) === 'red' && factionForSeat(-1) === 'red' && factionForSeat('x') === 'red', 'bad seat falls back to the first faction');
assert(factionForSeat(6) === 'red', 'seats beyond six wrap instead of crashing');
assert(factionBgForSeat(5) === 'bg-faction-teal', 'bg class for seat 6');

console.log('\nfindWinner');
const players = [
  { id: 'uuid-a', name: 'Alice', victoryPoints: 10 },
  { id: 'uuid-b', name: 'Bob', victoryPoints: 7 },
];
assert(findWinner(players, 'uuid-b')?.name === 'Bob', 'finds the winner by id');
assert(findWinner(players, 'uuid-a')?.name === 'Alice', 'finds the host too');
assert(findWinner(players, null) === null, 'null winner id → null');
assert(findWinner(players, undefined) === null, 'undefined winner id → null');
assert(findWinner(players, 'uuid-zzz') === null, 'unknown id → null');
assert(findWinner(null, 'uuid-a') === null, 'no players → null');
assert(players[players.findIndex((p) => p.id === 'uuid-b')] !== players['uuid-b'], 'regression: indexing players[uuid] is undefined (the old bug)');

console.log('\nshouldShowTradeDialog');
const offer = { from: 0, offer: { brick: 1 }, request: { ore: 1 }, responses: {} };
assert(shouldShowTradeDialog(offer, 1, 'uuid-b') === true, 'other player sees a fresh offer');
assert(shouldShowTradeDialog(offer, 0, 'uuid-a') === false, 'offerer does not see their own offer');
assert(shouldShowTradeDialog(null, 1, 'uuid-b') === false, 'no offer → hidden');
assert(shouldShowTradeDialog(offer, -1, null) === false, 'spectator (myIndex -1) never sees it');
const declined = { ...offer, responses: { 'uuid-b': 'decline' } };
assert(shouldShowTradeDialog(declined, 1, 'uuid-b') === false, 'player who declined no longer sees it');
assert(shouldShowTradeDialog(declined, 2, 'uuid-c') === true, 'other players still see it after one decline');
assert(shouldShowTradeDialog({ ...offer, responses: undefined }, 1, 'uuid-b') === true, 'missing responses map is tolerated');

console.log('\ndescribeEntryError (home-screen banner, U22)');
const conn = describeEntryError(new Error('Timed out'), { kind: 'join', roomCode: 'UIQY0X' });
assert(/Couldn.t reach the game/.test(conn.text) && conn.retry === true, 'open timeout → connection message with Retry');
assert(describeEntryError(new Error('TIMEOUT')).retry === true, 'call timeout → Retry');
assert(describeEntryError(new Error('OFFLINE')).retry === true, 'offline → Retry');
assert(describeEntryError(new Error('Connection closed')).retry === true, 'socket closed → Retry');
const missing = describeEntryError(new Error('Game not found'), { kind: 'join', roomCode: 'UIQY0X' });
assert(missing.text === 'No game with code UIQY0X. Check the code.' && missing.retry === false, 'unknown code names the code, no Retry');
const full = describeEntryError(new Error('Game is full'), { kind: 'join', roomCode: 'UIQY0X' });
assert(/UIQY0X/.test(full.text) && /most players/.test(full.text) && full.retry === false, 'full lobby says so, no Retry');
assert(describeEntryError(new Error('Name is too long')).text === 'Name is too long', 'other server messages pass through');
assert(/create/.test(describeEntryError(null, { kind: 'create' }).text), 'empty error on create → generic create message');
assert(isRoomTaken(new Error('A game already exists in this room')) && !isRoomTaken(new Error('Game is full')), 'room-code clash is detected');
assert(/offline/i.test(OFFLINE_HINT), 'offline hint mentions being offline');

console.log('\nrollSummary (turn card dice line, U12)');
const base = { phase: 'playing', currentPlayerIndex: 1, turnPhase: 'main', players: [{ name: 'Tess' }, { name: 'Cora' }, { name: 'Bram' }] };
const rolled = { ...base, diceRoll: { die1: 3, die2: 5, total: 8 } };
const line = (g, i) => rollSummary(g, i)?.text ?? null;
assert(line({ ...rolled, currentPlayerIndex: 0 }, 0) === 'You rolled 3 + 5 = 8', 'my roll names both dice');
assert(line(rolled, 0) === 'Cora rolled 3 + 5 = 8', "another player's roll names them");
assert(line(rolled, -1) === 'Cora rolled 3 + 5 = 8', 'spectators see who rolled');
assert(line({ ...base, currentPlayerIndex: 0, turnPhase: 'roll', diceRoll: null }, 0) === 'Roll to start your turn', 'my turn, not rolled yet');
assert(line({ ...base, turnPhase: 'roll', diceRoll: null }, 0) === null, "someone else hasn't rolled: nothing (no stale roll)");
assert(line({ ...rolled, phase: 'setup' }, 0) === null, 'setup: nothing');
assert(line({ ...rolled, phase: 'finished' }, 0) === null, 'game over: nothing');
assert(line({ ...base, currentPlayerIndex: 0, turnPhase: 'robber', diceRoll: { die1: 6, die2: 1, total: 7 } }, 0) === 'You rolled 6 + 1 = 7', 'a 7 still reads as a roll in robber phase');
assert(line({ ...base, diceRoll: { total: 9 } }, 0) === 'Cora rolled 9', 'missing dice faces fall back to the total');
assert(line({ ...rolled, players: [] }, 0) === 'Someone rolled 3 + 5 = 8', 'unknown roller name is tolerated');
assert(rollSummary(null, 0) === null, 'no game: nothing');
assert(rollSummary(rolled, 0).total === 8, 'total is returned for bolding');
assert(rollSummary({ ...base, currentPlayerIndex: 0, turnPhase: 'roll', diceRoll: null }, 0).total === null, 'the prompt has no total');

console.log('\nbankShortageMessage (F12)');
assert(bankShortageMessage({ shortages: [{ resource: 'ore', owed: 2, paid: 0 }] }) === 'Bank ran short: not enough Ore for everyone, so nobody got any.', 'nobody paid');
assert(bankShortageMessage({ shortages: [{ resource: 'grain', owed: 2, paid: 1 }] }) === "Bank ran short: only 1 Hay left, so that's all that was paid.", 'single player partly paid');
assert(/Ore.*; .*Wood/.test(bankShortageMessage({ shortages: [{ resource: 'ore', owed: 3, paid: 0 }, { resource: 'lumber', owed: 2, paid: 0 }] })), 'two resources in one line');
assert(bankShortageMessage({ shortages: [] }) === null && bankShortageMessage(null) === null, 'nothing to say: null');

console.log('\nunofficialNote (F17)');
assert(unofficialNote({ isExtended: false, playerCount: 3 }) === null, '3 players, base board: official');
assert(unofficialNote({ isExtended: false, playerCount: 4 }) === null, '4 players, base board: official');
assert(unofficialNote({ isExtended: true, playerCount: 5 }) === null && unofficialNote({ isExtended: true, playerCount: 6 }) === null, '5-6 players on the big board: official');
assert(/^Unofficial: Catan is made for 3/.test(unofficialNote({ isExtended: false, playerCount: 2 })), '2 players: unofficial');
assert(/^Unofficial: Catan is made for 3/.test(unofficialNote({ isExtended: true, playerCount: 2 })), '2 players on the big board: the 2-player note');
assert(/5-6 player board with 4 players/.test(unofficialNote({ isExtended: true, playerCount: 4 })), 'big board with 4: unofficial, names the count');
assert(unofficialNote() === null, 'no input: nothing');

console.log('\ncolorSeat / turnOrderMessage (U10)');
assert(colorSeat({ colorIndex: 3 }, 0) === 3, 'uses the fixed colour');
assert(colorSeat({}, 2) === 2 && colorSeat(null, 1) === 1, 'falls back to the seat for older games');
assert(colorSeat({ colorIndex: 0 }, 4) === 0, 'colour 0 is a real colour, not a fallback');
const order = [{ id: 'c', name: 'Cora', turnOrder: 2 }, { id: 'me', name: 'Tess', turnOrder: 3 }, { id: 'd', name: 'Dax', turnOrder: 1 }];
assert(turnOrderMessage(order, 'me') === 'Turn order: Dax \u2192 Cora \u2192 You', 'sorted by turn order, you named as You');
assert(turnOrderMessage(order, null) === 'Turn order: Dax \u2192 Cora \u2192 Tess', 'spectators see every name');
assert(turnOrderMessage([], 'me') === null && turnOrderMessage(undefined) === null, 'nothing to say: null');

console.log('\ndevCardMessage (U34)');
const dg = { players: [{ id: 'dax', name: 'Dax' }, { id: 'me', name: 'Tess' }, { id: 'cora', name: 'Cora' }] };
const mono = { cardType: 'monopoly', playerId: 'dax', monopoly: { resource: 'ore', total: 5, takenFrom: [{ playerId: 'me', amount: 3 }, { playerId: 'cora', amount: 2 }] } };
assert(devCardMessage(dg, mono, 'me') === 'Dax played Monopoly: took your 3 Ore', 'a victim hears what they lost');
assert(devCardMessage(dg, { ...mono, monopoly: { ...mono.monopoly, takenFrom: [{ playerId: 'cora', amount: 5 }] } }, 'me') === 'Dax played Monopoly: took 5 Ore', 'a non-victim hears the total');
assert(devCardMessage(dg, mono, 'dax') === 'You played Monopoly: took 5 Ore', 'the player who played it');
assert(devCardMessage(dg, { cardType: 'knight', playerId: 'cora' }, 'me') === 'Cora played a Knight', 'Knight');
assert(devCardMessage(dg, { cardType: 'yearOfPlenty', playerId: 'cora', resources: ['ore', 'grain'] }, 'me') === 'Cora played Year of Plenty: took Ore and Hay', 'Year of Plenty, two resources');
assert(devCardMessage(dg, { cardType: 'yearOfPlenty', playerId: 'cora', resources: ['wool', 'wool'] }, 'me') === 'Cora played Year of Plenty: took 2 Sheep', 'Year of Plenty, the same twice');
assert(devCardMessage(dg, { cardType: 'roadBuilding', playerId: 'dax', freeRoads: 2 }, 'me') === 'Dax played Road Building: 2 free roads', 'Road Building');
assert(devCardMessage(dg, { cardType: 'victoryPoint', playerId: 'dax' }, 'me') === null, 'VP cards are never announced');
assert(devCardMessage(null, { cardType: 'knight', playerId: 'x' }, 'me') === 'Someone played a Knight', 'unknown player tolerated');

console.log('\ntable settings helpers (Phase 2.5)');
assert(JSON.stringify(DEFAULT_TABLE_SETTINGS) === JSON.stringify(DEFAULT_SETTINGS), 'client defaults match the engine');
const official = settingsSummary(undefined);
assert(official.length === 6 && official.every((r) => !r.house), 'six rules, all official by default');
assert(official.find((r) => r.key === 'dice').value === 'Random' && official.find((r) => r.key === 'victoryPoints').value === '10', 'official values read plainly');
const house = settingsSummary({ dice: 'balanced', victoryPoints: 12, hideBank: true });
assert(house.find((r) => r.key === 'dice').value === 'Balanced' && house.find((r) => r.key === 'dice').house, 'balanced dice marked as a house rule');
assert(house.find((r) => r.key === 'victoryPoints').value === '12' && house.find((r) => r.key === 'hideBank').value === 'Hidden', 'points and bank read plainly');
assert(houseRuleCount(undefined) === 'Official rules' && houseRuleCount({ dice: 'balanced' }) === '1 house rule' && houseRuleCount({ dice: 'balanced', hideBank: true }) === '2 house rules', 'house rule count');
assert(JSON.stringify(settingsPatch({ dice: 'random' }, { ...DEFAULT_TABLE_SETTINGS, hideBank: true })) === '{"hideBank":true}', 'patch holds only what changed');
assert(Object.keys(settingsPatch(undefined, undefined)).length === 0, 'no change: empty patch');
assert(settingsError(tableSettings({ discardLimit: 9 })) === null, 'every value the client can produce passes the engine check');

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
