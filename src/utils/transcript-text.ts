import type { TranscriptSegment } from '../services/youtube-transcript.service';
import { formatTime } from './notes';

// `1:23.456 text`, with optional hours and decimals.
const LINE_RE = /^(?:(\d+):(?=\d+:))?(\d+):([0-5]?\d)(?:[.,](\d{1,3}))?(?:\s+(.*))?$/;
// Looks like a time, so if it isn't one it is a mistake and not part of the text.
const TIME_LIKE_RE = /^\d+(?::\d+)+(?:[.,]\d*)?(?=\s|$)/;

/** The transcript as text to edit or copy: a line each, with its time first. */
export function transcriptToText(segments: TranscriptSegment[]): string {
  return segments.map(({ start, text }) => {
    const ms = Math.round(start * 1000);
    return `${formatTime(Math.floor(ms / 1000))}.${String(ms % 1000).padStart(3, '0')} ${text.replace(/\s+/g, ' ').trim()}`;
  }).join('\n');
}

/**
 * Reads what `transcriptToText` writes, maybe changed: a line without time continues the previous
 * one, those without text are left out, and they are sorted by time. Throws if it can't be understood.
 */
export function textToTranscript(text: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) return;
    const match = LINE_RE.exec(line);
    if (match && !(match[1] && Number(match[2]) > 59)) {
      const [, hours = '0', minutes, seconds, decimals = '', words = ''] = match;
      const ms = (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000 + Number(decimals.padEnd(3, '0'));
      segments.push({ start: ms / 1000, text: words });
      return;
    }
    const wrong = TIME_LIKE_RE.exec(line);
    if (wrong) throw new Error(`Line ${i + 1}: "${wrong[0]}" is not a valid time. Write it like 1:23.456.`);
    const previous = segments[segments.length - 1];
    if (!previous) throw new Error(`Line ${i + 1} has no time. Start it with one, like 1:23.456.`);
    previous.text = `${previous.text} ${line}`.trim();
  });
  const withText = segments.filter(s => s.text);
  if (!withText.length) throw new Error('There is no text to save.');
  return withText.sort((a, b) => a.start - b.start);
}
