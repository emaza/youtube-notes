import { test, expect, Page, Route } from '@playwright/test';

/** Settings modal: language, speed, pitch and volume of the reading voice, with a fake speechSynthesis. */

const json = (route: Route, body: unknown) =>
  route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });

interface Spoken { text: string; lang: string; voice: string; rate: number; pitch: number; volume: number }

async function setup(page: Page, settings: object = {}) {
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => route.abort());
  await page.route('**/api/**', route =>
    json(route, new URL(route.request().url()).pathname === '/api/config' ? { serviceWorker: false } : {}));
  await page.addInitScript(settings => {
    if (!localStorage.getItem('yt-notetaker-settings')) {
      localStorage.setItem('yt-notetaker-settings', JSON.stringify({ language: 'es', ...settings }));
    }
    const w = window as any;
    w.__spoken = [];
    const voices = [['Helena', 'es-ES'], ['Zira', 'en-US']].map(([name, lang]) => ({ name, lang, voiceURI: name, localService: true }));
    const fake = {
      getVoices: () => voices,
      addEventListener: () => {}, removeEventListener: () => {},
      speak: (u: any) => {
        w.__spoken.push({ text: u.text, lang: u.lang, voice: u.voice?.name, rate: u.rate, pitch: u.pitch, volume: u.volume });
        setTimeout(() => u.onend?.(), 0);
      },
      cancel: () => {}, pause: () => {}, resume: () => {}
    };
    w.SpeechSynthesisUtterance = class { voice: any; lang = ''; constructor(public text: string) {} };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
  }, settings);
}

const spoken = (page: Page) => page.evaluate(() => (window as any).__spoken as Spoken[]);
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yt-notetaker-settings')!));
const openSettings = (page: Page) => page.getByTitle('Settings').first().click();

async function readNote(page: Page, text: string) {
  await page.goto('/watch?v=aaaaaaaaaaa');
  await page.getByPlaceholder('Type your thoughts here...').fill(text);
  await page.locator('app-notes').getByTitle('Play').click();
}

test.describe('Reading voice settings', () => {
  test.use({ viewport: { width: 1440, height: 1200 } });

  test('nothing saved reads as before: the language of the text and a normal voice', async ({ page }) => {
    await setup(page);
    await readNote(page, 'Una nota.');
    await expect.poll(() => spoken(page)).toEqual([{ text: 'Una nota.', lang: 'es-ES', voice: 'Helena', rate: 1, pitch: 1, volume: 1 }]);
  });

  test('language, speed, pitch and volume are saved, tested and used to read', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await openSettings(page);
    await page.getByLabel('Voice language').selectOption('en');
    await page.getByLabel('Speed').fill('1.5');
    await page.getByLabel('Pitch').fill('0.8');
    await page.getByLabel('Volume').fill('0.6');
    await expect(page.getByText('1.5×')).toBeVisible();
    await expect(page.getByText('60%')).toBeVisible();
    await expect(page.getByLabel('Reading voice').locator('option')).toHaveText(['Automatic', 'Zira']);

    const voice = { lang: 'en-US', voice: 'Zira', rate: 1.5, pitch: 0.8, volume: 0.6 };
    await page.getByRole('button', { name: 'Test voice' }).click();
    await expect.poll(() => spoken(page)).toEqual([{ text: 'Hello, this is the selected voice.', ...voice }]);

    await readNote(page, 'A note.');
    await expect.poll(() => spoken(page)).toEqual([{ text: 'A note.', ...voice }]);
    await openSettings(page);
    await expect(page.getByLabel('Voice language')).toHaveValue('en');
    await expect(page.getByLabel('Speed')).toHaveValue('1.5');
    await expect(page.getByLabel('Pitch')).toHaveValue('0.8');
    await expect(page.getByLabel('Volume')).toHaveValue('0.6');
  });

  test('the chosen voice survives a change of the AI language only if the voice has its own language', async ({ page }) => {
    await setup(page, { voiceLanguage: 'es', voiceURI: 'Helena' });
    await page.goto('/');
    await openSettings(page);
    await page.locator('#language').selectOption('en');
    await expect(page.getByLabel('Reading voice')).toHaveValue('Helena');
    await page.getByLabel('Voice language').selectOption('');
    await expect(page.getByLabel('Reading voice')).toHaveValue('');
    const settings = await saved(page);
    expect(settings.voiceURI).toBeUndefined();
    expect(settings.voiceLanguage).toBeUndefined();
  });

  test('wrong saved values are ignored or kept within the limits', async ({ page }) => {
    await setup(page, { voiceRate: 50, voicePitch: 'x', voiceVolume: 0 });
    await readNote(page, 'Una nota.');
    await expect.poll(async () => (await spoken(page))[0]).toMatchObject({ rate: 2, pitch: 1, volume: 0.1 });
  });

  test('a slow voice reads shorter pieces, as the browser cuts the long ones', async ({ page }) => {
    await setup(page, { voiceRate: 0.5 });
    const text = Array(60).fill('palabra').join(' ');
    await readNote(page, text);
    await expect.poll(async () => (await spoken(page)).map(s => s.text).join(' ')).toBe(text);
    for (const piece of await spoken(page)) expect(piece.text.length).toBeLessThanOrEqual(100);
  });
});
