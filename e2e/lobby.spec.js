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
