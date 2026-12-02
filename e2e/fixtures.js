// @ts-check
/**
 * Shared fixtures for the e2e specs.
 *
 * `table` — bot seats over WebSocket (playtest/lib) that play every obligation
 *           not owed by the browser seat.
 * `app`   — helpers that drive the real PWA: create/join through the UI, read
 *           the localStorage session, drop the page's game socket to simulate
 *           a network blip, and wait for the server to catch up.
 */
import { test as base, expect } from '@playwright/test';
import { Table } from '../playtest/ui/lib/table.js';
import { BASE_URL } from '../playwright.config.js';

const WS_BASE = BASE_URL.replace(/^http/, 'ws');
export const UI_NAME = 'Tess';

export const roomCode = () =>
  'E2' + Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');

async function waitFor(pred, timeoutMs = 8000, stepMs = 60) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await pred();
    if (v) return v;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

export class App {
  constructor(page) {
    this.page = page;
    /** @type {any[]} live WebSocket routes for the game socket */
    this.sockets = [];
  }

  /** Install a WebSocket proxy so specs can drop the game socket on demand. */
  async interceptSockets() {
    this.blockReconnect = false;
    await this.page.routeWebSocket(/\/parties\/main\//, (ws) => {
      if (this.blockReconnect) {
        // Simulate no network: refuse the connection outright.
        ws.close({ code: 4002, reason: 'e2e offline' }).catch(() => {});
        return;
      }
      ws.connectToServer();
      this.sockets.push(ws);
    });
  }

  /** Go offline: drop the socket and refuse reconnects until goOnline(). */
  async goOffline() {
    this.blockReconnect = true;
    return this.dropSocket();
  }

  goOnline() {
    this.blockReconnect = false;
  }

  /** Bots play setup; the browser seat places its pieces through the UI. */
  async playSetup(table) {
    for (let guard = 0; guard < 40 && table.view?.phase === 'setup'; guard++) {
      if (table.uiObligation() === 'setup') {
        await expect(this.page.getByText(/Tap a vertex/)).toBeVisible({ timeout: 10_000 });
        const ok = await this.placeSetupViaUi(table);
        if (!ok) throw new Error('setup placement via UI failed');
      } else {
        await table.runBotsUntilUi({ timeoutMs: 15_000 });
      }
    }
  }

  /**
   * Create a game with two bots, play setup, and play on until the browser
   * seat owes a roll. Declines bot trade offers on the way.
   */
  async startAndPlayToRoll(table, session) {
    table.uiPlayerId = session.playerId;
    await table.addBots(2);
    await this.tapStart();
    await waitFor(() => table.view?.phase === 'setup');
    await this.playSetup(table);
    expect(table.view.phase).toBe('playing');
    for (let guard = 0; guard < 30 && table.uiObligation() !== 'roll'; guard++) {
      if (table.uiObligation() === 'trade-response') {
        await this.page.getByRole('button', { name: 'Decline' }).tap();
        await waitFor(() => table.uiObligation() !== 'trade-response', 5000);
      } else {
        await table.runBotsUntilUi({ timeoutMs: 30_000 });
      }
    }
    expect(table.uiObligation()).toBe('roll');
  }

  /**
   * What a tap at the centre of `locator` would hit, after scrolling it into
   * view. Returns a short "tag text" description of the topmost element.
   */
  async hitAtCentre(locator) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error('hitAtCentre: element has no box');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const hit = await this.page.evaluate(([px, py]) => {
      const el = document.elementFromPoint(px, py);
      return el ? `${el.tagName.toLowerCase()} ${(el.textContent || '').trim().slice(0, 30)}` : 'nothing';
    }, [x, y]);
    return { x, y, hit };
  }

  /** Close the page's game socket(s) from the client side, like a Wi-Fi blip. */
  async dropSocket() {
    const live = this.sockets.splice(0);
    for (const ws of live) {
      try { await ws.close({ code: 4001, reason: 'e2e network drop' }); } catch { /* already closed */ }
    }
    return live.length;
  }

  async dismissInstallHint() {
    const hint = this.page.locator('[aria-labelledby="pwa-install-title"]');
    if (await hint.isVisible().catch(() => false)) {
      await hint.getByRole('button', { name: 'Dismiss' }).tap().catch(() => {});
    }
  }

  async session() {
    return this.page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('clubcatan:session') || 'null'); } catch { return null; }
    });
  }

  /** Landing → create a game through the UI. Resolves with the session. */
  async createGame({ name = UI_NAME } = {}) {
    await this.page.goto('/');
    await this.page.getByRole('button', { name: /Plan an Expedition/ }).first().tap();
    await this.dismissInstallHint();
    await this.page.getByPlaceholder('Name or nickname').fill(name);
    await this.page.getByRole('button', { name: /Start Planning/ }).tap();
    await expect(this.page.getByText('Share to Invite')).toBeVisible({ timeout: 15_000 });
    const session = await waitFor(async () => {
      const s = await this.session();
      return s?.playerId ? s : null;
    });
    if (!session) throw new Error('createGame: session never stored a playerId');
    return session;
  }

  /** Landing → join an existing room through the UI. */
  async joinGame(code, { name = UI_NAME } = {}) {
    await this.page.goto(`/?room=${code}`);
    await this.dismissInstallHint();
    await this.page.getByPlaceholder('Name or nickname').fill(name);
    await this.page.getByRole('button', { name: /^Join/ }).last().tap();
  }

  async tapStart() {
    await this.page.getByRole('button', { name: /Start Expedition/ }).tap();
  }

  turnCard() {
    return this.page.getByText(/Your move|Your turn|is planning|Tap a vertex|Settlement placed/);
  }

  /** Wait until partysocket has reopened the game socket after a drop. */
  async waitReconnected(timeoutMs = 15_000) {
    const ok = await waitFor(() => this.sockets.length > 0, timeoutMs, 100);
    if (!ok) throw new Error('socket did not reconnect');
    await this.page.waitForTimeout(400); // let the client finish its open handshake
  }

  /**
   * Browser-seat setup placement: first legal corner + a touching side, tapped
   * on the SVG, then Confirm. Resolves true when the server accepted both.
   */
  async placeSetupViaUi(table) {
    const { tapVertex, tapEdge } = await import('../playtest/ui/lib/board.js');
    const GL = await import('../shared/gameLogic.js');
    const { isVertexOnEdge } = await import('../client/src/lib/hex-math.js');
    const v = table.view;
    const me = table.uiPlayerId;
    const ui = table.uiIndex;
    const vKey = Object.keys(v.vertices).find((k) => GL.canPlaceSettlement(v, me, k, true).valid);
    const sim = structuredClone(v);
    sim.setupTurn = { settlement: vKey, road: null };
    sim.vertices[vKey] = { building: 'settlement', owner: ui };
    const eKey = Object.keys(sim.edges).find((e) => isVertexOnEdge(vKey, e) && GL.canPlaceRoad(sim, me, e).valid);
    const myRoads = () => Object.values(table.view.edges).filter((e) => e.road && e.owner === ui).length;
    const before = myRoads();
    await tapVertex(this.page, vKey);
    await tapEdge(this.page, eKey);
    await this.page.getByRole('button', { name: 'Confirm' }).tap();
    return !!(await waitFor(() => myRoads() > before, 8000));
  }
}

export const test = base.extend({
  app: async ({ page }, use) => {
    const app = new App(page);
    await app.interceptSockets();
    await use(app);
  },
  /** Factory: `const table = tableFor(roomCode)`; every table is closed after the test. */
  tableFor: async ({}, use) => {
    const open = [];
    const make = (room) => {
      const t = new Table(WS_BASE, room);
      open.push(t);
      return t;
    };
    await use(make);
    for (const t of open) t.close();
  },
});

export { expect, waitFor, WS_BASE };
