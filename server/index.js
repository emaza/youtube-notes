// Servidor, un Worker de Cloudflare: entrega la app compilada y la API (chat con Gemini, comentarios,
// información, transcripción y búsqueda de YouTube). Las API keys solo viven aquí, nunca en el navegador.
import { hasValidSession, isLocal } from './access.js';
import { jsonError, withSecurityHeaders } from './responses.js';
import { chat } from './routes/chat.js';
import { comments, replies } from './routes/comments.js';
import { categories, search } from './routes/search.js';
import { transcript } from './routes/transcript.js';
import { videoInfo } from './routes/video-info.js';

const API = {
  'POST /api/chat': chat,
  'GET /api/comments': comments,
  'GET /api/comments/replies': replies,
  'GET /api/search': search,
  'GET /api/search/categories': categories,
  'GET /api/transcript': transcript,
  'GET /api/video-info': videoInfo,
  // En local no se instala el service worker: su caché serviría el código anterior.
  'GET /api/config': request => Response.json({ serviceWorker: !isLocal(request) }, { headers: { 'cache-control': 'no-cache' } })
};

export default {
  async fetch(request, env) {
    return withSecurityHeaders(await respond(request, env));
  }
};

async function respond(request, env) {
  if (!(await hasValidSession(request, env))) return jsonError(403, 'Access denied.');

  const { pathname, searchParams } = new URL(request.url);
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return serveApp(request, env, pathname);

  const handler = API[`${request.method} ${pathname}`];
  if (!handler) return jsonError(404, 'Not found');
  try {
    return await handler(request, env, Object.fromEntries(searchParams));
  } catch (error) {
    console.error('Error inesperado:', error?.message || error);
    return jsonError(500, 'Unexpected server error.');
  }
}

/** La app compilada; las rutas que no son un archivo (p. ej. /watch) reciben index.html (wrangler.jsonc). */
async function serveApp(request, env, pathname) {
  const asset = await env.ASSETS.fetch(request);
  const response = new Response(asset.body, asset);
  // Los bundles llevan hash en el nombre; el resto debe revalidarse. Un bundle que ya no existe recibe index.html.
  const isBundle = /-[A-Z0-9]{8}\.(js|css)$/.test(pathname) && !asset.headers.get('content-type')?.startsWith('text/html');
  response.headers.set('cache-control', isBundle ? 'private, max-age=31536000, immutable' : 'no-cache');
  return response;
}
