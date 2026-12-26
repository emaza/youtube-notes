// Transcripción del vídeo con la librería de Python youtube-transcript-api (server/transcript.py).
// No usa la YouTube Data API ni gasta su cuota.
import { Router } from 'express';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PYTHON_BIN, VIDEO_ID_RE, LANGUAGES } from '../config.js';
import { transcriptLimiter } from '../rate-limits.js';

const script = fileURLToPath(new URL('../transcript.py', import.meta.url));
const venvPython = ['../../.venv/bin/python', '../../.venv/Scripts/python.exe']
  .map(p => fileURLToPath(new URL(p, import.meta.url)));

const NOT_INSTALLED = 'Transcripts are not configured on the server (run "npm run setup:python").';
const ERRORS = {
  not_installed: [503, NOT_INSTALLED],
  blocked: [503, 'YouTube is blocking transcript requests from this server. Try again later.'],
  age_restricted: [403, 'This video is age-restricted, so its transcript is not available.'],
  unavailable: [404, 'This video is not available.']
};

export const transcriptRouter = Router();

transcriptRouter.get('/transcript', transcriptLimiter, async (req, res) => {
  const { videoId, language } = req.query;
  if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return res.status(400).json({ error: 'Invalid videoId.' });
  if (typeof language !== 'string' || !Object.hasOwn(LANGUAGES, language)) return res.status(400).json({ error: 'Invalid language.' });

  try {
    const result = await runScript(videoId, language);
    if (!result.error) return res.json(result);
    if (result.error === 'no_transcript') return res.json({ language: '', languageCode: '', segments: [] });
    const [status, error] = ERRORS[result.error] ?? [502, 'Could not get the transcript from YouTube.'];
    res.status(status).json({ error });
  } catch (error) {
    console.error('Error obteniendo la transcripción:', error.message);
    if (error.code === 'ENOENT') return res.status(503).json({ error: NOT_INSTALLED });
    res.status(502).json({ error: 'Could not get the transcript from YouTube.' });
  }
});

function runScript(videoId, language) {
  const python = PYTHON_BIN || venvPython.find(existsSync) || 'python3';
  // El script no necesita las claves de la app.
  const { GEMINI_API_KEY, YOUTUBE_API_KEY, APP_PASSWORD, ...env } = process.env;
  return new Promise((resolve, reject) => {
    execFile(python, [script, videoId, language], { env, timeout: 30_000, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) return reject(error);
      try {
        const result = JSON.parse(stdout);
        if (result.error && result.error !== 'no_transcript') console.error('Error obteniendo la transcripción:', stderr.trim());
        resolve(result);
      } catch (e) {
        reject(e);
      }
    });
  });
}
