// Descripción, fecha y visitas de un vídeo vía la Data API v3. Cada petición cuesta 1 unidad de cuota.
import { jsonError } from '../responses.js';
import { VIDEO_ID_RE } from '../validation.js';
import { youtubeGet, youtubeError } from '../youtube-api.js';

export async function videoInfo(_request, env, { videoId }) {
  if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return jsonError(400, 'Invalid videoId.');
  if (!env.YOUTUBE_API_KEY) {
    return jsonError(503, 'The video information is not configured on the server (YOUTUBE_API_KEY is missing).');
  }

  try {
    const { items } = await youtubeGet(env, 'videos', { part: 'snippet,statistics', id: videoId });
    // Un vídeo privado o borrado no da error: la lista llega vacía.
    if (!items?.length) return jsonError(404, 'Video not found.');
    const { snippet, statistics } = items[0];
    return Response.json({
      description: snippet?.description || '',
      publishedAt: snippet?.publishedAt || '',
      // YouTube no lo envía si el creador ha ocultado las visitas.
      viewCount: statistics?.viewCount === undefined ? null : Number(statistics.viewCount)
    }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return youtubeError(error, 'Could not get the video information from YouTube.', 'Video not found.');
  }
}
