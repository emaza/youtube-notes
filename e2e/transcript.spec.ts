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
    if (window === window.top) localStorage.setItem('yt-notetaker-settings', JSON.stringify({ language: 'es' }));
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
});
