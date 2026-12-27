import { expect, Page, Route } from '@playwright/test';

/** Data and helpers of the tests of folders and collections. */

export const A = 'aaaaaaaaaaa';
export const B = 'bbbbbbbbbbb';
export const C = 'ccccccccccc';
export const NEW = 'nnnnnnnnnnn';
export const DESKTOP = { width: 1440, height: 1000 };
export const MOBILE = { width: 390, height: 844 };

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const note = (id: string) => ({ id, text: `nota ${id}`, time: null, createdAt: 1 });
export const video = (title: string, notes: number, extra = {}) => ({
  title, channelTitle: `Channel ${title}`, notes: Array.from({ length: notes }, (_, i) => note(`${title}-${i}`)),
  messages: [], lastUpdated: 1700000000000, type: 'video', ...extra
});
export const VIDEOS = { [A]: video('Alpha', 2), [B]: video('Beta', 1), [C]: video('Gamma', 0) };
/** Folder or collection. */
export const group = (id: string, name: string) => ({ id, name, createdAt: 1700000000000 });
/** Alpha and Beta in Work; Gamma in none. */
export const FOLDERS = { folders: [group('work', 'Work'), group('home', 'Hobbies')], videoFolder: { [A]: 'work', [B]: 'work' } };

export interface Setup {
  videos?: Record<string, object>;
  folders?: unknown;
  collections?: unknown;
  settings?: object;
  metadata?: (route: Route) => unknown;
}

/** The data is written once, before the app starts. */
export async function setup(page: Page, { videos = VIDEOS, folders = FOLDERS, collections = null, settings = {}, metadata }: Setup = {}) {
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'noembed.com') return route.abort();
    return metadata ? metadata(route) : json(route, { title: 'New title', author_name: 'New channel', author_url: 'https://example.com' });
  });
  await page.route('**/api/**', route => json(route, route.request().url().endsWith('/api/config') ? { serviceWorker: false } : {}));
  await page.addInitScript(({ videos, folders, collections, settings }) => {
    if (window !== window.top || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('yt-notetaker-settings', JSON.stringify({ language: 'es', ...settings }));
    for (const [id, data] of Object.entries(videos)) localStorage.setItem(`yt-notetaker-${id}`, JSON.stringify(data));
    if (folders) localStorage.setItem('yt-folders', typeof folders === 'string' ? folders : JSON.stringify(folders));
    if (collections) localStorage.setItem('yt-collections', typeof collections === 'string' ? collections : JSON.stringify(collections));
  }, { videos, folders, collections, settings });
}

export const stored = (page: Page, key = 'yt-folders') => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
export const storedVideo = (page: Page, id: string) => stored(page, `yt-notetaker-${id}`);
export const dialog = (page: Page) => page.getByRole('dialog');
export const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
export const card = (page: Page, name: string) => page.getByRole('tabpanel').getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
export const groupVideos = (page: Page) => page.locator('app-group-videos');
export const breadcrumb = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' });
/** Levels as they are read, without the separators. */
export const expectLevels = (page: Page, levels: string[]) => expect.poll(() => breadcrumb(page).locator('li a, li h1')
  .evaluateAll(els => els.map(e => e.getAttribute('aria-label') ?? e.textContent!.trim()))).toEqual(levels);

/** Checkboxes of the window to add videos. */
export const savedVideos = (page: Page, name?: RegExp) => dialog(page).getByRole('group', { name: 'Saved videos' }).getByRole('checkbox', { name });

export async function menu(page: Page, trigger: string, action: string) {
  await page.getByRole('button', { name: trigger, exact: true }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

export const importBackup = async (page: Page, backup: object, message: string) => {
  await page.getByTitle('Settings').first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import Backup' }).click();
  await (await chooser).setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.getByText(message, { exact: true })).toBeVisible();
};

export const exportBackup = async (page: Page) => {
  await page.getByTitle('Settings').first().click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Backup' }).click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString());
};
