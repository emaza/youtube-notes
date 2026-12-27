import { test, expect, Page, Route } from '@playwright/test';

/**
 * Timestamped notes. The YouTube player is replaced by a page served at its own origin that
 * speaks the same postMessage protocol, so origin and window checks are exercised for real.
 */

const VIDEO_A = 'aaaaaaaaaaa';
const VIDEO_B = 'bbbbbbbbbbb';
const keyOf = (id: string) => `yt-notetaker-${id}`;

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const FAKE_PLAYER = `<!doctype html><script>
  window.commands = [];
  const id = location.pathname.split('/').pop();
  const send = (event, info) => parent.postMessage(JSON.stringify({ event, info, id: 1, channel: 'widget' }), '*');
  window.report = (currentTime, video_id = id) => send('infoDelivery', { currentTime, videoData: { video_id } });
  window.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.event === 'listening' && !window.connected) {
      window.connected = true;
      send('initialDelivery', { currentTime: 0, videoData: { video_id: id } });
      send('onReady', null);
    }
    if (m.event === 'command') window.commands.push([m.func, m.args]);
  });
</script>`;

interface SetupOptions {
  /** Saved sessions by video id, written once before the app starts. */
  saved?: Record<string, object>;
  noPlayer?: boolean;
}

async function setup(page: Page, { saved = {}, noPlayer = false }: SetupOptions = {}) {
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'noembed.com') return json(route, { title: 'Fake video', author_name: 'x', author_url: 'https://example.com' });
    if (!noPlayer && url.hostname === 'www.youtube.com' && url.pathname.startsWith('/embed/')) {
      return route.fulfill({ contentType: 'text/html', body: FAKE_PLAYER });
    }
    return route.abort();
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return json(route, url.pathname === '/api/config' ? { serviceWorker: false } : {});
  });
  await page.addInitScript(entries => {
    // Only the app's window, and not again on reload.
    if (window !== window.top || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('yt-notetaker-settings', JSON.stringify({ language: 'es' }));
    for (const [key, data] of entries) localStorage.setItem(key, JSON.stringify(data));
  }, Object.entries(saved).map(([id, data]) => [keyOf(id), data] as const));
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const w = window as any;
    w.__spoken = [];
    const fake = {
      getVoices: () => [{ name: 'v', lang: 'es-ES', voiceURI: 'v', localService: true }],
      addEventListener: () => {}, removeEventListener: () => {},
      speak: (u: any) => { w.__spoken.push(u.text); },
      cancel: () => { w.__spoken = []; }, pause: () => {}, resume: () => {}
    };
    w.SpeechSynthesisUtterance = class { voice: any; lang = ''; constructor(public text: string) {} };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
  });
}

const player = (page: Page) => page.frames().find(f => f.url().includes('youtube.com/embed/'))!;

/** Waits for the app to connect with the fake player. */
async function connected(page: Page, id = VIDEO_A) {
  await expect.poll(() => page.frames().some(f => f.url().includes(`/embed/${id}`))).toBe(true);
  await expect.poll(() => player(page).evaluate(() => (window as any).connected)).toBe(true);
}

async function playAt(page: Page, seconds: number, videoId?: string) {
  await player(page).evaluate(([s, id]) => (window as any).report(s, id), [seconds, videoId] as const);
  await page.waitForTimeout(100); // cross-origin message delivery
}

const commands = (page: Page) => player(page).evaluate(() => (window as any).commands);
const stored = (page: Page, id = VIDEO_A) => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? 'null'), keyOf(id));
const spoken = (page: Page) => page.evaluate(() => (window as any).__spoken.join(' | '));
const newNote = (page: Page) => page.getByLabel('New note');
const cards = (page: Page) => page.locator('app-notes article');
const note = (id: string, text: string, time: number | null, createdAt = 1) => ({ id, text, time, createdAt });
const session = (notes: unknown, extra = {}) => ({ title: 'Saved', channelTitle: 'c', notes, messages: [], lastUpdated: 1700000000000, type: 'video', ...extra });

async function importBackup(page: Page, backup: object) {
  await page.getByTitle('Settings').first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import Backup' }).click();
  await (await chooser).setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.getByText(/Successfully restored \d+ sessions\./)).toBeVisible();
}

test.describe('Timestamped notes', () => {
  test.use({ viewport: { width: 1440, height: 1200 } });

  test('the first key takes the video time, kept while typing, and the note is saved with it', async ({ page }) => {
    await setup(page);
    await page.goto(`/watch?v=${VIDEO_A}`);
    await connected(page);
    await playAt(page, 83.7);
    await newNote(page).pressSequentially('H');
    await expect(page.getByTestId('draft-time')).toHaveText('1:23');
    await playAt(page, 200);
    await newNote(page).pressSequentially('ola **mundo**');
    await expect(page.getByTestId('draft-time')).toHaveText('1:23');
    await page.getByRole('button', { name: 'Save note' }).click();

    await expect(newNote(page)).toHaveValue('');
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).getByTitle('Go to 1:23')).toBeVisible();
    await expect(cards(page).locator('strong')).toHaveText('mundo');
    const data = await stored(page);
    expect(data.notes).toEqual([{ id: expect.any(String), text: 'Hola **mundo**', time: 83, createdAt: expect.any(Number) }]);
    expect(data.draft).toBeUndefined();
  });

  test('emptying the editor captures the time again; the timestamp can be removed', async ({ page }) => {
    await setup(page);
    await page.goto(`/watch?v=${VIDEO_A}`);
    await connected(page);
    await playAt(page, 10);
    await newNote(page).fill('one');
    await newNote(page).fill('');
    await expect(page.getByTestId('draft-time')).toBeHidden();
    await playAt(page, 3725);
    await newNote(page).fill('two');
    await expect(page.getByTestId('draft-time')).toHaveText('1:02:05');
    await page.getByRole('button', { name: 'Remove timestamp' }).click();
    await newNote(page).press('Control+Enter');
    await expect(cards(page)).toHaveCount(1);
    expect((await stored(page)).notes[0]).toMatchObject({ text: 'two', time: null });
  });

  for (const shortcut of ['Control+Enter', 'Meta+Enter']) {
    test(`${shortcut} saves the note, and a blank one is not saved`, async ({ page }) => {
      await setup(page);
      await page.goto(`/watch?v=${VIDEO_A}`);
      await newNote(page).fill('  ');
      await newNote(page).press(shortcut);
      await expect(page.getByRole('button', { name: 'Save note' })).toBeDisabled();
      await expect(cards(page)).toHaveCount(0);
      await newNote(page).fill('with shortcut');
      await newNote(page).press(shortcut);
      await expect(cards(page)).toHaveText(/with shortcut/);
    });
  }

  test('without a player, notes are saved with no timestamp', async ({ page }) => {
    await setup(page, { noPlayer: true });
    await page.goto(`/watch?v=${VIDEO_A}`);
    await newNote(page).fill('offline');
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(cards(page)).toHaveText(/offline/);
    expect((await stored(page)).notes[0].time).toBeNull();
  });

  test('messages from other windows or about other videos are ignored', async ({ page }) => {
    await setup(page);
    await page.goto(`/watch?v=${VIDEO_A}`);
    await connected(page);
    await playAt(page, 5);
    // Same shape, but from the app's own window and origin.
    await page.evaluate(() => window.postMessage(JSON.stringify({ event: 'infoDelivery', info: { currentTime: 999 } }), '*'));
    // The right origin, but another window.
    await page.evaluate(() => {
      const other = document.createElement('iframe');
      other.name = 'other';
      other.src = 'https://www.youtube.com/embed/ccccccccccc';
      document.body.append(other);
    });
    await expect.poll(() => page.frame('other')?.evaluate(() => typeof (window as any).report).catch(() => '')).toBe('function');
    await page.frame('other')!.evaluate(id => (window as any).report(777, id), VIDEO_A);
    await page.waitForTimeout(100);
    await newNote(page).fill('a');
    await expect(page.getByTestId('draft-time')).toHaveText('0:05');

    await newNote(page).fill('');
    await playAt(page, 50, 'ddddddddddd');
    await newNote(page).fill('b');
    await expect(page.getByTestId('draft-time')).toBeHidden();
  });

  test('clicking a timestamp seeks the video', async ({ page }) => {
    await setup(page, { saved: { [VIDEO_A]: session([note('1', 'uno', 42), note('2', 'dos', null)]) } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    await connected(page);
    await cards(page).getByTitle('Go to 0:42').click();
    await expect.poll(() => commands(page)).toEqual([['seekTo', [42, true]]]);
  });

  test('order: newest, oldest and video time; the choice is remembered', async ({ page }) => {
    await setup(page, { saved: { [VIDEO_A]: session([note('1', 'uno', 90), note('2', 'dos', null), note('3', 'tres', 30)]) } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    const texts = page.locator('app-notes article .markdown-body');
    await expect(texts).toHaveText(['tres', 'dos', 'uno']);
    await page.getByLabel('Notes order').selectOption('oldest');
    await expect(texts).toHaveText(['uno', 'dos', 'tres']);
    await page.getByLabel('Notes order').selectOption('time');
    await expect(texts).toHaveText(['tres', 'uno', 'dos']);
    await page.reload();
    await expect(page.getByLabel('Notes order')).toHaveValue('time');
    await expect(texts).toHaveText(['tres', 'uno', 'dos']);
    expect((await stored(page)).notes.map((n: any) => n.id)).toEqual(['1', '2', '3']);
  });

  test('edit: cancel keeps the note, save changes only its text', async ({ page }) => {
    await setup(page, { saved: { [VIDEO_A]: session([note('1', 'uno', 42), note('2', 'dos', null)]) } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    const card = cards(page).last();
    await card.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Edit note').fill('cambiado');
    await expect(cards(page).first().getByRole('button', { name: 'Edit' })).toBeDisabled();
    await card.getByRole('button', { name: 'Cancel' }).click();
    await expect(card).toContainText('uno');
    expect((await stored(page)).notes[0].text).toBe('uno');

    await card.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Edit note').fill(' ');
    await expect(card.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await page.getByLabel('Edit note').fill('cambiado');
    await card.getByRole('button', { name: 'Save changes' }).click();
    await expect(card).toContainText('cambiado');
    const data = await stored(page);
    expect(data.notes).toEqual([note('1', 'cambiado', 42), note('2', 'dos', null)]);
    expect(data.edit).toBeUndefined();
  });

  test('delete asks for confirmation', async ({ page }) => {
    await setup(page, { saved: { [VIDEO_A]: session([note('1', 'uno', 42), note('2', 'dos', null)]) } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    await cards(page).last().getByRole('button', { name: 'Delete' }).click();
    const modal = page.locator('app-confirmation-modal[title="Delete Note"]');
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(cards(page)).toHaveCount(2);
    await cards(page).last().getByRole('button', { name: 'Delete' }).click();
    await modal.getByRole('button', { name: 'Delete' }).click();
    await expect(cards(page)).toHaveCount(1);
    expect((await stored(page)).notes).toEqual([note('2', 'dos', null)]);
  });

  test('migration: the old text becomes one note without timestamp, only once', async ({ page }) => {
    const text = '# Título\n\n- [ ] punto "uno"\n  texto con ñ y 🎬\n\n';
    await setup(page, { saved: { [VIDEO_A]: session(text), [VIDEO_B]: session('') } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).locator('h1')).toHaveText('Título');
    const first = (await stored(page)).notes;
    expect(first).toEqual([{ id: 'legacy', text, time: null, createdAt: 1700000000000 }]);
    await page.reload();
    await expect(cards(page)).toHaveCount(1);
    expect((await stored(page)).notes).toEqual(first);

    await page.goto(`/watch?v=${VIDEO_B}`);
    await expect(page.getByText('Your saved notes will appear here.')).toBeVisible();
  });

  test('import: old and new backups; a draft being written is kept', async ({ page }) => {
    await setup(page);
    await page.goto(`/watch?v=${VIDEO_A}`);
    await newNote(page).fill('borrador');
    await importBackup(page, { [VIDEO_A]: session('texto antiguo'), [VIDEO_B]: session([note('1', 'nota nueva', 7)]) });
    await expect(cards(page)).toHaveText(/texto antiguo/);
    await expect(newNote(page)).toHaveValue('borrador');

    await page.goto(`/watch?v=${VIDEO_B}`);
    await expect(cards(page)).toHaveText(/nota nueva/);
    await expect(cards(page).getByTitle('Go to 0:07')).toBeVisible();
  });

  test('export contains the notes, and importing it elsewhere restores them', async ({ page, browser }) => {
    const notes = [note('1', 'uno', 42), note('2', 'dos', null)];
    await setup(page, { saved: { [VIDEO_A]: session(notes) } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    await page.getByTitle('Settings').first().click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Backup' }).click();
    const chunks: Buffer[] = [];
    for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
    const backup = JSON.parse(Buffer.concat(chunks).toString());
    expect(backup[VIDEO_A].notes).toEqual(notes);

    const other = await browser.newPage();
    await setup(other);
    await other.goto('/');
    await importBackup(other, backup);
    expect((await stored(other)).notes).toEqual(notes);
    await other.close();
  });

  test('the draft and an unfinished edit survive a reload and changing video', async ({ page }) => {
    await setup(page, { saved: { [VIDEO_A]: session([note('1', 'uno', 42)]), [VIDEO_B]: session([note('9', 'otro', null)]) } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    await connected(page);
    await playAt(page, 61);
    await newNote(page).fill('a medias');
    await cards(page).getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Edit note').fill('uno a medias');

    const check = async () => {
      await expect(newNote(page)).toHaveValue('a medias');
      await expect(page.getByTestId('draft-time')).toHaveText('1:01');
      await expect(page.getByLabel('Edit note')).toHaveValue('uno a medias');
    };
    await page.reload();
    await check();

    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await page.locator('app-session-list').getByText('Saved').first().waitFor();
    await page.evaluate(id => { history.pushState({}, '', `/watch?v=${id}`); dispatchEvent(new PopStateEvent('popstate')); }, VIDEO_B);
    await expect(cards(page)).toHaveText(/otro/);
    await expect(newNote(page)).toHaveValue('');
    await connected(page, VIDEO_B);
    await newNote(page).fill('b');
    // Not the time of the previous video.
    await expect(page.getByTestId('draft-time')).toHaveText('0:00');
    await page.evaluate(id => { history.pushState({}, '', `/watch?v=${id}`); dispatchEvent(new PopStateEvent('popstate')); }, VIDEO_A);
    await check();
  });

  test('a note that cannot be saved stays in the editor, with a warning', async ({ page }) => {
    await setup(page);
    await page.goto(`/watch?v=${VIDEO_A}`);
    await newNote(page).fill('importante');
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(page.locator('app-notes').getByRole('alert')).toBeVisible();
    await expect(newNote(page)).toHaveValue('importante');
    await expect(cards(page)).toHaveCount(0);
  });

  test('reading aloud: everything, from a cursor, a selection, and from a click in a saved note', async ({ page }) => {
    await setup(page, { saved: { [VIDEO_A]: session([note('1', 'primera nota guardada', 42), note('2', 'segunda nota guardada', null)]) } });
    await page.goto(`/watch?v=${VIDEO_A}`);
    const notes = page.locator('app-notes');
    const play = async () => {
      await notes.getByTitle('Play', { exact: true }).click();
      await expect(notes.getByTitle('Stop')).toBeVisible();
      await expect.poll(() => spoken(page)).not.toBe('');
      const text = await spoken(page);
      await notes.getByTitle('Stop').click();
      return text;
    };
    // As shown (newest first), without dates, timestamps or buttons.
    expect(await play()).toBe('segunda nota guardada | primera nota guardada');

    await newNote(page).pressSequentially('texto del borrador');
    expect(await play()).toBe('texto del borrador | segunda nota guardada | primera nota guardada');
    await newNote(page).evaluate((el: HTMLTextAreaElement) => { el.setSelectionRange(6, 9); el.dispatchEvent(new Event('select')); });
    expect(await play()).toBe('del');
    await newNote(page).evaluate((el: HTMLTextAreaElement) => { el.setSelectionRange(6, 6); el.dispatchEvent(new Event('click')); });
    expect(await play()).toBe('del borrador | segunda nota guardada | primera nota guardada');

    await notes.getByText('segunda nota guardada').click();
    const text = await play();
    expect(text).toMatch(/guardada \| primera nota guardada$/);
    expect(text).not.toContain('borrador');

    await cards(page).last().getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Edit note').fill('primera en edición');
    await page.getByLabel('Edit note').evaluate((el: HTMLTextAreaElement) => { el.setSelectionRange(8, 8); el.dispatchEvent(new Event('click')); });
    expect(await play()).toBe('en edición');
  });

  test('desktop tabs: the draft stays when switching to the chat and back', async ({ page }) => {
    await setup(page);
    await page.goto(`/watch?v=${VIDEO_A}`);
    await newNote(page).fill('entre pestañas');
    await page.getByRole('tab', { name: 'AI Chat' }).click();
    await expect(newNote(page)).toBeHidden();
    await page.getByRole('tab', { name: 'My Notes' }).click();
    await expect(newNote(page)).toBeVisible();
    await expect(newNote(page)).toHaveValue('entre pestañas');
    await newNote(page).press('Control+Enter');
    await expect(cards(page)).toHaveText(/entre pestañas/);
  });
});

for (const path of [`/watch?v=${VIDEO_A}`, `/shorts/${VIDEO_A}`]) {
  test(`mobile: capture, save and seek at ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await setup(page);
    await page.goto(path);
    await connected(page);
    await playAt(page, 12);
    await page.getByRole('tab', { name: 'My Notes' }).click();
    await newNote(page).fill('móvil');
    await page.getByRole('button', { name: 'Save note' }).click();
    await cards(page).getByTitle('Go to 0:12').click();
    await expect.poll(() => commands(page)).toEqual([['seekTo', [12, true]]]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
}
