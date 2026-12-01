/**
 * One browser session on one emulated device: page lifecycle, WebSocket
 * interception (to simulate network drops), console/page-error capture, and
 * capture() — screenshot + audits for each distinct UI state, once per device.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { auditPage, findingsFromAudit } from './audits.js';

const ENGINES = { chromium, webkit };

export class DeviceSession {
  constructor(device, { baseUrl, outDir, report, log }) {
    this.device = device;
    this.baseUrl = baseUrl;
    this.outDir = join(outDir, 'screenshots', device.id);
    mkdirSync(this.outDir, { recursive: true });
    this.report = report; // shared { states: [], findings: [], ... }
    this.log = log;
    this.captured = new Set();
    report.shotCounters ??= {};
    report.shotCounters[device.id] ??= 0;
    this.sockets = [];
  }

  async open({ withSocketControl = true } = {}) {
    this.browser = await ENGINES[this.device.engine].launch();
    this.context = await this.browser.newContext({
      ...this.device.descriptor,
      baseURL: this.baseUrl,
      permissions: this.device.engine === 'chromium' ? ['clipboard-read', 'clipboard-write'] : [],
    });
    this.page = await this.newPage(this.context, withSocketControl);
    return this.page;
  }

  async newPage(context, withSocketControl) {
    const page = await context.newPage();
    page.on('pageerror', (err) =>
      this.finding('high', 'js-page-error', String(err?.message || err).slice(0, 300), 'runtime')
    );
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Expected while a socket is deliberately dropped.
        if (/WebSocket|ERR_INTERNET_DISCONNECTED|net::/i.test(text)) return;
        this.finding('medium', 'console-error', text.slice(0, 300), 'runtime');
      }
    });
    if (withSocketControl) {
      // Proxy the game socket so the harness can drop it like a flaky network.
      await page.routeWebSocket(/\/parties\/main\//, (ws) => {
        ws.connectToServer();
        this.sockets.push(ws);
      });
    }
    return page;
  }

  /** Close the page's game socket(s) from the client side, as a network blip would. */
  async dropSocket() {
    const live = this.sockets.splice(0);
    for (const ws of live) {
      try {
        await ws.close({ code: 4001, reason: 'playtest network drop' });
      } catch {
        /* already closed */
      }
    }
    return live.length;
  }

  finding(severity, rule, detail, state, extra = {}) {
    this.report.findings.push({ severity, rule, detail, device: this.device.id, state, ...extra });
  }

  /**
   * Screenshot + audit the current screen once per (device, state). `force`
   * re-captures (e.g. evidence for a dead end).
   */
  async capture(state, { note = '', force = false, fullPage = false } = {}) {
    if (this.captured.has(state) && !force) return null;
    this.captured.add(state);
    await this.page.waitForTimeout(350); // let transitions settle
    const file = `${String(++this.report.shotCounters[this.device.id]).padStart(3, '0')}-${state}.png`;
    const path = join(this.outDir, file);
    await this.page.screenshot({ path, fullPage });
    let audit = null;
    try {
      audit = await auditPage(this.page);
    } catch (err) {
      this.finding('low', 'audit-failed', String(err?.message || err), state);
    }
    const rel = `screenshots/${this.device.id}/${file}`;
    const entry = { device: this.device.id, state, note, screenshot: rel, audit };
    this.report.states.push(entry);
    if (audit) {
      for (const f of findingsFromAudit(audit, { device: this.device.id, state, screenshot: rel })) this.report.findings.push(f);
    }
    this.log(`    📸 ${this.device.id} ${state}`);
    return entry;
  }

  async evidence(state) {
    const file = `${String(++this.report.shotCounters[this.device.id]).padStart(3, '0')}-${state}.png`;
    await this.page.screenshot({ path: join(this.outDir, file) });
    return `screenshots/${this.device.id}/${file}`;
  }

  async close() {
    await this.browser?.close();
  }
}

export function writeJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2));
}
