// @ts-check
/**
 * U21 / U37 — the board must say when the seat is unreachable and refuse
 * taps, and a quick double tap must never land on a different button.
 */
import { test, expect, waitFor } from './fixtures.js';

test('offline: the pill appears, the board ignores taps, and it recovers', async ({ page, app, tableFor }) => {
  const session = await app.createGame();
  const table = tableFor(session.roomCode);
  table.uiPlayerId = session.playerId;
  await table.addBots(2);
  await app.tapStart();
  await waitFor(() => table.view?.phase === 'setup');
  await table.runBotsUntilUi({ timeoutMs: 20_000 });
  expect(table.uiObligation()).toBe('setup');
  await expect(page.getByText(/Tap a vertex/)).toBeVisible({ timeout: 10_000 });

  await app.goOffline();
  const pill = page.getByRole('status').filter({ hasText: /Reconnecting|offline/ });
  await expect(pill, 'connection pill shows after ~2 s unbound').toBeVisible({ timeout: 6_000 });

  // The board region is inert while unbound: no Confirm row appears on tap.
  const { tapVertex } = await import('../playtest/ui/lib/board.js');
  const GL = await import('../shared/gameLogic.js');
  const v = table.view;
  const vKey = Object.keys(v.vertices).find((k) => GL.canPlaceSettlement(v, session.playerId, k, true).valid);
  await tapVertex(page, vKey).catch(() => {});
  await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(0);

  app.goOnline();
  await app.waitReconnected(20_000);
  await expect(pill, 'pill goes away once the seat is bound again').toHaveCount(0, { timeout: 10_000 });
  const placed = await app.placeSetupViaUi(table);
  expect(placed, 'board works again after reconnecting').toBeTruthy();
});

test('a double tap on Roll does not end the turn', async ({ page, app, tableFor }) => {
  const session = await app.createGame();
  const table = tableFor(session.roomCode);
  table.uiPlayerId = session.playerId;
  await table.addBots(2);
  await app.tapStart();
  await waitFor(() => table.view?.phase === 'setup');
  await app.playSetup(table);
  expect(table.view.phase).toBe('playing');

  // Play until it is our turn to roll; decline any bot trade offers on the way.
  for (let guard = 0; guard < 30 && table.uiObligation() !== 'roll'; guard++) {
    if (table.uiObligation() === 'trade-response') {
      await page.getByRole('button', { name: 'Decline' }).tap();
      await waitFor(() => table.uiObligation() !== 'trade-response', 5000);
    } else {
      await table.runBotsUntilUi({ timeoutMs: 30_000 });
    }
  }
  expect(table.uiObligation()).toBe('roll');
  const roll = page.getByRole('button', { name: /Roll the Dice/ });
  await expect(roll).toBeVisible();
  const box = await roll.boundingBox();
  if (!box) throw new Error('Roll button has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py);
    return el ? `${el.tagName.toLowerCase()} ${(el.textContent || '').trim().slice(0, 30)}` : 'nothing';
  }, [x, y]);
  expect(hit, 'nothing may cover the Roll button (F24/U27)').toMatch(/Roll the Dice/);
  // Two quick taps on the same spot: End Turn appears there right after Roll.
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(120);
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(1500);

  expect(table.view.hasRolledThisTurn, 'the first tap rolled').toBe(true);
  expect(table.view.currentPlayerIndex, 'the second tap must not end the turn').toBe(table.uiIndex);
});
