/**
 * Bot WebSocket client for playtesting.
 *
 * Wraps the ClubCatan JSON-envelope protocol (see party/server.js):
 *   send: { type, ackId, payload } → ack: { type:'_ack', ackId, ok, result|error }
 *   plus unsolicited broadcasts ('gameState', 'diceRolled', ...).
 *
 * Needs Node >= 22 (native WebSocket).
 */

export class BotClient {
  constructor(url, label) {
    this.url = url;
    this.label = label;
    this.ws = new WebSocket(url);
    this.pending = new Map();
    this.events = []; // { seq, type, data } of every non-ack message
    this.state = null; // latest gameState view for this bot
    this.stateSeq = 0; // bumped on every gameState received
    this.playerId = null;
    this.closed = false;

    this.ws.addEventListener('message', (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (m.type === '_ack') {
        const p = this.pending.get(m.ackId);
        if (!p) return;
        this.pending.delete(m.ackId);
        clearTimeout(p.timer);
        p.resolve(m.ok ? { ok: true, result: m.result } : { ok: false, error: m.error });
        return;
      }
      if (m.type === 'gameState') {
        this.state = m.state;
        this.stateSeq++;
      }
      this.events.push({ seq: this.events.length, type: m.type, data: m });
    });

    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true });
      this.ws.addEventListener(
        'error',
        () => reject(new Error(`${label}: socket error connecting to ${url}`)),
        { once: true }
      );
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
    });
  }

  /**
   * Send a message and await its ack. Resolves to { ok, result } or
   * { ok: false, error } — never rejects on a server-side rejection, so the
   * runner can treat rejections as data.
   */
  call(type, payload = {}, timeoutMs = 10000) {
    if (this.closed) return Promise.resolve({ ok: false, error: '__socket_closed__' });
    return new Promise((resolve) => {
      const ackId = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        this.pending.delete(ackId);
        resolve({ ok: false, error: `__timeout__: ${type}` });
      }, timeoutMs);
      this.pending.set(ackId, { resolve, timer });
      try {
        this.ws.send(JSON.stringify({ type, ackId, payload }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(ackId);
        resolve({ ok: false, error: `__send_failed__: ${err?.message}` });
      }
    });
  }

  /** Wait until stateSeq advances past `afterSeq` (a mutation broadcast landed). */
  waitForState(afterSeq, timeoutMs = 3000) {
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        if (this.stateSeq > afterSeq) return resolve(true);
        if (Date.now() - start > timeoutMs) return resolve(false);
        setTimeout(tick, 5);
      };
      tick();
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
