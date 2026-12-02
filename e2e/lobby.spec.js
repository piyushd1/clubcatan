// @ts-check
/**
 * Phase 2 lobby checks.
 *
 *  F17  2 players, or the 5-6 board with fewer than 5, is labelled unofficial
 */
import { test, expect } from './fixtures.js';

test('the lobby labels a 2-player table unofficial, and drops the label at 3', async ({ page, app, tableFor }) => {
  const session = await app.createGame();
  const table = tableFor(session.roomCode);
  const note = page.getByTestId('unofficial-note');
  await expect(note, 'alone in the lobby: no label yet').toHaveCount(0);
  await table.addBots(1);
  await expect(note).toContainText('Unofficial: Catan is made for 3 or more players');
  await table.addBots(1);
  await expect(note, '3 players is an official table').toHaveCount(0);
});

/*
 *  U10  your colour in the lobby is your colour in the game; the turn order
 *       is announced when the game starts; "Online" instead of "Ready"
 */
test('colours carry from the lobby into the game, and the turn order is shown', async ({ page, app, tableFor }) => {
  const session = await app.createGame();
  const table = tableFor(session.roomCode);
  table.uiPlayerId = session.playerId;
  await table.addBots(3);
  const rows = page.locator('[data-player][data-faction]');
  await expect(rows).toHaveCount(4);
  await expect(page.getByText('Online').first()).toBeVisible();
  const lobbyColours = Object.fromEntries(
    await rows.evaluateAll((els) => els.map((e) => [e.dataset.player, e.dataset.faction]))
  );

  await app.tapStart();
  await expect(page.getByText(/^Turn order: /)).toBeVisible({ timeout: 10_000 });
  const pips = page.locator('[data-player][data-faction]');
  await expect(pips).toHaveCount(4, { timeout: 10_000 });
  const gameColours = Object.fromEntries(
    await pips.evaluateAll((els) => els.map((e) => [e.dataset.player, e.dataset.faction]))
  );
  expect(gameColours, 'every player keeps the lobby colour after the seats are shuffled').toEqual(lobbyColours);
});
