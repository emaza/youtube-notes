import type { TranscriptSegment } from '../services/youtube-transcript.service';

const TIME = String.raw`(?:(\d+):(?=\d+:))?(\d+):([0-5]?\d)(?:[.,](\d{1,3}))?`;
// `[01:23.45] text`. Also without brackets, and with hours, as they are easy to write by hand.
const TAG_RE = new RegExp(String.raw`^\[${TIME}\]\s*`);
const BARE_TIME_RE = new RegExp(String.raw`^${TIME}(?:\s+|$)`);
// Looks like a time, so if it isn't one it is a mistake and not part of the text.
const TIME_LIKE_RE = /^(?:\[\d+(?::\d*)+[^\]\s]*\]?|\d+(?::\d+)+(?:[.,]\d*)?(?=\s|$))/;
/** Title, artist, etc.: not used. */
const INFO_RE = /^\[(?:ti|ar|al|au|lr|by|re|tool|ve|length|offset|#)\s*:.*\]$/i;

/** The transcript as an LRC file: a line each, with its time first. LRC has no hours, only minutes. */
export function transcriptToLrc(segments: TranscriptSegment[]): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return segments.map(({ start, text }) => {
    const hundredths = Math.round(start * 100);
    const seconds = Math.floor(hundredths / 100);
    return `[${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}.${pad(hundredths % 100)}] ${text.replace(/\s+/g, ' ').trim()}`;
  }).join('\n');
}

/**
 * Reads an LRC, maybe written by hand: a line without time continues the previous one, those without
 * text are left out, and they are sorted by time. Throws if it can't be understood.
 */
export function lrcToTranscript(lrc: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  /** The ones of the last line with time: several if it is repeated, as in `[00:01.00][00:09.00] text`. */
  let last: TranscriptSegment[] = [];
  lrc.split('\n').forEach((raw, i) => {
    let text = raw.replace(/\s+/g, ' ').trim();
    if (!text || INFO_RE.test(text)) return;

    const starts: number[] = [];
    for (let match; (match = TAG_RE.exec(text) ?? (starts.length ? null : BARE_TIME_RE.exec(text))); ) {
      const start = toSeconds(match);
      if (start === null) break;
      starts.push(start);
      text = text.slice(match[0].length);
      if (!match[0].startsWith('[')) break;
    }
    if (starts.length) {
      last = starts.map(start => ({ start, text }));
      segments.push(...last);
      return;
    }
    const wrong = TIME_LIKE_RE.exec(text);
    if (wrong) throw new Error(`Line ${i + 1}: "${wrong[0]}" is not a valid time. Write it like [01:23.45].`);
    if (!last.length) throw new Error(`Line ${i + 1} has no time. Start it with one, like [01:23.45].`);
    for (const segment of last) segment.text = `${segment.text} ${text}`.trim();
  });
  const withText = segments.filter(s => s.text);
  if (!withText.length) throw new Error('There is no text to save.');
  return withText.sort((a, b) => a.start - b.start);
}

function toSeconds([, hours, minutes, seconds, decimals = '']: RegExpExecArray): number | null {
  if (hours && Number(minutes) > 59) return null;
  return ((Number(hours ?? 0) * 60 + Number(minutes)) * 60_000 + Number(seconds) * 1000 + Number(decimals.padEnd(3, '0'))) / 1000;
}
