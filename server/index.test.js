import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import worker from './index.js';
import { chooseTrack, parseSegments } from './routes/transcript.js';

const TEAM = 'https://team.cloudflareaccess.com';
const HOST = 'https://youtube-notes.example.workers.dev';
const env = {
  ACCESS_TEAM_URL: TEAM,
  ACCESS_AUD: 'app',
  YOUTUBE_API_KEY: 'key',
  ASSETS: { fetch: async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }) }
};

const realFetch = globalThis.fetch;
let replies;
beforeEach(() => {
  replies = {};
  globalThis.fetch = async input => {
    const { origin, pathname } = new URL(input.url ?? input);
    const reply = replies[origin + pathname];
    if (!reply) throw new Error(`Petición inesperada: ${origin}${pathname}`);
    return reply();
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const get = (url, headers = {}, e = env) => worker.fetch(new Request(url, { headers }), e);
const track = (languageCode, kind) => ({ languageCode, kind, baseUrl: 'https://www.youtube.com/api/timedtext?fmt=srv3', name: { runs: [{ text: languageCode }] } });

test('solo se entra con una sesión de Access de esta aplicación', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' };
  replies[`${TEAM}/cdn-cgi/access/certs`] = () => Response.json({ keys: [jwk] });
  const sign = (audience, key = privateKey) => new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setIssuer(TEAM).setAudience(audience).setExpirationTime('1h').sign(key);
  const status = async (token, e) => (await get(HOST, token ? { 'cf-access-jwt-assertion': token } : {}, e)).status;

  assert.equal(await status(await sign('app')), 200);
  assert.equal(await status(), 403);
  assert.equal(await status('nada'), 403);
  assert.equal(await status(await sign('otra')), 403);
  assert.equal(await status(await sign('app', (await generateKeyPair('RS256')).privateKey)), 403);
  assert.equal(await status(await sign('app'), { ...env, ACCESS_AUD: '' }), 403);
  assert.equal((await get(`${HOST}/api/config`)).status, 403);
});

test('las rutas de la app llevan la CSP y las de la API que no existen dan 404', async () => {
  const page = await get('http://localhost/watch?v=x');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.equal((await get('http://localhost/api/nada')).status, 404);
});

test('transcripción: la del idioma preferido, si no la del hablado, y las escritas a mano primero', () => {
  const tracks = [track('en', 'asr'), track('fr'), track('en-GB'), track('es-419')];
  assert.equal(chooseTrack(tracks, 'es').languageCode, 'es-419');
  assert.equal(chooseTrack(tracks, 'de').languageCode, 'en-GB');
  assert.equal(chooseTrack([track('fr'), track('it')], 'de').languageCode, 'fr');
  assert.equal(chooseTrack([], 'de'), undefined);
});

test('transcripción: descifra las entidades y quita las etiquetas y las líneas vacías', () => {
  const xml = '<transcript><text start="1.9" dur="2">We&amp;#39;re\n &lt;i&gt;here&lt;/i&gt;</text><text start="3" dur="1"> </text></transcript>';
  assert.deepEqual(parseSegments(xml), [{ start: 1.9, text: "We're here" }]);
});

test('transcripción: distingue el bloqueo de YouTube, el vídeo que no existe y el que no tiene', async () => {
  const player = 'https://www.youtube.com/youtubei/v1/player';
  const ask = () => get('http://localhost/api/transcript?videoId=aaaaaaaaaaa&language=es');
  const playability = (status, reason) => () => Response.json({ playabilityStatus: { status, reason } });

  replies[player] = playability('LOGIN_REQUIRED', "Sign in to confirm you're not a bot");
  assert.equal((await ask()).status, 503);
  replies[player] = () => new Response('', { status: 429 });
  assert.equal((await ask()).status, 503);
  replies[player] = playability('LOGIN_REQUIRED', 'This video may be inappropriate for some users.');
  assert.equal((await ask()).status, 403);
  replies[player] = playability('ERROR', 'This video is unavailable');
  assert.equal((await ask()).status, 404);
  replies[player] = playability('OK');
  assert.deepEqual(await (await ask()).json(), { language: '', languageCode: '', segments: [] });
});

test('información: descripción, fecha y visitas, y 404 si el vídeo no existe', async () => {
  const videos = 'https://www.googleapis.com/youtube/v3/videos';
  const ask = (videoId = 'aaaaaaaaaaa', e = env) => get(`http://localhost/api/video-info?videoId=${videoId}`, {}, e);
  const video = statistics => () => Response.json({
    items: [{ snippet: { title: 'x', description: 'Hola\nhttps://example.com', publishedAt: '2024-01-02T03:04:05Z' }, statistics }]
  });

  replies[videos] = video({ viewCount: '1234', likeCount: '5' });
  const response = await ask();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { description: 'Hola\nhttps://example.com', publishedAt: '2024-01-02T03:04:05Z', viewCount: 1234 });
  replies[videos] = video({});
  assert.equal((await (await ask()).json()).viewCount, null);
  replies[videos] = () => Response.json({ items: [] });
  assert.equal((await ask()).status, 404);
  replies[videos] = () => Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 });
  assert.equal((await ask()).status, 429);
  assert.equal((await ask('corto')).status, 400);
  assert.equal((await ask(undefined, { ...env, YOUTUBE_API_KEY: '' })).status, 503);
});

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/modelo:streamGenerateContent';
const ask = () => worker.fetch(new Request('http://localhost/api/chat', {
  method: 'POST',
  body: JSON.stringify({ videoId: 'aaaaaaaaaaa', language: 'es', message: 'hola' })
}), { ...env, GEMINI_API_KEY: 'key', GEMINI_MODEL: 'modelo' });
const geminiEvent = (text, web) => new TextEncoder().encode(`data: ${JSON.stringify({
  candidates: [{ content: { role: 'model', parts: [{ text }] }, groundingMetadata: { groundingChunks: web ? [{ web }] : [] } }]
})}\r\n\r\n`);

test('chat: envía el texto según llega y al final las fuentes', async () => {
  let gemini;
  replies[GEMINI] = () => new Response(new ReadableStream({ start: c => { gemini = c; } }), { headers: { 'content-type': 'text/event-stream' } });
  const pending = ask();
  while (!gemini) await new Promise(resolve => setTimeout(resolve, 1));
  gemini.enqueue(geminiEvent('Ho'));
  const reader = (await pending).body.pipeThrough(new TextDecoderStream()).getReader();
  // Llega antes de que Gemini termine.
  assert.deepEqual(JSON.parse((await reader.read()).value), { type: 'text', text: 'Ho' });
  gemini.enqueue(geminiEvent('la', { uri: 'https://example.com', title: 'Ejemplo' }));
  gemini.close();
  let rest = '';
  for (let part; !(part = await reader.read()).done;) rest += part.value;
  assert.deepEqual(rest.trim().split('\n').map(line => JSON.parse(line)), [
    { type: 'text', text: 'la' },
    { type: 'done', sources: [{ title: 'Ejemplo', uri: 'https://example.com' }] }
  ]);
});

test('chat: avisa si la cuota se ha agotado, sin enseñar el error original', async () => {
  replies[GEMINI] = () => Response.json({ error: { code: 429, message: 'detalle interno' } }, { status: 429 });
  const response = await ask();
  assert.equal(response.status, 429);
  assert.doesNotMatch(await response.text(), /detalle interno/);
});
