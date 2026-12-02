/**
 * Map engine keys (vertex / edge / hex) to on-screen points and tap them the
 * way a thumb would: touchscreen taps at the rendered position.
 *
 * Coordinates come from the client's own hex math, so a tap lands exactly
 * where the PWA draws the target.
 */

import { vertexPixel, edgeEndpoints, hexToPixel, parseVertexKey, parseEdgeKey, HEX } from '../../../client/src/lib/hex-math.js';

/** SVG user-space point → viewport CSS px, scrolling the board into view first. */
export async function toScreen(page, ux, uy) {
  return page.evaluate(
    ({ ux, uy }) => {
      const svg = document.querySelector('svg[aria-label="Catan board"]');
      if (!svg) return null;
      const pt = svg.createSVGPoint();
      pt.x = ux;
      pt.y = uy;
      // The tappable band: below the sticky header, above any fixed bottom bar.
      const band = () => {
        const header = document.querySelector('header');
        const top = (header ? header.getBoundingClientRect().bottom : 0) + 12;
        let bottom = window.innerHeight;
        for (const el of document.querySelectorAll('body *')) {
          const cs = getComputedStyle(el);
          if (cs.position !== 'fixed' || cs.pointerEvents === 'none') continue;
          const r = el.getBoundingClientRect();
          if (r.height > 0 && r.height < window.innerHeight * 0.5 && r.top > window.innerHeight * 0.5) bottom = Math.min(bottom, r.top);
        }
        return { top, bottom: bottom - 12 };
      };
      let p = pt.matrixTransform(svg.getScreenCTM());
      let b = band();
      if (p.y < b.top || p.y > b.bottom) {
        window.scrollBy(0, p.y - (b.top + b.bottom) / 2);
        p = pt.matrixTransform(svg.getScreenCTM());
        b = band();
      }
      return { x: p.x, y: p.y, clear: p.y >= b.top && p.y <= b.bottom };
    },
    { ux, uy }
  );
}

async function tapAt(page, pt) {
  if (!pt) return false;
  await page.touchscreen.tap(pt.x, pt.y);
  return true;
}

export async function tapVertex(page, vKey) {
  const v = parseVertexKey(vKey);
  const p = vertexPixel(v.q, v.r, v.dir, HEX.SIZE);
  return tapAt(page, await toScreen(page, p.x, p.y));
}

export async function tapEdge(page, eKey) {
  const e = parseEdgeKey(eKey);
  const { a, b } = edgeEndpoints(e.q, e.r, e.dir, HEX.SIZE);
  return tapAt(page, await toScreen(page, (a.x + b.x) / 2, (a.y + b.y) / 2));
}

/**
 * Tap a hex. `where: 'token'` taps the number token at the centre (what most
 * people do); 'body' taps the open terrain between token and edge.
 */
export async function tapHex(page, hKey, where = 'token') {
  return tapAt(page, await hexPoint(page, hKey, where));
}

/** On-screen point of a hex's token ('token') or open terrain ('body'). */
export async function hexPoint(page, hKey, where = 'token') {
  const [q, r] = hKey.split(',').map(Number);
  const c = hexToPixel(q, r, HEX.SIZE);
  const dy = where === 'token' ? 0 : HEX.SIZE * 0.6;
  return toScreen(page, c.x, c.y + dy);
}

/** On-screen point of a corner (vertex key). */
export async function vertexPoint(page, vKey) {
  const v = parseVertexKey(vKey);
  const p = vertexPixel(v.q, v.r, v.dir, HEX.SIZE);
  return toScreen(page, p.x, p.y);
}
