// @ts-check
/**
 * Release tracking: the home screen says which release it runs, and the
 * lobby no longer lists Special Building, which can't be turned on yet.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the home screen footer shows the version and commit, linked to the releases', async ({ page }) => {
  await page.goto('/');
  const footer = page.getByTestId('app-version');
  await expect(footer).toHaveText(new RegExp(`^v${version.replace(/\./g, '\\.')} · ([0-9a-f]{7}|dev)$`));
  await expect(footer).toHaveAttribute('href', 'https://github.com/piyushd1/clubcatan/releases');
});

test('the lobby settings card has no Special Building row', async ({ page, app }) => {
  await app.createGame();
  await expect(page.getByText('Victory points')).toBeVisible();
  await expect(page.getByText('Special build')).toHaveCount(0);
});
