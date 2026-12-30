import { MAX_CHUNK_CHARS, splitIntoChunks } from '../services/speech.service';
import type { TranscriptSegment } from '../services/youtube-transcript.service';

// Pace of a normal voice, to guess how long a text takes until the real voice is measured.
export const TYPICAL_CHARS_PER_SECOND = 14;

// A phrase ends at a full stop if it already has this length, so most of them sound natural.
const MIN_PHRASE_CHARS = 40;
// Longer phrases drift from the video, as they can only be adjusted when they start.
const MAX_PHRASE_SECONDS = 12;
// Silence in the video, after what a line takes to be said, that splits a phrase.
const SILENCE_SECONDS = 2;

/** Piece of the transcript with the second of the video where it is said. */
export interface ReadingLine {
  start: number;
  text: string;
  /** Position of its segment in the transcript. */
  index: number;
}

/** Lines read in one go. */
export interface Phrase {
  lines: ReadingLine[];
  text: string;
  start: number;
  /** Second when the next line starts; infinite for the last one. */
  end: number;
}

/** Part of a segment to read, `offset` characters after its start. */
export interface ReadingBlock {
  index: number;
  offset: number;
  text: string;
}

/** Lines to read, all of them or only `blocks`. Too long ones are cut, with their times estimated. */
export function readingLines(segments: TranscriptSegment[], blocks: ReadingBlock[] | null): ReadingLine[] {
  const parts = blocks ?? segments.map(({ text }, index) => ({ index, offset: 0, text }));
  return parts.flatMap(({ index, offset, text }) => {
    const segment = segments[index];
    const secondsPerChar = spokenSeconds(segment, segments[index + 1]) / segment.text.length;
    return splitIntoChunks(text).map(chunk => {
      const line = { index, text: chunk, start: segment.start + offset * secondsPerChar };
      offset += chunk.length + 1;
      return line;
    });
  });
}

/** Phrase that starts at the line `from`. */
export function phraseAt(lines: ReadingLine[], from: number): Phrase {
  const first = lines[from];
  let to = from + 1;
  let text = first.text;
  for (; to < lines.length; to++) {
    const line = lines[to];
    const previous = lines[to - 1];
    if (text.length + 1 + line.text.length > MAX_CHUNK_CHARS || line.start - first.start > MAX_PHRASE_SECONDS) break;
    if (text.length >= MIN_PHRASE_CHARS && /[.!?…]["'»”)]*$/.test(text)) break;
    if (line.start - previous.start > previous.text.length / TYPICAL_CHARS_PER_SECOND + SILENCE_SECONDS) break;
    text += ` ${line.text}`;
  }
  return { lines: lines.slice(from, to), text, start: first.start, end: lines[to]?.start ?? Infinity };
}

/**
 * Lines left to read from a second of the video. The one being said then is cut at the word that
 * is more or less being said.
 */
export function linesFrom(lines: ReadingLine[], seconds: number): ReadingLine[] {
  let next = lines.findIndex(line => line.start > seconds);
  if (next < 0) next = lines.length;
  if (next === 0) return lines;
  const line = lines[next - 1];
  const said = (seconds - line.start) / spokenSeconds(line, lines[next]);
  const rest = line.text.slice(wordStart(line.text, said * line.text.length));
  return rest ? [{ ...line, start: seconds, text: rest }, ...lines.slice(next)] : lines.slice(next);
}

/** Seconds a line takes in the video: until the next one, unless there is a silence between them. */
function spokenSeconds(line: { start: number; text: string }, next: { start: number } | undefined): number {
  const typical = line.text.length / TYPICAL_CHARS_PER_SECOND + 1;
  // Several lines can start at the same second in transcripts saved without decimals.
  return Math.max(0.1, Math.min(typical, (next?.start ?? Infinity) - line.start));
}

/** Start of the word at an offset, or the end of the text. */
function wordStart(text: string, offset: number): number {
  if (offset >= text.length) return text.length;
  return text.lastIndexOf(' ', offset) + 1;
}
