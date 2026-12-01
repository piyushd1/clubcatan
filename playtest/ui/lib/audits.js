/**
 * Automated mobile UI audits, run inside the page for every captured state.
 *
 * Thresholds follow platform guidance:
 *   - tap targets: 44×44 pt (Apple HIG), 48×48 dp (Material); WCAG 2.2
 *     target-size minimum is 24×24 CSS px
 *   - body text ≥ 16 px recommended, < 12 px flagged as hard to read
 *   - inputs < 16 px make iOS Safari zoom the page on focus
 *   - primary actions should be visible without scrolling and inside the
 *     lower, thumb-reachable half of the screen
 */

import AxeBuilder from '@axe-core/playwright';

export const THRESHOLDS = {
  tapMin: 44, // iOS HIG / WCAG 2.5.5 (AAA)
  tapMaterial: 48,
  tapWcagMin: 24, // WCAG 2.2 SC 2.5.8 (AA)
  tapSpacing: 8,
  textHardMin: 12,
  textComfort: 14,
  inputNoZoom: 16,
};

// Labels of the actions a player must find instantly on each screen.
export const PRIMARY_LABELS = [
  'Roll the Dice',
  'End Turn',
  'Confirm',
  'Start Expedition',
  'Start Planning',
  'Join',
  'Plan an Expedition',
  'Accept',
];

/** Runs in the browser. Must be self-contained (no closures over Node vars). */
function pageAudit({ T, PRIMARY }) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) return false;
    return r.bottom > 0 && r.right > 0 && r.top < document.documentElement.scrollHeight && r.left < vw;
  };
  const describe = (el) => {
    const label =
      el.getAttribute('aria-label') ||
      (el.innerText || el.value || el.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 40) ||
      el.tagName.toLowerCase();
    return label;
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) };
  };

  // ---------- HTML tap targets ----------
  const interactive = [
    ...document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="switch"], label[for]'),
  ].filter((el) => visible(el) && !el.disabled);
  const targets = interactive.map((el) => ({ el, label: describe(el), rect: rectOf(el) }));
  const smallTargets = targets
    .filter((t) => t.rect.w < T.tapMin || t.rect.h < T.tapMin)
    .map((t) => ({ label: t.label, w: t.rect.w, h: t.rect.h, belowWcagMin: t.rect.w < T.tapWcagMin || t.rect.h < T.tapWcagMin }));
  // Neighbouring targets closer than the spacing threshold (edge to edge).
  const crowded = [];
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      const a = targets[i].rect;
      const b = targets[j].rect;
      if (targets[i].el.contains(targets[j].el) || targets[j].el.contains(targets[i].el)) continue;
      const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
      const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
      const gap = Math.max(dx, dy);
      const small = a.w < T.tapMin || a.h < T.tapMin || b.w < T.tapMin || b.h < T.tapMin;
      if (small && gap < T.tapSpacing) crowded.push({ a: targets[i].label, b: targets[j].label, gap });
    }
  }

  // ---------- SVG board targets ----------
  let board = null;
  const svg = document.querySelector('svg[aria-label="Catan board"]');
  if (svg && visible(svg)) {
    const r = svg.getBoundingClientRect();
    const ctm = svg.getScreenCTM();
    const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
    const vertexHits = [...svg.querySelectorAll('circle[fill="transparent"]')];
    const vertexDiam = vertexHits.length ? Math.round(vertexHits[0].getBoundingClientRect().width) : null;
    const edgeHits = [...svg.querySelectorAll('line[stroke="transparent"]')];
    const edgeThickness = edgeHits.length ? Math.round(parseFloat(edgeHits[0].getAttribute('stroke-width')) * scale) : null;
    // Number token text height as rendered.
    const token = svg.querySelector('text');
    board = {
      cssWidth: Math.round(r.width),
      cssHeight: Math.round(r.height),
      viewportShare: +((Math.min(r.height, vh) * Math.min(r.width, vw)) / (vw * vh)).toFixed(2),
      scale: +scale.toFixed(3),
      hexSideCss: Math.round(56 * scale), // HEX.SIZE = 56 user units
      vertexTargetDiameterCss: vertexDiam,
      edgeTargetThicknessCss: edgeThickness,
      vertexTargets: vertexHits.length,
      edgeTargets: edgeHits.length,
      numberTokenTextPx: token ? Math.round(token.getBoundingClientRect().height) : null,
      fullyVisibleWithoutScroll: r.top >= 0 && r.bottom <= vh,
      // Drawn board content hidden under the sticky header at the current scroll.
      topHiddenUnderHeaderPx: (() => {
        const h = document.querySelector('header');
        const g = svg.querySelector('g');
        if (!h || !g || getComputedStyle(h).position !== 'sticky') return 0;
        return Math.max(0, Math.round(h.getBoundingClientRect().bottom - g.getBoundingClientRect().top));
      })(),
      pageScrollY: Math.round(window.scrollY),
      touchAction: getComputedStyle(svg).touchAction,
    };
  }

  // ---------- text legibility ----------
  const textSizes = { hard: [], small: [] };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seenParents = new Set();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent.trim();
    if (!text) continue;
    const el = node.parentElement;
    if (!el || seenParents.has(el) || !visible(el)) continue;
    seenParents.add(el);
    if (el.closest('svg')) continue; // board text measured separately
    const px = parseFloat(getComputedStyle(el).fontSize);
    const sample = { text: text.slice(0, 40), px };
    if (px < T.textHardMin) textSizes.hard.push(sample);
    else if (px < T.textComfort) textSizes.small.push(sample);
  }

  // ---------- inputs that trigger iOS zoom ----------
  const zoomInputs = [...document.querySelectorAll('input, select, textarea')]
    .filter(visible)
    .map((el) => ({ label: describe(el), px: parseFloat(getComputedStyle(el).fontSize) }))
    .filter((i) => i.px < T.inputNoZoom);

  // ---------- horizontal overflow ----------
  const docW = document.documentElement.scrollWidth;
  const overflowing = [];
  if (docW > vw + 1) {
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed') {
        overflowing.push({ tag: el.tagName.toLowerCase(), cls: (el.className?.baseVal ?? el.className ?? '').toString().slice(0, 60), right: Math.round(r.right) });
        if (overflowing.length > 5) break;
      }
    }
  }
  // Horizontal scrollers inside the page (e.g. player strip) that hide content.
  const clippedScrollers = [...document.querySelectorAll('*')]
    .filter((el) => {
      const cs = getComputedStyle(el);
      return (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 2 && visible(el);
    })
    .map((el) => ({ cls: el.className.toString().slice(0, 60), hiddenPx: el.scrollWidth - el.clientWidth }));

  // ---------- primary action visibility, occlusion, reach ----------
  const primary = [...document.querySelectorAll('button')]
    .filter((b) => visible(b) && PRIMARY.some((p) => (b.textContent || '').trim().toLowerCase().startsWith(p.toLowerCase())))
    .map((b) => {
      const r = b.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const inViewport = r.top >= 0 && r.bottom <= vh;
      const hit = inViewport ? document.elementFromPoint(cx, cy) : null;
      const occludedBy = inViewport && hit && !b.contains(hit) ? describe(hit.closest('nav,header,aside,div') || hit) : null;
      return {
        label: (b.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30),
        disabled: b.disabled,
        inViewportWithoutScroll: inViewport,
        scrollNeededPx: inViewport ? 0 : Math.round(r.bottom - vh),
        occludedBy,
        verticalPosition: +(cy / vh).toFixed(2), // 0 = top, 1 = bottom
        thumbReachable: cy / vh >= 0.5 && cy / vh <= 1,
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });

  // ---------- fixed chrome ----------
  const fixed = [...document.querySelectorAll('body *')]
    .filter((el) => {
      const p = getComputedStyle(el).position;
      return (p === 'fixed' || p === 'sticky') && visible(el);
    })
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName.toLowerCase(), label: el.getAttribute('aria-label') || '', top: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) };
    })
    .filter((f) => f.w >= vw * 0.6 && f.h > 0 && f.h < vh * 0.5); // full-width bars, not modal overlays
  const chromePx = fixed.reduce((a, f) => a + f.h, 0);

  // ---------- viewport meta ----------
  const meta = document.querySelector('meta[name="viewport"]')?.content || '';
  const zoomBlocked = /user-scalable\s*=\s*(no|0)/i.test(meta) || /maximum-scale\s*=\s*1(\.0)?\b/i.test(meta);

  return {
    viewport: { w: vw, h: vh, docHeight: document.documentElement.scrollHeight, verticalScrollScreens: +(document.documentElement.scrollHeight / vh).toFixed(2) },
    interactiveCount: targets.length,
    smallTargets,
    crowdedTargets: crowded.slice(0, 15),
    board,
    text: { hardToRead: textSizes.hard.slice(0, 15), hardCount: textSizes.hard.length, smallCount: textSizes.small.length },
    zoomInputs,
    horizontalOverflow: docW > vw + 1 ? { docWidth: docW, offenders: overflowing } : null,
    clippedScrollers,
    primary,
    fixedChrome: { bars: fixed, totalPx: chromePx, share: +(chromePx / vh).toFixed(2) },
    viewportMeta: { content: meta, zoomBlocked, viewportFitCover: /viewport-fit\s*=\s*cover/.test(meta) },
  };
}

/** Run DOM audits + axe on the current page state. */
export async function auditPage(page) {
  const dom = await page.evaluate(pageAudit, { T: THRESHOLDS, PRIMARY: PRIMARY_LABELS });
  let axe = null;
  try {
    const res = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
      .analyze();
    axe = res.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.length,
      samples: v.nodes.slice(0, 3).map((n) => ({ target: n.target.join(' '), summary: (n.failureSummary || '').split('\n').slice(0, 2).join(' ') })),
    }));
  } catch (err) {
    axe = [{ id: 'axe-error', impact: 'minor', help: String(err?.message || err), nodes: 0, samples: [] }];
  }
  return { ...dom, axe };
}

/**
 * Turn raw audit data into findings. Each finding is keyed by rule so the
 * report can aggregate the same issue across states and devices.
 */
export function findingsFromAudit(audit, ctx) {
  const out = [];
  const add = (severity, rule, detail) => out.push({ severity, rule, detail, ...ctx });

  const tiny = audit.smallTargets.filter((t) => t.belowWcagMin);
  if (tiny.length) add('high', 'tap-target-below-wcag-24px', tiny.map((t) => `${t.label} ${t.w}×${t.h}`).join('; '));
  const small = audit.smallTargets.filter((t) => !t.belowWcagMin);
  if (small.length) add('medium', 'tap-target-below-44px', small.map((t) => `${t.label} ${t.w}×${t.h}`).join('; '));
  if (audit.crowdedTargets.length) {
    add('low', 'tap-targets-crowded', audit.crowdedTargets.map((c) => `${c.a} ↔ ${c.b} (${c.gap}px)`).slice(0, 6).join('; '));
  }
  if (audit.board) {
    const b = audit.board;
    if (b.vertexTargetDiameterCss != null && b.vertexTargetDiameterCss < THRESHOLDS.tapMin) {
      add('high', 'board-vertex-target-small', `vertex tap disc ${b.vertexTargetDiameterCss}px (hex side ${b.hexSideCss}px, ${b.vertexTargets} targets)`);
    }
    if (b.edgeTargetThicknessCss != null && b.edgeTargetThicknessCss < THRESHOLDS.tapMin) {
      add('high', 'board-edge-target-thin', `edge tap band ${b.edgeTargetThicknessCss}px thick`);
    }
    if (b.numberTokenTextPx != null && b.numberTokenTextPx < THRESHOLDS.textHardMin) {
      add('medium', 'board-number-token-small', `number token text ${b.numberTokenTextPx}px tall`);
    }
    if (!b.fullyVisibleWithoutScroll) add('medium', 'board-not-fully-visible', `board ${b.cssWidth}×${b.cssHeight} does not fit the viewport`);
    if (b.topHiddenUnderHeaderPx > 8) {
      add('high', 'board-top-under-sticky-header', `top ${b.topHiddenUnderHeaderPx}px of the board is hidden under the sticky header (page scrollY=${b.pageScrollY})`);
    }
    if (b.viewportShare < 0.3) add('medium', 'board-too-small', `board fills ${Math.round(b.viewportShare * 100)}% of the screen`);
  }
  if (audit.text.hardCount) {
    add('medium', 'text-below-12px', `${audit.text.hardCount} text elements, e.g. ${audit.text.hardToRead.slice(0, 4).map((t) => `"${t.text}" ${t.px}px`).join(', ')}`);
  }
  if (audit.zoomInputs.length) add('medium', 'input-triggers-ios-zoom', audit.zoomInputs.map((i) => `${i.label} ${i.px}px`).join('; '));
  if (audit.horizontalOverflow) add('high', 'horizontal-overflow', `document ${audit.horizontalOverflow.docWidth}px wide in a ${audit.viewport.w}px viewport`);
  for (const s of audit.clippedScrollers) add('low', 'content-hidden-in-horizontal-scroller', `${s.hiddenPx}px hidden in .${s.cls}`);
  for (const p of audit.primary) {
    if (p.disabled) continue;
    if (!p.inViewportWithoutScroll) add('high', 'primary-action-below-fold', `"${p.label}" needs ${p.scrollNeededPx}px of scrolling`);
    else if (p.occludedBy) add('high', 'primary-action-occluded', `"${p.label}" is covered by ${p.occludedBy}`);
    else if (!p.thumbReachable) add('low', 'primary-action-out-of-thumb-zone', `"${p.label}" sits at ${Math.round(p.verticalPosition * 100)}% of screen height`);
  }
  if (audit.fixedChrome.share > 0.3) add('medium', 'fixed-chrome-heavy', `fixed/sticky bars take ${Math.round(audit.fixedChrome.share * 100)}% of the screen`);
  if (audit.viewportMeta.zoomBlocked) add('medium', 'pinch-zoom-blocked', audit.viewportMeta.content);
  for (const v of audit.axe || []) {
    const sev = v.impact === 'critical' || v.impact === 'serious' ? 'high' : v.impact === 'moderate' ? 'medium' : 'low';
    add(sev, `a11y:${v.id}`, `${v.help} (${v.nodes} nodes) e.g. ${v.samples[0]?.target ?? ''}`);
  }
  return out;
}
