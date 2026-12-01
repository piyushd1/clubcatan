// @ts-check
/**
 * F11 / U03 — a transient reconnect failure must never wipe the session.
 * Before the fix, any rejection of the re-bind call (including the 8 s
 * timeout on a slow cold start) cleared localStorage and showed "Your
 * expedition ended while you were away", losing the seat for good.
 *
 * We make the re-bind ack slow by holding every server→client frame on the
 * reconnected socket for longer than the client's timeout, then release them.
 */
import { test, expect, waitFor } from './fixtures.js';

test('a slow reconnect ack keeps the session and the seat', async ({ page, app, tableFor }) => {
  const session = await app.createGame();
  const table = tableFor(session.roomCode);
  table.uiPlayerId = session.playerId;
  await table.addBots(2);
  await app.tapStart();
  await waitFor(() => table.view?.phase === 'setup');
  await expect(page.getByText(/Tap a vertex|is planning/)).toBeVisible({ timeout: 10_000 });

  // From now on, every socket the page opens has its server→client frames
  // delayed by 15 s, so the re-bind ack arrives after the client gives up.
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.routeWebSocket(/\/parties\/main\//, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => { gate.then(() => ws.send(m)); });
    app.sockets.push(ws);
  });
  expect(await app.dropSocket()).toBeGreaterThan(0);
  await app.waitReconnected();

  // Wait past the client's call timeout (8 s today, 12 s after the fix).
  await page.waitForTimeout(14_000);

  // The session must still be there and we must still be in the room.
  const s = await app.session();
  expect(s?.roomCode, 'session must survive a slow reconnect (F11)').toBe(session.roomCode);
  expect(s?.playerId).toBe(session.playerId);
  await expect(page.getByText(/expedition ended/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Plan an Expedition|Host a game/ })).toHaveCount(0);

  // Release the held frames: the seat is bound and the board is live again.
  release();
  await expect(page.getByText(/Tap a vertex|is planning|Still trying/)).toBeVisible({ timeout: 15_000 });
});
