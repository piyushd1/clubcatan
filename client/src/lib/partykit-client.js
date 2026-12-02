import PartySocket from 'partysocket';

/**
 * Thin wrapper around `partysocket` that adds a Promise-returning RPC on top of
 * the JSON envelope protocol our server speaks:
 *
 *   Client -> { type, ackId?, payload }
 *   Server -> { type: '_ack', ackId, ok, result|error }       (for calls)
 *          -> { type: '<event>', ... }                         (broadcasts)
 *          -> { type: 'gameState', state }                     (per-player view)
 *
 * Seat binding. The server knows which seat a socket represents only after
 * that socket sends `createGame`, `joinGame`, `joinAsSpectator` or
 * `reconnect`. partysocket reconnects transparently (Wi-Fi blip, phone wake,
 * app switch), and every new socket starts unbound. So on EVERY `open`, if we
 * hold an identity, we re-bind before anything else, and game actions wait
 * for that bind. This is the fix for F03: before, re-binding happened once
 * per session and a reconnected phone was "Not in a game" until a reload.
 *
 * Offline behaviour. Nothing is queued while the socket is down
 * (`maxEnqueuedMessages: 0`): a tap made offline fails at once with `OFFLINE`
 * instead of replaying minutes later out of context.
 */

/**
 * Resolve the WebSocket host for the current environment.
 *
 *  - Explicit `VITE_PARTY_HOST` always wins (for staging overrides).
 *  - Vite HMR dev server on :5173 → the Worker is served separately by
 *    `wrangler dev` on :8787, so point there.
 *  - Anything else (production, or `wrangler dev` serving the built client
 *    itself) → same origin. partysocket picks ws:// or wss:// from the page.
 */
const DEFAULT_HOST = (() => {
  if (import.meta.env.VITE_PARTY_HOST) return import.meta.env.VITE_PARTY_HOST;
  if (typeof window === 'undefined') return 'localhost:8787';
  const { hostname, host, port } = window.location;
  if (port === '5173') return `${hostname}:8787`;
  return host;
})();

/** A call with no ack in this long fails, and the socket is recycled. */
export const CALL_TIMEOUT_MS = 12_000;
/** Liveness ping while the page is visible; catches half-open sockets. */
const PING_INTERVAL_MS = 20_000;
const PING_TIMEOUT_MS = 5_000;
/** How long a game action waits for an in-progress re-bind before failing. */
const BIND_WAIT_MS = 6_000;

/** Error messages the UI can recognise. */
export const OFFLINE = 'OFFLINE';
export const TIMEOUT = 'TIMEOUT';

/** Calls that establish (or don't need) a seat binding. */
const BINDING_TYPES = new Set(['createGame', 'joinGame', 'joinAsSpectator', 'reconnect', 'ping']);

let currentClient = null;

export function getClient() {
  return currentClient;
}

/**
 * @param {string} roomCode
 * @param {object} opts
 * @param {() => ({playerId: string, secret?: string} | {spectator: true, name: string} | null)} [opts.getIdentity]
 *        Read the current identity at bind time (so a later create/join is seen).
 * @param {(result: any) => void} [opts.onBound]   re-bind succeeded (result has gameState)
 * @param {(err: Error) => void} [opts.onBindError] re-bind was rejected or failed
 */
export function openRoom(roomCode, { host = DEFAULT_HOST, getIdentity, onBound, onBindError } = {}) {
  // Close any prior room — we only keep one room open at a time.
  currentClient?.close();
  const client = createClient(roomCode, host, { getIdentity, onBound, onBindError });
  currentClient = client;
  return client;
}

export function closeRoom() {
  currentClient?.close();
  currentClient = null;
}

function createClient(roomCode, host, { getIdentity = () => null, onBound, onBindError }) {
  const pending = new Map(); // ackId -> { resolve, reject, timer }
  const listeners = new Set();
  const statusListeners = new Set();
  let opened = false;
  let bound = false;
  let bindPromise = null; // in-flight re-bind, if any
  let closedByUs = false;
  let pingTimer = null;

  const socket = new PartySocket({
    host,
    room: roomCode,
    maxEnqueuedMessages: 0,
  });

  const emitStatus = () => {
    const s = { open: opened, bound };
    for (const fn of statusListeners) {
      try { fn(s); } catch (err) { console.error('[partykit] status listener threw', err); }
    }
  };

  // ---------- low-level request/ack ----------

  function rawCall(type, payload = {}, timeoutMs = CALL_TIMEOUT_MS) {
    const ackId = cryptoRandomId();
    return new Promise((resolve, reject) => {
      if (!opened) return reject(new Error(OFFLINE));
      const timer = setTimeout(() => {
        pending.delete(ackId);
        reject(new Error(TIMEOUT));
        // No answer in this long usually means a half-open socket (Wi-Fi to
        // cellular handoff). Recycle it; the new socket re-binds itself.
        if (!closedByUs) socket.reconnect();
      }, timeoutMs);
      pending.set(ackId, { resolve, reject, timer });
      try {
        socket.send(JSON.stringify({ type, ackId, payload }));
      } catch (err) {
        clearTimeout(timer);
        pending.delete(ackId);
        reject(err);
      }
    });
  }

  // ---------- seat binding ----------

  /** Send the identity's binding call on the current socket. */
  function rebind() {
    const identity = getIdentity();
    if (!identity) return Promise.resolve(null);
    if (bindPromise) return bindPromise;
    const call = identity.spectator
      ? rawCall('joinAsSpectator', { playerName: identity.name })
      : rawCall('reconnect', { playerId: identity.playerId, secret: identity.secret });
    bindPromise = call.then(
      (result) => {
        bindPromise = null;
        bound = true;
        emitStatus();
        onBound?.(result);
        return result;
      },
      (err) => {
        bindPromise = null;
        bound = false;
        emitStatus();
        onBindError?.(err);
        throw err;
      }
    );
    return bindPromise;
  }

  /** Wait (briefly) for the socket to be bound before a game action. */
  async function ensureBound() {
    if (bound) return;
    if (!getIdentity()) return; // fresh create/join flow: nothing to bind yet
    if (!opened) throw new Error(OFFLINE);
    const wait = bindPromise ?? rebind();
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error(OFFLINE)), BIND_WAIT_MS));
    await Promise.race([wait, timeout]);
    if (!bound) throw new Error(OFFLINE);
  }

  // ---------- socket events ----------

  const onOpen = () => {
    opened = true;
    bound = false;
    emitStatus();
    rebind().catch(() => { /* surfaced via onBindError */ });
    startPinging();
  };

  const onClose = () => {
    opened = false;
    bound = false;
    bindPromise = null;
    stopPinging();
    // Calls in flight on the dead socket will never be answered.
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(OFFLINE));
      pending.delete(id);
    }
    emitStatus();
  };

  const onMessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); }
    catch { return; }

    if (msg.type === '_ack' && msg.ackId) {
      const entry = pending.get(msg.ackId);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(msg.ackId);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(typeof msg.error === 'string' ? msg.error : 'Request failed'));
      return;
    }

    for (const fn of listeners) {
      try { fn(msg); }
      catch (err) { console.error('[partykit] listener threw', err); }
    }
  };

  socket.addEventListener('open', onOpen);
  socket.addEventListener('close', onClose);
  socket.addEventListener('message', onMessage);

  // ---------- liveness: wake, network return, periodic ping ----------

  function ping() {
    if (!opened) return;
    rawCall('ping', {}, PING_TIMEOUT_MS).catch(() => { /* rawCall recycles the socket on timeout */ });
  }

  function startPinging() {
    stopPinging();
    pingTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') ping();
    }, PING_INTERVAL_MS);
  }

  function stopPinging() {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
  }

  /** Phone woke up or the network came back: don't wait for backoff. */
  const onWake = () => {
    if (closedByUs) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (opened) ping();
    else socket.reconnect();
  };

  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);
  }

  // ---------- public API ----------

  /** Fire-and-forget. Dropped while offline (nothing is queued). */
  function send(type, payload = {}) {
    if (!opened) return;
    socket.send(JSON.stringify({ type, payload }));
  }

  /**
   * Promise-based RPC. Resolves with the server's `result`; rejects with
   * Error(OFFLINE) when disconnected, Error(TIMEOUT) when unanswered, or the
   * server's error message. A "Not in a game" answer while we hold an
   * identity means the socket lost its binding: re-bind once and retry once.
   */
  async function call(type, payload = {}) {
    if (!opened) throw new Error(OFFLINE);
    if (!BINDING_TYPES.has(type)) await ensureBound();
    try {
      return await rawCall(type, payload);
    } catch (err) {
      if (err?.message === 'Not in a game' && getIdentity() && opened) {
        bound = false;
        await rebind();
        return rawCall(type, payload);
      }
      throw err;
    }
  }

  /**
   * The caller just bound this socket itself (createGame/joinGame/
   * joinAsSpectator succeeded). Future reopens re-bind via getIdentity().
   */
  function markBound() {
    bound = true;
    emitStatus();
  }

  /** Drop the current socket and connect again now (manual Retry, backoff retry). */
  function reconnectNow() {
    if (!closedByUs) socket.reconnect();
  }

  function onAny(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function onStatus(fn) {
    statusListeners.add(fn);
    fn({ open: opened, bound });
    return () => statusListeners.delete(fn);
  }

  function close() {
    closedByUs = true;
    opened = false; // a closed client must never look usable (isOpen)
    bound = false;
    stopPinging();
    socket.removeEventListener('open', onOpen);
    socket.removeEventListener('close', onClose);
    socket.removeEventListener('message', onMessage);
    if (typeof window !== 'undefined') {
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    }
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Connection closed'));
    }
    pending.clear();
    listeners.clear();
    statusListeners.clear();
    socket.close();
    if (currentClient && currentClient.roomCode === roomCode) currentClient = null;
  }

  return {
    roomCode,
    host,
    socket,
    get isOpen() { return opened; },
    get isBound() { return bound; },
    send,
    call,
    markBound,
    reconnectNow,
    onAny,
    onStatus,
    close,
  };
}

/** Tiny UUID-ish id. `crypto.randomUUID` isn't in Safari <15.4; this is good enough. */
function cryptoRandomId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return (
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 10)
  );
}

/** Plain-language text for connection-level errors; other messages pass through. */
export function friendlyError(err, fallback = 'Something went wrong') {
  const m = err?.message || '';
  if (m === OFFLINE || m === 'Connection closed') return "You're offline. Try again once you're reconnected.";
  if (m === TIMEOUT || m.startsWith('Timed out')) return "The game didn't answer. Check your connection and try again.";
  return m || fallback;
}
