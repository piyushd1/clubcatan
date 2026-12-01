import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Landing } from './pages/Landing';
import { Lobby } from './pages/Lobby';
import { Board } from './pages/Board';
import PWAInstallHint from './components/PWAInstallHint';
import { useGameStore } from './stores/gameStore';
import { useRoom, leaveRoom } from './hooks/useRoom';
import { friendlyError, OFFLINE, TIMEOUT } from './lib/partykit-client';
import { useScreenWakeLock } from './hooks/useScreenWakeLock';
import { generateRoomCode } from './lib/room-code';
import {
  getActiveGame,
  saveActiveGame,
  getProfile,
  saveProfile,
  upsertRecentRoom,
  getRecentRooms,
  forgetRecentRoom,
  clearActiveGame,
} from './lib/cache';

const SESSION_KEY = 'clubcatan:session';

/**
 * Per-room join token (U53). Sent with joinGame; the server hands back the
 * same seat for a repeated join from this phone instead of a duplicate.
 */
function joinTokenFor(roomCode) {
  const key = `clubcatan:joinToken:${roomCode}`;
  try {
    let t = localStorage.getItem(key);
    if (!t) {
      t = globalThis.crypto?.randomUUID?.() ?? null;
      if (t) localStorage.setItem(key, t);
    }
    return t ?? undefined;
  } catch { return undefined; }
}

/** Re-bind errors that mean the seat really is gone; everything else is retried. */
const SEAT_GONE_ERRORS = new Set(['Game not found', 'Player not found in game', 'Invalid seat secret']);
const RETRY_DELAYS_MS = [2000, 4000, 8000];

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveSession(session) {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch {}
}

/**
 * Root of the ClubCatan client.
 *
 * Routing is state-driven (not URL-driven — PartyKit's single-room URL already
 * identifies the game). The three screens:
 *
 *   Landing  — no active room. User creates or joins.
 *   Lobby    — in a room, game.phase === 'waiting'.
 *   Board    — in a room, game.phase in { 'setup' | 'playing' | 'finished' }.
 *
 * Session (roomCode + playerId + name) persists in localStorage so a hard
 * reload auto-reconnects. The gameStore is rehydrated from IndexedDB
 * `activeGame` while the socket handshakes, then overwritten by the server's
 * authoritative view.
 */
function App() {
  const [session, setSession] = useState(loadSession);
  const [defaultName, setDefaultName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Who this socket should be on the server: a seat (playerId + secret), a
  // spectator slot, or nobody yet (fresh create/join in progress). The socket
  // client re-binds this identity on every (re)open; see partykit-client.js.
  const identity = session?.playerId
    ? { playerId: session.playerId, secret: session.secret }
    : session?.spectator
      ? { spectator: true, name: session.name }
      : null;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // Re-bind trouble that is NOT "your seat is gone": slow ack, socket died
  // mid-bind, server hiccup. We keep the session and keep trying (F11).
  const [bindTrouble, setBindTrouble] = useState(false);
  const retryTimerRef = useRef(null);
  const retryAttemptRef = useRef(0);
  const clearRetry = () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
  };

  const onBound = useCallback((result) => {
    clearRetry();
    retryAttemptRef.current = 0;
    setBindTrouble(false);
    if (result?.gameState) useGameStore.getState().setGame(result.gameState);
    // A seat from before secrets existed gets one minted on first reconnect.
    const s = sessionRef.current;
    if (result?.secret && s?.playerId && !s.secret) {
      const upgraded = { ...s, secret: result.secret };
      setSession(upgraded);
      saveSession(upgraded);
      upsertRecentRoom({ code: upgraded.roomCode, playerId: upgraded.playerId, secret: upgraded.secret, name: upgraded.name }).catch(() => {});
    }
  }, []);

  const onBindError = useCallback(async (err) => {
    const s = sessionRef.current;
    if (!s?.roomCode) return;
    if (SEAT_GONE_ERRORS.has(err?.message)) {
      // The server says this seat no longer exists (room expired after 7 idle
      // days, or the secret doesn't match). Only now is the session stale.
      console.warn('[app] seat is gone — clearing session', err?.message);
      clearRetry();
      setBindTrouble(false);
      await leaveRoom(s.roomCode);
      forgetRecentRoom(s.roomCode).catch(() => {});
      saveSession(null);
      setSession(null);
      useGameStore.getState().pushNotification('That game has ended.');
      return;
    }
    // Anything else is transient: keep the seat, retry with backoff.
    setBindTrouble(true);
    // TIMEOUT already recycled the socket and OFFLINE means partysocket is
    // reconnecting on its own; both re-bind on the next open. Other errors
    // need a nudge.
    if (err?.message === TIMEOUT || err?.message === OFFLINE) return;
    clearRetry();
    const delay = RETRY_DELAYS_MS[Math.min(retryAttemptRef.current, RETRY_DELAYS_MS.length - 1)];
    retryAttemptRef.current += 1;
    retryTimerRef.current = setTimeout(() => clientRef.current?.reconnectNow(), delay);
  }, []);

  const retryNow = useCallback(() => {
    clearRetry();
    clientRef.current?.reconnectNow();
  }, []);

  const { client, status, bound } = useRoom(session?.roomCode, { identity, onBound, onBindError });
  const clientRef = useRef(null);
  useEffect(() => { clientRef.current = client; }, [client]);
  // Dev-only escape hatch for poking the protocol from DevTools:
  //   __cc.call('placeRoad', { edgeKey: 'e_0_0_0' })
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.__cc = client ?? undefined;
  }, [client]);
  const game = useGameStore((s) => s.game);
  const setGame = useGameStore((s) => s.setGame);
  const notifications = useGameStore((s) => s.notifications);
  const pushNotification = useGameStore((s) => s.pushNotification);

  // Keep the screen awake while actively in a room.
  useScreenWakeLock(!!session?.roomCode);

  // First-run: rehydrate profile name (for the landing form) and any cached
  // snapshot for the last active room (makes reload feel instant).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const profile = await getProfile();
      if (cancelled) return;
      if (profile?.nickname) setDefaultName(profile.nickname);
      if (session?.roomCode) {
        const cached = await getActiveGame(session.roomCode);
        if (!cancelled && cached?.snapshot) setGame(cached.snapshot);
      }
    })();
    return () => { cancelled = true; };
    // Only run on mount — we only care about boot-time rehydrate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const handleCreate = useCallback(async ({ playerName, isExtended, enableSpecialBuild }) => {
    setBusy(true);
    setError(null);
    try {
      const roomCode = generateRoomCode();
      await saveProfile({ nickname: playerName });
      // Open the room first — the createGame call needs an active socket.
      const nextSession = { roomCode, playerId: null, name: playerName };
      setSession(nextSession);
      saveSession(nextSession);
      // Wait for useRoom to bind a PartyKit client and open the socket.
      await waitFor(() => (clientRef.current?.isOpen ? clientRef.current : null));
      const c = clientRef.current;
      const result = await c.call('createGame', { playerName, isExtended, enableSpecialBuild });
      c.markBound();
      if (result?.gameState) setGame(result.gameState);
      const finalSession = { ...nextSession, playerId: result.playerId, secret: result.secret };
      setSession(finalSession);
      saveSession(finalSession);
      await saveActiveGame(roomCode, result.gameState);
      await upsertRecentRoom({ code: roomCode, host: playerName, playerId: result.playerId, secret: result.secret, name: playerName });
    } catch (err) {
      setError(friendlyError(err, 'Could not create expedition'));
      await leaveRoom();
      setSession(null);
      saveSession(null);
    } finally {
      setBusy(false);
    }
  }, [setGame]);

  // When a join is rejected because the game's already underway, we surface
  // a "Spectate instead?" prompt rather than bouncing back to Landing.
  const [spectatePrompt, setSpectatePrompt] = useState(null);

  const handleJoin = useCallback(async ({ roomCode, playerName }) => {
    setBusy(true);
    setError(null);
    try {
      await saveProfile({ nickname: playerName });
      const nextSession = { roomCode, playerId: null, name: playerName };
      setSession(nextSession);
      saveSession(nextSession);
      await waitFor(() => (clientRef.current?.isOpen ? clientRef.current : null));
      const c = clientRef.current;
      const result = await c.call('joinGame', { playerName, joinToken: joinTokenFor(roomCode) });
      c.markBound();
      if (result?.gameState) setGame(result.gameState);
      const finalSession = { ...nextSession, playerId: result.playerId, secret: result.secret };
      setSession(finalSession);
      saveSession(finalSession);
      await saveActiveGame(roomCode, result.gameState);
      await upsertRecentRoom({ code: roomCode, playerId: result.playerId, secret: result.secret, name: playerName });
    } catch (err) {
      const msg = friendlyError(err, 'Could not join expedition');
      if (msg.startsWith('already_started:')) {
        // Don't tear down the session yet — we still have the open socket.
        // Ask the user if they want to spectate; handleSpectate or Cancel
        // finalizes the flow.
        setSpectatePrompt({ roomCode, playerName });
      } else {
        setError(msg);
        await leaveRoom();
        setSession(null);
        saveSession(null);
      }
    } finally {
      setBusy(false);
    }
  }, [setGame]);

  const handleSpectate = useCallback(async () => {
    if (!spectatePrompt) return;
    const { roomCode, playerName } = spectatePrompt;
    setSpectatePrompt(null);
    setBusy(true);
    try {
      const c = clientRef.current;
      const result = await c.call('joinAsSpectator', { playerName });
      c.markBound();
      if (result?.gameState) setGame(result.gameState);
      const spectSession = { roomCode, playerId: null, name: playerName, spectator: true };
      setSession(spectSession);
      saveSession(spectSession);
    } catch (err) {
      setError(friendlyError(err, 'Could not spectate'));
      await leaveRoom();
      setSession(null);
      saveSession(null);
    } finally {
      setBusy(false);
    }
  }, [spectatePrompt, setGame]);

  const cancelSpectatePrompt = useCallback(async () => {
    setSpectatePrompt(null);
    await leaveRoom();
    setSession(null);
    saveSession(null);
  }, []);

  /**
   * Leave the current room. In the lobby the seat is given up on the server
   * (no ghost seat); once the game has started the seat stays and can be
   * rejoined from the home screen (F04).
   */
  const performLeave = useCallback(async () => {
    clearRetry();
    setBindTrouble(false);
    const s = sessionRef.current;
    const phase = useGameStore.getState().game?.phase;
    if (s?.roomCode && s.playerId && phase === 'waiting') {
      try { await clientRef.current?.call('leaveGame'); } catch { /* best effort */ }
      forgetRecentRoom(s.roomCode).catch(() => {});
    }
    if (s?.roomCode) await clearActiveGame(s.roomCode);
    await leaveRoom(s?.roomCode);
    setSession(null);
    saveSession(null);
    useGameStore.getState().reset();
  }, []);

  // Leave buttons ask first; a finished game needs no confirmation.
  const [leavePrompt, setLeavePrompt] = useState(null); // null | 'lobby' | 'game'
  const requestLeave = useCallback(() => {
    const g = useGameStore.getState().game;
    const s = sessionRef.current;
    if (!g || g.phase === 'finished' || s?.spectator) return performLeave();
    setLeavePrompt(g.phase === 'waiting' ? 'lobby' : 'game');
  }, [performLeave]);
  const handleLeave = requestLeave;

  // Home screen "Your games": seats this phone can rejoin.
  const [recentGames, setRecentGames] = useState([]);
  useEffect(() => {
    if (session?.roomCode) return;
    let cancelled = false;
    getRecentRooms()
      .then((rows) => { if (!cancelled) setRecentGames(rows.filter((r) => r.playerId && r.secret)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [session?.roomCode]);

  const handleRejoin = useCallback((entry) => {
    setError(null);
    const s = { roomCode: entry.code, playerId: entry.playerId, secret: entry.secret, name: entry.name };
    setSession(s);
    saveSession(s);
  }, []);

  const handleCopy = useCallback(async () => {
    if (!session?.roomCode) return;
    const url = `${window.location.origin}?room=${session.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      pushNotification('Link copied.');
    } catch {
      pushNotification(`Code: ${session.roomCode}`);
    }
  }, [session, pushNotification]);

  const handleStart = useCallback(async () => {
    if (!client) return;
    setBusy(true);
    try {
      await client.call('startGame');
    } catch (err) {
      pushNotification(friendlyError(err, 'Could not start'));
    } finally {
      setBusy(false);
    }
  }, [client, pushNotification]);

  // Pick up ?room=CODE from the URL on first load (shared link). Stored in
  // state so Landing can pre-fill Join mode. We leave the URL param alone —
  // clearing it would make the link un-recopyable mid-session.
  const [invitedCode, setInvitedCode] = useState(() => {
    try {
      return new URL(window.location.href).searchParams.get('room')?.toUpperCase() || null;
    } catch { return null; }
  });

  // Clear the invite once the user is in a room, so leaving the room doesn't
  // accidentally re-prefill the join form with the code they just left.
  useEffect(() => {
    if (session?.roomCode && invitedCode) {
      setInvitedCode(null);
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        window.history.replaceState({}, '', url.toString());
      } catch {}
    }
  }, [session, invitedCode]);

  // ---- Render ----
  const phase = game?.phase;

  // Global overlays — render regardless of which screen is below.
  const overlays = (
    <>
      {spectatePrompt ? (
        <SpectatePrompt
          name={spectatePrompt.playerName}
          onSpectate={handleSpectate}
          onCancel={cancelSpectatePrompt}
          busy={busy}
        />
      ) : null}
      {leavePrompt ? (
        <LeavePrompt
          kind={leavePrompt}
          onStay={() => setLeavePrompt(null)}
          onLeave={async () => { setLeavePrompt(null); await performLeave(); }}
        />
      ) : null}
      {/* Only outside a game: it covered buttons on the board, and an iOS
          install mid-game starts a fresh app with none of this tab's storage. */}
      {!session?.roomCode ? createPortal(<PWAInstallHint />, document.body) : null}
      <NotificationsOverlay items={notifications} />
    </>
  );

  if (!session?.roomCode) {
    return (
      <>
        <Landing
          defaultName={defaultName}
          invitedCode={invitedCode}
          busy={busy}
          error={error}
          onCreate={handleCreate}
          onJoin={handleJoin}
          recentGames={recentGames}
          onRejoin={handleRejoin}
        />
        {overlays}
      </>
    );
  }

  // While we have a session but haven't received the first gameState yet
  // (fresh create/join or a cold-DO reconnect), don't flash an empty Lobby
  // with "0 members." Explicit connecting card instead.
  if (!game) {
    return (
      <>
        <ConnectingCard code={session.roomCode} status={status} trouble={bindTrouble} onRetry={retryNow} onLeave={handleLeave} />
        {overlays}
      </>
    );
  }

  // Spectators jump straight to the Board — they never see Lobby.
  const inLobby = phase === 'waiting' && !session.spectator;

  return (
    <>
      {inLobby ? (
        <Lobby
          roomCode={session.roomCode}
          playerId={session.playerId}
          busy={busy}
          onStart={handleStart}
          onLeave={handleLeave}
          onCopy={handleCopy}
        />
      ) : (
        <Board
          roomCode={session.roomCode}
          playerId={session.playerId}
          client={client}
          connection={{ status, bound }}
          onLeave={handleLeave}
          spectator={!!session.spectator}
        />
      )}
      {overlays}
    </>
  );
}

function SpectatePrompt({ name, onSpectate, onCancel, busy }) {
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-on-surface/50 backdrop-blur-sm px-4">
      <div className="w-full max-w-sm bg-surface rounded-xl p-6 shadow-ambient flex flex-col gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-on-surface/50">Expedition in Progress</p>
          <h2 className="text-xl font-bold text-on-surface mt-1">This game has already started.</h2>
          <p className="text-sm text-on-surface-variant mt-2">
            You can still watch. Spectators see the board and moves but can't take actions.
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-xl px-4 py-2 text-sm font-bold text-on-surface-variant hover:bg-surface-container disabled:opacity-40"
          >Cancel</button>
          <button
            type="button"
            onClick={onSpectate}
            disabled={busy}
            className="rounded-xl bg-primary px-5 py-2 text-sm font-extrabold text-on-primary shadow-ambient disabled:opacity-40"
          >{busy ? 'Joining…' : `Watch as ${name || 'spectator'}`}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function LeavePrompt({ kind, onStay, onLeave }) {
  const inLobby = kind === 'lobby';
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-on-surface/50 px-4 pb-[max(16px,env(safe-area-inset-bottom))] sm:items-center">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="leave-title"
        aria-describedby="leave-body"
        className="w-full max-w-sm rounded-xl bg-surface p-6 shadow-ambient flex flex-col gap-4"
      >
        <div>
          <h2 id="leave-title" className="text-xl font-bold text-on-surface">Leave the game?</h2>
          <p id="leave-body" className="mt-2 text-sm text-on-surface-variant">
            {inLobby
              ? 'You\u2019ll give up your seat in this lobby. You can join again with the code.'
              : 'Your seat stays and you can rejoin from the home screen. Nobody can play your turns while you\u2019re away.'}
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onStay}
            autoFocus
            className="min-h-[44px] rounded-xl px-5 text-sm font-bold text-on-surface-variant hover:bg-surface-container"
          >Stay</button>
          <button
            type="button"
            onClick={onLeave}
            className="min-h-[44px] rounded-xl bg-secondary px-5 text-sm font-extrabold text-on-secondary shadow-ambient"
          >Leave game</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function ConnectingCard({ code, status, trouble, onRetry, onLeave }) {
  const label =
    trouble ? 'Still trying to reach the table…' :
    status === 'connecting' ? 'Connecting…' :
    status === 'open' ? 'Finding your seat…' :
    status === 'closed' ? 'Reconnecting…' :
    'Connecting…';
  return (
    <main className="min-h-dvh bg-surface flex items-center justify-center px-6">
      <div className="max-w-sm w-full flex flex-col items-center gap-6 text-center">
        <p className="text-xs font-bold uppercase tracking-[0.25em] text-on-surface/50">Expedition {code}</p>
        <div className="flex items-center gap-3 text-on-surface-variant" role="status">
          <span className="inline-block h-3 w-3 rounded-full bg-outline animate-pulse" aria-hidden="true" />
          <span className="text-sm font-semibold">{label}</span>
        </div>
        {trouble ? (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full bg-primary px-6 py-3 text-sm font-extrabold text-on-primary shadow-ambient"
          >
            Retry
          </button>
        ) : null}
        <button
          type="button"
          onClick={onLeave}
          className="min-h-[44px] px-4 text-sm font-semibold text-on-surface-variant underline decoration-on-surface-variant/40 underline-offset-4 hover:decoration-on-surface-variant"
        >
          Cancel
        </button>
      </div>
    </main>
  );
}

function NotificationsOverlay({ items }) {
  if (!items?.length) return null;
  return createPortal(
    <div className="fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+12px)] z-[60] flex flex-col items-center gap-2 px-4 pointer-events-none">
      {items.map((n) => (
        <div
          key={n.id}
          className="pointer-events-auto rounded-full bg-on-surface/90 px-4 py-2 text-sm font-semibold text-surface shadow-ambient backdrop-blur-sm"
        >
          {n.message}
        </div>
      ))}
    </div>,
    document.body
  );
}

/** Tiny polling helper — used to wait for the socket handshake right after we
 *  bind a roomCode to the session. Resolves with the value the predicate returns
 *  or rejects after `timeoutMs`. */
function waitFor(predicate, { timeoutMs = 5000, intervalMs = 50 } = {}) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const v = predicate();
      if (v) return resolve(v);
      if (Date.now() - start > timeoutMs) return reject(new Error('Timed out'));
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

export default App;
