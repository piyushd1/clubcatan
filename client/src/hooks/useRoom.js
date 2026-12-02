import { useEffect, useRef, useState } from 'react';
import { openRoom, closeRoom } from '../lib/partykit-client';
import { useGameStore } from '../stores/gameStore';
import { saveActiveGame, clearActiveGame } from '../lib/cache';

/**
 * Owns the room connection for the current session and pipes every server
 * message into the Zustand store's `applyServerMessage` reducer.
 *
 * Seat binding lives in the socket client (see partykit-client.js): on every
 * socket open it re-sends `reconnect` / `joinAsSpectator` for `identity`.
 * `identity` and the callbacks are read through refs, so a create/join that
 * finishes later is picked up without reopening the socket.
 *
 * Returns:
 *   client  — call/send/markBound
 *   status  — 'idle' | 'connecting' | 'open' | 'closed' (socket level)
 *   bound   — true once the server knows which seat this socket is
 *
 * Also persists every `gameState` snapshot to IndexedDB so a hard reload can
 * rehydrate the board instantly while the socket reconnects (the server then
 * overwrites local state with its authoritative view).
 */
export function useRoom(roomCode, { identity = null, onBound, onBindError } = {}) {
  const [client, setClient] = useState(null);
  const [status, setStatus] = useState('idle');
  const [bound, setBound] = useState(false);
  const apply = useGameStore((s) => s.applyServerMessage);
  const resetStore = useGameStore((s) => s.reset);

  const identityRef = useRef(identity);
  const onBoundRef = useRef(onBound);
  const onBindErrorRef = useRef(onBindError);
  identityRef.current = identity;
  onBoundRef.current = onBound;
  onBindErrorRef.current = onBindError;

  useEffect(() => {
    if (!roomCode) return undefined;

    setStatus('connecting');
    setBound(false);
    resetStore();
    let everOpened = false;
    const c = openRoom(roomCode, {
      getIdentity: () => identityRef.current,
      onBound: (result) => onBoundRef.current?.(result),
      onBindError: (err) => onBindErrorRef.current?.(err),
    });
    setClient(c);

    const offStatus = c.onStatus(({ open, bound: b }) => {
      if (open) everOpened = true;
      setStatus(open ? 'open' : everOpened ? 'closed' : 'connecting');
      setBound(b);
    });

    const unsubscribe = c.onAny(async (msg) => {
      apply(msg);
      if (msg.type === 'gameState' && msg.state) {
        try { await saveActiveGame(roomCode, msg.state); }
        catch { /* IndexedDB eviction / quota — ignore, server is authoritative */ }
      }
    });

    return () => {
      unsubscribe();
      offStatus();
      closeRoom();
      setClient(null);
      setStatus('idle');
      setBound(false);
    };
  }, [roomCode, apply, resetStore]);

  return { client, status, bound };
}

/** Utility — call from a "leave game" handler. */
export async function leaveRoom(roomCode) {
  closeRoom();
  if (roomCode) {
    try { await clearActiveGame(roomCode); } catch {}
  }
}
