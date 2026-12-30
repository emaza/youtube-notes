import { test, expect, Page, Route } from '@playwright/test';

/** Info tab: what YouTube shows under the video, requested with a button and never saved. The backend is mocked. */

const A = 'aaaaaaaaaaa';
const B = 'bbbbbbbbbbb';

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const infoOf = (description: string) => ({ description, publishedAt: '2024-03-05T12:00:00Z', viewCount: 1234567 });

/** `answer` replies to /api/video-info; the ids requested are returned. */
async function open(page: Page, answer: (route: Route, id: string) => unknown) {
  const requests: string[] = [];
  await page.route(u => !['localhost', '127.0.0.1'].includes(u.hostname), route =>
    new URL(route.request().url()).hostname === 'noembed.com'
      ? json(route, { title: 'Fake video', author_name: 'x', author_url: 'https://example.com' })
      : route.abort());
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/config') return json(route, { serviceWorker: false });
    if (url.pathname !== '/api/video-info') return json(route, { error: 'not mocked' }, 404);
    const id = url.searchParams.get('videoId')!;
    requests.push(id);
    return answer(route, id);
  });
  await page.goto(`/watch?v=${A}`);
  await page.getByRole('tab', { name: 'Info' }).click();
  return requests;
}

const panel = (page: Page) => page.locator('app-video-info');
const loadButton = (page: Page) => panel(page).getByRole('button', { name: 'Load video info' });
const description = (page: Page) => panel(page).locator('[data-description]');

test.describe('Video info', () => {
  test.use({ viewport: { width: 1440, height: 1200 } });

  test('is requested only with the button, and nothing is saved', async ({ page }) => {
    const text = 'Primera línea\n\n  Sangrada <b>sin HTML</b> &amp;\nFin SECRETO';
    const requests = await open(page, route => json(route, infoOf(text)));
    await expect(loadButton(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect(requests).toEqual([]);

    await loadButton(page).click();
    // Exactly as it was written.
    await expect.poll(() => description(page).evaluate(el => el.textContent)).toBe(text);
    await expect(panel(page).getByText('1,234,567 views')).toBeVisible();
    await expect(panel(page).getByText('Mar 5, 2024')).toBeVisible();
    await expect(loadButton(page)).toHaveCount(0);

    // Switching tabs keeps it; a reload doesn't.
    await page.getByRole('tab', { name: 'Comments' }).click();
    await page.getByRole('tab', { name: 'Info' }).click();
    await expect(description(page)).toBeVisible();
    expect(requests).toEqual([A]);
    const stored = await page.evaluate(async () => {
      const databases = await Promise.all((await indexedDB.databases()).map(({ name }) => new Promise<unknown[]>((resolve, reject) => {
        const request = indexedDB.open(name!);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const stores = [...db.objectStoreNames];
          if (!stores.length) return resolve([]);
          const tx = db.transaction(stores);
          const all = stores.map(s => tx.objectStore(s).getAll());
          tx.oncomplete = () => { db.close(); resolve(all.map(r => r.result)); };
        };
      })));
      return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, databases, await caches.keys()]);
    });
    expect(stored).not.toContain('SECRETO');
    await page.reload();
    await expect(loadButton(page)).toBeVisible();
    expect(requests).toEqual([A]);
  });

  test('the links open in another tab, without the punctuation around them', async ({ page }) => {
    await open(page, route => json(route, infoOf([
      'Web: https://example.com/a?b=1&c=2.',
      '(ver https://es.wikipedia.org/wiki/Sol_(estrella)), www.example.org!',
      'HTTP://EXAMPLE.net/X'
    ].join('\n'))));
    await loadButton(page).click();
    const links = description(page).getByRole('link');
    await expect(links).toHaveText([
      'https://example.com/a?b=1&c=2', 'https://es.wikipedia.org/wiki/Sol_(estrella)', 'www.example.org', 'HTTP://EXAMPLE.net/X'
    ]);
    expect(await links.evaluateAll(all => all.map(a => (a as HTMLAnchorElement).href))).toEqual([
      'https://example.com/a?b=1&c=2', 'https://es.wikipedia.org/wiki/Sol_(estrella)', 'https://www.example.org/', 'http://example.net/X'
    ]);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener noreferrer/);
    }
  });

  test('what is not a safe web address is only text', async ({ page }) => {
    const text = [
      'javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', '<img src=x onerror="window.hacked=1">',
      'https://youtube.com@example.com/', 'https://', 'ftp://example.com', 'me@www.example.com'
    ].join('\n');
    await open(page, route => json(route, infoOf(text)));
    await loadButton(page).click();
    await expect.poll(() => description(page).evaluate(el => el.textContent)).toBe(text);
    await expect(description(page).locator('a, img, script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).hacked)).toBeUndefined();
  });

  test('a link ends before a character that reverses the text', async ({ page }) => {
    await open(page, route => json(route, infoOf('https://example.com/\u202Emoc.elgoog')));
    await loadButton(page).click();
    await expect(description(page).getByRole('link')).toHaveText('https://example.com/');
  });

  test('the times move the video, and other numbers do not', async ({ page }) => {
    await open(page, route => json(route, infoOf('0:00 Inicio\n12:34 Medio\n1:02:03 Final\nRatio 16:9, 12:345, 2024-01-01T10:20, 1:75')));
    await loadButton(page).click();
    const times = description(page).getByRole('button');
    await expect(times).toHaveText(['0:00', '12:34', '1:02:03']);
    await page.evaluate(() => {
      const component = (window as any).ng.getComponent(document.querySelector('app-video-info'));
      (window as any).seeks = [];
      component.seek.subscribe((s: number) => (window as any).seeks.push(s));
    });
    for (const time of await times.all()) await time.click();
    expect(await page.evaluate(() => (window as any).seeks)).toEqual([0, 754, 3723]);
  });

  test('a video without description or views', async ({ page }) => {
    await open(page, route => json(route, { ...infoOf(''), viewCount: null }));
    await loadButton(page).click();
    await expect(panel(page).getByText('This video has no description.')).toBeVisible();
    await expect(panel(page).getByText(/view/)).toHaveCount(0);
  });

  test('an error can be tried again', async ({ page }) => {
    let fail = true;
    await open(page, route => fail ? json(route, { error: 'Video not found.' }, 404) : json(route, infoOf('Ahora sí')));
    await loadButton(page).click();
    await expect(panel(page).getByRole('alert')).toHaveText('Video not found.');
    fail = false;
    await panel(page).getByRole('button', { name: 'Try again' }).click();
    await expect(description(page)).toHaveText('Ahora sí');
  });

  test('another video goes back to the button, and a late answer of the previous one is ignored', async ({ page }) => {
    let answerA = () => {};
    const requests = await open(page, (route, id) => {
      if (id === B) return json(route, infoOf('De B'));
      answerA = () => void json(route, infoOf('De A'));
    });
    await loadButton(page).click();
    await expect(panel(page).getByRole('status')).toBeVisible();
    await page.getByPlaceholder('Paste a YouTube link or search videos...').fill(`https://www.youtube.com/watch?v=${B}`);
    await expect(page).toHaveURL(new RegExp(B));
    await expect(loadButton(page)).toBeVisible();
    const answered = page.waitForResponse(r => r.url().includes(A));
    answerA();
    await answered;
    await page.waitForTimeout(200);
    await expect(loadButton(page)).toBeVisible();
    await loadButton(page).click();
    await expect(description(page)).toHaveText('De B');
    expect(requests).toEqual([A, B]);
  });
});
