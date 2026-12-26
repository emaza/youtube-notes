import { test, expect, Page, Route } from '@playwright/test';

/** Folders of the saved videos: their pages, windows, addresses and backups. */

const A = 'aaaaaaaaaaa';
const B = 'bbbbbbbbbbb';
const C = 'ccccccccccc';
const NEW = 'nnnnnnnnnnn';
const DESKTOP = { width: 1440, height: 1000 };
const MOBILE = { width: 390, height: 844 };

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const note = (id: string) => ({ id, text: `nota ${id}`, time: null, createdAt: 1 });
const video = (title: string, notes: number, extra = {}) => ({
  title, channelTitle: `Channel ${title}`, notes: Array.from({ length: notes }, (_, i) => note(`${title}-${i}`)),
  messages: [], lastUpdated: 1700000000000, type: 'video', ...extra
});
const VIDEOS = { [A]: video('Alpha', 2), [B]: video('Beta', 1), [C]: video('Gamma', 0) };
const folder = (id: string, name: string) => ({ id, name, createdAt: 1700000000000 });
/** Alpha and Beta in Work; Gamma in none. */
const FOLDERS = { folders: [folder('work', 'Work'), folder('home', 'Hobbies')], videoFolder: { [A]: 'work', [B]: 'work' } };

interface Setup {
  videos?: Record<string, object>;
  folders?: unknown;
  metadata?: (route: Route) => unknown;
}

/** The data is written once, before the app starts. */
async function setup(page: Page, { videos = VIDEOS, folders = FOLDERS, metadata }: Setup = {}) {
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'noembed.com') return route.abort();
    return metadata ? metadata(route) : json(route, { title: 'New title', author_name: 'New channel', author_url: 'https://example.com' });
  });
  await page.route('**/api/**', route => json(route, route.request().url().endsWith('/api/config') ? { serviceWorker: false } : {}));
  await page.addInitScript(({ videos, folders }) => {
    if (window !== window.top || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('yt-notetaker-settings', JSON.stringify({ language: 'es' }));
    for (const [id, data] of Object.entries(videos)) localStorage.setItem(`yt-notetaker-${id}`, JSON.stringify(data));
    if (folders) localStorage.setItem('yt-folders', typeof folders === 'string' ? folders : JSON.stringify(folders));
  }, { videos, folders });
}

const stored = (page: Page, key = 'yt-folders') => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
const storedVideo = (page: Page, id: string) => stored(page, `yt-notetaker-${id}`);
const dialog = (page: Page) => page.getByRole('dialog');
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const card = (page: Page, name: string) => page.getByRole('tabpanel').getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
const folderVideos = (page: Page) => page.locator('app-folder-videos');
const breadcrumb = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' });
/** Levels as they are read, without the separators. */
const expectLevels = (page: Page, levels: string[]) => expect.poll(() => breadcrumb(page).locator('li a, li h1')
  .evaluateAll(els => els.map(e => e.getAttribute('aria-label') ?? e.textContent!.trim()))).toEqual(levels);

/** Checkboxes of the window to add videos. */
const savedVideos = (page: Page, name?: RegExp) => dialog(page).getByRole('group', { name: 'Saved videos' }).getByRole('checkbox', { name });

async function menu(page: Page, trigger: string, action: string) {
  await page.getByRole('button', { name: trigger, exact: true }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

test.describe('Folders', () => {
  test.use({ viewport: DESKTOP });

  test('is reached from Home without saved videos, and a folder is created and renamed', async ({ page }) => {
    await setup(page, { videos: {}, folders: null });
    await page.goto('/');
    await page.getByRole('button', { name: 'Folders', exact: true }).click();
    await expect(page).toHaveURL('/folders');
    await expect(page.getByText('You have no folders yet.')).toBeVisible();
    await expect(page.getByText('0 folders')).toBeVisible();

    await page.getByRole('button', { name: 'New folder' }).click();
    await expect(page.getByLabel('Folder name')).toBeFocused();
    await button(page, 'Create').click();
    await expect(dialog(page).getByRole('alert')).toHaveText('Enter a name for the folder.');
    await page.getByLabel('Folder name').fill('   ');
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('alert')).toHaveText('Enter a name for the folder.');
    await page.getByLabel('Folder name').fill('  Music ');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(card(page, 'Music')).toContainText('0 videos · 0 notes');
    await expect(card(page, 'Music')).toContainText('Created');

    await page.getByRole('button', { name: 'New folder' }).click();
    await page.getByLabel('Folder name').fill('MUSIC');
    await button(page, 'Create').click();
    await expect(dialog(page).getByRole('alert')).toHaveText('There is already a folder with that name.');
    await page.getByLabel('Folder name').fill('Talks');
    await button(page, 'Create').click();
    await expect(page.getByText('2 folders')).toBeVisible();

    await menu(page, 'Actions for folder Music', 'Rename');
    await expect(page.getByLabel('Folder name')).toHaveValue('Music');
    await page.getByLabel('Folder name').fill('talks');
    await button(page, 'Rename').click();
    await expect(dialog(page).getByRole('alert')).toHaveText('There is already a folder with that name.');
    // Only the case of its own name.
    await page.getByLabel('Folder name').fill('music');
    await button(page, 'Rename').click();
    await expect(card(page, 'music')).toBeVisible();
    await page.reload();
    await expect(card(page, 'music')).toBeVisible();
    expect((await stored(page)).folders.map((f: any) => f.name)).toEqual(['music', 'Talks']);
  });

  test.describe('deleting', () => {
    const before = { folders: FOLDERS, videos: [A, B, C] };
    const now = async (page: Page) => ({
      folders: await stored(page),
      videos: await page.evaluate(() => Object.keys(localStorage).filter(k => /^yt-notetaker-.{11}$/.test(k)).map(k => k.slice(-11)).sort())
    });
    const checkbox = (page: Page) => page.getByLabel('Also delete the 2 videos in this folder');

    test('cancelling in any step deletes nothing', async ({ page }) => {
      await setup(page);
      await page.goto('/folders');
      const open = () => menu(page, 'Actions for folder Work', 'Delete');

      await open();
      await checkbox(page).check();
      await button(page, 'Cancel').click();
      await expect(dialog(page)).toHaveCount(0);

      await open();
      // It doesn't remember the last time.
      await expect(checkbox(page)).not.toBeChecked();
      await checkbox(page).check();
      await button(page, 'Continue').click();
      await expect(dialog(page)).toContainText('Confirm deletion');
      await button(page, 'Cancel').click();
      await expect(dialog(page)).toHaveCount(0);

      await open();
      await button(page, 'Continue').click();
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);

      // A double click is not both confirmations.
      await open();
      await button(page, 'Continue').dblclick();
      await expect(dialog(page)).toContainText('Confirm deletion');
      expect(await now(page)).toEqual(before);
    });

    test('without the checkbox the videos stay in Home', async ({ page }) => {
      await setup(page);
      await page.goto('/folders');
      await menu(page, 'Actions for folder Work', 'Delete');
      await button(page, 'Continue').click();
      await expect(dialog(page)).toContainText('2 videos will stay in Home without a folder');
      await expect(dialog(page)).not.toContainText('deleted too');
      await button(page, 'Delete folder').click();
      await expect(page.getByText('1 folder', { exact: true })).toBeVisible();
      expect(await now(page)).toEqual({ folders: { folders: [FOLDERS.folders[1]], videoFolder: {} }, videos: [A, B, C] });
      await breadcrumb(page).getByRole('link', { name: 'Home' }).click();
      await page.getByRole('button', { name: 'No folder', exact: true }).click();
      await expect(page.locator('app-session-list h3')).toHaveCount(3);
    });

    test('with the checkbox it also deletes the videos and their transcripts', async ({ page }) => {
      await setup(page);
      await page.goto('/folders');
      await page.evaluate(ids => new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('yt-notetaker', 1);
        request.onerror = () => reject(request.error);
        request.onupgradeneeded = () => request.result.createObjectStore('transcripts', { keyPath: 'videoId' }).createIndex('size', 'size');
        request.onsuccess = () => {
          const transaction = request.result.transaction('transcripts', 'readwrite');
          for (const videoId of ids) transaction.objectStore('transcripts').put({ videoId, transcript: {}, savedAt: 1, size: 10 });
          transaction.oncomplete = () => { request.result.close(); resolve(); };
        };
      }), [A, B, C]);

      await menu(page, 'Actions for folder Work', 'Delete');
      await checkbox(page).check();
      await button(page, 'Continue').click();
      await expect(dialog(page)).toContainText('2 videos and 3 notes will be deleted too, along with their chat history and transcripts.');
      await expect(dialog(page)).toContainText('This action cannot be undone.');
      await button(page, 'Delete folder and 2 videos').click();
      await expect(dialog(page)).toHaveCount(0);
      expect(await now(page)).toEqual({ folders: { folders: [FOLDERS.folders[1]], videoFolder: {} }, videos: [C] });
      await page.getByTitle('Settings').first().click();
      await expect(page.getByTestId('saved-transcripts')).toContainText('1 (');
    });

    test('an empty folder has no checkbox', async ({ page }) => {
      await setup(page);
      await page.goto('/folders');
      await menu(page, 'Actions for folder Hobbies', 'Delete');
      await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
      await button(page, 'Continue').click();
      await button(page, 'Delete folder').click();
      await expect(card(page, 'Hobbies')).toHaveCount(0);
      await expect(card(page, 'Work')).toContainText('2 videos · 3 notes');
    });
  });

  for (const [type, link] of [['video', `https://youtu.be/${NEW}?t=3`], ['short', `https://www.youtube.com/shorts/${NEW}`]] as const) {
    test(`adding a ${type} from its link saves it without opening it`, async ({ page }) => {
      await setup(page);
      await page.goto('/folders/home');
      await page.getByRole('button', { name: 'Add video' }).click();
      await expect(button(page, 'Add')).toBeDisabled();
      await page.getByLabel('YouTube video or Shorts link').fill('https://example.com/watch');
      await button(page, 'Add').click();
      await expect(dialog(page).getByRole('alert')).toHaveText('That is not a YouTube video or Shorts link.');

      await page.getByLabel('YouTube video or Shorts link').fill(link);
      await button(page, 'Add').click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(page).toHaveURL('/folders/home');
      await expect(folderVideos(page)).toContainText('New title');
      await expect(folderVideos(page)).toContainText('New channel');
      await expect(folderVideos(page)).toContainText('0 notes');
      await expect(folderVideos(page).getByText('Shorts')).toHaveCount(type === 'short' ? 1 : 0);
      expect(await storedVideo(page, NEW)).toMatchObject({ title: 'New title', channelTitle: 'New channel', channelUrl: 'https://example.com', type, notes: [] });
      expect((await stored(page)).videoFolder[NEW]).toBe('home');

      await folderVideos(page).getByRole('link', { name: 'New title' }).click();
      await expect(page).toHaveURL(type === 'short' ? `/shorts/${NEW}` : `/watch?v=${NEW}`);
    });
  }

  test('a video whose title cannot be found is saved, and gets it when it is opened', async ({ page }) => {
    let works = false;
    await setup(page, { metadata: route => works ? json(route, { title: 'Late title', author_name: 'Late channel' }) : route.abort() });
    await page.goto('/folders/home');
    await page.getByRole('button', { name: 'Add video' }).click();
    await page.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${NEW}`);
    await button(page, 'Add').click();
    await expect(folderVideos(page).getByRole('link', { name: 'Untitled Video' })).toBeVisible();
    works = true;
    await folderVideos(page).getByRole('link', { name: 'Untitled Video' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Late title');
    await page.goBack();
    await expect(folderVideos(page)).toContainText('Late title');
    await expect(folderVideos(page)).toContainText('Late channel');
  });

  test('cancelling while the title is being looked for adds nothing', async ({ page }) => {
    let answer = () => {};
    const errors: Error[] = [];
    page.on('pageerror', e => errors.push(e));
    await setup(page, { metadata: route => { answer = () => json(route, { title: 'Late title' }); } });
    await page.goto('/folders/home');
    await page.getByRole('button', { name: 'Add video' }).click();
    await page.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${NEW}`);
    const request = page.waitForRequest(/noembed/);
    await button(page, 'Add').click();
    await request;
    await expect(button(page, 'Adding…')).toBeDisabled();
    await button(page, 'Cancel').click();
    const response = page.waitForResponse(/noembed/);
    answer();
    await response;
    await page.waitForTimeout(300);
    expect(await storedVideo(page, NEW)).toBeNull();
    expect(await stored(page)).toEqual(FOLDERS);
    expect(errors).toEqual([]);
  });

  test('without an answer about its title, the video is saved anyway', async ({ page }) => {
    await page.clock.install();
    await setup(page, { metadata: () => {} });
    await page.goto('/folders/home');
    await page.getByRole('button', { name: 'Add video' }).click();
    await page.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${NEW}`);
    const request = page.waitForRequest(/noembed/);
    await button(page, 'Add').click();
    await request;
    await page.clock.runFor(11_000);
    await expect(folderVideos(page)).toContainText('Untitled Video');
  });

  test('adding saved videos: chosen from the list or by link, moving them from another folder with a warning', async ({ page }) => {
    await setup(page);
    await page.goto('/folders/home');
    await page.getByRole('button', { name: 'Add video' }).click();
    await page.getByLabel('Filter saved videos').fill('gam');
    await expect(savedVideos(page)).toHaveCount(1);
    await savedVideos(page, /Gamma/).check();
    await expect(dialog(page).getByRole('alert')).toHaveText('');
    await button(page, 'Add').click();
    await expect(folderVideos(page)).toContainText('Gamma');

    await page.getByRole('button', { name: 'Add video' }).click();
    // Those already here are not offered.
    await expect(savedVideos(page)).toHaveCount(2);
    await page.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${C}`);
    await expect(dialog(page).getByRole('alert')).toHaveText('This video is already in this folder.');
    await expect(button(page, 'Add')).toBeDisabled();
    await page.getByLabel('YouTube video or Shorts link').fill(`https://www.youtube.com/shorts/${A}`);
    await expect(dialog(page).getByRole('alert')).toHaveText('This video is in “Work” and will be moved to “Hobbies”.');
    await button(page, 'Add').click();
    await expect(folderVideos(page)).toContainText('Alpha');
    // Untouched, also its type and date.
    expect(await storedVideo(page, A)).toEqual(VIDEOS[A]);
    expect((await stored(page)).videoFolder).toEqual({ [A]: 'home', [B]: 'work', [C]: 'home' });
  });

  test.describe('adding several videos', () => {
    const D = 'ddddddddddd';
    const videos = { ...VIDEOS, [D]: video('Delta', 0) };
    const selectAll = (page: Page) => dialog(page).getByRole('checkbox', { name: 'Select all' });
    const filter = (page: Page, text: string) => page.getByLabel('Filter saved videos').fill(text);
    const link = (page: Page) => page.getByLabel('YouTube video or Shorts link');
    const open = async (page: Page, options: Setup = {}) => {
      await setup(page, { videos, ...options });
      await page.goto('/folders/home');
      await page.getByRole('button', { name: 'Add video' }).click();
    };

    test('with a click anywhere in their rows or the keyboard, moving some from another folder', async ({ page }) => {
      await open(page);
      await expect(button(page, 'Add')).toBeDisabled();
      await dialog(page).getByText('Channel Gamma').click();
      await expect(savedVideos(page, /Gamma/)).toBeChecked();
      await expect(button(page, 'Add')).toBeEnabled();
      await savedVideos(page, /Delta/).focus();
      await page.keyboard.press('Space');
      await expect(dialog(page).getByRole('alert')).toHaveText('');
      await expect(button(page, 'Add 2 videos')).toBeEnabled();
      await dialog(page).getByText('In Work').first().click();
      await expect(dialog(page).getByRole('alert')).toHaveText('1 of these videos is in another folder and will be moved to “Hobbies”.');
      await savedVideos(page, /Beta/).check();
      await expect(dialog(page).getByRole('alert')).toHaveText('2 of these videos are in other folders and will be moved to “Hobbies”.');
      await dialog(page).getByText('Channel Gamma').click();
      await expect(savedVideos(page, /Gamma/)).not.toBeChecked();
      await button(page, 'Add 3 videos').click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(folderVideos(page).getByRole('listitem')).toHaveCount(3);
      expect((await stored(page)).videoFolder).toEqual({ [A]: 'home', [B]: 'home', [D]: 'home' });
      expect(await storedVideo(page, A)).toEqual(VIDEOS[A]);
    });

    test('Select all takes those filtered, and the filter keeps what is selected', async ({ page }) => {
      await open(page);
      await savedVideos(page, /Gamma/).check();
      await expect(selectAll(page)).toHaveJSProperty('indeterminate', true);
      await expect(selectAll(page)).not.toBeChecked();

      await filter(page, 'lta');
      await expect(savedVideos(page)).toHaveCount(1);
      await expect(selectAll(page)).toHaveJSProperty('indeterminate', false);
      await expect(dialog(page).getByRole('status')).toHaveText('1 selected');
      await selectAll(page).check();
      await expect(savedVideos(page, /Delta/)).toBeChecked();
      await expect(dialog(page).getByRole('status')).toHaveText('2 selected');
      await filter(page, 'nothing like this');
      await expect(selectAll(page)).toBeDisabled();
      await expect(button(page, 'Add 2 videos')).toBeEnabled();

      await filter(page, '');
      await expect(savedVideos(page, /Gamma|Delta/).and(page.locator(':checked'))).toHaveCount(2);
      await expect(selectAll(page)).toHaveJSProperty('indeterminate', true);
      await selectAll(page).click();
      await expect(selectAll(page)).toBeChecked();
      await expect(dialog(page).getByRole('status')).toHaveText('4 selected');
      // Only those filtered are unselected.
      await filter(page, 'gamma');
      await selectAll(page).uncheck();
      await filter(page, '');
      await button(page, 'Add 3 videos').click();
      await expect(dialog(page)).toHaveCount(0);
      expect((await stored(page)).videoFolder).toEqual({ [A]: 'home', [B]: 'home', [D]: 'home' });
    });

    test('together with a link, which is counted once', async ({ page }) => {
      await open(page);
      await savedVideos(page, /Gamma/).check();
      await savedVideos(page, /Delta/).check();
      await link(page).fill(`https://youtu.be/${C}`);
      await expect(button(page, 'Add 2 videos')).toBeEnabled();

      await link(page).fill('https://example.com/no');
      await button(page, 'Add 2 videos').click();
      await expect(dialog(page).getByRole('alert')).toHaveText('That is not a YouTube video or Shorts link.');
      expect(await stored(page)).toEqual(FOLDERS);

      await link(page).fill(`https://www.youtube.com/shorts/${NEW}`);
      await button(page, 'Add 3 videos').click();
      await expect(dialog(page)).toHaveCount(0);
      expect((await stored(page)).videoFolder).toEqual({ ...FOLDERS.videoFolder, [C]: 'home', [D]: 'home', [NEW]: 'home' });
      expect(await storedVideo(page, NEW)).toMatchObject({ title: 'New title', type: 'short' });

      // One that is here already doesn't stop the rest.
      await page.getByRole('button', { name: 'Add video' }).click();
      await link(page).fill(`https://youtu.be/${NEW}`);
      await expect(button(page, 'Add')).toBeDisabled();
      await savedVideos(page, /Alpha/).check();
      await expect(dialog(page).getByRole('alert')).toContainText('The video of the link is already in this folder.');
      await button(page, 'Add').click();
      await expect(folderVideos(page).getByRole('listitem')).toHaveCount(4);
    });

    test('cancelling adds none, also while the title is being looked for', async ({ page }) => {
      let answer = () => {};
      await open(page, { metadata: route => { answer = () => json(route, { title: 'Late title' }); } });
      await savedVideos(page, /Gamma/).check();
      await link(page).fill(`https://youtu.be/${NEW}`);
      const request = page.waitForRequest(/noembed/);
      await button(page, 'Add 2 videos').click();
      await request;
      await button(page, 'Cancel').click();
      const response = page.waitForResponse(/noembed/);
      answer();
      await response;
      await page.waitForTimeout(300);
      expect(await stored(page)).toEqual(FOLDERS);
      expect(await storedVideo(page, NEW)).toBeNull();
      // It starts again with none.
      await page.getByRole('button', { name: 'Add video' }).click();
      await expect(dialog(page).getByRole('status')).toHaveText('0 selected');
    });

    test('if the folder cannot be saved none is added, and the selection stays', async ({ page }) => {
      await open(page);
      // There is still room for the new video, but not for the folders.
      await page.evaluate(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'yt-folders') throw new DOMException('full', 'QuotaExceededError');
          setItem.call(this, key, value);
        };
      });
      await savedVideos(page, /Gamma/).check();
      await savedVideos(page, /Delta/).check();
      await link(page).fill(`https://youtu.be/${NEW}`);
      await button(page, 'Add 3 videos').click();
      await expect(page.getByText('It could not be saved')).toBeVisible();
      await expect(button(page, 'Add 3 videos')).toBeEnabled();
      await expect(dialog(page).getByRole('status')).toHaveText('2 selected');
      await expect(link(page)).toHaveValue(`https://youtu.be/${NEW}`);
      expect(await stored(page)).toEqual(FOLDERS);
      expect(await storedVideo(page, NEW)).toBeNull();
      expect(await storedVideo(page, C)).toEqual(VIDEOS[C]);
    });
  });

  test('moving, removing and deleting the videos of a folder', async ({ page }) => {
    await setup(page);
    await page.goto('/folders/work');
    await expect(page.getByText('2 videos')).toBeVisible();

    await menu(page, 'Actions for Alpha', 'Move to folder…');
    await expect(dialog(page).getByRole('radio', { name: 'Work' })).toBeChecked();
    await dialog(page).getByRole('radio', { name: 'Hobbies' }).check();
    await button(page, 'Move').click();
    await expect(folderVideos(page)).not.toContainText('Alpha');
    expect((await stored(page)).videoFolder).toEqual({ [A]: 'home', [B]: 'work' });

    await menu(page, 'Actions for Beta', 'Remove from folder');
    await expect(page.getByText('This folder is empty.')).toBeVisible();
    expect((await stored(page)).videoFolder).toEqual({ [A]: 'home' });
    expect(await storedVideo(page, B)).toEqual(VIDEOS[B]);

    await page.goto('/folders/home');
    await menu(page, 'Actions for Alpha', 'Delete');
    const confirm = page.locator('app-confirmation-modal[title="Delete Saved Session"]');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(folderVideos(page)).toContainText('Alpha');
    await menu(page, 'Actions for Alpha', 'Delete');
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('This folder is empty.')).toBeVisible();
    expect(await storedVideo(page, A)).toBeNull();
    expect((await stored(page)).videoFolder).toEqual({});
  });

  test('Home shows the folder of each video, moves them and filters those without folder', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    const home = page.locator('app-session-list');
    const homeCard = (title: string) => home.locator('.group').filter({ hasText: title });
    await expect(home.getByTitle('Open folder Work')).toHaveCount(2);
    await home.getByRole('button', { name: 'No folder', exact: true }).click();
    await expect(home.locator('h3')).toHaveText(['Gamma']);

    // By keyboard, without the mouse over the card.
    await homeCard('Gamma').getByRole('button', { name: 'Move to folder…' }).focus();
    await expect(homeCard('Gamma').getByRole('button', { name: 'Move to folder…' })).toHaveCSS('opacity', '1');
    await page.keyboard.press('Enter');
    await dialog(page).getByRole('button', { name: /New folder/ }).click();
    await page.getByLabel('Folder name').fill('Fresh');
    await page.keyboard.press('Enter');
    await expect(home).toContainText('No sessions found');
    await home.getByRole('button', { name: 'No folder', exact: true }).click();
    await homeCard('Gamma').getByTitle('Open folder Fresh').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fresh');

    await breadcrumb(page).getByRole('link', { name: 'Home' }).click();
    await homeCard('Alpha').hover();
    await homeCard('Alpha').getByRole('button', { name: 'Move to folder…' }).click();
    await dialog(page).getByRole('radio', { name: 'No folder' }).check();
    await button(page, 'Move').click();
    await expect(home.getByTitle('Open folder Work')).toHaveCount(1);

    await homeCard('Beta').hover();
    await homeCard('Beta').getByTitle('Delete Session').click();
    await page.locator('app-confirmation-modal[title="Delete Saved Session"]').getByRole('button', { name: 'Delete' }).click();
    await expect(home.locator('h3')).toHaveCount(2);
    expect(Object.keys((await stored(page)).videoFolder)).toEqual([C]);
  });

  test('writing a note keeps the folder, and its notes are counted on return', async ({ page }) => {
    await setup(page);
    await page.goto('/folders/work');
    await folderVideos(page).getByRole('link', { name: 'Beta' }).click();
    await page.getByLabel('New note').fill('otra nota');
    await page.getByRole('button', { name: 'Save note' }).click();
    expect((await storedVideo(page, B)).notes).toHaveLength(2);
    expect(await stored(page)).toEqual(FOLDERS);
    await breadcrumb(page).getByRole('link', { name: 'Work' }).click();
    await expect(folderVideos(page).getByRole('listitem').filter({ hasText: 'Beta' })).toContainText('2 notes');
  });

  test('breadcrumb: levels, links and jumping to another folder', async ({ page }) => {
    await setup(page);
    await page.goto('/folders');
    await expectLevels(page, ['Home', 'Folders']);
    await page.goto(`/watch?v=${C}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gamma');
    await expectLevels(page, ['Home', 'Gamma']);
    await expect(page.getByText('Channel Gamma')).toBeVisible();

    await page.goto(`/watch?v=${A}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alpha');
    await expectLevels(page, ['Home', 'Folders', 'Work', 'Alpha']);
    await expect(breadcrumb(page).getByTitle('Home')).toBeVisible();
    await page.getByRole('button', { name: 'Go to another folder' }).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Hobbies']);
    await page.getByRole('menuitem', { name: 'Hobbies' }).click();
    await expect(page).toHaveURL('/folders/home');
    await expectLevels(page, ['Home', 'Folders', 'Hobbies']);
    await page.getByRole('button', { name: 'Go to another folder' }).click();
    await page.getByRole('menuitem', { name: 'Work' }).click();
    await expect(page).toHaveURL('/folders/work');
    await breadcrumb(page).getByRole('link', { name: 'Folders' }).click();
    await expect(page).toHaveURL('/folders');
    await breadcrumb(page).getByRole('link', { name: 'Home' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.locator('app-session-list')).toBeVisible();
  });

  test('back, forward and reload', async ({ page }) => {
    await setup(page);
    const heading = page.getByRole('heading', { level: 1 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Folders', exact: true }).click();
    await card(page, 'Work').getByRole('link').click();
    await expect(heading).toHaveText('Work');
    await folderVideos(page).getByRole('link', { name: 'Alpha' }).click();
    await expect(heading).toHaveText('Alpha');

    await page.goBack();
    await expect(page).toHaveURL('/folders/work');
    await expect(heading).toHaveText('Work');
    await page.reload();
    await expect(heading).toHaveText('Work');
    await page.goBack();
    await expect(heading).toHaveText('Folders');
    await page.goBack();
    await expect(page.locator('app-session-list')).toBeVisible();
    await expect(heading).toHaveCount(0);
    await page.goForward();
    await page.goForward();
    await page.goForward();
    await expect(page).toHaveURL(`/watch?v=${A}`);
    await expect(heading).toHaveText('Alpha');
    await expectLevels(page, ['Home', 'Folders', 'Work', 'Alpha']);
  });

  test('a search from a folder, and back', async ({ page }) => {
    await setup(page);
    await page.goto('/folders/work');
    await page.getByPlaceholder('Paste a YouTube link or search videos...').fill('cats');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/?q=cats');
    await expect(page.locator('app-folder-page')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Work');
    await expect(page.locator('app-search-results')).toHaveCount(0);
  });

  test('a folder that does not exist', async ({ page }) => {
    await setup(page);
    await page.goto('/folders/nope');
    await expect(page.getByText('This folder does not exist.')).toBeVisible();
    await page.getByRole('link', { name: 'Go to Folders' }).click();
    await expect(page).toHaveURL('/folders');
    await expect(card(page, 'Work')).toBeVisible();
  });

  test('Preview: a list with the videos of the chosen folder; the view is remembered', async ({ page }) => {
    await setup(page);
    await page.goto('/folders');
    await expect(page.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Table' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByRole('region', { name: 'Hobbies' })).toContainText('This folder is empty.');
    await page.getByRole('list', { name: 'Folders' }).getByRole('link', { name: /Work/ }).click();
    await expect(page).toHaveURL('/folders');
    const work = page.getByRole('region', { name: 'Work' });
    await expect(work.getByRole('listitem')).toHaveCount(2);
    await work.getByRole('button', { name: 'Add video' }).click();
    await savedVideos(page, /Gamma/).check();
    await button(page, 'Add').click();
    await expect(work.getByRole('listitem')).toHaveCount(3);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Preview' })).toHaveAttribute('aria-pressed', 'true');
    expect((await stored(page, 'yt-notetaker-settings'))).toEqual({ language: 'es', foldersView: 'preview' });

    await page.getByRole('tab', { name: 'Collections' }).click();
    await expect(page.getByText('Collections are not available yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Preview' })).toHaveCount(0);
  });

  test('damaged data is cleaned, and never breaks the page', async ({ page }) => {
    await setup(page, {
      folders: {
        folders: [folder('ok', ' Fine '), folder('ok2', 'FINE'), { id: 'x' }, null, folder('../bad', 'Bad'), { id: 'nodate', name: 'No date', createdAt: 'z' }],
        videoFolder: { [A]: 'ok2', [B]: 'gone', [C]: 7 }
      }
    });
    await page.goto('/folders');
    await expect(page.getByText('2 folders')).toBeVisible();
    await expect(card(page, 'Fine')).toContainText('1 video · 2 notes');
    await expect(card(page, 'No date')).not.toContainText('Created');
    await page.evaluate(() => localStorage.setItem('yt-folders', '{no'));
    await page.reload();
    await expect(page.getByText('You have no folders yet.')).toBeVisible();
  });

  test('two tabs: each one sees the changes of the other and keeps them', async ({ page, context }) => {
    await setup(page);
    await page.goto('/folders');
    const other = await context.newPage();
    await other.route('**/api/**', route => json(route, { serviceWorker: false }));
    await other.route(u => u.hostname !== 'localhost', route => json(route, { title: 'Other tab', author_name: 'x' }));
    await other.goto('/folders/home');
    await other.getByRole('button', { name: 'Add video' }).click();
    await other.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${NEW}`);
    await button(other, 'Add').click();
    await expect(card(page, 'Hobbies')).toContainText('1 video');
    await menu(page, 'Actions for folder Work', 'Rename');
    await page.getByLabel('Folder name').fill('Office');
    await button(page, 'Rename').click();
    await expect(card(page, 'Office')).toBeVisible();
    expect((await stored(page)).videoFolder).toEqual({ [A]: 'work', [B]: 'work', [NEW]: 'home' });

    // Deleted there while something is being added here.
    await other.getByRole('button', { name: 'Add video' }).click();
    await menu(page, 'Actions for folder Hobbies', 'Delete');
    await button(page, 'Continue').click();
    await button(page, 'Delete folder').click();
    await expect(other.getByText('This folder does not exist.')).toBeAttached();
    await other.getByLabel('YouTube video or Shorts link').fill('https://youtu.be/zzzzzzzzzzz');
    await button(other, 'Add').click();
    await expect(other.getByText('That folder no longer exists.')).toBeVisible();
    expect(await storedVideo(other, 'zzzzzzzzzzz')).toBeNull();
  });

  test('without space nothing changes and it says so', async ({ page }) => {
    await setup(page);
    await page.goto('/folders');
    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    });
    await page.getByRole('button', { name: 'New folder' }).click();
    await page.getByLabel('Folder name').fill('One more');
    await button(page, 'Create').click();
    await expect(page.getByText('It could not be saved')).toBeVisible();
    await expect(page.getByLabel('Folder name')).toHaveValue('One more');
    await button(page, 'Cancel').click();
    await expect(page.getByText('2 folders')).toBeVisible();

    await card(page, 'Hobbies').getByRole('button', { name: /Add video/ }).click();
    await page.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${NEW}`);
    await button(page, 'Add').click();
    await expect(page.getByText('It could not be saved')).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(card(page, 'Hobbies')).toContainText('0 videos');
    expect(await stored(page)).toEqual(FOLDERS);
  });

  test.describe('backups', () => {
    const importBackup = async (page: Page, backup: object, message: string) => {
      await page.getByTitle('Settings').first().click();
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Import Backup' }).click();
      await (await chooser).setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
      await expect(page.getByText(message, { exact: true })).toBeVisible();
    };

    const exportBackup = async (page: Page) => {
      await page.getByTitle('Settings').first().click();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export Backup' }).click();
      const chunks: Buffer[] = [];
      for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
      return JSON.parse(Buffer.concat(chunks).toString());
    };

    test('they take the folders, and importing one elsewhere restores them', async ({ page, browser }) => {
      await setup(page);
      await page.goto('/folders');
      const backup = await exportBackup(page);
      expect(backup).toEqual({ ...VIDEOS, $folders: FOLDERS });

      const context = await browser.newContext({ viewport: DESKTOP });
      const other = await context.newPage();
      await setup(other, { videos: {}, folders: null });
      await other.goto('/folders');
      await importBackup(other, backup, 'Successfully restored 3 sessions and 2 folders.');
      expect(await stored(other)).toEqual(FOLDERS);
      await expect(card(other, 'Work')).toContainText('2 videos · 3 notes');
      await context.close();
    });

    test('without folders they have no entry for them', async ({ page }) => {
      await setup(page, { folders: null });
      await page.goto('/');
      expect(await exportBackup(page)).toEqual(VIDEOS);
    });

    test('an old one leaves the folders as they are', async ({ page }) => {
      await setup(page);
      await page.goto('/folders');
      await importBackup(page, { [A]: video('Alpha again', 1), [NEW]: video('Old', 0) }, 'Successfully restored 2 sessions.');
      expect(await stored(page)).toEqual(FOLDERS);
      await expect(card(page, 'Work')).toContainText('2 videos · 2 notes');
    });

    test('a new one is joined by id or name, keeping what is only here', async ({ page }) => {
      await setup(page);
      await page.goto('/folders');
      await importBackup(page, {
        [NEW]: video('Imported', 1),
        $folders: {
          folders: [folder('work', 'Renamed there'), folder('other-id', 'HOBBIES'), folder('extra', 'Extra')],
          videoFolder: { [NEW]: 'other-id', [A]: 'extra', missing0000: 'extra' }
        }
      }, 'Successfully restored 1 sessions and 3 folders.');
      expect(await stored(page)).toEqual({
        folders: [...FOLDERS.folders, folder('extra', 'Extra')],
        videoFolder: { [A]: 'extra', [B]: 'work', [NEW]: 'home' }
      });
      await expect(card(page, 'Extra')).toContainText('1 video · 2 notes');
    });

    for (const [name, $folders] of [
      ['text', 'nope'], ['null', null], ['like a video', { title: 'x', notes: [], messages: [] }],
      ['wrong types', { folders: { a: 1 }, videoFolder: [1, 2] }], ['bad entries', { folders: [null, 3, { id: 1, name: 'x' }], videoFolder: 'x' }]
    ] as const) {
      test(`an invalid entry of folders (${name}) doesn't stop the videos`, async ({ page }) => {
        await setup(page);
        await page.goto('/folders');
        await importBackup(page, { [NEW]: video('Imported', 1), $folders }, 'Successfully restored 1 sessions.');
        expect(await storedVideo(page, NEW)).toMatchObject({ title: 'Imported' });
        expect(await storedVideo(page, '$folders')).toBeNull();
        expect(await stored(page)).toEqual(FOLDERS);
      });
    }
  });
});

test.describe('Folders on mobile', () => {
  test.use({ viewport: MOBILE, hasTouch: true, isMobile: true });

  test('Preview is only the list, which opens the folder', async ({ page }) => {
    await setup(page);
    await page.goto('/folders');
    await page.getByRole('button', { name: 'Preview' }).tap();
    await expect(page.getByRole('region', { name: 'Hobbies' })).toBeHidden();
    await page.getByRole('list', { name: 'Folders' }).getByRole('link', { name: /Work/ }).tap();
    await expect(page).toHaveURL('/folders/work');
    await expect(folderVideos(page).getByRole('listitem')).toHaveCount(2);
  });

  test('the breadcrumb shortens Folders, and nothing overflows', async ({ page }) => {
    const long = 'A very long name that does not fit in the width of a phone';
    await setup(page, {
      videos: { ...VIDEOS, [A]: video(long, 1) },
      folders: { ...FOLDERS, folders: [folder('work', long), FOLDERS.folders[1]] }
    });
    for (const path of ['/', '/folders', '/folders/work', `/watch?v=${A}`]) {
      await page.goto(path);
      await expect(page.locator('app-session-list, app-breadcrumb').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(MOBILE.width);
    }
    await expect(breadcrumb(page).getByText('…', { exact: true })).toBeVisible();
    await expect(breadcrumb(page).getByText('Folders', { exact: true })).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
    await breadcrumb(page).getByRole('link', { name: 'Folders' }).tap();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Folders');
  });

  test('several videos are added by touching their rows', async ({ page }) => {
    await setup(page);
    await page.goto('/folders/home');
    await page.getByRole('button', { name: 'Add video' }).tap();
    await dialog(page).getByText('Channel Alpha').tap();
    await dialog(page).getByText('Channel Gamma').tap();
    await expect(button(page, 'Add 2 videos')).toBeInViewport();
    await button(page, 'Add 2 videos').tap();
    await expect(folderVideos(page).getByRole('listitem')).toHaveCount(2);
  });

  test('the actions are there without a mouse', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    const move = page.locator('app-session-list .group').filter({ hasText: 'Gamma' }).getByRole('button', { name: 'Move to folder…' });
    await expect(move).toHaveCSS('opacity', '1');
    await expect(page.getByTitle('Delete Session').first()).toHaveCSS('opacity', '1');
    await move.tap();
    await dialog(page).getByRole('radio', { name: 'Work' }).tap();
    await button(page, 'Move').tap();
    await expect(page.getByTitle('Open folder Work')).toHaveCount(3);

    await page.goto('/folders/work');
    await page.getByRole('button', { name: 'Actions for Gamma' }).tap();
    await page.getByRole('menuitem', { name: 'Remove from folder' }).tap();
    await expect(folderVideos(page).getByRole('listitem')).toHaveCount(2);
  });
});
