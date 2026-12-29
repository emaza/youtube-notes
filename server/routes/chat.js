// Chat con Gemini sobre un vídeo. La API key solo vive en el servidor.
import { GoogleGenAI } from '@google/genai';
import { jsonError } from '../responses.js';
import { LANGUAGES, VIDEO_ID_RE } from '../validation.js';

const MAX_MESSAGE_CHARS = 4000;
const MAX_HISTORY_MESSAGES = 50;
const MAX_HISTORY_CHARS = 100_000;

export async function chat(request, env) {
  const input = validateChatRequest(await request.json().catch(() => null));
  if (typeof input === 'string') return jsonError(400, input);

  const { videoId, videoTitle, language, history, message } = input;
  const abort = new AbortController();

  try {
    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
    const stream = await ai.models.generateContentStream({
      model: env.GEMINI_MODEL,
      contents: [
        ...history.map(m => ({ role: m.role, parts: [{ text: m.text }] })),
        { role: 'user', parts: [{ text: message }] }
      ],
      config: {
        tools: [{ googleSearch: {} }],
        systemInstruction: buildSystemInstruction(videoId, videoTitle, LANGUAGES[language]),
        abortSignal: abort.signal
      }
    });
    return new Response(toNdjson(stream, abort), {
      headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-cache' }
    });
  } catch (error) {
    // No se reenvía el error original al cliente: podría incluir detalles internos.
    console.error('Error llamando a Gemini:', error?.message || error);
    return error?.status === 429
      ? jsonError(429, 'The AI quota is temporarily used up. Try again later.')
      : jsonError(502, 'Could not connect to the AI. Please try again.');
  }
}

/** Una línea JSON por evento: "text", y al final "done" o "error". Si el navegador se va, se corta la petición a Gemini. */
function toNdjson(stream, abort) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      const send = event => controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
      const sources = [];
      const seen = new Set();
      try {
        for await (const chunk of stream) {
          if (abort.signal.aborted) return;
          const text = chunk.text;
          if (text) send({ type: 'text', text });

          for (const g of chunk.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []) {
            const uri = g.web?.uri;
            if (uri && /^https?:\/\//i.test(uri) && !seen.has(uri)) {
              seen.add(uri);
              sources.push({ title: g.web.title || uri, uri });
            }
          }
        }
        send({ type: 'done', sources });
      } catch (error) {
        if (abort.signal.aborted) return;
        console.error('Error durante el streaming de Gemini:', error?.message || error);
        send({ type: 'error', error: 'The AI response was interrupted. Please try again.' });
      }
      controller.close();
    },
    cancel() {
      abort.abort();
    }
  });
}

function validateChatRequest(body) {
  if (!body || typeof body !== 'object') return 'Invalid request body.';

  const { videoId, videoTitle = '', language = 'es', history = [], message } = body;

  if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return 'Invalid videoId.';
  if (typeof videoTitle !== 'string' || videoTitle.length > 300) return 'Invalid title.';
  if (typeof language !== 'string' || !Object.hasOwn(LANGUAGES, language)) return 'Idioma no soportado.';
  if (typeof message !== 'string' || !message.trim() || message.length > MAX_MESSAGE_CHARS) {
    return `El mensaje debe tener entre 1 y ${MAX_MESSAGE_CHARS} caracteres.`;
  }
  if (!Array.isArray(history)) return 'Invalid history.';

  // Se recorta el historial a los mensajes más recientes para acotar el coste.
  const recent = history.slice(-MAX_HISTORY_MESSAGES);
  let totalChars = 0;
  for (const m of recent) {
    if (!m || (m.role !== 'user' && m.role !== 'model') || typeof m.text !== 'string') {
      return 'Invalid history.';
    }
    totalChars += m.text.length;
  }
  if (totalChars > MAX_HISTORY_CHARS) return 'The conversation history is too long.';

  return {
    videoId,
    videoTitle: videoTitle.trim(),
    language,
    history: recent.map(m => ({ role: m.role, text: m.text })),
    message: message.trim()
  };
}

function buildSystemInstruction(videoId, videoTitle, targetLanguage) {
  const titleContext = videoTitle ? `Video Title: "${videoTitle}"` : 'Video title unknown, try to deduce it.';
  const searchHint = videoTitle ? `"${videoTitle} summary", "${videoTitle} transcript", or` : '';

  return `You are an expert assistant tasked with analyzing YouTube videos.

VIDEO CONTEXT:
URL: https://www.youtube.com/watch?v=${videoId}
ID: ${videoId}
${titleContext}

CRITICAL INSTRUCTIONS:
1. You cannot "watch" the video directly. You MUST use the 'googleSearch' tool to find information about it.
2. Do NOT search for the URL alone. Search for ${searchHint} the video ID "${videoId}".
3. Synthesize the information found to answer the user.
4. Be clear, structured, and helpful.
5. OUTPUT LANGUAGE RULE: You MUST answer strictly in ${targetLanguage}, regardless of the language of the source material.`;
}
