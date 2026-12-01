/**
 * Independent rule oracles: re-derive facts from the raw board instead of
 * trusting what the engine cached. A mismatch with the engine means one of
 * them is wrong. Written against official Catan rules, not gameLogic.js
 * internals.
 */

import * as GL from '../../shared/gameLogic.js';

// Board geometry depends only on board type, so cache the vertex-key →
// physical-corner map per board size.
const cornerCache = new Map();

/** Map every vertex key to a canonical id for its physical corner. */
function cornerMap(view) {
  const keys = Object.keys(view.vertices);
  const cacheKey = `${keys.length}:${view.isExtended}`;
  if (cornerCache.has(cacheKey)) return cornerCache.get(cacheKey);
  const map = new Map();
  for (const k of keys) {
    if (map.has(k)) continue;
    map.set(k, k);
    for (const other of keys) {
      if (!map.has(other) && GL.areVerticesEqual(k, other)) map.set(other, k);
    }
  }
  cornerCache.set(cacheKey, map);
  return map;
}

function parseEdge(eKey) {
  const m = eKey.match(/^e_(-?\d+)_(-?\d+)_(\d)$/);
  return m ? { q: +m[1], r: +m[2], dir: +m[3] } : null;
}

/** The two corner ids at the ends of an edge (edge d joins vertex d and d+1). */
function edgeEnds(eKey, corners) {
  const e = parseEdge(eKey);
  if (!e) return null;
  const a = GL.vertexKey(e.q, e.r, e.dir);
  const b = GL.vertexKey(e.q, e.r, (e.dir + 1) % 6);
  return [corners.get(a) ?? a, corners.get(b) ?? b];
}

function canonicalEdge(eKey) {
  const e = parseEdge(eKey);
  if (!e) return eKey;
  const eq = GL.getEquivalentEdges(e.q, e.r, e.dir);
  eq.sort((x, y) => x.q - y.q || x.r - y.r || x.dir - y.dir);
  return GL.edgeKey(eq[0].q, eq[0].r, eq[0].dir);
}

/** corner id → owner index of the building standing there. */
function buildingsByCorner(view, corners) {
  const out = new Map();
  for (const [vKey, v] of Object.entries(view.vertices)) {
    if (v.building) out.set(corners.get(vKey) ?? vKey, v.owner);
  }
  return out;
}

/** owner index → list of [cornerA, cornerB] for each physical road. */
function roadsByOwner(view, corners) {
  const seen = new Set();
  const out = new Map();
  for (const [eKey, e] of Object.entries(view.edges)) {
    if (!e.road) continue;
    const canon = canonicalEdge(eKey);
    if (seen.has(canon)) continue;
    seen.add(canon);
    const ends = edgeEnds(eKey, corners);
    if (!ends) continue;
    if (!out.has(e.owner)) out.set(e.owner, []);
    out.get(e.owner).push(ends);
  }
  return out;
}

/**
 * Longest road per official rules: the longest trail (each road used at most
 * once, branches do not add up) that never passes THROUGH a corner holding an
 * opponent's building. A trail may still start or end at such a corner.
 */
export function longestRoads(view) {
  const corners = cornerMap(view);
  const buildings = buildingsByCorner(view, corners);
  const roads = roadsByOwner(view, corners);

  return view.players.map((_, owner) => {
    const mine = roads.get(owner) || [];
    if (mine.length === 0) return 0;
    const incident = new Map();
    mine.forEach(([a, b], i) => {
      if (!incident.has(a)) incident.set(a, []);
      if (!incident.has(b)) incident.set(b, []);
      incident.get(a).push(i);
      incident.get(b).push(i);
    });
    const blocked = (c) => buildings.has(c) && buildings.get(c) !== owner;
    const used = new Array(mine.length).fill(false);
    let best = 0;
    const walk = (at, len) => {
      if (len > best) best = len;
      if (blocked(at)) return;
      for (const i of incident.get(at) || []) {
        if (used[i]) continue;
        used[i] = true;
        const [a, b] = mine[i];
        walk(a === at ? b : a, len + 1);
        used[i] = false;
      }
    };
    mine.forEach(([a, b], i) => {
      used[i] = true;
      walk(b, 1); // start at a, head to b
      walk(a, 1); // start at b, head to a
      used[i] = false;
    });
    return best;
  });
}

/**
 * Official rule: a road must connect to the owner's own building, or to the
 * owner's own road at a corner that has no opponent building on it.
 * Returns null if legal, or a reason string.
 */
export function roadConnectionViolation(view, eKey, owner) {
  const corners = cornerMap(view);
  const buildings = buildingsByCorner(view, corners);
  const roads = roadsByOwner(view, corners).get(owner) || [];
  const ends = edgeEnds(eKey, corners);
  if (!ends) return null;
  const self = canonicalEdge(eKey);
  // The just-placed road is in `roads`; count other roads per corner.
  const otherRoadsAt = (c) =>
    roads.filter(([a, b]) => a === c || b === c).length - 1; // minus this road
  for (const c of ends) {
    if (buildings.get(c) === owner) return null;
    if (!buildings.has(c) && otherRoadsAt(c) > 0) return null;
  }
  return `road ${self} only connects through an opponent building`;
}
