import { test, expect } from '@playwright/test';

/** Settings modal: order of the sections, and what is deleted is confirmed first. */

const CACHE_BUTTON = /Clear search cache/;

test.beforeEach(async ({ page }) => {
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => route.abort());
  await page.route('**/api/**', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify(new URL(route.request().url()).pathname === '/api/config' ? { serviceWorker: false } : {})
  }));
});

test('Install App goes first, then the audio together, and the saved data last', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt')));
  await page.getByTitle('Settings').first().click();
  const settings = page.locator('app-settings-modal');
  await expect(settings.getByRole('heading', { level: 4 })).toHaveText(['AI', 'Audio', 'Search', 'Saved data']);

  const install = (await settings.getByRole('button', { name: 'Install App' }).boundingBox())!;
  const first = (await settings.getByRole('heading', { name: 'AI', exact: true }).boundingBox())!;
  expect(install.y).toBeLessThan(first.y);

  const audio = settings.getByRole('region', { name: 'Audio' });
  for (const label of ['Reading voice', 'Voice language', 'Speed', 'Pitch', 'Volume']) await expect(audio.getByLabel(label)).toBeVisible();
  const data = settings.getByRole('region', { name: 'Saved data' });
  for (const name of ['Delete saved transcripts', 'Export Backup', 'Import Backup']) await expect(data.getByRole('button', { name })).toBeVisible();
});

test('clearing the search cache asks first', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-search-cache', JSON.stringify({ 'q=gatos': { lastUsed: 1, pages: {} } })));
  await page.goto('/');
  await page.getByTitle('Settings').first().click();
  const clear = page.getByRole('button', { name: CACHE_BUTTON });
  await expect(clear).toHaveText(/\(1\)/);
  const confirmation = page.locator('app-confirmation-modal[title="Clear Search Cache"]');

  await clear.click();
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(clear).toHaveText(/\(1\)/);

  await clear.click();
  await confirmation.getByRole('button', { name: 'Clear' }).click();
  await expect(clear).toHaveText(/\(0\)/);
  await expect(confirmation.getByRole('button')).toHaveCount(0);
});
