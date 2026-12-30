import { test, expect as baseExpect, Page, Route } from '@playwright/test';

/** Transcript read along with the video, with a fake player whose time runs and a fake voice with a pace. */

// The phrases take their time.
const expect = baseExpect.configure({ timeout: 10_000 });

const VIDEO_A = 'aaaaaaaaaaa';
const VIDEO_B = 'bbbbbbbbbbb';

const json = (route: Route, body: unknown) =>
  route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });

const FAKE_PLAYER = `<!doctype html><script>
  const id = location.pathname.split('/').pop();
  let time = 0, state = 5, rate = 1, muted = false, last = performance.now();
  window.commands = [];
  const send = (event, info) => parent.postMessage(JSON.stringify({ event, info }), '*');
  const move = () => {
    const now = performance.now();
    if (state === 1) time += (now - last) / 1000 * rate;
    last = now;
  };
  const report = info => { move(); send('infoDelivery', { currentTime: time, playbackRate: rate, videoData: { video_id: id }, ...info }); };
  window.player = {
    playVideo: () => { move(); state = 1; report({ playerState: 1 }); },
    pauseVideo: () => { move(); state = 2; report({ playerState: 2 }); },
    end: () => { move(); state = 0; report({ playerState: 0 }); },
    seekTo: to => { move(); time = to; report(); },
    setPlaybackRate: to => { move(); rate = to; report(); },
    mute: () => { muted = true; send('infoDelivery', { muted }); },
    unMute: () => { muted = false; send('infoDelivery', { muted }); }
  };
  window.playback = () => { move(); return { time, state, muted }; };
  setInterval(() => { if (state === 1) report(); }, 250);
  let connected = false;
  window.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.event === 'listening' && !connected) {
      connected = true;
      send('initialDelivery', { currentTime: 0, playerState: 5, muted, playbackRate: 1, videoData: { video_id: id } });
      send('onReady', null);
    }
    if (m.event === 'command') { window.commands.push(m.func); player[m.func](...m.args); }
  });
</script>`;

const LINES = [
  { start: 0.5, text: 'Primera frase de la prueba, con texto suficiente.' },
  { start: 4.5, text: 'Segunda frase de la prueba, con texto suficiente.' },
  { start: 8.5, text: 'Tercera frase de la prueba, con texto suficiente.' },
  { start: 60, text: 'Una frase mucho más adelante, después de un silencio.' }
];

async function setup(page: Page, { lines = LINES, charsPerSecond = 25, sync = true, voiceSettings = {} } = {}) {
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'noembed.com') return json(route, { title: 'Fake video', author_name: 'x', author_url: 'https://example.com' });
    if (url.pathname.startsWith('/embed/')) return route.fulfill({ contentType: 'text/html', body: FAKE_PLAYER });
    return route.abort();
  });
  await page.route('**/api/**', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/transcript') return json(route, { language: 'Spanish', languageCode: 'es', segments: lines });
    return json(route, pathname === '/api/config' ? { serviceWorker: false } : {});
  });
  await page.addInitScript(({ charsPerSecond, sync, voiceSettings }) => {
    if (window !== window.top) return;
    if (!localStorage.getItem('yt-notetaker-settings')) {
      localStorage.setItem('yt-notetaker-settings', JSON.stringify({ language: 'es', syncTranscript: sync, ...voiceSettings }));
    }
    const w = window as any;
    w.__said = [];
    let current: any = null, left = 0, paused = false, last = performance.now();
    setInterval(() => {
      const now = performance.now();
      if (current && !paused && (left -= (now - last) * current.rate) <= 0) {
        const done = current;
        current = null;
        done.onend?.();
      }
      last = now;
    }, 20);
    const synth = {
      getVoices: () => [{ name: 'es', lang: 'es-ES', voiceURI: 'es', localService: true }],
      addEventListener: () => {}, removeEventListener: () => {},
      speak: (u: any) => {
        w.__said.push({ text: u.text, rate: u.rate, lang: u.lang, pitch: u.pitch, volume: u.volume });
        current = u;
        left = u.text.length / charsPerSecond * 1000;
        last = performance.now();
      },
      cancel: () => { current = null; },
      pause: () => { paused = true; },
      resume: () => { paused = false; }
    };
    w.__voice = () => ({ speaking: !!current, paused });
    w.SpeechSynthesisUtterance = class { voice: any; lang = ''; rate = 1; constructor(public text: string) {} };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  }, { charsPerSecond, sync, voiceSettings });
  await page.goto(`/watch?v=${VIDEO_A}`);
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await panel(page).getByRole('button', { name: 'Load transcript' }).click();
  await expect(panel(page).getByText(lines[0].text)).toBeVisible();
  await expect.poll(() => frame(page)).toBeTruthy();
}

const panel = (page: Page) => page.locator('app-transcript');
const play = (page: Page) => panel(page).getByTitle('Play', { exact: true }).click();
const frame = (page: Page) => page.frames().find(f => f.url().includes('/embed/'))!;
const status = (page: Page): Promise<{ time: number; state: number; muted: boolean }> => frame(page).evaluate(() => (window as any).playback());
const commands = (page: Page): Promise<string[]> => frame(page).evaluate(() => (window as any).commands);
const player = (page: Page, func: string, ...args: unknown[]) =>
  frame(page).evaluate(([func, args]) => (window as any).player[func as string](...(args as unknown[])), [func, args] as const);
const said = (page: Page): Promise<{ text: string; rate: number; lang: string; pitch: number; volume: number }[]> => page.evaluate(() => (window as any).__said);
const texts = async (page: Page) => (await said(page)).map(s => s.text);
const voice = (page: Page): Promise<{ speaking: boolean; paused: boolean }> => page.evaluate(() => (window as any).__voice());
const current = (page: Page) => panel(page).locator('[aria-current]');

test.describe('Transcript read along with the video', () => {
  test.use({ viewport: { width: 1440, height: 1200 } });

  test('the switch is off by default, is remembered, and off it does not touch the video', async ({ page }) => {
    await setup(page, { sync: false });
    const toggle = panel(page).getByRole('switch', { name: 'Sync with video' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await play(page);
    await expect.poll(() => texts(page)).toHaveLength(2);
    expect(await commands(page)).toEqual([]);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    // The reading in course stops.
    await expect(panel(page).getByTitle('Stop')).toHaveCount(0);
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  test('Play starts the muted video, each phrase waits for its time, and Stop leaves the sound as it was', async ({ page }) => {
    await setup(page);
    await play(page);
    await expect.poll(() => texts(page)).toEqual([LINES[0].text]);
    const first = await status(page);
    expect(first).toMatchObject({ state: 1, muted: true });
    expect(first.time).toBeGreaterThanOrEqual(0.4);
    expect(first.time).toBeLessThan(1.5);
    await expect(current(page)).toContainText(LINES[0].text);

    // It finishes the first one in 2 s, and says nothing until the second.
    await expect.poll(async () => (await voice(page)).speaking).toBe(false);
    expect((await status(page)).time).toBeLessThan(4);
    await expect(current(page)).toHaveCount(0);
    await expect.poll(() => texts(page)).toEqual([LINES[0].text, LINES[1].text]);
    const second = (await status(page)).time;
    expect(second).toBeGreaterThanOrEqual(4.4);
    expect(second).toBeLessThan(5.5);
    expect((await said(page)).map(s => s.rate)).toEqual([1, 1]);

    await panel(page).getByTitle('Stop').click();
    await expect.poll(() => status(page)).toMatchObject({ state: 2, muted: false });
    expect(await voice(page)).toMatchObject({ speaking: false });
  });

  test('the video sets the speed and the transcript the language, and the saved ones are back without it', async ({ page }) => {
    const voiceSettings = { voiceLanguage: 'en', voiceRate: 2, voicePitch: 1.4, voiceVolume: 0.5 };
    await setup(page, { voiceSettings });
    await play(page);
    await expect.poll(() => said(page)).toEqual([{ text: LINES[0].text, rate: 1, lang: 'es-ES', pitch: 1.4, volume: 0.5 }]);

    await panel(page).getByRole('switch', { name: 'Sync with video' }).click();
    await play(page);
    await expect.poll(async () => (await said(page))[1]).toMatchObject({ rate: 2, lang: 'en-US', pitch: 1.4, volume: 0.5 });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-notetaker-settings')!))).toMatchObject(voiceSettings);
  });

  test('pausing and playing works from the video and from the transcript', async ({ page }) => {
    await setup(page, { charsPerSecond: 14 });
    await play(page);
    await expect.poll(() => texts(page)).toHaveLength(1);

    await player(page, 'pauseVideo');
    await expect.poll(() => voice(page)).toEqual({ speaking: true, paused: true });
    await player(page, 'playVideo');
    await expect.poll(() => voice(page)).toEqual({ speaking: true, paused: false });

    await panel(page).getByTitle('Pause').click();
    await expect.poll(() => voice(page)).toEqual({ speaking: true, paused: true });
    expect((await status(page)).state).toBe(2);
    await play(page);
    await expect.poll(() => voice(page)).toEqual({ speaking: true, paused: false });
    expect((await status(page)).state).toBe(1);
    expect(await texts(page)).toHaveLength(1);
  });

  test('moving the video, from its bar or from a time, moves the reading', async ({ page }) => {
    await setup(page);
    await play(page);
    await expect.poll(() => texts(page)).toHaveLength(1);
    await player(page, 'seekTo', 59.5);
    await expect.poll(() => texts(page)).toEqual([LINES[0].text, LINES[3].text]);
    await panel(page).getByTitle('Go to 0:04').click();
    await expect.poll(async () => (await texts(page)).slice(2)).toEqual([LINES[1].text]);

    // In the middle of a line, it starts at the word being said.
    await player(page, 'seekTo', 10.5);
    await expect.poll(async () => (await texts(page)).length).toBe(4);
    const middle = (await texts(page))[3];
    expect(LINES[2].text.endsWith(middle)).toBe(true);
    expect(middle.length).toBeLessThan(LINES[2].text.length);
  });

  test('from the clicked word, the video goes there; a selection ends pausing it', async ({ page }) => {
    await setup(page);
    await panel(page).getByText(LINES[1].text).click({ position: { x: 5, y: 8 } });
    await play(page);
    await expect.poll(() => texts(page)).toEqual([LINES[1].text]);
    const { time } = await status(page);
    expect(time).toBeGreaterThanOrEqual(4.4);
    expect(time).toBeLessThan(6);
    await panel(page).getByTitle('Stop').click();

    await panel(page).getByText(LINES[3].text).dblclick({ position: { x: 5, y: 8 } });
    await play(page);
    await expect.poll(async () => (await texts(page)).slice(1)).toEqual(['Una']);
    await expect(panel(page).getByTitle('Stop')).toHaveCount(0);
    await expect.poll(() => status(page)).toMatchObject({ state: 2, muted: false });
  });

  test('a voice that is late speeds up, and then the video waits for it', async ({ page }) => {
    // 5 s at normal speed for each 2 s of video.
    const lines = [0, 2, 4, 6].map((start, i) => ({ start, text: `${i} ${'palabra '.repeat(8)}final.` }));
    await setup(page, { lines, charsPerSecond: 14 });
    await play(page);
    await expect.poll(() => texts(page), { timeout: 15_000 }).toEqual(lines.map(l => l.text));
    expect((await said(page)).map(s => s.rate)).toEqual([1.5, 1.5, 1.5, 1]);
    // Nothing comes after the last one. The voice needs 11 s to get here.
    expect((await status(page)).time).toBeLessThan(10);
    const sent = await commands(page);
    expect(sent.filter(c => c === 'pauseVideo').length).toBeGreaterThan(0);
    // The app's own pauses don't pause the voice.
    expect(await voice(page)).toEqual({ speaking: true, paused: false });
    await expect.poll(async () => (await status(page)).state).toBe(1);
  });

  test('at another speed of the video, the voice adapts', async ({ page }) => {
    await setup(page, { charsPerSecond: 14 });
    await player(page, 'setPlaybackRate', 1.25);
    await play(page);
    await expect.poll(() => texts(page)).toHaveLength(2);
    // 49 characters in 4 s of video, which are 3.2 s.
    const { rate } = (await said(page))[1];
    expect(rate).toBeGreaterThan(1);
    expect(rate).toBeLessThanOrEqual(1.5);
  });

  test('the sound the user turns on stays, and a video that was muted stays muted', async ({ page }) => {
    await setup(page);
    await play(page);
    await expect.poll(async () => (await status(page)).muted).toBe(true);
    await player(page, 'unMute');
    await expect.poll(() => texts(page)).toHaveLength(2);
    expect((await status(page)).muted).toBe(false);
    await panel(page).getByTitle('Stop').click();
    expect((await commands(page)).filter(c => c === 'mute' || c === 'unMute')).toEqual(['mute']);

    await player(page, 'mute');
    await page.waitForTimeout(100);
    await play(page);
    await expect.poll(async () => (await status(page)).state).toBe(1);
    await panel(page).getByTitle('Stop').click();
    await expect.poll(async () => (await status(page)).state).toBe(2);
    expect((await status(page)).muted).toBe(true);
  });

  test('at the end everything goes back to normal, also if the video ends first', async ({ page }) => {
    await setup(page, { lines: LINES.slice(0, 1) });
    await play(page);
    await expect.poll(() => texts(page)).toHaveLength(1);
    await player(page, 'end');
    // The phrase is finished.
    expect(await voice(page)).toEqual({ speaking: true, paused: false });
    await expect(panel(page).getByTitle('Stop')).toHaveCount(0);
    await expect.poll(async () => (await status(page)).muted).toBe(false);

    await play(page);
    await expect.poll(() => texts(page)).toHaveLength(2);
    await expect(panel(page).getByTitle('Stop')).toHaveCount(0);
    // There may be more video without text.
    expect((await status(page)).state).toBe(1);
  });

  test('another video stops it, and is not touched', async ({ page }) => {
    await setup(page);
    await play(page);
    await expect.poll(() => texts(page)).toHaveLength(1);
    await page.getByPlaceholder('Paste a YouTube link or search videos...').fill(`https://www.youtube.com/watch?v=${VIDEO_B}`);
    await expect.poll(() => frame(page)?.url()).toContain(VIDEO_B);
    await expect.poll(() => voice(page)).toMatchObject({ speaking: false });
    await page.waitForTimeout(500);
    expect(await commands(page)).toEqual([]);
  });

  test('the text follows the reading, and rests when the user scrolls', async ({ page }) => {
    const lines = Array.from({ length: 80 }, (_, i) => ({ start: i * 5, text: `Línea ${i} con un texto de prueba que termina.` }));
    await setup(page, { lines });
    await play(page);
    await player(page, 'seekTo', 300);
    await expect(panel(page).getByText('Línea 60 ')).toBeInViewport();
    await expect(current(page)).toContainText('Línea 60 ');
    await panel(page).getByText('Línea 60 ').hover();
    await page.mouse.wheel(0, -5000);
    await expect(panel(page).getByText('Línea 0 ')).toBeInViewport();
    await expect(current(page)).toContainText('Línea 61 ', { timeout: 8000 });
    await page.waitForTimeout(600);
    await expect(panel(page).getByText('Línea 61 ')).not.toBeInViewport();
  });
});
