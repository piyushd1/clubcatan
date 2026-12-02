/**
 * Pure helpers shared by the game screens. No React, no DOM — so they can be
 * unit-tested with plain Node (see client/test-ui-helpers.js).
 */

/**
 * Six seat colours, in seat order. Must match FACTION_COLORS in
 * components/board/HexBoard.jsx and the `faction.*` palette in
 * tailwind.config.js so pips, cards and board pieces agree for 5–6 players.
 */
export const FACTIONS = ['red', 'blue', 'gold', 'green', 'purple', 'teal'];

/**
 * Tailwind background classes per faction. Spelled out as literals (not
 * template strings) so Tailwind's content scanner keeps them in the CSS.
 */
export const FACTION_BG = {
  red: 'bg-faction-red',
  blue: 'bg-faction-blue',
  gold: 'bg-faction-gold',
  green: 'bg-faction-green',
  purple: 'bg-faction-purple',
  teal: 'bg-faction-teal',
};

/** Faction name for a seat index; wraps rather than falling back to red. */
export function factionForSeat(seat) {
  const n = Number.isInteger(seat) && seat >= 0 ? seat : 0;
  return FACTIONS[n % FACTIONS.length];
}

/** Tailwind bg class for a seat index. */
export function factionBgForSeat(seat) {
  return FACTION_BG[factionForSeat(seat)];
}

/**
 * The winning player object, or null. `game.winner` is the winner's player
 * ID (a UUID), not an index — indexing `players[winner]` silently yields
 * undefined, which is why the game-over screen never named anyone.
 */
export function findWinner(players, winnerId) {
  if (!winnerId || !Array.isArray(players)) return null;
  return players.find((p) => p.id === winnerId) ?? null;
}

/**
 * Should this player see the incoming-trade dialog?
 *   - there must be an offer
 *   - it must not be their own
 *   - they must not have already declined it (the offer stays open for the
 *     others until everyone declines or the offerer cancels)
 */
export function shouldShowTradeDialog(tradeOffer, myIndex, playerId) {
  if (!tradeOffer) return false;
  if (myIndex < 0 || tradeOffer.from === myIndex) return false;
  if (playerId && tradeOffer.responses?.[playerId] === 'decline') return false;
  return true;
}

/**
 * One line about this turn's dice, read from the game state rather than the
 * one-off `diceRolled` message, so it survives reloads and reconnects and
 * never shows last turn's roll on the next player's turn.
 *
 * The engine keeps `diceRoll` from the roll until End Turn, so whoever holds
 * the turn is the one who rolled.
 *
 *   "You rolled 3 + 5 = 8"  /  "Cora rolled 3 + 5 = 8"  /  "Roll to start your turn"
 *
 * Returns { text, total } (total is null for the "roll to start" prompt, so
 * the card can bold the number), or null when there's nothing to say: setup,
 * game over, or another player hasn't rolled yet (the turn card already names
 * whose turn it is). U12.
 */
export function rollSummary(game, myIndex) {
  if (!game || game.phase !== 'playing') return null;
  const roll = game.diceRoll;
  const current = game.currentPlayerIndex;
  const mine = Number.isInteger(myIndex) && myIndex >= 0 && current === myIndex;
  if (roll && Number.isFinite(roll.total)) {
    const dice = Number.isFinite(roll.die1) && Number.isFinite(roll.die2)
      ? `${roll.die1} + ${roll.die2} = ${roll.total}`
      : `${roll.total}`;
    const who = mine ? 'You' : (game.players?.[current]?.name ?? 'Someone');
    return { text: `${who} rolled ${dice}`, total: roll.total };
  }
  if (mine && game.turnPhase === 'roll') return { text: 'Roll to start your turn', total: null };
  return null;
}

/** Display names for the five resources, as the cards are labelled. */
export const RESOURCE_LABELS = {
  brick: 'Brick',
  lumber: 'Wood',
  wool: 'Sheep',
  grain: 'Hay',
  ore: 'Ore',
};

const label = (r) => RESOURCE_LABELS[r] ?? r;

/**
 * Toast for a roll the bank couldn't fully pay (F12). Official shortage
 * rule: nobody gets a resource the bank can't cover for everyone, unless a
 * single player is owed it, who takes what's left.
 */
export function bankShortageMessage(msg) {
  const parts = (msg?.shortages ?? []).map((s) =>
    s.paid > 0
      ? `only ${s.paid} ${label(s.resource)} left, so that's all that was paid`
      : `not enough ${label(s.resource)} for everyone, so nobody got any`
  );
  if (!parts.length) return null;
  return `Bank ran short: ${parts.join('; ')}.`;
}

/**
 * Why this table isn't an official Catan setup, or null when it is (F17).
 * The base game is for 3-4 players and the 5-6 player board for 5-6. Other
 * setups are allowed, just labelled.
 */
export function unofficialNote({ isExtended = false, playerCount = 0 } = {}) {
  if (playerCount === 2) {
    return 'Unofficial: Catan is made for 3 or more players. Two-player games use the same rules and run longer.';
  }
  if (isExtended && playerCount > 0 && playerCount < 5) {
    return `Unofficial: the 5-6 player board with ${playerCount} player${playerCount === 1 ? '' : 's'}. There's more room, so games run longer.`;
  }
  return null;
}

/**
 * The colour slot (0-5) to draw a player in. The server fixes each player's
 * colour when they join the lobby and keeps it through the seat shuffle at
 * start (U10); games saved before that fall back to the seat index.
 */
export function colorSeat(player, seatIndex) {
  return Number.isInteger(player?.colorIndex) ? player.colorIndex : seatIndex;
}

/** "Turn order: Dax → Cora → You", from the gameStarted message (U10). */
export function turnOrderMessage(turnOrder, myId) {
  if (!Array.isArray(turnOrder) || turnOrder.length === 0) return null;
  const names = [...turnOrder]
    .sort((a, b) => (a.turnOrder ?? 0) - (b.turnOrder ?? 0))
    .map((p) => (p.id === myId ? 'You' : p.name));
  return `Turn order: ${names.join(' \u2192 ')}`;
}

const DEV_CARD_NAMES = {
  knight: 'a Knight',
  roadBuilding: 'Road Building',
  yearOfPlenty: 'Year of Plenty',
  monopoly: 'Monopoly',
};

/**
 * Toast for a development card someone played (U34). Monopoly tells each
 * victim what they lost; everyone else hears the total.
 */
export function devCardMessage(game, msg, myId) {
  if (!msg?.cardType || msg.cardType === 'victoryPoint') return null;
  const isMe = msg.playerId && msg.playerId === myId;
  const who = isMe ? 'You' : (game?.players?.find((p) => p.id === msg.playerId)?.name ?? 'Someone');
  const head = `${who} played ${DEV_CARD_NAMES[msg.cardType] ?? msg.cardType}`;
  if (msg.cardType === 'monopoly' && msg.monopoly) {
    const { resource, total, takenFrom = [] } = msg.monopoly;
    const mine = takenFrom.find((t) => t.playerId === myId)?.amount ?? 0;
    if (!isMe && mine > 0) return `${head}: took your ${mine} ${label(resource)}`;
    return `${head}: took ${total} ${label(resource)}`;
  }
  if (msg.cardType === 'yearOfPlenty' && Array.isArray(msg.resources) && msg.resources.length === 2) {
    const [a, b] = msg.resources;
    return `${head}: took ${a === b ? `2 ${label(a)}` : `${label(a)} and ${label(b)}`}`;
  }
  if (msg.cardType === 'roadBuilding' && Number.isInteger(msg.freeRoads)) {
    return `${head}: ${msg.freeRoads} free road${msg.freeRoads === 1 ? '' : 's'}`;
  }
  return head;
}
