/**
 * Plain-language text for a failed create or join on the home screen (U22).
 *
 * Pure, with no socket imports, so node tests can load it. The message
 * strings match partykit-client.js (OFFLINE, TIMEOUT), App.jsx's waitFor
 * ("Timed out") and the server's acks.
 *
 * Returns { text, retry } — `retry` means the same attempt can simply be
 * tried again (a connection problem), so the banner offers a Retry button.
 */

const CONNECTION_ERRORS = new Set(['OFFLINE', 'TIMEOUT', 'Connection closed', 'Timed out']);

export const OFFLINE_HINT = 'You\u2019re offline. Creating or joining a game needs a connection.';

export function describeEntryError(err, { kind = 'join', roomCode = '' } = {}) {
  const m = err?.message || String(err || '');
  if (CONNECTION_ERRORS.has(m) || m.startsWith('Timed out')) {
    return { text: 'Couldn\u2019t reach the game. Check your connection and try again.', retry: true };
  }
  if (m === 'Game not found') {
    return { text: `No game with code ${roomCode || 'that code'}. Check the code.`, retry: false };
  }
  if (m === 'Game is full') {
    return { text: `Game ${roomCode} already has the most players it allows.`, retry: false };
  }
  if (m === 'Spectator slots are full') {
    return { text: 'This game already has the most watchers it allows.', retry: false };
  }
  if (m) return { text: m, retry: false };
  return {
    text: kind === 'create' ? 'Couldn\u2019t create the game. Try again.' : 'Couldn\u2019t join the game. Try again.',
    retry: true,
  };
}

/** The server says the room code is taken; create retries with a new code. */
export function isRoomTaken(err) {
  return err?.message === 'A game already exists in this room';
}
