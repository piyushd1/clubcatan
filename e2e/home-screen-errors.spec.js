// @ts-check
/**
 * Phase 1.10 — the home screen says what went wrong and keeps what you typed.
 *
 *  U22  failed create/join: plain banner, form and invite code kept, offline
 *       Create/Join disabled, no room code made up, Retry after a timeout
 *  U23  an invite for a different game asks before switching
 *  F21  a late arrival at a full, started game is offered watching
 */
import { test, expect, roomCode, UI_NAME } from './fixtures.js';

const joinButton = (page) => page.getByRole('button', { name: /^(Join|Connecting)/ }).last();

test('a wrong code: banner names the code; the form keeps the code and the saved name', async ({ page, app }) => {
  await app.createGame(); // saves the profile name
  await page.evaluate(() => localStorage.removeItem('clubcatan:session'));

  const code = 'NX' + roomCode().slice(2);
  // The Join form opens at once from the link; the saved name arrives later.
  await page.goto(`/?room=${code}`);
  await expect(page.getByPlaceholder('Name or nickname'), 'saved name fills the untouched field').toHaveValue(UI_NAME);
  await joinButton(page).tap();

  await expect(page.getByRole('alert')).toContainText(`No game with code ${code}. Check the code.`);
  await expect(page.getByPlaceholder('XXXXXX'), 'invite code kept').toHaveValue(code);
  await expect(page.getByPlaceholder('Name or nickname')).toHaveValue(UI_NAME);
  await expect(joinButton(page)).toBeEnabled();
  expect(await app.session(), 'no session for a game that does not exist').toBeNull();
});

test('a late arrival at a full, started game is offered watching', async ({ page, app, tableFor }) => {
  const code = roomCode();
  const table = tableFor(code);
  await table.addBots(4, { host: true });
  await table.startAsHostBot();

  await app.joinGame(code);
  await expect(page.getByText('This game has already started.')).toBeVisible();
  await page.getByRole('button', { name: /^Watch as/ }).tap();
  await expect(page.locator('svg[aria-label="Catan board"]')).toBeVisible();
  expect((await app.session())?.spectator).toBe(true);
});

test('offline: Create is disabled, says why, and no room code is made up', async ({ page, app }) => {
  await page.goto('/');
  await app.dismissInstallHint();
  await page.getByRole('button', { name: /Plan an Expedition/ }).first().tap();
  await page.getByPlaceholder('Name or nickname').fill(UI_NAME);

  await page.context().setOffline(true);
  await expect(page.getByText(/You.re offline\. Creating or joining a game needs a connection\./)).toBeVisible();
  const create = page.getByRole('button', { name: /Start Planning/ });
  await expect(create).toBeDisabled();
  await create.tap({ force: true }).catch(() => {});
  await expect(page.getByText(/Reconnecting|^Game [A-Z0-9]{4,}/)).toHaveCount(0);
  expect(await app.session()).toBeNull();

  await page.context().setOffline(false);
  await expect(create).toBeEnabled();
});

test('a socket that never opens: the form stays, then a banner with Retry that works', async ({ page, app }) => {
  await page.goto('/');
  await app.dismissInstallHint();
  await page.getByRole('button', { name: /Plan an Expedition/ }).first().tap();
  await page.getByPlaceholder('Name or nickname').fill(UI_NAME);

  app.blockReconnect = true; // the network "works" but the game server is unreachable
  await page.getByRole('button', { name: /Start Planning/ }).tap();
  // While trying: still the form, an honest "Connecting…", no room code.
  await expect(page.getByRole('button', { name: 'Connecting…' })).toBeVisible();
  await expect(page.getByText(/^Game [A-Z0-9]{4,}/)).toHaveCount(0);
  expect(await app.session()).toBeNull();

  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Couldn\u2019t reach the game', { timeout: 20_000 });
  await expect(page.getByPlaceholder('Name or nickname')).toHaveValue(UI_NAME);

  app.goOnline();
  await alert.getByRole('button', { name: 'Retry' }).tap();
  await expect(page.getByText('Share to Invite')).toBeVisible({ timeout: 15_000 });
  expect((await app.session())?.playerId).toBeTruthy();
});

test('an invite for a different game asks first: Stay keeps the seat, Open switches', async ({ page, app, tableFor }) => {
  const mine = await app.createGame();
  const other = roomCode();
  const table = tableFor(other);
  await table.addBots(1, { host: true });

  const dialog = page.getByRole('alertdialog');
  await page.goto(`/?room=${other}`);
  await expect(dialog).toContainText(`You were invited to ${other}`);
  await expect(dialog).toContainText(`still seated in ${mine.roomCode}`);
  await dialog.getByRole('button', { name: 'Stay' }).tap();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Share to Invite')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('room'), 'invite removed after choosing').toBeNull();
  expect((await app.session())?.roomCode).toBe(mine.roomCode);

  await page.goto(`/?room=${other}`);
  await dialog.getByRole('button', { name: 'Open the new game' }).tap();
  await expect(page.getByPlaceholder('XXXXXX')).toHaveValue(other);
  await expect(page.getByPlaceholder('Name or nickname')).toHaveValue(UI_NAME);
  await joinButton(page).tap();
  await expect(page.getByText('Share to Invite')).toBeVisible({ timeout: 15_000 });
  expect((await app.session())?.roomCode).toBe(other);
  await expect.poll(() => table.view?.players.some((p) => p.name === UI_NAME), { message: 'seated in the new game' }).toBe(true);
});
