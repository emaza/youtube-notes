import { test, expect, Page } from '@playwright/test';
import {
  A, B, C, NEW, DESKTOP, MOBILE, FOLDERS, VIDEOS, breadcrumb, button, card, dialog, expectLevels, exportBackup, group, groupVideos, importBackup, json,
  menu, savedVideos, setup as setupGroups, Setup, stored as storedKey, storedVideo, video
} from './groups';

/** Collections of the saved videos: labels that don't depend on their folder. */

/** Alpha in both; Beta in Learn; Gamma in none. */
const COLLECTIONS = {
  collections: [group('learn', 'Learn'), group('later', 'Watch later')],
  videoCollections: { [A]: ['learn', 'later'], [B]: ['learn'] }
};

const setup = (page: Page, options: Setup = {}) => setupGroups(page, { collections: COLLECTIONS, ...options });
const stored = (page: Page) => storedKey(page, 'yt-collections');
const choice = (page: Page, name: string | RegExp) => dialog(page).getByRole('checkbox', { name });
/** Labels shown in an element. */
const tags = (page: Page, within = 'body') => page.locator(within).getByRole('list', { name: 'Collections' }).getByRole('listitem');
const homeCard = (page: Page, title: string) => page.locator('app-session-list .group').filter({ hasText: title });
/** Counts the times the collections are written. */
const countWrites = (page: Page) => page.evaluate(() => {
  const setItem = Storage.prototype.setItem;
  (window as any).writes = 0;
  Storage.prototype.setItem = function (key, value) {
    if (key === 'yt-collections') (window as any).writes++;
    setItem.call(this, key, value);
  };
});
const failWrites = (page: Page) => page.evaluate(() => {
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (key === 'yt-collections') throw new DOMException('full', 'QuotaExceededError');
    setItem.call(this, key, value);
  };
});

test.describe('Collections', () => {
  test.use({ viewport: DESKTOP });

  test('are created and renamed, also with the name of a folder', async ({ page }) => {
    await setup(page, { collections: null });
    await page.goto('/folders');
    await page.getByRole('tab', { name: 'Collections' }).click();
    await expect(page).toHaveURL('/collections');
    await expect(page.getByText('0 collections')).toBeVisible();
    await expect(page.getByText('You have no collections yet.')).toBeVisible();

    await page.getByRole('button', { name: 'New collection' }).click();
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('alert')).toHaveText('Enter a name for the collection.');
    await page.getByLabel('Collection name').fill('Work');
    await button(page, 'Create').click();
    await expect(card(page, 'Work')).toContainText('0 videos · 0 notes');
    await expect(card(page, 'Work')).toContainText('Created');
    await page.getByRole('button', { name: 'New collection' }).click();
    await page.getByLabel('Collection name').fill(' work ');
    await button(page, 'Create').click();
    await expect(dialog(page).getByRole('alert')).toHaveText('There is already a collection with that name.');
    await button(page, 'Cancel').click();

    await menu(page, 'Actions for collection Work', 'Rename');
    await page.getByLabel('Collection name').fill('Music');
    await button(page, 'Rename').click();
    await expect(card(page, 'Music')).toBeVisible();
    await page.reload();
    await expect(card(page, 'Music')).toBeVisible();
    await expect(page.getByText('1 collection', { exact: true })).toBeVisible();
    expect(await storedKey(page, 'yt-folders')).toEqual(FOLDERS);
  });

  test('deleting one asks once and keeps the videos', async ({ page }) => {
    await setup(page);
    await page.goto('/collections');
    await expect(card(page, 'Learn')).toContainText('2 videos · 3 notes');
    await menu(page, 'Actions for collection Learn', 'Delete');
    await expect(dialog(page)).toContainText('Only the collection is deleted: its 2 videos will be kept');
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
    await button(page, 'Cancel').click();
    expect(await stored(page)).toEqual(COLLECTIONS);

    await menu(page, 'Actions for collection Learn', 'Delete');
    await button(page, 'Delete collection').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(card(page, 'Learn')).toHaveCount(0);
    expect(await stored(page)).toEqual({ collections: [COLLECTIONS.collections[1]], videoCollections: { [A]: ['later'] } });
    expect(await storedVideo(page, A)).toEqual(VIDEOS[A]);
    expect(await storedVideo(page, B)).toEqual(VIDEOS[B]);
    expect(await storedKey(page, 'yt-folders')).toEqual(FOLDERS);
  });

  test('several are added and removed at once from Home, with a new one, in a single write', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await countWrites(page);
    await homeCard(page, 'Alpha').hover();
    await homeCard(page, 'Alpha').getByRole('button', { name: 'Collections…', exact: true }).click();
    await expect(page).toHaveURL('/');
    await expect(choice(page, 'Learn')).toBeChecked();
    await expect(choice(page, 'Watch later')).toBeChecked();
    await choice(page, 'Learn').uncheck();
    await choice(page, 'Watch later').uncheck();
    await choice(page, 'Watch later').check();

    await page.getByLabel('New collection').fill('LEARN');
    await button(page, 'Create').click();
    await expect(dialog(page).getByRole('alert')).toHaveText('There is already a collection with that name.');
    await page.getByLabel('New collection').fill('Fresh');
    await page.keyboard.press('Enter');
    await expect(choice(page, /Fresh/)).toBeChecked();
    await page.getByLabel('New collection').fill('fresh');
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('alert')).toHaveText('There is already a collection with that name.');
    await page.getByLabel('New collection').fill('Not this one');
    await page.keyboard.press('Enter');
    await choice(page, /Not this one/).uncheck();
    // Written, but not added to the list.
    await page.getByLabel('New collection').fill('Last');
    expect(await stored(page)).toEqual(COLLECTIONS);
    await button(page, 'Save').click();
    await expect(dialog(page)).toHaveCount(0);

    await expect(tags(page, 'app-session-list .group:has-text("Alpha")')).toHaveText(['Fresh', 'Last', 'Watch later']);
    expect(await page.evaluate(() => (window as any).writes)).toBe(1);
    const data = await stored(page);
    expect(data.collections.map((c: any) => c.name)).toEqual(['Learn', 'Watch later', 'Fresh', 'Last']);
    expect(data.videoCollections).toEqual({ [A]: ['later', data.collections[2].id, data.collections[3].id], [B]: ['learn'] });
    expect(await storedKey(page, 'yt-folders')).toEqual(FOLDERS);
    expect(await storedVideo(page, A)).toEqual(VIDEOS[A]);
  });

  test('cancelling the window changes nothing, and neither does saving it as it was', async ({ page }) => {
    await setup(page);
    await page.goto('/collections/learn');
    await countWrites(page);
    await menu(page, 'Actions for Beta', 'Collections…');
    await choice(page, 'Learn').uncheck();
    await page.getByLabel('New collection').fill('Fresh');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await menu(page, 'Actions for Beta', 'Collections…');
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(2);
    await expect(choice(page, 'Learn')).toBeChecked();
    await button(page, 'Save').click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).writes)).toBe(0);
    expect(await stored(page)).toEqual(COLLECTIONS);
  });

  test('a video of a folder and several collections, seen from each one', async ({ page }) => {
    await setup(page);
    await page.goto('/folders/work');
    await menu(page, 'Actions for Beta', 'Collections…');
    await choice(page, 'Watch later').check();
    await button(page, 'Save').click();
    await groupVideos(page).getByRole('link', { name: 'Watch later' }).last().click();
    await expect(page).toHaveURL('/collections/later');
    await expect(groupVideos(page).getByRole('link', { name: 'Alpha' })).toBeVisible();
    await expect(groupVideos(page).getByRole('link', { name: 'Beta' })).toBeVisible();

    // Its folder can be changed from here.
    await menu(page, 'Actions for Beta', 'Move to folder…');
    await dialog(page).getByRole('radio', { name: 'Hobbies' }).check();
    await button(page, 'Move').click();
    expect((await storedKey(page, 'yt-folders')).videoFolder).toEqual({ [A]: 'work', [B]: 'home' });

    await menu(page, 'Actions for Beta', 'Remove from collection');
    await expect(groupVideos(page)).not.toContainText('Beta');
    expect((await stored(page)).videoCollections).toEqual(COLLECTIONS.videoCollections);
    expect((await storedKey(page, 'yt-folders')).videoFolder[B]).toBe('home');
    expect(await storedVideo(page, B)).toEqual(VIDEOS[B]);
  });

  test('many are shortened on the cards, but not in the open video', async ({ page }) => {
    const names = ['One', 'Two', 'Three', 'Four', 'Five'];
    await setup(page, { collections: { collections: names.map(n => group(n, n)), videoCollections: { [A]: names } } });
    await page.goto('/');
    await expect(tags(page)).toHaveText(['Five', 'Four', 'One', '+2']);
    await tags(page).getByRole('button', { name: '2 more in Collections…' }).click();
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(5);
    await button(page, 'Cancel').click();
    await expect(page).toHaveURL('/');
    await tags(page).getByRole('link', { name: 'Four' }).click();
    await expect(page).toHaveURL('/collections/Four');
    await expect(tags(page)).toHaveText(['Five', 'Four', 'One', '+2']);
    await page.goto(`/watch?v=${A}`);
    await expect(tags(page)).toHaveText(['Five', 'Four', 'One', 'Three', 'Two']);
  });

  test('the open video: its labels, its folder, and notes that keep both', async ({ page }) => {
    await setup(page);
    await page.goto(`/watch?v=${A}`);
    await expectLevels(page, ['Home', 'Folders', 'Work', 'Alpha']);
    await expect(tags(page)).toHaveText(['Learn', 'Watch later']);
    await page.getByRole('button', { name: 'Collections…', exact: true }).click();
    await choice(page, 'Watch later').uncheck();
    await page.getByLabel('New collection').fill('Fresh');
    await button(page, 'Save').click();
    await expect(tags(page)).toHaveText(['Fresh', 'Learn']);

    const before = await stored(page);
    await page.getByLabel('New note').fill('otra nota');
    await page.getByRole('button', { name: 'Save note' }).click();
    expect((await storedVideo(page, A)).notes).toHaveLength(3);
    expect(await stored(page)).toEqual(before);
    expect(await storedKey(page, 'yt-folders')).toEqual(FOLDERS);
    await tags(page).getByRole('link', { name: 'Learn' }).click();
    await expect(page).toHaveURL('/collections/learn');
    await expect(groupVideos(page).getByRole('listitem').filter({ hasText: 'Channel Alpha' })).toContainText('3 notes');
  });

  test('an open video whose title was not found is saved with its first collection', async ({ page }) => {
    await setup(page, { metadata: route => route.abort() });
    await page.goto(`/watch?v=${NEW}`);
    await page.getByRole('button', { name: 'Collections…', exact: true }).click();
    await choice(page, 'Learn').check();
    await button(page, 'Save').click();
    await expect(tags(page)).toHaveText(['Learn']);
    await tags(page).getByRole('link').click();
    await expect(groupVideos(page).getByRole('link', { name: 'Untitled Video' })).toBeVisible();
  });

  test('deleting a video takes it out of its collections', async ({ page }) => {
    await setup(page);
    await page.goto('/collections/learn');
    await menu(page, 'Actions for Alpha', 'Delete');
    await page.locator('app-confirmation-modal[title="Delete Saved Session"]').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('1 video', { exact: true })).toBeVisible();
    expect(await storedVideo(page, A)).toBeNull();
    expect((await stored(page)).videoCollections).toEqual({ [B]: ['learn'] });
    expect((await storedKey(page, 'yt-folders')).videoFolder).toEqual({ [B]: 'work' });
  });

  for (const withVideos of [true, false]) {
    test(`deleting a folder ${withVideos ? 'with' : 'without'} its videos ${withVideos ? 'empties' : 'keeps'} their collections`, async ({ page }) => {
      await setup(page);
      await page.goto('/folders');
      await menu(page, 'Actions for folder Work', 'Delete');
      if (withVideos) await dialog(page).getByRole('checkbox').check();
      await button(page, 'Continue').click();
      await button(page, withVideos ? 'Delete folder and 2 videos' : 'Delete folder').click();
      await expect(dialog(page)).toHaveCount(0);
      expect(await stored(page)).toEqual(withVideos ? { ...COLLECTIONS, videoCollections: {} } : COLLECTIONS);
      await page.getByRole('tab', { name: 'Collections' }).click();
      await expect(card(page, 'Learn')).toContainText(withVideos ? '0 videos' : '2 videos');
    });
  }

  test('adding several videos and a link moves nothing', async ({ page }) => {
    await setup(page);
    await page.goto('/collections/later');
    await page.getByRole('button', { name: 'Add video' }).click();
    await expect(dialog(page)).toContainText('Add video to Watch later');
    // Alpha is already here.
    await expect(savedVideos(page)).toHaveCount(2);
    await page.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${A}`);
    await expect(dialog(page).getByRole('alert')).toHaveText('This video is already in this collection.');
    await savedVideos(page, /Beta/).check();
    await savedVideos(page, /Gamma/).check();
    await page.getByLabel('YouTube video or Shorts link').fill(`https://www.youtube.com/shorts/${NEW}`);
    await expect(dialog(page).getByRole('alert')).toHaveText('');
    await button(page, 'Add 3 videos').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page).toHaveURL('/collections/later');
    await expect(page.getByText('4 videos')).toBeVisible();
    expect((await stored(page)).videoCollections).toEqual({ [A]: ['learn', 'later'], [B]: ['learn', 'later'], [C]: ['later'], [NEW]: ['later'] });
    expect(await storedVideo(page, NEW)).toMatchObject({ title: 'New title', type: 'short' });
    expect(await storedKey(page, 'yt-folders')).toEqual(FOLDERS);
  });

  test('addresses: breadcrumb, back, forward and reload', async ({ page }) => {
    await setup(page);
    const heading = page.getByRole('heading', { level: 1 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Folders', exact: true }).click();
    await page.getByRole('tab', { name: 'Collections' }).click();
    await expect(page.getByRole('tab', { name: 'Collections' })).toHaveAttribute('aria-selected', 'true');
    await expectLevels(page, ['Home', 'Collections']);
    await card(page, 'Learn').getByRole('link').click();
    await expect(page).toHaveURL('/collections/learn');
    await expectLevels(page, ['Home', 'Collections', 'Learn']);
    await page.getByRole('button', { name: 'Go to another collection' }).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Watch later']);
    await page.getByRole('menuitem', { name: 'Watch later' }).click();
    await expect(page).toHaveURL('/collections/later');

    await page.reload();
    await expect(heading).toHaveText('Watch later');
    await page.goBack();
    await expect(heading).toHaveText('Learn');
    await page.goBack();
    await expect(heading).toHaveText('Collections');
    await page.goBack();
    await expect(heading).toHaveText('Folders');
    await page.goForward();
    await page.goForward();
    await expect(heading).toHaveText('Learn');
    await breadcrumb(page).getByRole('link', { name: 'Collections' }).click();
    await page.getByRole('tab', { name: 'Folders' }).focus();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL('/folders');
  });

  test('one that does not exist', async ({ page }) => {
    await setup(page);
    // The id of a folder.
    await page.goto('/collections/work');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Collection not found');
    await expect(page.getByText('This collection does not exist.')).toBeVisible();
    await page.getByRole('link', { name: 'Go to Collections' }).click();
    await expect(page).toHaveURL('/collections');
  });

  test('Table and Preview, sharing the chosen view with the folders', async ({ page }) => {
    await setup(page);
    await page.goto('/collections');
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    const table = page.getByRole('table');
    await expect(table.getByRole('rowheader')).toHaveText(['Learn', 'Watch later']);
    await page.getByRole('tab', { name: 'Folders' }).click();
    await expect(table.getByRole('rowheader')).toHaveText(['Hobbies', 'Work']);
    await page.goto('/collections');
    await table.getByRole('link', { name: 'Learn' }).click();

    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await expect(table.getByRole('columnheader')).toHaveText(['Video', 'Channel', 'Folder', 'Collections', 'Notes', 'Updated', 'Actions']);
    const alpha = table.getByRole('row').filter({ hasText: 'Channel Alpha' });
    await expect(alpha.getByRole('cell').nth(2).getByRole('listitem')).toHaveText(['Learn', 'Watch later']);
    await menu(page, 'Actions for Alpha', 'Collections…');
    await choice(page, 'Watch later').uncheck();
    await button(page, 'Save').click();
    await expect(alpha.getByRole('cell').nth(2).getByRole('listitem')).toHaveText(['Learn']);
    await alpha.getByRole('link', { name: 'Work' }).click();
    await expect(page).toHaveURL('/folders/work');
    await expect(table).toBeVisible();

    await page.goto('/collections');
    await page.getByRole('button', { name: 'Preview' }).click();
    await page.getByRole('list', { name: 'Collections', exact: true }).first().getByRole('link', { name: /Watch later/ }).click();
    await expect(page.getByRole('region', { name: 'Watch later' })).toContainText('This collection is empty.');
    await page.reload();
    await expect(page.getByRole('region', { name: 'Learn' }).getByRole('link', { name: 'Alpha' })).toBeVisible();
    expect(await storedKey(page, 'yt-notetaker-settings')).toEqual({ language: 'es', foldersView: 'preview', videosView: 'table' });
  });

  test('damaged data is cleaned, and never breaks the page', async ({ page }) => {
    await setup(page, {
      collections: {
        collections: [group('ok', ' Fine '), group('ok2', 'FINE'), null, { id: 'x' }, group('../bad', 'Bad')],
        videoCollections: { [A]: ['ok', 'ok2', 'gone', 7], [B]: 'ok', [C]: null }
      }
    });
    await page.goto('/collections');
    await expect(page.getByText('1 collection', { exact: true })).toBeVisible();
    await expect(card(page, 'Fine')).toContainText('1 video · 2 notes');
    // An id that is also a property of every object.
    await page.goto('/watch?v=constructor');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New title');
    await page.evaluate(() => localStorage.setItem('yt-collections', '{no'));
    await page.goto('/collections');
    await expect(page.getByText('You have no collections yet.')).toBeVisible();
  });

  test('two tabs: each one keeps the changes of the other', async ({ page, context }) => {
    await setup(page);
    await page.goto('/collections');
    const other = await context.newPage();
    await other.route('**/api/**', route => json(route, { serviceWorker: false }));
    await other.route(u => u.hostname !== 'localhost', route => route.abort());
    await other.goto('/collections/learn');
    await menu(other, 'Actions for Beta', 'Collections…');
    await choice(other, 'Watch later').check();

    // Meanwhile, here.
    await card(page, 'Learn').getByRole('button', { name: /Add video/ }).click();
    await savedVideos(page, /Gamma/).check();
    await button(page, 'Add').click();
    await expect(other.getByText('3 videos')).toBeAttached();
    await button(other, 'Save').click();
    await expect(card(page, 'Watch later')).toContainText('2 videos');
    expect((await stored(page)).videoCollections).toEqual({ [A]: ['learn', 'later'], [B]: ['learn', 'later'], [C]: ['learn'] });
  });

  test('without space nothing changes and it says so', async ({ page }) => {
    await setup(page);
    await page.goto('/collections/later');
    await failWrites(page);
    await menu(page, 'Actions for Alpha', 'Collections…');
    await choice(page, 'Learn').uncheck();
    await page.getByLabel('New collection').fill('Fresh');
    await button(page, 'Save').click();
    await expect(page.getByText('It could not be saved')).toBeVisible();
    await expect(choice(page, 'Learn')).not.toBeChecked();
    await expect(choice(page, /Fresh/)).toBeChecked();
    await button(page, 'Cancel').click();
    await expect(tags(page)).toHaveText(['Learn', 'Watch later']);

    await page.getByRole('button', { name: 'Add video' }).click();
    // The last error is gone.
    await expect(page.getByText('It could not be saved')).toHaveCount(0);
    await savedVideos(page, /Gamma/).check();
    await page.getByLabel('YouTube video or Shorts link').fill(`https://youtu.be/${NEW}`);
    await button(page, 'Add 2 videos').click();
    await expect(page.getByText('It could not be saved')).toBeVisible();
    await expect(button(page, 'Add 2 videos')).toBeEnabled();
    expect(await stored(page)).toEqual(COLLECTIONS);
    expect(await storedVideo(page, NEW)).toBeNull();
  });

  test.describe('backups', () => {
    test('they take the collections, and importing one elsewhere restores them', async ({ page, browser }) => {
      await setup(page);
      await page.goto('/collections');
      const backup = await exportBackup(page);
      expect(backup).toEqual({ ...VIDEOS, $folders: FOLDERS, $collections: COLLECTIONS });

      const context = await browser.newContext({ viewport: DESKTOP });
      const other = await context.newPage();
      await setup(other, { videos: {}, folders: null, collections: null });
      await other.goto('/collections');
      await importBackup(other, backup, 'Successfully restored 3 sessions, 2 folders and 2 collections.');
      expect(await stored(other)).toEqual(COLLECTIONS);
      expect(await storedKey(other, 'yt-folders')).toEqual(FOLDERS);
      await expect(card(other, 'Learn')).toContainText('2 videos · 3 notes');
      await context.close();
    });

    test('an old one leaves the collections as they are', async ({ page }) => {
      await setup(page);
      await page.goto('/collections');
      await importBackup(page, { [A]: video('Alpha again', 1), $folders: FOLDERS }, 'Successfully restored 1 sessions and 2 folders.');
      expect(await stored(page)).toEqual(COLLECTIONS);
    });

    test('a new one is joined by id or name, and adds its labels to those of each video', async ({ page }) => {
      await setup(page);
      await page.goto('/collections');
      await importBackup(page, {
        [NEW]: video('Imported', 1),
        $collections: {
          collections: [group('learn', 'Renamed there'), group('other-id', 'WATCH LATER'), group('extra', 'Extra')],
          videoCollections: { [A]: ['extra', 'learn'], [B]: ['other-id'], [NEW]: ['other-id', 'extra'], missing0000: ['extra'] }
        }
      }, 'Successfully restored 1 sessions and 3 collections.');
      expect(await stored(page)).toEqual({
        collections: [...COLLECTIONS.collections, group('extra', 'Extra')],
        videoCollections: { [A]: ['learn', 'later', 'extra'], [B]: ['learn', 'later'], [NEW]: ['later', 'extra'] }
      });
    });

    for (const [name, $collections] of [
      ['text', 'nope'], ['null', null], ['like a video', { title: 'x', notes: [], messages: [] }],
      ['wrong types', { collections: { a: 1 }, videoCollections: [1, 2] }], ['bad entries', { collections: [null, 3, { id: 1, name: 'x' }], videoCollections: 'x' }]
    ] as const) {
      test(`an invalid entry of collections (${name}) doesn't stop the rest`, async ({ page }) => {
        await setup(page, { folders: null });
        await page.goto('/collections');
        await importBackup(page, { [NEW]: video('Imported', 1), $folders: FOLDERS, $collections }, 'Successfully restored 1 sessions and 2 folders.');
        expect(await storedVideo(page, NEW)).toMatchObject({ title: 'Imported' });
        expect(await storedVideo(page, '$collections')).toBeNull();
        expect(await stored(page)).toEqual(COLLECTIONS);
        expect(await storedKey(page, 'yt-folders')).toEqual(FOLDERS);
      });
    }

    test('if they cannot be saved it says so, and the rest is imported', async ({ page }) => {
      await setup(page);
      await page.goto('/collections');
      await failWrites(page);
      await importBackup(page, { [NEW]: video('Imported', 1), $collections: COLLECTIONS }, 'Successfully restored 1 sessions. The collections could not be saved.');
      expect(await storedVideo(page, NEW)).toMatchObject({ title: 'Imported' });
      expect(await stored(page)).toEqual(COLLECTIONS);
    });
  });
});

test.describe('Collections on mobile', () => {
  test.use({ viewport: MOBILE, hasTouch: true, isMobile: true });

  for (const [view, paths] of [
    ['grid', ['/', '/collections', '/collections/learn', `/watch?v=${A}`]], ['table', ['/collections', '/collections/learn']], ['preview', ['/collections']]
  ] as const) {
    test(`nothing overflows with long names (${view})`, async ({ page }) => {
      const long = 'A very long name that does not fit in the width of a phone';
      const collections = [group('learn', long), ...['Two', 'Three', 'Four', 'Five'].map(n => group(n, n + 'x'.repeat(60)))];
      await setup(page, {
        videos: { ...VIDEOS, [A]: video(long, 1) },
        collections: { collections, videoCollections: { [A]: collections.map(c => c.id) } },
        settings: { foldersView: view, videosView: view }
      });
      for (const path of paths) {
        await page.goto(path);
        await expect(page.locator('app-session-list, app-breadcrumb').first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(MOBILE.width);
      }
    });
  }

  test('the labels are changed by touch from Home and from the open video', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await homeCard(page, 'Gamma').getByRole('button', { name: 'Collections…', exact: true }).tap();
    await choice(page, 'Learn').tap();
    await button(page, 'Save').tap();
    await homeCard(page, 'Gamma').getByRole('link', { name: 'Learn' }).tap();
    await expect(page.getByText('3 videos')).toBeVisible();
    await page.goto(`/watch?v=${C}`);
    await page.getByRole('button', { name: 'Collections…', exact: true }).tap();
    await choice(page, 'Watch later').tap();
    await expect(button(page, 'Save')).toBeInViewport();
    await button(page, 'Save').tap();
    await expect(tags(page)).toHaveText(['Learn', 'Watch later']);
  });
});
