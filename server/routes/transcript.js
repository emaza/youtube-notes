// Transcripción del vídeo. YouTube no la da en su API oficial: se pide como lo hace su app de Android, igual que la
// librería de Python youtube-transcript-api. No gasta cuota, pero puede dejar de funcionar si YouTube cambia.
import { decodeEntities } from '../entities.js';
import { jsonError } from '../responses.js';
import { LANGUAGES, VIDEO_ID_RE } from '../validation.js';

const PLAYER_URL = 'https://www.youtube.com/youtubei/v1/player';
const CLIENT = { clientName: 'ANDROID', clientVersion: '20.10.38' };

const ERRORS = {
  blocked: [503, 'YouTube is blocking transcript requests from this server. Try again later.'],
  age_restricted: [403, 'This video is age-restricted, so its transcript is not available.'],
  unavailable: [404, 'This video is not available.']
};

class TranscriptError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}

export async function transcript(_request, _env, { videoId, language }) {
  if (!VIDEO_ID_RE.test(videoId ?? '')) return jsonError(400, 'Invalid videoId.');
  if (!Object.hasOwn(LANGUAGES, language ?? '')) return jsonError(400, 'Invalid language.');

  try {
    const track = chooseTrack(await fetchTracks(videoId), language);
    if (!track) return Response.json({ language: '', languageCode: '', segments: [] });
    return Response.json({
      language: trackName(track),
      languageCode: track.languageCode,
      segments: await fetchSegments(track)
    });
  } catch (error) {
    console.error('Error obteniendo la transcripción:', error?.message || error);
    const [status, message] = ERRORS[error?.code] ?? [502, 'Could not get the transcript from YouTube.'];
    return jsonError(status, message);
  }
}

async function fetchTracks(videoId) {
  const response = await youtubeFetch(PLAYER_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ context: { client: CLIENT }, videoId })
  });
  const { playabilityStatus: { status, reason = '' } = {}, captions } = await response.json();
  if (status && status !== 'OK') {
    if (status === 'LOGIN_REQUIRED' && /not a bot/i.test(reason)) throw new TranscriptError('blocked', reason);
    if (status === 'LOGIN_REQUIRED' && /inappropriate|age/i.test(reason)) throw new TranscriptError('age_restricted', reason);
    throw new TranscriptError('unavailable', `${status} ${reason}`);
  }
  return captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
}

/** La del idioma preferido; si no, la del idioma hablado (el que YouTube genera); si no, cualquiera. */
export function chooseTrack(tracks, preferred) {
  const languageOf = track => track.languageCode.split('-')[0];
  const isGenerated = track => track.kind === 'asr';
  // Las escritas a mano van antes que las generadas.
  const sorted = [...tracks].sort((a, b) => Number(isGenerated(a)) - Number(isGenerated(b)));
  const spoken = sorted.find(isGenerated);
  return sorted.find(track => languageOf(track) === preferred)
    ?? sorted.find(track => spoken && languageOf(track) === languageOf(spoken))
    ?? sorted[0];
}

function trackName({ name, languageCode }) {
  return name?.runs?.map(run => run.text).join('') || name?.simpleText || languageCode;
}

async function fetchSegments(track) {
  const url = new URL(track.baseUrl);
  url.searchParams.delete('fmt');
  const xml = await (await youtubeFetch(url)).text();
  // Con las IP que bloquea, YouTube a veces responde bien pero sin contenido.
  if (!xml.trim()) throw new TranscriptError('blocked', 'respuesta vacía');
  return parseSegments(xml);
}

export function parseSegments(xml) {
  return [...xml.matchAll(/<text start="([\d.]+)"[^>]*>([^<]*)<\/text>/g)]
    .map(([, start, text]) => ({
      start: Math.floor(Number(start)),
      // El texto es HTML dentro de XML: lleva las entidades dos veces.
      text: decodeEntities(decodeEntities(text).replace(/<[^>]*>/g, '')).split(/\s+/).filter(Boolean).join(' ')
    }))
    .filter(segment => segment.text);
}

async function youtubeFetch(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (response.status === 429) throw new TranscriptError('blocked', 'HTTP 429');
  if (!response.ok) throw new TranscriptError('failed', `HTTP ${response.status}`);
  return response;
}
