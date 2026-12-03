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
import { useOnline } from './hooks/useOnline';
import { generateRoomCode } from './lib/room-code';
import { describeEntryError, isRoomTaken, OFFLINE_HINT } from './lib/entry-errors';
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

/** How long a fresh create/join waits for its socket to open (U22). */
const OPEN_TIMEOUT_MS = 12_000;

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
  // Home-screen failure banner: { text, retry, attempt } (U22).
  const [error, setError] = useState(null);
  const online = useOnline();

  // A create/join in flight. Its socket is open but there is no seat yet, so
  // the home screen (and the form the player filled in) stays up until the
  // server says yes. No room code is shown for a room that may never exist.
  const [pending, setPending] = useState(null); // { roomCode } | null
  const roomCode = session?.roomCode ?? pending?.roomCode ?? null;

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

  const { client, status, bound } = useRoom(roomCode, { identity, onBound, onBindError });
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


  // ---- Invite links -------------------------------------------------------
  // ?room=CODE from a shared link. Kept until the player is actually seated
  // in that game (or chooses otherwise), so a failed join can be retried.
  const [invitedCode, setInvitedCode] = useState(() => {
    try {
      return new URL(window.location.href).searchParams.get('room')?.toUpperCase() || null;
    } catch { return null; }
  });
  const clearInvite = useCallback(() => {
    setInvitedCode(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('room')) {
        url.searchParams.delete('room');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {}
  }, []);

  // ---- Create / join -----------------------------------------------------

  /** Wait for the socket of `code` (opened by useRoom) to be open. */
  const openClientFor = (code) =>
    waitFor(() => {
      const c = clientRef.current;
      return c && c.roomCode === code && c.isOpen ? c : null;
    }, { timeoutMs: OPEN_TIMEOUT_MS });

  /** A create/join failed: close its socket and say why on the home screen. */
  const failEntry = useCallback(async (err, attempt) => {
    const { text, retry } = describeEntryError(err, attempt);
    await leaveRoom();
    setPending(null);
    setError({ text, retry, attempt });
  }, []);

  /** The server gave us a seat: this is the moment the session exists. */
  const seatTaken = useCallback(async (roomCode, playerName, result, { host = false } = {}) => {
    if (result?.gameState) setGame(result.gameState);
    const s = { roomCode, playerId: result.playerId, secret: result.secret, name: playerName };
    clearInvite();
    setSession(s);
    saveSession(s);
    setPending(null);
    await saveActiveGame(roomCode, result.gameState).catch(() => {});
    await upsertRecentRoom({
      code: roomCode,
      ...(host ? { host: playerName } : {}),
      playerId: result.playerId,
      secret: result.secret,
      name: playerName,
    }).catch(() => {});
  }, [setGame, clearInvite]);

  const handleCreate = useCallback(async ({ playerName, isExtended, enableSpecialBuild, settings }) => {
    const attempt = { kind: 'create', playerName, isExtended, enableSpecialBuild, settings };
    if (!navigator.onLine) {
      setError({ text: OFFLINE_HINT, retry: false, attempt });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveProfile({ nickname: playerName });
      // The code names the room on the server, so the client picks it; it is
      // shown only once the server has created the game there.
      for (let tries = 0; ; tries++) {
        const roomCode = generateRoomCode();
        setPending({ roomCode });
        const c = await openClientFor(roomCode);
        try {
          const result = await c.call('createGame', { playerName, isExtended, enableSpecialBuild, ...(settings ? { settings } : {}) });
          c.markBound();
          await seatTaken(roomCode, playerName, result, { host: true });
          break;
        } catch (err) {
          if (isRoomTaken(err) && tries < 2) continue; // vanishingly rare code clash
          throw err;
        }
      }
    } catch (err) {
      await failEntry(err, attempt);
    } finally {
      setBusy(false);
    }
  }, [seatTaken, failEntry]);

  // When a join is rejected because the game's already underway, we surface
  // a "Spectate instead?" prompt rather than bouncing back to Landing.
  const [spectatePrompt, setSpectatePrompt] = useState(null);

  const handleJoin = useCallback(async ({ roomCode, playerName }) => {
    const attempt = { kind: 'join', roomCode, playerName };
    if (!navigator.onLine) {
      setError({ text: OFFLINE_HINT, retry: false, attempt });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveProfile({ nickname: playerName });
      setPending({ roomCode });
      const c = await openClientFor(roomCode);
      const result = await c.call('joinGame', { playerName, joinToken: joinTokenFor(roomCode) });
      c.markBound();
      await seatTaken(roomCode, playerName, result);
    } catch (err) {
      if ((err?.message || '').startsWith('already_started:')) {
        // Keep the open socket: the player may watch instead. handleSpectate
        // or Cancel finishes the flow.
        setSpectatePrompt({ roomCode, playerName });
      } else {
        await failEntry(err, attempt);
      }
    } finally {
      setBusy(false);
    }
  }, [seatTaken, failEntry]);

  const handleSpectate = useCallback(async () => {
    if (!spectatePrompt) return;
    const { roomCode, playerName } = spectatePrompt;
    setSpectatePrompt(null);
    setBusy(true);
    try {
      const c = clientRef.current;
      if (!c?.isOpen) throw new Error(OFFLINE);
      const result = await c.call('joinAsSpectator', { playerName });
      c.markBound();
      if (result?.gameState) setGame(result.gameState);
      const spectSession = { roomCode, playerId: null, name: playerName, spectator: true };
      clearInvite();
      setSession(spectSession);
      saveSession(spectSession);
      setPending(null);
    } catch (err) {
      await failEntry(err, { kind: 'join', roomCode, playerName });
    } finally {
      setBusy(false);
    }
  }, [spectatePrompt, setGame, clearInvite, failEntry]);

  const cancelSpectatePrompt = useCallback(async () => {
    setSpectatePrompt(null);
    await leaveRoom();
    setPending(null);
  }, []);

  /** Banner Retry: run the failed create/join again with the same details. */
  const retryEntry = useCallback(() => {
    const a = error?.attempt;
    if (!a) return;
    if (a.kind === 'create') handleCreate(a);
    else handleJoin(a);
  }, [error, handleCreate, handleJoin]);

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
    clearInvite(); // a deliberate Rejoin wins over a pending invite
    const s = { roomCode: entry.code, playerId: entry.playerId, secret: entry.secret, name: entry.name };
    setSession(s);
    saveSession(s);
  }, [clearInvite]);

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

  /** Host changes the table rules in the lobby (Phase 2.5). */
  const handleUpdateSettings = useCallback(async (patch) => {
    if (!client || !patch || Object.keys(patch).length === 0) return true;
    try {
      await client.call('updateSettings', { settings: patch });
      return true;
    } catch (err) {
      pushNotification(friendlyError(err, 'Could not change the rules'));
      return false;
    }
  }, [client, pushNotification]);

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

  // An invite link for a different game than the one this phone is seated
  // in: ask before switching, instead of silently dropping the new code (U23).
  const [invitePrompt, setInvitePrompt] = useState(null); // { invited, current } | null
  useEffect(() => {
    if (!invitedCode || !session?.roomCode) return;
    if (invitedCode === session.roomCode) clearInvite(); // already there
    else setInvitePrompt({ invited: invitedCode, current: session.roomCode });
  }, [invitedCode, session?.roomCode, clearInvite]);

  const stayInCurrentGame = useCallback(() => {
    setInvitePrompt(null);
    clearInvite();
  }, [clearInvite]);

  const openInvitedGame = useCallback(async () => {
    // Same as a confirmed leave: a lobby seat is given up, a started game's
    // seat is kept for Rejoin. The invite stays, so the home screen opens on
    // the Join form with the new code filled in.
    setInvitePrompt(null);
    await performLeave();
  }, [performLeave]);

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
      {invitePrompt && session?.roomCode ? (
        <InvitePrompt
          invited={invitePrompt.invited}
          current={invitePrompt.current}
          inLobby={phase === 'waiting' && !session.spectator}
          onStay={stayInCurrentGame}
          onOpen={openInvitedGame}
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
          online={online}
          onRetry={retryEntry}
          onDismissError={() => setError(null)}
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
        <ConnectingCard code={session.roomCode} status={status} online={online} trouble={bindTrouble} onRetry={retryNow} onLeave={handleLeave} />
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
          onUpdateSettings={handleUpdateSettings}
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
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-on-surface/50">Game in progress</p>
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

function InvitePrompt({ invited, current, inLobby, onStay, onOpen }) {
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-on-surface/50 px-4 pb-[max(16px,env(safe-area-inset-bottom))] sm:items-center">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="invite-title"
        aria-describedby="invite-body"
        className="w-full max-w-sm rounded-xl bg-surface p-6 shadow-ambient flex flex-col gap-4"
      >
        <div>
          <h2 id="invite-title" className="text-xl font-bold text-on-surface">You were invited to {invited}</h2>
          <p id="invite-body" className="mt-2 text-sm text-on-surface-variant">
            {`You\u2019re still seated in ${current}. `}
            {inLobby
              ? 'Opening the new game gives up your seat in that lobby.'
              : 'Your seat there stays, and you can rejoin it from the home screen.'}
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onStay}
            className="min-h-[44px] rounded-xl px-5 text-sm font-bold text-on-surface-variant hover:bg-surface-container"
          >Stay</button>
          <button
            type="button"
            onClick={onOpen}
            autoFocus
            className="min-h-[44px] rounded-xl bg-primary px-5 text-sm font-extrabold text-on-primary shadow-ambient"
          >Open the new game</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function ConnectingCard({ code, status, online = true, trouble, onRetry, onLeave }) {
  // "Reconnecting" only for a socket that was open and dropped; useRoom
  // reports 'closed' only after a first open.
  const label =
    !online ? 'You\u2019re offline. Waiting for a connection\u2026' :
    trouble ? 'Still trying to reach the table\u2026' :
    status === 'open' ? 'Finding your seat\u2026' :
    status === 'closed' ? 'Reconnecting\u2026' :
    'Connecting\u2026';
  return (
    <main className="min-h-dvh bg-surface flex items-center justify-center px-6">
      <div className="max-w-sm w-full flex flex-col items-center gap-6 text-center">
        <p className="text-xs font-bold uppercase tracking-[0.25em] text-on-surface/50">Game {code}</p>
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
function waitFor(predicate, { timeoutMs = OPEN_TIMEOUT_MS, intervalMs = 50 } = {}) {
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
