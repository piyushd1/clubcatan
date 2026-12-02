// @ts-check
/**
 * Phase 1.11 — U12: the turn card shows this turn's real roll, both dice and
 * who rolled, from the game state. It never shows the previous player's roll
 * as yours, and it survives a reload.
 */
import { test, expect, waitFor } from './fixtures.js';

test('roll line: prompt before rolling, both dice after, still there after a reload', async ({ page, app, tableFor }) => {
  const session = await app.createGame();
  const table = tableFor(session.roomCode);
  await app.startAndPlayToRoll(table, session);

  const line = page.getByTestId('roll-line');
  await expect(line, 'my turn, not rolled: no stale roll from the last player').toHaveText('Roll to start your turn');

  await page.getByRole('button', { name: /Roll the Dice/ }).tap();
  await waitFor(() => table.view?.hasRolledThisTurn && table.view?.diceRoll);
  const { die1, die2, total } = table.view.diceRoll;
  const expected = `You rolled ${die1} + ${die2} = ${total}`;
  await expect(line).toHaveText(expected);

  await page.reload();
  await expect(page.getByTestId('roll-line'), 'the roll survives a reload').toHaveText(expected, { timeout: 15_000 });
});
