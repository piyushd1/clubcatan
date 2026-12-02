/**
 * Cold-load performance on a throttled mid-range phone, plus PWA basics:
 * manifest, service worker, offline app shell.
 *
 * Throttling mirrors Lighthouse's mobile profile: 150 ms RTT, 1.6 Mbps down,
 * 750 kbps up, 4× CPU slowdown. Chromium only (CDP); WebKit gets PWA checks.
 *
 * Caveat: local `wrangler dev` serves assets without the production CDN's
 * caching/compression mix, so absolute numbers approximate a first visit.
 */

import { chromium, webkit } from 'playwright';

const ENGINES = { chromium, webkit };

export async function perfAndPwa(device, { baseUrl }) {
  const browser = await ENGINES[device.engine].launch();
  const context = await browser.newContext({ ...device.descriptor, baseURL: baseUrl, serviceWorkers: 'allow' });
  const page = await context.newPage();
  const result = { device: device.id, throttled: device.engine === 'chromium', metrics: {}, pwa: {}, findings: [] };
  const add = (severity, rule, detail) => result.findings.push({ severity, rule, detail, device: device.id, state: 'cold-load' });

  try {
    if (device.engine === 'chromium') {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: (1.6 * 1024 * 1024) / 8,
        uploadThroughput: (750 * 1024) / 8,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    }

    await page.addInitScript(() => {
      window.__perf = { lcp: 0, cls: 0, longTasks: 0, longTaskMs: 0 };
      try {
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) window.__perf.lcp = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value;
        }).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) {
            window.__perf.longTasks++;
            window.__perf.longTaskMs += e.duration;
          }
        }).observe({ type: 'longtask', buffered: true });
      } catch {
        /* observer type unsupported (WebKit) */
      }
    });

    const t0 = Date.now();
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Plan an Expedition' }).waitFor({ state: 'visible', timeout: 30000 });
    const interactiveMs = Date.now() - t0;
    await page.waitForTimeout(1500);

    const m = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const paints = Object.fromEntries(performance.getEntriesByType('paint').map((p) => [p.name, p.startTime]));
      const res = performance.getEntriesByType('resource');
      const bytes = (filter) => res.filter(filter).reduce((a, r) => a + (r.transferSize || r.encodedBodySize || 0), 0);
      return {
        fcpMs: Math.round(paints['first-contentful-paint'] ?? 0),
        lcpMs: Math.round(window.__perf?.lcp ?? 0),
        cls: +(window.__perf?.cls ?? 0).toFixed(3),
        longTasks: window.__perf?.longTasks ?? 0,
        longTaskMs: Math.round(window.__perf?.longTaskMs ?? 0),
        domContentLoadedMs: Math.round(nav?.domContentLoadedEventEnd ?? 0),
        loadMs: Math.round(nav?.loadEventEnd ?? 0),
        requests: res.length + 1,
        totalKB: Math.round((bytes(() => true) + (nav?.transferSize || 0)) / 1024),
        jsKB: Math.round(bytes((r) => /\.m?js(\?|$)/.test(r.name)) / 1024),
        cssKB: Math.round(bytes((r) => /\.css(\?|$)/.test(r.name)) / 1024),
        fontKB: Math.round(bytes((r) => /\.(woff2?|ttf|otf)(\?|$)/.test(r.name)) / 1024),
        imageKB: Math.round(bytes((r) => /\.(png|jpe?g|webp|svg|avif|gif)(\?|$)/.test(r.name)) / 1024),
      };
    });
    result.metrics = { ...m, interactiveMs };

    if (result.throttled) {
      if (m.lcpMs > 4000) add('high', 'perf-lcp-slow', `LCP ${m.lcpMs} ms on throttled mobile (good < 2500)`);
      else if (m.lcpMs > 2500) add('medium', 'perf-lcp-needs-work', `LCP ${m.lcpMs} ms on throttled mobile (good < 2500)`);
      if (interactiveMs > 5000) add('medium', 'perf-slow-to-interactive', `Landing buttons usable after ${interactiveMs} ms`);
      if (m.longTaskMs > 300) add('medium', 'perf-main-thread-blocked', `${m.longTasks} long tasks, ${m.longTaskMs} ms total on load`);
    }
    if (m.cls > 0.1) add('medium', 'perf-layout-shift', `CLS ${m.cls} (good < 0.1)`);
    if (m.totalKB > 1024) add('medium', 'perf-heavy-first-load', `${m.totalKB} KB transferred on first load`);

    // ---------- PWA ----------
    const manifestHref = await page.evaluate(() => document.querySelector('link[rel="manifest"]')?.href || null);
    result.pwa.manifestHref = manifestHref;
    if (!manifestHref) add('high', 'pwa-no-manifest', 'no <link rel="manifest">');
    else {
      const manifest = await page.evaluate((u) => fetch(u).then((r) => r.json()).catch(() => null), manifestHref);
      result.pwa.manifest = manifest
        ? {
            name: manifest.name,
            short_name: manifest.short_name,
            display: manifest.display,
            start_url: manifest.start_url,
            theme_color: manifest.theme_color,
            background_color: manifest.background_color,
            orientation: manifest.orientation,
            icons: (manifest.icons || []).map((i) => `${i.sizes}${i.purpose ? ` ${i.purpose}` : ''}`),
          }
        : null;
      const icons = manifest?.icons || [];
      if (!icons.some((i) => /512/.test(i.sizes))) add('medium', 'pwa-no-512-icon', 'manifest lacks a 512×512 icon');
      if (!icons.some((i) => /maskable/.test(i.purpose || ''))) add('low', 'pwa-no-maskable-icon', 'no maskable icon for Android adaptive launchers');
      if (!['standalone', 'fullscreen'].includes(manifest?.display)) add('medium', 'pwa-not-standalone', `display=${manifest?.display}`);
    }

    const sw = await page
      .evaluate(() =>
        navigator.serviceWorker
          ? Promise.race([navigator.serviceWorker.ready.then((r) => !!r.active), new Promise((r) => setTimeout(() => r(false), 10000))])
          : false
      )
      .catch(() => false);
    result.pwa.serviceWorkerActive = sw;
    if (!sw) add('high', 'pwa-no-service-worker', 'no active service worker after load');

    if (sw) {
      await page.reload({ waitUntil: 'load' });
      await context.setOffline(true);
      let offlineOk = false;
      try {
        await page.reload({ waitUntil: 'load', timeout: 15000 });
        offlineOk = await page.getByRole('button', { name: 'Plan an Expedition' }).isVisible({ timeout: 5000 });
      } catch {
        offlineOk = false;
      }
      result.pwa.offlineShell = offlineOk;
      if (!offlineOk) add('high', 'pwa-offline-shell-fails', 'reloading while offline does not render the app shell');
      else {
        // What does a player see if they try to play offline?
        await page.getByRole('button', { name: 'Plan an Expedition' }).tap();
        await page.getByPlaceholder('Name or nickname').fill('Offline');
        await page.getByRole('button', { name: 'Start Planning' }).tap();
        await page.waitForTimeout(4000);
        result.pwa.offlineCreateScreenshot = true;
        result.offlineCreateShot = await page.screenshot();
        const text = await page.evaluate(() => document.body.innerText.slice(0, 400));
        result.pwa.offlineCreateText = text.replace(/\s+/g, ' ');
      }
      await context.setOffline(false);
    }
  } finally {
    await browser.close();
  }
  return result;
}
