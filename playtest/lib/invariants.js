/**
 * Game-state invariant checks, run against per-player views during play.
 *
 * Every violation is a candidate engine/server bug: these are properties that
 * must hold after every successful mutation, regardless of strategy.
 */

import * as GL from '../../shared/gameLogic.js';
import { longestRoads } from './oracle.js';

const RES = ['brick', 'lumber', 'wool', 'grain', 'ore'];
const PHASES = ['waiting', 'setup', 'playing', 'finished'];
const TURN_PHASES = ['roll', 'main', 'robber', 'discard', 'specialBuild'];

/** Canonical key for an edge, collapsing the up-to-2 equivalent encodings. */
function canonicalEdge(eKey) {
  const m = eKey.match(/e_(-?\d+)_(-?\d+)_(\d+)/);
  if (!m) return eKey;
  const eq = GL.getEquivalentEdges(parseInt(m[1]), parseInt(m[2]), parseInt(m[3]));
  eq.sort((a, b) => a.q - b.q || a.r - b.r || a.dir - b.dir);
  return `e_${eq[0].q}_${eq[0].r}_${eq[0].dir}`;
}

/**
 * @param {object} view a getPlayerView result (myIndex === -1 for spectator)
 * @returns {Array<{rule: string, detail: string}>}
 */
export function checkInvariants(view) {
  const v = [];
  const bad = (rule, detail) => v.push({ rule, detail });

  if (!PHASES.includes(view.phase)) bad('phase-enum', `phase=${view.phase}`);
  if (!TURN_PHASES.includes(view.turnPhase)) bad('turnPhase-enum', `turnPhase=${view.turnPhase}`);
  if (
    !Number.isInteger(view.currentPlayerIndex) ||
    view.currentPlayerIndex < 0 ||
    view.currentPlayerIndex >= view.players.length
  ) {
    bad('currentPlayerIndex-range', `currentPlayerIndex=${view.currentPlayerIndex}`);
  }
  if ((view.winner != null) !== (view.phase === 'finished')) {
    bad('winner-phase', `winner=${view.winner} phase=${view.phase}`);
  }
  if (view.robber && !view.hexes[view.robber]) bad('robber-on-board', `robber=${view.robber}`);
  if (typeof view.devCardDeck !== 'number' || view.devCardDeck < 0) {
    bad('devCardDeck', `devCardDeck=${view.devCardDeck}`);
  }
  if (view.turnPhase === 'discard' && (!view.discardingPlayers || view.discardingPlayers.length === 0)) {
    bad('discard-without-discarders', 'turnPhase=discard but discardingPlayers empty');
  }

  // Board occupancy, per player piece conservation, and physical-duplicate checks.
  const boardSettlements = view.players.map(() => 0);
  const boardCities = view.players.map(() => 0);
  const boardRoads = view.players.map(() => 0);

  const occupiedVertices = [];
  for (const [vKey, vert] of Object.entries(view.vertices)) {
    if (!vert.building) continue;
    if (!['settlement', 'city'].includes(vert.building)) {
      bad('building-type', `${vKey}=${vert.building}`);
      continue;
    }
    if (!Number.isInteger(vert.owner) || vert.owner < 0 || vert.owner >= view.players.length) {
      bad('building-owner', `${vKey} owner=${vert.owner}`);
      continue;
    }
    occupiedVertices.push(vKey);
    if (vert.building === 'settlement') boardSettlements[vert.owner]++;
    else boardCities[vert.owner]++;
  }
  // No two occupied vertex entries may refer to the same physical corner.
  for (let i = 0; i < occupiedVertices.length; i++) {
    for (let j = i + 1; j < occupiedVertices.length; j++) {
      if (GL.areVerticesEqual(occupiedVertices[i], occupiedVertices[j])) {
        bad('duplicate-vertex-building', `${occupiedVertices[i]} ~ ${occupiedVertices[j]}`);
      }
    }
  }

  const seenEdges = new Map();
  for (const [eKey, edge] of Object.entries(view.edges)) {
    if (!edge.road) continue;
    if (!Number.isInteger(edge.owner) || edge.owner < 0 || edge.owner >= view.players.length) {
      bad('road-owner', `${eKey} owner=${edge.owner}`);
      continue;
    }
    boardRoads[edge.owner]++;
    const canon = canonicalEdge(eKey);
    if (seenEdges.has(canon)) bad('duplicate-edge-road', `${eKey} ~ ${seenEdges.get(canon)}`);
    seenEdges.set(canon, eKey);
  }

  const isOver = view.phase === 'finished';
  view.players.forEach((p, idx) => {
    const isSelf = idx === view.myIndex;

    // Privacy: the per-seat reconnect secret must never appear in any view.
    if ('secret' in p) bad('privacy-secret', `${p.name} view carries a seat secret`);
    // Privacy: the balanced-dice deck would reveal the coming rolls.
    if (idx === 0 && 'diceDeck' in view) bad('privacy-dice-deck', 'a view carries the balanced-dice deck');
    // Privacy: other players' hands must be masked to counts during play.
    if (!isOver && !isSelf) {
      if (typeof p.resources !== 'number') bad('privacy-resources', `${p.name} resources leaked`);
      if (typeof p.developmentCards !== 'number') bad('privacy-devcards', `${p.name} dev cards leaked`);
      if (p.hiddenVictoryPoints !== 0) bad('privacy-hiddenVP', `${p.name} hiddenVP=${p.hiddenVictoryPoints}`);
    }

    // Own hand (or everyone's, after the game) must be well-formed and non-negative.
    if (isSelf || isOver) {
      if (typeof p.resources === 'object') {
        for (const r of RES) {
          const n = p.resources[r];
          if (!Number.isInteger(n) || n < 0) bad('negative-resource', `${p.name} ${r}=${n}`);
        }
      }
    } else if (typeof p.resources === 'number' && p.resources < 0) {
      bad('negative-resource-total', `${p.name} total=${p.resources}`);
    }

    // Piece pools: pool + on-board === supply, pools never negative.
    if (p.settlements < 0 || p.cities < 0 || p.roads < 0) {
      bad('negative-piece-pool', `${p.name} s=${p.settlements} c=${p.cities} r=${p.roads}`);
    }
    if (view.phase !== 'waiting') {
      if (p.settlements + boardSettlements[idx] !== 5) {
        bad('settlement-conservation', `${p.name} pool=${p.settlements} board=${boardSettlements[idx]}`);
      }
      if (p.cities + boardCities[idx] !== 4) {
        bad('city-conservation', `${p.name} pool=${p.cities} board=${boardCities[idx]}`);
      }
      if (p.roads + boardRoads[idx] !== 15) {
        bad('road-conservation', `${p.name} pool=${p.roads} board=${boardRoads[idx]}`);
      }
    }

    // Public VP must equal what the board + achievements say.
    if (view.phase !== 'waiting' && !isOver) {
      const expected =
        boardSettlements[idx] +
        2 * boardCities[idx] +
        (p.hasLongestRoad ? 2 : 0) +
        (p.hasLargestArmy ? 2 : 0);
      if (p.victoryPoints !== expected) {
        bad('vp-mismatch', `${p.name} victoryPoints=${p.victoryPoints} expected=${expected}`);
      }
    }

    // Achievement flags must match the holder indices.
    if (p.hasLongestRoad !== (view.longestRoadPlayer === idx)) {
      bad('longest-road-flag', `${p.name} flag=${p.hasLongestRoad} holder=${view.longestRoadPlayer}`);
    }
    if (p.hasLargestArmy !== (view.largestArmyPlayer === idx)) {
      bad('largest-army-flag', `${p.name} flag=${p.hasLargestArmy} holder=${view.largestArmyPlayer}`);
    }
    if (view.largestArmyPlayer === idx && p.knightsPlayed < 3) {
      bad('largest-army-threshold', `${p.name} knights=${p.knightsPlayed}`);
    }
    if (view.longestRoadPlayer === idx && p.roadLength < 5) {
      bad('longest-road-threshold', `${p.name} roadLength=${p.roadLength}`);
    }
  });

  // Longest Road vs an independent trail search (official rules). Catches
  // over-counted forks and stale lengths after a settlement cuts a road.
  if (view.phase !== 'waiting') {
    const trails = longestRoads(view);
    view.players.forEach((p, idx) => {
      if (p.roadLength !== trails[idx]) {
        bad('road-length-oracle', `${p.name} engine roadLength=${p.roadLength}, official trail=${trails[idx]}`);
      }
    });
    const max = Math.max(...trails);
    const leaders = trails.map((t, i) => (t === max ? i : -1)).filter((i) => i >= 0);
    if (max >= 5 && leaders.length === 1 && view.longestRoadPlayer !== leaders[0]) {
      bad(
        'longest-road-holder-oracle',
        `${view.players[leaders[0]].name} has the unique longest trail (${max}) but holder=${view.longestRoadPlayer}`
      );
    }
    if (view.longestRoadPlayer != null && trails[view.longestRoadPlayer] < 5) {
      bad(
        'longest-road-holder-oracle',
        `${view.players[view.longestRoadPlayer].name} holds Longest Road with an official trail of ${trails[view.longestRoadPlayer]}`
      );
    }
  }

  // A declared winner must actually have the target VP (all revealed at game end).
  const target = view.settings?.victoryPoints ?? 10;
  if (isOver && view.winner) {
    const w = view.players.find((p) => p.id === view.winner);
    if (!w) bad('winner-unknown', `winner=${view.winner}`);
    else if (w.victoryPoints < target) bad('winner-below-target', `${w.name} vp=${w.victoryPoints} target=${target}`);
  }

  return v;
}
