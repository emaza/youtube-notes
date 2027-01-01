import { expect, Page, test } from '@playwright/test';
import { json, setup, video } from './groups';

// The thumbnails seen first must not wait for the lazy load (Angular warning NG0913).
const IDS = [...'abcdef'].map(c => c.repeat(11));
const VIDEOS = Object.fromEntries(IDS.map(id => [id, video(id, 1)]));
const FOLDERS = { folders: [{ id: 'work', name: 'Work', createdAt: 1700000000000 }], videoFolder: Object.fromEntries(IDS.map(id => [id, 'work'])) };

const expectFirstEager = (page: Page) => expect.poll(() => page.locator('img[src*="/mqdefault.jpg"]')
  .evaluateAll(imgs => imgs.map(i => `${i.getAttribute('loading')} ${i.getAttribute('fetchpriority')}`)))
  .toEqual(['eager high', 'eager auto', 'eager auto', 'eager auto', 'lazy auto', 'lazy auto']);

test.beforeEach(({ page }) => setup(page, { videos: VIDEOS, folders: FOLDERS }));

for (const [name, path] of [['saved videos', '/'], ['a folder', '/folders/work']]) {
  test(`the first thumbnails of ${name} load at once`, async ({ page }) => {
    await page.goto(path);
    await expectFirstEager(page);
  });
}

test('the first thumbnails of a folder shown as a table load at once', async ({ page }) => {
  await page.goto('/folders/work');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.locator('app-group-videos table')).toBeVisible();
  await expectFirstEager(page);
});

test('the first thumbnails of a search load at once', async ({ page }) => {
  await page.route('**/api/search?*', route => json(route, {
    totalResults: IDS.length,
    results: IDS.map(videoId => ({ videoId, title: videoId, description: '', channelTitle: 'Channel', publishedAt: '2026-01-01T00:00:00Z', liveBroadcastContent: 'none' }))
  }));
  await page.goto('/?q=angular');
  await expectFirstEager(page);
});
