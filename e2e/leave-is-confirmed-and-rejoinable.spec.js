// @ts-check
/**
 * F04 / U03 / U02-1 — leaving must be deliberate and reversible.
 *   - Leave buttons ask for confirmation.
 *   - Leaving in the lobby removes the seat on the server (no ghost seat).
 *   - Leaving mid-game keeps the seat recoverable: the home screen offers
 *     "Rejoin" and the same seat comes back.
 * Before the fix one tap on the back arrow wiped the session with no
 * confirmation, the server kept a ghost seat, and the game stalled forever.
 */
import { test, expect, waitFor } from './fixtures.js';

test.describe('leaving a game', () => {
  test('lobby: leave asks first, then the seat is removed on the server', async ({ page, app, tableFor }) => {
    const session = await app.createGame();
    const table = tableFor(session.roomCode);
    await table.addBots(1);
    await expect(page.getByText(table.bots[0].name)).toBeVisible();
    const before = table.view.players.length;
    expect(before).toBe(2);

    await page.getByRole('button', { name: 'Leave', exact: true }).tap();
    // Confirmation sheet
    const confirm = page.getByRole('button', { name: /Leave game/i });
    await expect(confirm, 'leaving must ask for confirmation').toBeVisible({ timeout: 5000 });
    await confirm.tap();

    await expect(page.getByRole('button', { name: /Plan an Expedition|Host a game/ })).toBeVisible();
    const removed = await waitFor(() => table.view?.players.length === before - 1, 8000);
    expect(removed, 'the host seat must be removed from the lobby (no ghost seat)').toBeTruthy();
    // Host handoff: the remaining bot can start... once there are 2 players.
    await table.addBots(1);
    const res = await table.bots[0].client.call('startGame');
    expect(res.ok, `host handoff failed: ${res.error}`).toBe(true);
  });

  test('in game: leave asks first; Rejoin from home restores the same seat', async ({ page, app, tableFor }) => {
    const session = await app.createGame();
    const table = tableFor(session.roomCode);
    table.uiPlayerId = session.playerId;
    await table.addBots(2);
    await app.tapStart();
    await waitFor(() => table.view?.phase === 'setup');
    await expect(page.getByText(/Tap a vertex|is planning/)).toBeVisible({ timeout: 10_000 });

    await page.getByRole('button', { name: 'Leave', exact: true }).tap();
    const confirm = page.getByRole('button', { name: /Leave game/i });
    await expect(confirm, 'leaving must ask for confirmation').toBeVisible({ timeout: 5000 });
    await confirm.tap();

    // Home screen offers to rejoin the game we just left.
    const rejoin = page.getByRole('button', { name: /Rejoin/ });
    await expect(rejoin, 'home screen must offer Rejoin for the left game').toBeVisible({ timeout: 5000 });
    await rejoin.tap();

    await expect(page.getByText(/Tap a vertex|is planning/)).toBeVisible({ timeout: 15_000 });
    const after = await app.session();
    expect(after?.roomCode).toBe(session.roomCode);
    expect(after?.playerId, 'Rejoin must restore the same seat').toBe(session.playerId);
    expect(table.view.players.length, 'no duplicate seat was created').toBe(3);
  });

  test('a repeated join from the same phone does not create a second seat', async ({ page, app, tableFor }) => {
    const room = 'E2' + Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
    const table = tableFor(room);
    await table.addBots(1, { host: true });

    await app.joinGame(room);
    await expect(page.getByText(/Waiting for the host/).first()).toBeVisible({ timeout: 15_000 });
    await waitFor(() => table.view?.players.length === 2);
    const first = await app.session();
    expect(first?.playerId).toBeTruthy();

    // The join "didn't go through" as far as the phone knows (reply lost,
    // session wiped), so the player opens the invite link and joins again.
    await page.evaluate(() => localStorage.removeItem('clubcatan:session'));
    await app.joinGame(room);
    await expect(page.getByText(/Waiting for the host/).first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(800);
    expect(table.view.players.length, 'a second join from the same phone must reuse the seat').toBe(2);
    const second = await app.session();
    expect(second?.playerId, 'same seat handed back').toBe(first.playerId);
  });
});
