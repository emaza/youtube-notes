import { test, expect, Page, Route } from '@playwright/test';

/** Transcript tab: fetched only after pressing "Load transcript". The whole backend is mocked. */

const VIDEO_A = 'aaaaaaaaaaa';
const VIDEO_B = 'bbbbbbbbbbb';

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const transcriptOf = (id: string) => ({
  language: 'Spanish (auto-generated)',
  languageCode: 'es',
  segments: [{ start: 0, text: `inicio de ${id}` }, { start: 83, text: 'segunda línea' }, { start: 3725, text: 'última línea' }]
});

// Speaks enough of the player's protocol to receive commands.
const FAKE_PLAYER = `<!doctype html><script>
  window.commands = [];
  window.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.event === 'listening') parent.postMessage(JSON.stringify({ event: 'onReady', info: null }), '*');
    if (m.event === 'command') window.commands.push([m.func, m.args]);
  });
</script>`;

type Handler = (url: URL, route: Route) => Promise<void> | void;

async function setup(page: Page, handler: Handler = (url, route) => json(route, transcriptOf(url.searchParams.get('videoId')!))) {
  const requests: URL[] = [];
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'noembed.com') return json(route, { title: 'Fake video', author_name: 'x', author_url: 'https://example.com' });
    if (url.pathname.startsWith('/embed/')) return route.fulfill({ contentType: 'text/html', body: FAKE_PLAYER });
    return route.abort();
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/transcript') {
      requests.push(url);
      return handler(url, route);
    }
    return json(route, url.pathname === '/api/config' ? { serviceWorker: false } : {});
  });
  await page.addInitScript(() => {
    // Not again on reload, which must keep what the test changed.
    if (window !== window.top || localStorage.getItem('yt-notetaker-settings')) return;
    localStorage.setItem('yt-notetaker-settings', JSON.stringify({ language: 'es' }));
  });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const w = window as any;
    w.__spoken = [];
    const voice = (lang: string) => ({ name: lang, lang, voiceURI: lang, localService: true });
    const fake = {
      getVoices: () => [voice('es-ES'), voice('en-US')],
      addEventListener: () => {}, removeEventListener: () => {},
      speak: (u: any) => { w.__spoken.push({ text: u.text, voice: u.voice?.lang }); },
      cancel: () => { w.__spoken = []; }, pause: () => {}, resume: () => {}
    };
    w.SpeechSynthesisUtterance = class { voice: any; lang = ''; constructor(public text: string) {} };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
  });
  await page.goto(`/watch?v=${VIDEO_A}`);
  await page.getByRole('tab', { name: 'Transcript' }).click();
  return requests;
}

const panel = (page: Page) => page.locator('app-transcript');
const loadButton = (page: Page) => panel(page).getByRole('button', { name: 'Load transcript' });

const switchToVideo = async (page: Page, id: string) => {
  await page.getByPlaceholder('Paste a YouTube link or search videos...').fill(`https://www.youtube.com/watch?v=${id}`);
  await expect(page).toHaveURL(new RegExp(`v=${id}`));
};

const spoken = (page: Page): Promise<{ text: string; voice: string }[]> => page.evaluate(() => (window as any).__spoken);

/** Presses Play, and Stop once it is reading. */
async function read(page: Page) {
  await panel(page).getByTitle('Play', { exact: true }).click();
  await expect.poll(() => spoken(page)).not.toEqual([]);
  const said = await spoken(page);
  await panel(page).getByTitle('Stop').click();
  return said;
}

test.describe('Transcript', () => {
  test.use({ viewport: { width: 1440, height: 1200 } });

  test('is requested only with the button, in the settings language, and a time seeks the video', async ({ page }) => {
    const requests = await setup(page);
    await expect(loadButton(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect(requests).toHaveLength(0);

    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
    await expect(panel(page).getByText('Spanish (auto-generated)')).toBeVisible();
    await expect(loadButton(page)).toHaveCount(0);
    expect(requests.map(u => Object.fromEntries(u.searchParams))).toEqual([{ videoId: VIDEO_A, language: 'es' }]);

    await expect(panel(page).locator('[data-speech-text]').getByRole('button')).toHaveText(['0:00', '1:23', '1:02:05']);
    await panel(page).getByTitle('Go to 1:23').click();
    const player = page.frames().find(f => f.url().includes('/embed/'))!;
    await expect.poll(() => player.evaluate(() => (window as any).commands)).toEqual([['seekTo', [83, true]]]);
  });

  test('an error can be retried', async ({ page }) => {
    let calls = 0;
    await setup(page, (_url, route) => ++calls === 1 ? json(route, { error: 'YouTube is blocking' }, 503) : json(route, transcriptOf(VIDEO_A)));
    await loadButton(page).click();
    await expect(panel(page).getByRole('alert')).toHaveText('YouTube is blocking');
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
    await expect(panel(page).getByRole('alert')).toHaveCount(0);
  });

  test('a video without transcript says so', async ({ page }) => {
    await setup(page, (_url, route) => json(route, { language: '', languageCode: '', segments: [] }));
    await loadButton(page).click();
    await expect(panel(page).getByText('This video has no transcript.')).toBeVisible();
  });

  test('another video goes back to the button, and a late response of the previous one is ignored', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    await setup(page, async (url, route) => {
      const id = url.searchParams.get('videoId')!;
      if (id === VIDEO_A) await gate;
      await json(route, transcriptOf(id));
    });
    await loadButton(page).click();
    await expect(panel(page).getByText('Loading transcript...')).toBeVisible();
    await switchToVideo(page, VIDEO_B);
    await expect(loadButton(page)).toBeVisible();
    release();
    await page.waitForTimeout(300);
    await expect(loadButton(page)).toBeVisible();
    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_B}`)).toBeVisible();
  });

  test('reads aloud everything, from the clicked word, or the selection; a time does not move the start', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    const all = `inicio de ${VIDEO_A} segunda línea última línea`;
    expect(await read(page)).toEqual([{ text: all, voice: 'es-ES' }]);

    await panel(page).getByText('segunda línea').click({ position: { x: 5, y: 8 } });
    await expect(panel(page).getByText('to the end')).toBeVisible();
    expect((await read(page)).map(s => s.text)).toEqual(['segunda línea última línea']);
    await panel(page).getByTitle('Go to 0:00').click();
    expect((await read(page)).map(s => s.text)).toEqual(['segunda línea última línea']);

    await panel(page).getByTitle('Read from the beginning').click();
    expect((await read(page)).map(s => s.text)).toEqual([all]);

    await panel(page).getByText('última línea').dblclick({ position: { x: 5, y: 8 } });
    expect((await read(page)).map(s => s.text)).toEqual(['última']);
  });

  test('uses a voice of the transcript language, and cuts a long text without punctuation', async ({ page }) => {
    const words = Array.from({ length: 120 }, (_, i) => `word${i}`);
    await setup(page, (_url, route) => json(route, {
      language: 'English', languageCode: 'en-GB', segments: words.map((text, start) => ({ start, text }))
    }));
    await loadButton(page).click();
    const said = await read(page);
    expect(said.length).toBeGreaterThan(1);
    expect(said.every(s => s.voice === 'en-US' && s.text.length <= 200)).toBe(true);
    expect(said.map(s => s.text).join(' ')).toBe(words.join(' '));
  });

  test('the reading stops when changing video', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await panel(page).getByTitle('Play', { exact: true }).click();
    await expect.poll(() => spoken(page)).not.toEqual([]);
    await switchToVideo(page, VIDEO_B);
    await expect(loadButton(page)).toBeVisible();
    expect(await spoken(page)).toEqual([]);
  });

  const editor = (page: Page) => panel(page).getByLabel('Transcript text');
  const button = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
  const lines = (page: Page) => panel(page).locator('[data-line]');
  const TEXT = `[00:00.00] inicio de ${VIDEO_A}\n[01:23.00] segunda línea\n[62:05.00] última línea`;

  test('Edit changes the texts and the times, and Save keeps them', async ({ page }) => {
    await setup(page, (_url, route) => json(route, { ...transcriptOf(VIDEO_A), segments: [{ start: 1.2, text: 'uno' }, { start: 5.318, text: 'dos' }] }));
    await loadButton(page).click();
    await panel(page).getByText('dos').click();
    await button(page, 'Edit').click();
    await expect(editor(page)).toBeFocused();
    await expect(editor(page)).toHaveValue('[00:01.20] uno\n[00:05.32] dos');
    await expect(button(page, 'Update')).toHaveCount(0);
    // Information, out of order, without time, without text, or without brackets and with hours.
    await editor(page).fill('[ti:Título]\n[00:05.318]dos\n\n  y   más\n1:02:03,5 final\n[00:09.1]\n0:02 UNO\n[75:00]\nmedio');
    await button(page, 'Save').click();

    await expect(lines(page)).toHaveText(['UNO', 'dos y más', 'final', 'medio']);
    await expect(panel(page).getByText('Spanish (auto-generated) · edited')).toBeVisible();
    await expect(panel(page).locator('[data-speech-text]').getByRole('button')).toHaveText(['0:02', '0:05', '1:02:03', '1:15:00']);
    expect((await read(page)).map(s => s.text)).toEqual(['UNO dos y más final medio']);

    await page.reload();
    await expect(lines(page)).toHaveText(['UNO', 'dos y más', 'final', 'medio']);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    await button(page, 'Edit').click();
    await expect(editor(page)).toHaveValue('[00:02.00] UNO\n[00:05.32] dos y más\n[62:03.50] final\n[75:00.00] medio');
  });

  test('a line repeated at several times is read as several', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await button(page, 'Edit').click();
    await editor(page).fill('[00:01.00][00:09.00] estribillo\n[00:05.00] [Música] estrofa');
    await button(page, 'Save').click();
    await expect(lines(page)).toHaveText(['estribillo', '[Música] estrofa', 'estribillo']);
  });

  test('everything can be copied, changed elsewhere and pasted', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page);
    await loadButton(page).click();
    await button(page, 'Edit').click();
    await button(page, 'Copy').click();
    await expect(button(page, 'Copy')).toHaveAttribute('title', 'Copied!');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(TEXT);
    // As copied from Windows.
    await page.evaluate(text => navigator.clipboard.writeText(text), copied.replace('segunda', 'SEGUNDA').replaceAll('\n', '\r\n'));
    await editor(page).press('ControlOrMeta+a');
    await editor(page).press('ControlOrMeta+v');
    await editor(page).press('Control+Enter');
    await expect(lines(page)).toHaveText([`inicio de ${VIDEO_A}`, 'SEGUNDA línea', 'última línea']);
  });

  test('what cannot be understood is not saved, and says why', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await button(page, 'Edit').click();
    for (const [text, error] of [
      ['sin tiempos', 'Line 1 has no time.'],
      ['[00:00.00] bien\n[00:75.20] mal', 'Line 2: "[00:75.20]" is not a valid time.'],
      ['0:75.2 mal', 'Line 1: "0:75.2" is not a valid time.'],
      ['1:60:00 mal', 'Line 1: "1:60:00" is not a valid time.'],
      ['', 'There is no text to save.']
    ]) {
      await editor(page).fill(text);
      await expect(panel(page).getByRole('alert')).toHaveCount(0);
      await button(page, 'Save').click();
      await expect(panel(page).getByRole('alert')).toContainText(error);
      await expect(editor(page)).toHaveValue(text);
    }
    await button(page, 'Cancel').click();
    await expect(lines(page)).toHaveText([`inicio de ${VIDEO_A}`, 'segunda línea', 'última línea']);
    await expect(panel(page).getByText('edited')).toHaveCount(0);
  });

  test('editing stops the reading, and saving without changes does not mark it as edited', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await panel(page).getByTitle('Play', { exact: true }).click();
    await expect.poll(() => spoken(page)).not.toEqual([]);
    await button(page, 'Edit').click();
    expect(await spoken(page)).toEqual([]);
    await button(page, 'Save').click();
    await expect(lines(page)).toHaveCount(3);
    await expect(panel(page).getByText('edited')).toHaveCount(0);
  });

  test('an unsaved edit is still there after changing video', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await button(page, 'Edit').click();
    await editor(page).fill('0:03 a medias');
    await switchToVideo(page, VIDEO_B);
    await expect(loadButton(page)).toBeVisible();
    await switchToVideo(page, VIDEO_A);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    await expect(editor(page)).toHaveValue('0:03 a medias');
    await button(page, 'Save').click();
    await expect(lines(page)).toHaveText(['a medias']);
  });

  test('Update asks before replacing an edited transcript', async ({ page }) => {
    const requests = await setup(page);
    await loadButton(page).click();
    await button(page, 'Edit').click();
    await editor(page).fill('0:03 corregida');
    await button(page, 'Save').click();
    await button(page, 'Update').click();
    await button(page, 'Cancel').click();
    await expect(panel(page).getByText('corregida')).toBeVisible();
    expect(requests).toHaveLength(1);
    await button(page, 'Update').click();
    await button(page, 'Replace').click();
    await expect(panel(page).getByText('segunda línea')).toBeVisible();
    await expect(panel(page).getByText('edited')).toHaveCount(0);
  });

  test('an edit that cannot be saved stays open', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
    await setup(page);
    await loadButton(page).click();
    await button(page, 'Edit').click();
    await editor(page).fill('0:03 corregida');
    await button(page, 'Save').click();
    await expect(panel(page).getByRole('alert')).toContainText('could not be saved');
    await expect(editor(page)).toHaveValue('0:03 corregida');
  });

  const openSettings = async (page: Page) => {
    await page.getByTitle('Settings').first().click();
    return page.getByTestId('saved-transcripts');
  };

  test('is saved: shown again after a reload or coming back, without another request', async ({ page }) => {
    const requests = await setup(page);
    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();

    await page.reload();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeAttached();
    await switchToVideo(page, VIDEO_B);
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toHaveCount(0);
    await expect(panel(page).getByText('Load transcript')).toBeAttached();
    await switchToVideo(page, VIDEO_A);
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeAttached();
    expect(requests).toHaveLength(1);
  });

  test('Update replaces the saved one, and an error keeps it', async ({ page }) => {
    let calls = 0;
    await setup(page, (_url, route) => ++calls === 2
      ? json(route, { error: 'YouTube is blocking' }, 503)
      : json(route, { ...transcriptOf(VIDEO_A), segments: [{ start: 0, text: `versión ${calls}` }] }));
    await loadButton(page).click();
    await expect(panel(page).getByText('versión 1')).toBeVisible();
    await panel(page).getByRole('button', { name: 'Update' }).click();
    await expect(panel(page).getByRole('alert')).toHaveText('YouTube is blocking');
    await expect(panel(page).getByText('versión 1')).toBeVisible();
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect(panel(page).getByText('versión 3')).toBeVisible();
    await expect(panel(page).getByRole('alert')).toHaveCount(0);
    await page.reload();
    await expect(panel(page).getByText('versión 3')).toBeAttached();
  });

  test('Settings shows what is saved and deletes it', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
    const saved = await openSettings(page);
    await expect(saved).toContainText('IndexedDB');
    await expect(saved).toContainText(/1 \(0\.\d KB\)/);
    await saved.getByRole('button', { name: 'Delete saved transcripts' }).click();
    const confirmation = page.locator('app-confirmation-modal[title="Delete Saved Transcripts"]');
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    await expect(saved).toContainText(/1 \(0\.\d KB\)/);
    await saved.getByRole('button', { name: 'Delete saved transcripts' }).click();
    await confirmation.getByRole('button', { name: 'Delete' }).click();
    await expect(saved).toContainText('0 (0 KB)');
    await expect(saved.getByRole('button')).toBeDisabled();
    await page.reload();
    await expect(panel(page).getByText('Load transcript')).toBeAttached();
  });

  test('deleting a video deletes its transcript', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
    await page.getByLabel('New note').fill('para que se guarde');
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await page.getByTitle('Delete Session').first().click();
    await page.locator('app-confirmation-modal[title="Delete Saved Session"]').getByRole('button', { name: 'Delete' }).click();
    await expect(await openSettings(page)).toContainText('0 (0 KB)');
  });

  test('without IndexedDB it still loads', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
    await setup(page);
    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
  });

  test('Settings fits in a low window', async ({ page }) => {
    await setup(page);
    await page.setViewportSize({ width: 1280, height: 600 });
    await openSettings(page);
    await expect(page.locator('app-settings-modal').getByText(/^\s*Version/)).toBeInViewport();
    await page.getByRole('button', { name: 'Import Backup' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Import Backup' })).toBeInViewport();
  });

  const exportBackup = async (page: Page) => {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Backup' }).click();
    const chunks: Buffer[] = [];
    for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString());
  };

  const importBackup = async (page: Page, backup: object, message: string) => {
    await openSettings(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import Backup' }).click();
    await (await chooser).setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await expect(page.getByText(message, { exact: true })).toBeVisible();
  };

  const checkbox = (page: Page) => page.getByLabel('Include transcripts when exporting');

  test('backup: with the checkbox it takes the transcripts, and importing it elsewhere restores them', async ({ page, browser }) => {
    await setup(page);
    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
    await page.getByLabel('New note').fill('una nota');
    await page.getByRole('button', { name: 'Save note' }).click();

    await openSettings(page);
    await expect(checkbox(page)).not.toBeChecked();
    expect(Object.keys(await exportBackup(page))).toEqual([VIDEO_A]);

    await openSettings(page);
    await checkbox(page).check();
    const backup = await exportBackup(page);
    expect(backup[VIDEO_A].notes).toHaveLength(1);
    expect(backup.$transcripts).toEqual({ [VIDEO_A]: transcriptOf(VIDEO_A) });
    await page.reload();
    await openSettings(page);
    await expect(checkbox(page)).toBeChecked();

    const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
    const other = await context.newPage();
    const requests = await setup(other);
    await expect(loadButton(other)).toBeVisible();
    await importBackup(other, backup, 'Successfully restored 1 sessions and 1 transcripts.');
    // The open video shows it at once.
    await expect(panel(other).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
    await expect(other.getByTestId('saved-transcripts')).toContainText(/1 \(/);
    await other.reload();
    await expect(panel(other).getByText(`inicio de ${VIDEO_A}`)).toBeAttached();
    expect(requests).toHaveLength(0);
    await context.close();
  });

  test('a backup without transcripts keeps the saved ones, and invalid ones are ignored', async ({ page }) => {
    await setup(page);
    await loadButton(page).click();
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();
    const session = { title: 'x', notes: 'texto antiguo', messages: [], lastUpdated: 1, type: 'video' };
    await importBackup(page, { [VIDEO_A]: session }, 'Successfully restored 1 sessions.');
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeVisible();

    await page.reload();
    await importBackup(page, {
      [VIDEO_A]: session,
      $transcripts: { [VIDEO_A]: { segments: 'no' }, [VIDEO_B]: { language: 'x', languageCode: 'x', segments: [{ start: 'a', text: 1 }] }, bad: transcriptOf('bad') }
    }, 'Successfully restored 1 sessions.');
    await expect(page.getByTestId('saved-transcripts')).toContainText(/1 \(/);
    await expect(panel(page).getByText(`inicio de ${VIDEO_A}`)).toBeAttached();
  });

  test('a backup is imported even if its transcripts cannot be saved', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
    await setup(page);
    await importBackup(page, {
      [VIDEO_A]: { title: 'x', notes: 'texto antiguo', messages: [], lastUpdated: 1, type: 'video' },
      $transcripts: { [VIDEO_A]: transcriptOf(VIDEO_A) }
    }, 'Successfully restored 1 sessions. The transcripts could not be saved.');
    await expect(page.locator('app-notes').getByText('texto antiguo')).toBeAttached();
  });
});
