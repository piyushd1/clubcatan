// @ts-check
/**
 * F03 / U04 — after a network blip the socket reconnects, but the new
 * connection must be re-bound to the seat. Before the fix the client only sent
 * `reconnect` once per (room, playerId), so a reconnected phone was "Not in a
 * game" for every action until a manual reload.
 */
import { test, expect, waitFor } from './fixtures.js';

test.describe('seat survives a socket reconnect', () => {
  test('lobby: host switches away, a friend joins, host still sees it and can start', async ({ page, app, tableFor }) => {
    const session = await app.createGame();
    const table = tableFor(session.roomCode);
    table.uiPlayerId = session.playerId;

    // Phone goes to WhatsApp to paste the invite: the socket drops and reconnects.
    expect(await app.dropSocket()).toBeGreaterThan(0);
    await app.waitReconnected();

    // A friend joins while the host is on the reconnected socket.
    await table.addBots(1);
    await expect(page.getByText(table.bots[0].name)).toBeVisible({ timeout: 10_000 });

    // And the host can act on the reconnected socket.
    await table.addBots(1);
    await app.tapStart();
    const started = await waitFor(() => table.view?.phase === 'setup');
    expect(started, 'Start Expedition must work on the reconnected socket').toBeTruthy();
  });

  test('in game: an action still works after the socket reconnected', async ({ page, app, tableFor }) => {
    const session = await app.createGame();
    const table = tableFor(session.roomCode);
    table.uiPlayerId = session.playerId;
    await table.addBots(2);
    await app.tapStart();
    await waitFor(() => table.view?.phase === 'setup');

    // Bots play until the browser seat owes its first setup placement.
    await table.runBotsUntilUi({ timeoutMs: 20_000 });
    expect(table.uiObligation()).toBe('setup');
    await expect(page.getByText(/Tap a vertex/)).toBeVisible({ timeout: 10_000 });

    // Network blip while it is our turn.
    expect(await app.dropSocket()).toBeGreaterThan(0);
    await app.waitReconnected();

    // The placement must land on the reconnected socket.
    const placed = await app.placeSetupViaUi(table);
    expect(placed, 'setup placement on the reconnected socket must be accepted (F03)').toBeTruthy();
  });
});
