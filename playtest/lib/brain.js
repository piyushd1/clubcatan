/**
 * Bot decision logic ("brains") for playtesting.
 *
 * Bots import the game's own rules engine (shared/gameLogic.js) and run the
 * exported can* checks against their per-player view to enumerate legal moves.
 * The view returned by getPlayerView keeps the full public board (hexes,
 * vertices, edges, setupTurn, turnPhase, freeRoads, ...) and the bot's own
 * hand, so every own-move legality check works client-side. If the server ever
 * rejects a move the engine said was legal, that is a client/server desync —
 * the runner records it as a finding.
 */

import * as GL from '../../shared/gameLogic.js';

// Deterministic per-bot RNG so a run can be reproduced from its seed.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
const RES = ['brick', 'lumber', 'wool', 'grain', 'ore'];
const COSTS = GL.BUILDING_COSTS;

const me = (view) => view.players[view.myIndex];

const sum = (map) => Object.values(map || {}).reduce((a, b) => a + b, 0);

function canAfford(resources, cost) {
  return Object.entries(cost).every(([k, n]) => (resources[k] || 0) >= n);
}

function missing(resources, cost) {
  const out = {};
  for (const [k, n] of Object.entries(cost)) {
    const short = n - (resources[k] || 0);
    if (short > 0) out[k] = short;
  }
  return out;
}

/** Production value of a vertex = summed pips of its adjacent hexes. */
export function vertexScore(view, vKey) {
  const hexes = GL.getVertexAdjacentHexes(view, vKey);
  return hexes.reduce((acc, h) => acc + (h.number ? PIPS[h.number] || 0 : 0), 0);
}

export function legalSettlementSpots(view, playerId, isSetup) {
  const spots = [];
  for (const vKey of Object.keys(view.vertices)) {
    if (GL.canPlaceSettlement(view, playerId, vKey, isSetup).valid) spots.push(vKey);
  }
  return spots;
}

/** Spots the player could settle once they can pay (board-legal, cost ignored). */
export function reachableSettlementSpots(view, playerId) {
  const spots = [];
  for (const vKey of Object.keys(view.vertices)) {
    const r = GL.canPlaceSettlement(view, playerId, vKey, false);
    if (r.valid || r.error === 'Not enough resources') spots.push(vKey);
  }
  return spots;
}

export function legalRoadSpots(view, playerId) {
  const spots = [];
  for (const eKey of Object.keys(view.edges)) {
    if (GL.canPlaceRoad(view, playerId, eKey).valid) spots.push(eKey);
  }
  return spots;
}

/** Settlements this player currently has on the board (owner view-relative). */
function mySettlementsOnBoard(view) {
  const out = [];
  for (const [vKey, v] of Object.entries(view.vertices)) {
    if (v.building === 'settlement' && v.owner === view.myIndex) out.push(vKey);
  }
  return out;
}

/** What should this bot buy next? Drives trades and discards. */
function nextGoal(view) {
  const p = me(view);
  if (mySettlementsOnBoard(view).length > 0 && p.cities > 0) return 'city';
  if (p.settlements > 0) return 'settlement';
  if (view.devCardDeck > 0) return 'developmentCard';
  return 'road';
}

export class Brain {
  /**
   * @param {string} strategy builder | random | aggro | trader
   * @param {number} seed
   */
  constructor(strategy, seed) {
    this.strategy = strategy;
    this.rng = mulberry32(seed);
    this.turnMemory = { proposedTrade: false, lastTurnKey: null };
  }

  resetTurnMemory(turnKey) {
    if (this.turnMemory.lastTurnKey !== turnKey) {
      this.turnMemory = { proposedTrade: false, lastTurnKey: turnKey };
    }
  }

  pick(arr) {
    return arr[Math.floor(this.rng() * arr.length)];
  }

  best(arr, scoreFn) {
    if (arr.length === 0) return null;
    if (this.strategy === 'random') return this.pick(arr);
    let best = arr[0];
    let bestScore = -Infinity;
    for (const x of arr) {
      const s = scoreFn(x) + this.rng() * 0.25; // tie-break jitter
      if (s > bestScore) {
        bestScore = s;
        best = x;
      }
    }
    return best;
  }

  // ---------- setup ----------

  chooseSetupSettlement(view, playerId) {
    const spots = legalSettlementSpots(view, playerId, true);
    return this.best(spots, (v) => vertexScore(view, v));
  }

  chooseSetupRoad(view, playerId) {
    const spots = legalRoadSpots(view, playerId);
    return this.pick(spots) ?? null;
  }

  // ---------- robber / discard ----------

  chooseDiscard(view, count) {
    // Drop from the largest piles first, lightly protecting the next goal.
    const p = me(view);
    const hand = { ...p.resources };
    const goalCost = COSTS[nextGoal(view)] || {};
    const out = {};
    for (let i = 0; i < count; i++) {
      const order = RES.filter((r) => (hand[r] || 0) > 0).sort(
        (a, b) =>
          (hand[b] || 0) - (goalCost[b] || 0) * 0.5 - ((hand[a] || 0) - (goalCost[a] || 0) * 0.5)
      );
      const r = this.strategy === 'random' ? this.pick(order) : order[0];
      if (!r) break;
      hand[r]--;
      out[r] = (out[r] || 0) + 1;
    }
    return out;
  }

  chooseRobberHex(view) {
    const myIdx = view.myIndex;
    // Friendly robber: skip hexes the server would refuse.
    const blocked = new Set(view.robberBlocked ?? []);
    const candidates = Object.keys(view.hexes).filter((h) => h !== view.robber && !blocked.has(h));
    const score = (hKey) => {
      const hex = view.hexes[hKey];
      const owners = GL.getPlayersOnHex(view, hKey, null);
      const mine = owners.includes(myIdx);
      const opponents = owners.filter((o) => o !== myIdx).length;
      if (mine && this.strategy !== 'random') return -100; // never block self
      const pips = hex.number ? PIPS[hex.number] || 0 : 0;
      return opponents * 3 + pips;
    };
    return this.best(candidates, score);
  }

  /** candidates: [{id, name, hasResources}] from the getPlayersOnHex query. */
  chooseSteal(candidates) {
    const withCards = candidates.filter((c) => c.hasResources);
    if (withCards.length === 0) return null;
    return this.pick(withCards).id;
  }

  // ---------- dev cards ----------

  playableDevCards(view) {
    if (view.devCardPlayedThisTurn) return [];
    const cards = me(view).developmentCards;
    if (!Array.isArray(cards)) return [];
    return cards.filter((c) => c !== 'victoryPoint');
  }

  /** Play a knight before rolling? Only when the robber sits on our hex. */
  preRollDevCard(view) {
    const cards = this.playableDevCards(view);
    if (!cards.includes('knight')) return null;
    const robberOwners = GL.getPlayersOnHex(view, view.robber, null);
    if (robberOwners.includes(view.myIndex) && this.rng() < 0.9) {
      return { cardType: 'knight', params: {} };
    }
    if (this.strategy === 'aggro' && this.rng() < 0.2) return { cardType: 'knight', params: {} };
    return null;
  }

  monopolyResource(view) {
    const goalCost = COSTS[nextGoal(view)] || COSTS.settlement;
    const need = missing(me(view).resources, goalCost);
    const keys = Object.keys(need);
    return keys.length ? this.pick(keys) : this.pick(RES);
  }

  /** Two picks the bank can cover (Year of Plenty is one action, F20). */
  yearOfPlentyResources(view) {
    const bank = { ...(view.bank ?? {}) };
    const out = [];
    for (let i = 0; i < 2; i++) {
      const goalCost = COSTS[nextGoal(view)] || COSTS.settlement;
      const need = Object.keys(missing(me(view).resources, goalCost)).filter((r) => (bank[r] ?? 1) > 0);
      const any = RES.filter((r) => (bank[r] ?? 1) > 0);
      const r = need.length ? this.pick(need) : this.pick(any);
      if (!r) return null;
      out.push(r);
      if (bank[r] !== undefined) bank[r]--;
    }
    return out;
  }

  // ---------- main phase ----------

  /**
   * One main-phase action. Returns { type, payload } or null for endTurn.
   * The runner executes it, waits for the new state, and asks again.
   */
  mainAction(view, playerId) {
    const p = me(view);
    const resources = p.resources;

    // Obligations created by dev cards come first.
    if (view.freeRoads > 0) {
      const spot = this.pick(legalRoadSpots(view, playerId));
      if (spot) return { type: 'placeRoad', payload: { edgeKey: spot } };
      // No legal spot for a free road: fall through (engine keeps freeRoads;
      // the runner will flag it if this ever blocks ending the turn).
    }

    if (this.strategy === 'random') return this.randomMainAction(view, playerId);

    // 1. City
    if (canAfford(resources, COSTS.city) && p.cities > 0) {
      const spot = this.best(mySettlementsOnBoard(view), (v) => vertexScore(view, v));
      if (spot) return { type: 'upgradeToCity', payload: { vertexKey: spot } };
    }

    // 2. Settlement
    if (canAfford(resources, COSTS.settlement) && p.settlements > 0) {
      const spots = legalSettlementSpots(view, playerId, false);
      const spot = this.best(spots, (v) => vertexScore(view, v));
      if (spot) return { type: 'placeSettlement', payload: { vertexKey: spot } };
    }

    // 3. Dev card play (one per turn)
    const playable = this.playableDevCards(view);
    if (playable.length > 0 && this.rng() < (this.strategy === 'aggro' ? 0.8 : 0.4)) {
      const card = this.pick(playable);
      if (card === 'knight') return { type: 'playDevCard', payload: { cardType: 'knight', params: {} } };
      if (card === 'roadBuilding' && p.roads >= 2) {
        return { type: 'playDevCard', payload: { cardType: 'roadBuilding', params: {} } };
      }
      if (card === 'yearOfPlenty') {
        const resources = this.yearOfPlentyResources(view);
        if (resources) return { type: 'playDevCard', payload: { cardType: 'yearOfPlenty', params: { resources } } };
      }
      if (card === 'monopoly') {
        return {
          type: 'playDevCard',
          payload: { cardType: 'monopoly', params: { resource: this.monopolyResource(view) } },
        };
      }
    }

    // 4. Buy dev card
    const devAffinity = this.strategy === 'aggro' ? 0.8 : 0.35;
    if (canAfford(resources, COSTS.developmentCard) && view.devCardDeck > 0 && this.rng() < devAffinity) {
      return { type: 'buyDevCard', payload: {} };
    }

    // 5. Road toward expansion
    if (canAfford(resources, COSTS.road) && p.roads > 0) {
      const noSettlementSpot = reachableSettlementSpots(view, playerId).length === 0;
      const wantRoad = noSettlementSpot || this.rng() < 0.3;
      if (wantRoad && p.settlements > 0) {
        const spot = this.pick(legalRoadSpots(view, playerId));
        if (spot) return { type: 'placeRoad', payload: { edgeKey: spot } };
      }
    }

    // 6. Bank trade toward the goal
    const goal = nextGoal(view);
    const goalCost = COSTS[goal];
    const need = missing(resources, goalCost);
    const needKeys = Object.keys(need);
    // Only ask the bank for what it still holds (finite bank, F12).
    const want = needKeys.find((r) => (view.bank?.[r] ?? 1) > 0);
    if (want) {
      for (const give of RES) {
        if (needKeys.includes(give)) continue;
        const ratio = view.tradeRatios?.[give] ?? 4;
        const reserve = goalCost[give] || 0;
        if ((resources[give] || 0) - reserve >= ratio) {
          return {
            type: 'bankTrade',
            payload: { giveResource: give, giveAmount: ratio, getResource: want },
          };
        }
      }
    }

    // 7. Player trade (once per turn; trader strategy leans on it)
    const tradeAffinity = this.strategy === 'trader' ? 0.8 : 0.25;
    if (!this.turnMemory.proposedTrade && needKeys.length > 0 && this.rng() < tradeAffinity) {
      const surplus = RES.filter((r) => !needKeys.includes(r) && (resources[r] || 0) - (goalCost[r] || 0) >= 1);
      if (surplus.length > 0) {
        this.turnMemory.proposedTrade = true;
        return {
          type: 'proposeTrade',
          payload: { offer: { [this.pick(surplus)]: 1 }, request: { [needKeys[0]]: 1 } },
        };
      }
    }

    return null; // endTurn
  }

  randomMainAction(view, playerId) {
    const p = me(view);
    const resources = p.resources;
    const actions = [];
    if (canAfford(resources, COSTS.city) && p.cities > 0) {
      const spots = mySettlementsOnBoard(view);
      if (spots.length) actions.push({ type: 'upgradeToCity', payload: { vertexKey: this.pick(spots) } });
    }
    if (canAfford(resources, COSTS.settlement) && p.settlements > 0) {
      const spots = legalSettlementSpots(view, playerId, false);
      if (spots.length) actions.push({ type: 'placeSettlement', payload: { vertexKey: this.pick(spots) } });
    }
    if (canAfford(resources, COSTS.road) && p.roads > 0) {
      const spots = legalRoadSpots(view, playerId);
      if (spots.length) actions.push({ type: 'placeRoad', payload: { edgeKey: this.pick(spots) } });
    }
    if (canAfford(resources, COSTS.developmentCard) && view.devCardDeck > 0) {
      actions.push({ type: 'buyDevCard', payload: {} });
    }
    for (const card of this.playableDevCards(view)) {
      if (card === 'monopoly') {
        actions.push({
          type: 'playDevCard',
          payload: { cardType: 'monopoly', params: { resource: this.pick(RES) } },
        });
      } else if (card === 'roadBuilding') {
        if (p.roads >= 2) actions.push({ type: 'playDevCard', payload: { cardType: card, params: {} } });
      } else if (card === 'yearOfPlenty') {
        const resources = this.yearOfPlentyResources(view);
        if (resources) actions.push({ type: 'playDevCard', payload: { cardType: card, params: { resources } } });
      } else {
        actions.push({ type: 'playDevCard', payload: { cardType: card, params: {} } });
      }
    }
    for (const give of RES) {
      const ratio = view.tradeRatios?.[give] ?? 4;
      if ((resources[give] || 0) >= ratio) {
        const gets = RES.filter((r) => r !== give && (view.bank?.[r] ?? 1) > 0);
        if (!gets.length) continue;
        actions.push({
          type: 'bankTrade',
          payload: { giveResource: give, giveAmount: ratio, getResource: this.pick(gets) },
        });
      }
    }
    // Weight endTurn so games converge.
    if (actions.length === 0 || this.rng() < 0.35) return null;
    return this.pick(actions);
  }

  /** Special Building Phase: build/buy only — no trades, no dev card play. */
  specialBuildAction(view, playerId) {
    const p = me(view);
    const resources = p.resources;
    if (canAfford(resources, COSTS.city) && p.cities > 0) {
      const spot = this.best(mySettlementsOnBoard(view), (v) => vertexScore(view, v));
      if (spot) return { type: 'upgradeToCity', payload: { vertexKey: spot } };
    }
    if (canAfford(resources, COSTS.settlement) && p.settlements > 0) {
      const spot = this.best(legalSettlementSpots(view, playerId, false), (v) => vertexScore(view, v));
      if (spot) return { type: 'placeSettlement', payload: { vertexKey: spot } };
    }
    if (canAfford(resources, COSTS.road) && p.roads > 0 && this.rng() < 0.5) {
      const spot = this.pick(legalRoadSpots(view, playerId));
      if (spot) return { type: 'placeRoad', payload: { edgeKey: spot } };
    }
    if (canAfford(resources, COSTS.developmentCard) && view.devCardDeck > 0 && this.rng() < 0.5) {
      return { type: 'buyDevCard', payload: {} };
    }
    return null; // endSpecialBuild
  }

  /** Accept a trade only when it is payable and roughly favourable. */
  respondToTrade(view) {
    const offer = view.tradeOffer;
    if (!offer) return false;
    const p = me(view);
    const payable = Object.entries(offer.request).every(([k, n]) => (p.resources[k] || 0) >= n);
    if (!payable) return false;
    const goalCost = COSTS[nextGoal(view)] || {};
    const need = missing(p.resources, goalCost);
    const offerHelps = Object.keys(offer.offer).some((k) => need[k] > 0);
    const fair = sum(offer.offer) >= sum(offer.request);
    if (this.strategy === 'random') return this.rng() < 0.5;
    return (offerHelps && fair) || (fair && this.rng() < 0.3);
  }
}
