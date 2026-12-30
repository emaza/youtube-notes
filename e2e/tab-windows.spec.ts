import { test, expect, Page, Route, Locator } from '@playwright/test';

/** Windows with tabs of the video page: dragging tabs between them and remembering where they are. */

const VIDEO = 'aaaaaaaaaaa';
const WATCH = `/watch?v=${VIDEO}`;
const SETTINGS = 'yt-notetaker-settings';

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const note = (i: number) => ({ id: String(i), text: `nota número ${i}`, time: null, createdAt: i });
const COMMENTS = Array.from({ length: 40 }, (_, i) => ({
  id: `c${i}`, author: `author-${i}`, authorAvatar: '', authorChannelUrl: '', text: `comment ${i}`, likeCount: 0,
  publishedAt: '2024-01-01T00:00:00Z', replyCount: 0
}));

/** `settings` is written as it comes, once before the app starts. */
async function setup(page: Page, settings: string = JSON.stringify({ language: 'es' })) {
  const requests: string[] = [];
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'noembed.com') return json(route, { title: 'Fake video', author_name: 'x', author_url: 'https://example.com' });
    // A real cross-origin frame, as dragging over it must work.
    if (url.hostname === 'www.youtube.com') return route.fulfill({ contentType: 'text/html', body: '<body style="background:#234">player' });
    return route.abort();
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/config') return json(route, { serviceWorker: false });
    requests.push(url.pathname);
    return json(route, url.pathname === '/api/comments' ? { comments: COMMENTS, nextPageToken: null } : {});
  });
  await page.addInitScript(({ settings, key, videoKey, data }) => {
    if (window !== window.top) return;
    const w = window as any;
    w.__cancels = 0;
    const fake = {
      getVoices: () => [{ name: 'v', lang: 'es-ES', voiceURI: 'v', localService: true }],
      addEventListener: () => {}, removeEventListener: () => {},
      speak: (u: any) => { w.__spoken = [...(w.__spoken ?? []), u.text]; },
      cancel: () => { w.__cancels++; w.__spoken = []; }, pause: () => {}, resume: () => {}
    };
    w.SpeechSynthesisUtterance = class { voice: any; lang = ''; constructor(public text: string) {} };
    Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem(key, settings);
    localStorage.setItem(videoKey, JSON.stringify(data));
  }, {
    settings, key: SETTINGS, videoKey: `yt-notetaker-${VIDEO}`,
    data: {
      title: 'Saved', channelTitle: 'c', notes: Array.from({ length: 30 }, (_, i) => note(i)), lastUpdated: 1, type: 'video',
      messages: Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'model' : 'user', text: `mensaje ${i}` }))
    }
  });
  return requests;
}

const left = (page: Page) => page.locator('app-tab-window').first();
const right = (page: Page) => page.locator('app-tab-window').last();
const tab = (page: Page, name: string) => page.getByRole('tab', { name });
const body = (window: Locator) => window.locator('.tab-window-body');
const saved = (page: Page) => page.evaluate(k => JSON.parse(localStorage.getItem(k)!).tabLayout, SETTINGS);

/** Tabs of a window in order, with the selected one between brackets. */
const tabsOf = (window: Locator) => window.getByRole('tab').evaluateAll(tabs =>
  tabs.map(t => t.getAttribute('aria-selected') === 'true' ? `[${t.textContent!.trim()}]` : t.textContent!.trim()).join(' '));

async function expectTabs(page: Page, leftTabs: string, rightTabs: string) {
  await expect.poll(async () => [await tabsOf(left(page)), await tabsOf(right(page))]).toEqual([leftTabs, rightTabs]);
}

const center = async (l: Locator) => {
  const box = (await l.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** Takes something with the mouse and leaves it over a point, still pressed. */
async function dragTo(page: Page, from: Locator, to: { x: number; y: number }) {
  const start = await center(from);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 8, start.y + 4, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 15 });
}

async function drop(page: Page) {
  await page.mouse.up();
  await expect(page.locator('.cdk-drag-preview')).toHaveCount(0);
}

async function moveTab(page: Page, name: string, to: Locator) {
  await dragTo(page, tab(page, name), await center(to));
  await drop(page);
}

test.describe('Tab windows', () => {
  test.use({ viewport: { width: 1440, height: 1200 } });

  test('starts with the chat and the notes on the left and the comments on the right', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    await expectTabs(page, 'AI Chat [My Notes]', '[Comments] Info Transcript');
    await expect(left(page).locator('app-notes')).toBeVisible();
    await expect(left(page).locator('app-assistant')).toBeHidden();
    await expect(right(page).locator('app-comments')).toBeVisible();
    await expect(page.getByLabel('Notes order')).toBeVisible();
    await tab(page, 'AI Chat').click();
    await expect(page.getByRole('button', { name: 'Generate Summary' })).toBeVisible();
    await expect(page.getByLabel('Notes order')).toBeHidden();
  });

  for (const [name, selector, from, to, expected] of [
    ['AI Chat', 'app-assistant', left, right, ['[My Notes]', 'Comments Info Transcript [AI Chat]']],
    ['My Notes', 'app-notes', left, right, ['[AI Chat]', 'Comments Info Transcript [My Notes]']],
    ['Comments', 'app-comments', right, left, ['AI Chat My Notes [Comments]', '[Info] Transcript']],
    ['Info', 'app-video-info', right, left, ['AI Chat My Notes [Info]', '[Comments] Transcript']],
    ['Transcript', '#panel-transcript', right, left, ['AI Chat My Notes [Transcript]', '[Comments] Info']]
  ] as const) {
    test(`dragging ${name} to the other window and back`, async ({ page }) => {
      await setup(page);
      await page.goto(WATCH);
      await moveTab(page, name, body(to(page)));
      await expectTabs(page, expected[0], expected[1]);
      await expect(to(page).locator(selector)).toBeVisible();
      await expect(from(page).locator(selector)).toHaveCount(0);
      await expect(tab(page, name)).toHaveAttribute('aria-controls', (await page.locator(selector).getAttribute('id'))!);

      // Back, dropped on the bar this time.
      const bar = (await from(page).getByRole('tablist').boundingBox())!;
      await dragTo(page, tab(page, name), { x: bar.x + bar.width - 60, y: bar.y + bar.height / 2 });
      await drop(page);
      await expect(from(page).getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      await expect(from(page).locator(selector)).toBeVisible();
    });
  }

  test('dragging a tab does not move any window, and the target one is highlighted', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    const boxes = () => Promise.all([left(page), right(page)].map(w => w.locator('.tab-window').boundingBox()));
    const before = await boxes();
    await dragTo(page, tab(page, 'My Notes'), await center(body(right(page))));
    expect(await boxes()).toEqual(before);
    await expect(right(page).locator('.tab-window')).toHaveCSS('box-shadow', /0px 0px 0px 2px/);
    await expect(left(page).locator('.tab-window')).not.toHaveCSS('box-shadow', /0px 0px 0px 2px/);
    // The preview is above everything.
    const preview = page.locator('.cdk-drag-preview');
    await expect(preview).toBeVisible();
    expect(await preview.evaluate(el => el.matches(':popover-open'))).toBe(true);
    await expect(preview).toHaveCSS('color', 'rgb(255, 255, 255)');
    await drop(page);
    expect(await boxes()).toEqual(before);
  });

  test('the free part of the bar moves the whole window, which keeps its tabs', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    const panel = right(page).locator('.tab-window');
    const before = (await panel.boundingBox())!;
    await page.mouse.move(before.x + before.width - 80, before.y + 20);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width - 200, before.y - 80, { steps: 10 });
    await page.mouse.up();
    const after = (await panel.boundingBox())!;
    expect([after.x - before.x, after.y - before.y]).toEqual([-120, -100]);
    await expectTabs(page, 'AI Chat [My Notes]', '[Comments] Info Transcript');

    // It can still receive tabs there.
    await moveTab(page, 'My Notes', body(right(page)));
    await expectTabs(page, '[AI Chat]', 'Comments Info Transcript [My Notes]');
    expect((await panel.boundingBox())!).toEqual(after);
  });

  test('a window is resized from its corner', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    const panel = left(page).locator('.tab-window');
    const before = (await panel.boundingBox())!;
    await page.mouse.move(before.x + before.width - 4, before.y + before.height - 4);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width + 56, before.y + before.height + 36, { steps: 5 });
    await page.mouse.up();
    const after = (await panel.boundingBox())!;
    expect(Math.round(after.width - before.width)).toBe(60);
    expect(Math.round(after.height - before.height)).toBe(40);
  });

  test('reordering inside a window', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    const notes = (await tab(page, 'My Notes').boundingBox())!;
    await dragTo(page, tab(page, 'AI Chat'), { x: notes.x + notes.width - 5, y: notes.y + 15 });
    await drop(page);
    await expectTabs(page, 'My Notes [AI Chat]', '[Comments] Info Transcript');
    await page.reload();
    await expectTabs(page, 'My Notes [AI Chat]', '[Comments] Info Transcript');
  });

  test('dropping a tab on its own window leaves it in its place', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    await moveTab(page, 'AI Chat', body(left(page)));
    await expectTabs(page, '[AI Chat] My Notes', '[Comments] Info Transcript');
    // Also after going through the other window.
    await dragTo(page, tab(page, 'AI Chat'), await center(body(right(page))));
    const back = await center(body(left(page)));
    await page.mouse.move(back.x, back.y, { steps: 10 });
    await drop(page);
    await expectTabs(page, '[AI Chat] My Notes', '[Comments] Info Transcript');
  });

  test('an emptied window keeps its place and can be filled again', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    const before = await left(page).locator('.tab-window').boundingBox();
    await moveTab(page, 'My Notes', body(right(page)));
    await moveTab(page, 'AI Chat', body(right(page)));
    await expectTabs(page, '', 'Comments Info Transcript My Notes [AI Chat]');
    await expect(left(page).getByText('Drag a tab here')).toBeVisible();
    expect(await left(page).locator('.tab-window').boundingBox()).toEqual(before);

    // The neighbour is selected when the selected tab leaves.
    await moveTab(page, 'AI Chat', body(left(page)));
    await expectTabs(page, '[AI Chat]', 'Comments Info Transcript [My Notes]');
    await expect(page.getByText('Drag a tab here')).toHaveCount(0);
  });

  test('the layout survives a reload and other settings are kept', async ({ page }) => {
    await setup(page, JSON.stringify({ language: 'es', notesOrder: 'oldest' }));
    await page.goto(WATCH);
    await moveTab(page, 'My Notes', body(right(page)));
    await tab(page, 'Comments').click();
    const layout = { left: { tabs: ['chat'], active: 'chat' }, right: { tabs: ['comments', 'info', 'transcript', 'notes'], active: 'comments' } };
    expect(await saved(page)).toEqual(layout);
    await page.reload();
    await expectTabs(page, '[AI Chat]', '[Comments] Info Transcript My Notes');
    await tab(page, 'My Notes').click();
    await expect(page.getByLabel('Notes order')).toHaveValue('oldest');
    // The same for Shorts.
    await page.goto(`/shorts/bbbbbbbbbbb`);
    await expectTabs(page, '[AI Chat]', 'Comments Info Transcript [My Notes]');
  });

  for (const [title, tabLayout] of [
    ['a repeated tab', { left: { tabs: ['chat', 'notes', 'chat'], active: 'chat' }, right: { tabs: ['comments'], active: 'comments' } }],
    ['a repeated tab instead of another', { left: { tabs: ['chat', 'chat'], active: 'chat' }, right: { tabs: ['comments', 'info', 'transcript'], active: 'comments' } }],
    ['three missing tabs', { left: { tabs: ['chat'], active: 'chat' }, right: { tabs: ['comments'], active: 'comments' } }],
    ['an unknown tab', { left: { tabs: ['chat', 'other'], active: 'chat' }, right: { tabs: ['comments'], active: 'comments' } }],
    ['a selected tab of the other window', { left: { tabs: ['chat', 'notes'], active: 'comments' }, right: { tabs: ['comments'], active: 'comments' } }],
    ['no windows', []], ['a null window', { left: null, right: null }], ['another type', 'x'], ['null', null]
  ] as const) {
    test(`a corrupt saved layout goes back to the initial one: ${title}`, async ({ page }) => {
      await setup(page, JSON.stringify({ language: 'es', tabLayout }));
      await page.goto(WATCH);
      await expectTabs(page, 'AI Chat [My Notes]', '[Comments] Info Transcript');
      await expect(left(page).locator('app-notes')).toBeVisible();
    });
  }

  for (const [title, tabLayout, leftTabs, rightTabs] of [
    ['the info tab, next to the comments', { left: { tabs: ['notes'], active: 'notes' }, right: { tabs: ['chat', 'comments', 'transcript'], active: 'transcript' } }, '[My Notes]', 'AI Chat Comments Info [Transcript]'],
    ['the info tab, last if the comments are in the other window', { left: { tabs: ['chat', 'comments', 'notes'], active: 'comments' }, right: { tabs: ['transcript'], active: 'transcript' } }, 'AI Chat [Comments] My Notes', '[Transcript] Info'],
    ['the info and transcript tabs', { left: { tabs: ['notes'], active: 'notes' }, right: { tabs: ['chat', 'comments'], active: 'chat' } }, '[My Notes]', '[AI Chat] Comments Info Transcript'],
    ['those tabs, with an empty window', { left: { tabs: ['comments', 'chat', 'notes'], active: 'chat' }, right: { tabs: [], active: null } }, 'Comments [AI Chat] My Notes', '[Info] Transcript']
  ] as const) {
    test(`a layout saved without some tabs is kept, and they are added: ${title}`, async ({ page }) => {
      await setup(page, JSON.stringify({ language: 'es', tabLayout }));
      await page.goto(WATCH);
      await expectTabs(page, leftTabs, rightTabs);
    });
  }

  test('the transcript tab has an icon and requests nothing when opened', async ({ page }) => {
    const requests = await setup(page);
    await page.goto(WATCH);
    await tab(page, 'Transcript').click();
    await expect(tab(page, 'Transcript').locator('svg')).toBeVisible();
    const panel = page.getByRole('tabpanel', { name: 'Transcript' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Load transcript' })).toBeVisible();
    await expect(page.locator('app-comments')).toBeHidden();
    expect(requests).toEqual([]);
  });

  test('moving the notes keeps the audio, the draft, the edit, the start point and the scroll', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    const notes = page.locator('app-notes');
    const list = notes.locator('[data-speech-text]');
    await page.getByLabel('New note').fill('borrador');
    await notes.locator('article').last().getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Edit note').fill('a medias');
    await list.evaluate(el => { el.scrollTop = 300; });
    await notes.getByText('nota número 20', { exact: true }).click();
    await expect(notes.getByTitle('Read from the beginning')).toBeVisible();
    const from = await notes.locator('app-speech-controls span').first().textContent();
    const highlighted = () => page.evaluate(() => [...(CSS as any).highlights.get('speech-start')].map(String));
    const word = await highlighted();
    expect(word[0]).not.toBe('');
    const scroll = await list.evaluate(el => el.scrollTop);
    expect(scroll).toBeGreaterThan(0);

    await moveTab(page, 'My Notes', body(right(page)));
    await expect(right(page).locator('app-notes')).toBeVisible();
    await expect(notes.locator('app-speech-controls span').first()).toHaveText(from!);
    expect(await highlighted()).toEqual(word);
    expect(await list.evaluate(el => el.scrollTop)).toBe(scroll);
    await expect(page.getByLabel('New note')).toHaveValue('borrador');
    await expect(page.getByLabel('Edit note')).toHaveValue('a medias');

    await notes.getByTitle('Play', { exact: true }).click();
    await expect(notes.getByTitle('Pause')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__spoken?.length)).toBeGreaterThan(0);
    const audio = () => page.evaluate(() => [(window as any).__cancels, (window as any).__spoken]);
    const playing = await audio();
    expect(playing[1].join(' ')).toContain('nota número 19');
    await moveTab(page, 'My Notes', body(left(page)));
    await expect(left(page).locator('app-notes').getByTitle('Pause')).toBeVisible();
    expect(await audio()).toEqual(playing);
    expect(await list.evaluate(el => el.scrollTop)).toBe(scroll);
  });

  test('moving or switching the chat keeps the question being written and the scroll', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    await tab(page, 'AI Chat').click();
    const question = page.getByPlaceholder('Ask a question about the video...');
    await question.fill('¿a medias?');
    const list = page.locator('app-chat-list [data-message]').first().locator('xpath=ancestor::*[contains(@class,"overflow-y-auto")][1]');
    await list.evaluate(el => { el.scrollTop = 200; });
    await tab(page, 'My Notes').click();
    await tab(page, 'AI Chat').click();
    expect(await list.evaluate(el => el.scrollTop)).toBe(200);
    await moveTab(page, 'AI Chat', body(right(page)));
    await expect(right(page).locator('app-assistant')).toBeVisible();
    await expect(question).toHaveValue('¿a medias?');
    expect(await list.evaluate(el => el.scrollTop)).toBe(200);
  });

  test('moving the comments keeps them loaded, and the scroll', async ({ page }) => {
    const requests = await setup(page);
    await page.goto(WATCH);
    const comments = page.locator('app-comments');
    await comments.getByRole('button', { name: 'Load comments' }).click();
    await expect(comments.getByText('comment 39')).toBeAttached();
    const list = comments.locator('.custom-scrollbar');
    await list.evaluate(el => { el.scrollTop = 500; });
    await moveTab(page, 'Comments', body(left(page)));
    await expect(left(page).locator('app-comments')).toBeVisible();
    await expect(comments.getByText('comment 39')).toBeAttached();
    expect(await list.evaluate(el => el.scrollTop)).toBe(500);
    expect(requests).toEqual(['/api/comments']);
  });

  test('keyboard: arrows, Home and End select the tabs of the window', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    await moveTab(page, 'Comments', body(left(page)));
    await tab(page, 'Comments').focus();
    for (const [key, name] of [['ArrowRight', 'AI Chat'], ['ArrowLeft', 'Comments'], ['ArrowLeft', 'My Notes'], ['Home', 'AI Chat'], ['End', 'Comments']]) {
      await page.keyboard.press(key);
      await expect(tab(page, name)).toBeFocused();
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
      await expect(left(page).locator('[role=tab][tabindex="0"]')).toHaveCount(1);
    }
    await expect(left(page).getByRole('tabpanel')).toHaveCount(1);
    await expect(page.getByRole('tabpanel', { name: 'Comments' })).toBeVisible();
  });

  test('the modal to delete a note covers the page, not just the window', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    await page.locator('app-notes article').first().getByRole('button', { name: 'Delete' }).click();
    const backdrop = page.locator('app-confirmation-modal .fixed');
    expect(await backdrop.boundingBox()).toEqual({ x: 0, y: 0, width: 1440, height: 1200 });
  });

  test('Shorts: tabs move between the left window and the one next to the player', async ({ page }) => {
    await setup(page);
    await page.goto(`/shorts/bbbbbbbbbbb`);
    const video = (await page.locator('app-video-player').boundingBox())!;
    const window = (await right(page).boundingBox())!;
    expect(window.x).toBeGreaterThanOrEqual(video.x + video.width);
    expect(Math.round(window.y)).toBe(Math.round(video.y));
    await moveTab(page, 'My Notes', body(right(page)));
    await expectTabs(page, '[AI Chat]', 'Comments Info Transcript [My Notes]');
    await moveTab(page, 'AI Chat', body(right(page)));
    await expectTabs(page, '', 'Comments Info Transcript My Notes [AI Chat]');
    // With all the tabs there, the first one is out of view until it is selected.
    await tab(page, 'Comments').click();
    await moveTab(page, 'Comments', body(left(page)));
    await expectTabs(page, '[Comments]', '[Info] Transcript My Notes AI Chat');
  });

  test('narrowing to mobile and back keeps the saved layout and what was being written', async ({ page }) => {
    await setup(page);
    await page.goto(WATCH);
    await moveTab(page, 'My Notes', body(right(page)));
    const layout = await saved(page);
    await page.getByLabel('New note').fill('borrador');
    const list = page.locator('app-notes [data-speech-text]');
    await list.evaluate(el => { el.scrollTop = 150; });

    await page.setViewportSize({ width: 800, height: 1000 });
    await expect(right(page)).toBeHidden();
    expect(await tabsOf(left(page))).toBe('[AI Chat] My Notes Comments Info Transcript');
    await tab(page, 'Comments').click();
    await expect(page.locator('app-comments')).toBeVisible();
    await tab(page, 'My Notes').click();
    await expect(page.getByLabel('New note')).toHaveValue('borrador');
    expect(await list.evaluate(el => el.scrollTop)).toBe(150);
    expect(await saved(page)).toEqual(layout);

    await page.setViewportSize({ width: 1440, height: 1200 });
    await expectTabs(page, '[AI Chat]', 'Comments Info Transcript [My Notes]');
    await expect(right(page).getByLabel('New note')).toHaveValue('borrador');
    expect(await list.evaluate(el => el.scrollTop)).toBe(150);
    expect(await saved(page)).toEqual(layout);
  });
});

/** Makes the windows so narrow that not even three tabs fit, once shrunk. */
const NARROW = '.tab-window { min-width: 0 !important; width: 230px !important; }';

async function narrow(page: Page) {
  await page.addInitScript(css => {
    if (window !== window.top) return;
    document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: css })));
  }, NARROW);
}

test.describe('Tabs that do not fit', () => {
  test.use({ viewport: { width: 1440, height: 1200 } });

  const allLeft = (active: string) => JSON.stringify({
    language: 'es', tabLayout: { left: { tabs: ['chat', 'notes', 'comments'], active }, right: { tabs: ['transcript', 'info'], active: 'transcript' } }
  });
  const list = (page: Page) => left(page).getByRole('tablist');
  const scrollLeft = (page: Page) => list(page).evaluate(el => el.scrollLeft);
  const arrow = (page: Page, side: 'left' | 'right') => left(page).locator(`[data-arrow=${side}]`);

  /** The whole tab is inside the visible part of the row, not under the arrows. */
  async function expectInView(page: Page, name: string) {
    await expect.poll(() => tab(page, name).evaluate(el => {
      const area = el.parentElement!.parentElement!;
      const box = el.getBoundingClientRect();
      const { left, right } = area.getBoundingClientRect();
      const covered = (side: string) => area.querySelector(`[data-arrow=${side}]`)?.getBoundingClientRect().width ?? 0;
      return box.left >= left + covered('left') - 1 && box.right <= right - covered('right') + 1;
    })).toBe(true);
  }

  test('they shrink first, with the icon and the first letters', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 1100 });
    await setup(page, allLeft('notes'));
    await page.goto(WATCH);
    await expectTabs(page, 'AI Chat [My Notes] Comments', '[Transcript] Info');
    await left(page).locator('.tab-window').evaluate(el => { el.style.width = '300px'; el.style.minWidth = '0'; });
    await expect.poll(() => tab(page, 'Comments').locator('span').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    for (const name of ['AI Chat', 'My Notes', 'Comments']) {
      await expect(tab(page, name)).toHaveAttribute('title', name);
      expect((await tab(page, name).locator('svg').boundingBox())!.width).toBe(16);
      expect((await tab(page, name).locator('span').boundingBox())!.width).toBeGreaterThan(40);
    }
    expect(await list(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await expect(page.locator('[data-arrow]')).toHaveCount(0);
  });

  test('then the row scrolls with the wheel and the arrows, shown only where something is hidden', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await setup(page, allLeft('chat'));
    await narrow(page);
    await page.goto(WATCH);
    await expect(arrow(page, 'right')).toBeVisible();
    await expect(arrow(page, 'left')).toHaveCount(0);
    await tab(page, 'My Notes').hover();
    await page.mouse.wheel(0, 20);
    await expect.poll(() => scrollLeft(page)).toBe(20);
    await expect(arrow(page, 'left')).toBeVisible();
    await expect(arrow(page, 'right')).toBeVisible();
    await page.mouse.wheel(0, 500);
    await expect(arrow(page, 'right')).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    // At the end, the wheel is for the page again.
    await page.mouse.wheel(0, 50);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    await arrow(page, 'left').click();
    await expect.poll(() => scrollLeft(page)).toBe(0);
    await expect(arrow(page, 'left')).toHaveCount(0);
    await arrow(page, 'right').click();
    await expect(arrow(page, 'right')).toHaveCount(0);
    // The arrows only scroll, and are not tabs.
    await expectTabs(page, '[AI Chat] My Notes Comments', '[Transcript] Info');
    await expect(list(page).locator('[data-arrow]')).toHaveCount(0);
  });

  test('the five tabs in a window of the minimum width: all can be reached', async ({ page }) => {
    await setup(page, JSON.stringify({
      language: 'es', tabLayout: { left: { tabs: ['chat', 'notes', 'comments', 'info', 'transcript'], active: 'chat' }, right: { tabs: [], active: null } }
    }));
    await page.goto(WATCH);
    await expectTabs(page, '[AI Chat] My Notes Comments Info Transcript', '');
    await left(page).locator('.tab-window').evaluate(el => { el.style.width = '320px'; });
    await expect(arrow(page, 'right')).toBeVisible();
    for (const name of ['Transcript', 'Info', 'Comments', 'My Notes', 'AI Chat']) {
      await tab(page, name).focus();
      await page.keyboard.press('Enter');
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
      await expectInView(page, name);
      expect((await tab(page, name).locator('svg').boundingBox())!.width).toBe(16);
    }
  });

  test('the selected tab is always in view: opening, keyboard, click, resize and drop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await setup(page, allLeft('comments'));
    await narrow(page);
    await page.goto(WATCH);
    await expectInView(page, 'Comments');
    await tab(page, 'Comments').focus();
    await page.keyboard.press('Home');
    await expectInView(page, 'AI Chat');
    await page.keyboard.press('ArrowRight');
    await expectInView(page, 'My Notes');
    await page.keyboard.press('End');
    await expectInView(page, 'Comments');
    await page.reload();
    await expectInView(page, 'Comments');

    await list(page).evaluate(el => { el.scrollLeft = 30; });
    const box = (await tab(page, 'My Notes').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 10);
    await expectInView(page, 'My Notes');

    await tab(page, 'Comments').click();
    const width = (px: number) => page.evaluate(w => document.querySelector<HTMLElement>('.tab-window')!.style.setProperty('width', `${w}px`, 'important'), px);
    await width(400);
    await expect(page.locator('[data-arrow]')).toHaveCount(0);
    await width(200);
    await expect(arrow(page, 'left')).toBeVisible();
    await expectInView(page, 'Comments');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('dragging next to the edge scrolls the row, and the tab goes where it is dropped', async ({ page }) => {
    await setup(page, allLeft('comments'));
    await narrow(page);
    await page.goto(WATCH);
    await expectInView(page, 'Comments');
    expect(await scrollLeft(page)).toBeGreaterThan(0);
    const box = (await list(page).boundingBox())!;
    await dragTo(page, tab(page, 'Comments'), { x: box.x + 4, y: box.y + 20 });
    await expect.poll(() => scrollLeft(page)).toBe(0);
    await page.mouse.move(box.x + 8, box.y + 21, { steps: 3 });
    await drop(page);
    await expectTabs(page, '[Comments] AI Chat My Notes', '[Transcript] Info');
    await expectInView(page, 'Comments');

    // To the other window and back to the end of the scrolled row.
    await moveTab(page, 'Comments', body(right(page)));
    await expectTabs(page, '[AI Chat] My Notes', 'Transcript Info [Comments]');
    await dragTo(page, tab(page, 'Comments'), { x: box.x + box.width / 2, y: box.y + 20 });
    await page.mouse.move(box.x + box.width - 4, box.y + 20, { steps: 10 });
    await expect.poll(() => list(page).evaluate(el => el.scrollWidth - el.clientWidth - el.scrollLeft)).toBeLessThan(1);
    await page.mouse.move(box.x + box.width - 8, box.y + 21, { steps: 3 });
    await drop(page);
    await expectTabs(page, 'AI Chat My Notes [Comments]', 'Transcript [Info]');
    await expectInView(page, 'Comments');
  });

  test('there is always a free part to move the window, and the arrows do not move it', async ({ page }) => {
    await setup(page, allLeft('chat'));
    await narrow(page);
    await page.goto(WATCH);
    const panel = left(page).locator('.tab-window');
    const before = (await panel.boundingBox())!;
    await dragTo(page, arrow(page, 'right'), { x: before.x + 400, y: before.y + 200 });
    await page.mouse.up();
    expect(await panel.boundingBox()).toEqual(before);

    const free = { x: before.x + before.width - 16, y: before.y + 20 };
    await page.mouse.move(free.x, free.y);
    await page.mouse.down();
    await page.mouse.move(free.x + 150, free.y + 60, { steps: 10 });
    await page.mouse.up();
    const after = (await panel.boundingBox())!;
    expect([after.x - before.x, after.y - before.y]).toEqual([150, 60]);
    await expectTabs(page, '[AI Chat] My Notes Comments', '[Transcript] Info');
  });

  for (const width of [375, 1100]) {
    test(`touch at ${width}px: swiping scrolls the row and holding drags the tab`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      await setup(page, allLeft('chat'));
      await narrow(page);
      await page.goto(WATCH);
      await expect(arrow(page, 'right')).toBeVisible();
      const cdp = await context.newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const move = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
        for (let i = 1; i <= 15; i++) {
          await touch('touchMove', from.x + (to.x - from.x) * i / 15, from.y + (to.y - from.y) * i / 15);
          await page.waitForTimeout(16);
        }
      };

      await list(page).evaluate(el => el.scrollIntoView({ block: 'center' }));
      const from = await center(tab(page, 'My Notes'));
      await touch('touchStart', from.x, from.y);
      await move(from, { x: from.x - 100, y: from.y });
      await touch('touchEnd');
      await expect.poll(() => scrollLeft(page)).toBeGreaterThan(50);
      await expect(arrow(page, 'left')).toBeVisible();
      if (width >= 1024) await expectTabs(page, '[AI Chat] My Notes Comments', '[Transcript] Info');
      else await expectTabs(page, '[AI Chat] My Notes Comments Info Transcript', '');

      if (width >= 1024) {
        const start = await center(tab(page, 'Comments'));
        await touch('touchStart', start.x, start.y);
        await page.waitForTimeout(400);
        const target = (await right(page).locator('.tab-window-body').boundingBox())!;
        await move(start, { x: target.x + 60, y: target.y + 40 });
        await expect(page.locator('.cdk-drag-preview')).toBeVisible();
        await touch('touchEnd');
        await expectTabs(page, '[AI Chat] My Notes', 'Transcript Info [Comments]');
      }
      await context.close();
    });
  }
});

for (const path of [WATCH, '/shorts/bbbbbbbbbbb']) {
  test(`mobile: one window with the five tabs, which can't be dragged, at ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const tabLayout = { left: { tabs: [], active: null }, right: { tabs: ['notes', 'comments', 'info', 'chat', 'transcript'], active: 'notes' } };
    await setup(page, JSON.stringify({ language: 'es', tabLayout }));
    await page.goto(path);
    await expect(right(page)).toBeHidden();
    await expect.poll(() => tabsOf(left(page))).toBe('[AI Chat] My Notes Comments Info Transcript');
    // The names shrink to their icon and first letters.
    await expect(page.locator('[role=tab] svg')).toHaveCount(5);
    expect(await page.locator('[role=tab] span').evaluateAll(els => els.every(el => el.clientWidth > 40 || el.scrollWidth <= el.clientWidth))).toBe(true);
    for (const [name, selector] of [['My Notes', 'app-notes'], ['Comments', 'app-comments'], ['Info', 'app-video-info'], ['Transcript', '#panel-transcript'], ['AI Chat', 'app-assistant']]) {
      await tab(page, name).click();
      await expect(left(page).locator(selector)).toBeVisible();
    }

    await left(page).scrollIntoViewIfNeeded();
    const before = await left(page).locator('.tab-window').boundingBox();
    const start = await center(tab(page, 'AI Chat'));
    await dragTo(page, tab(page, 'AI Chat'), { x: start.x + 200, y: start.y + 30 });
    await expect(page.locator('.cdk-drag-preview')).toHaveCount(0);
    await page.mouse.up();
    expect(await left(page).locator('.tab-window').boundingBox()).toEqual(before);
    expect(await tabsOf(left(page))).toBe('[AI Chat] My Notes Comments Info Transcript');
    expect(await saved(page)).toEqual(tabLayout);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
}
