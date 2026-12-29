import { Injectable, inject, signal } from '@angular/core';
import { PlayerService, PlayerState } from './player.service';
import { PhraseReader, SpeechService } from './speech.service';
import type { TranscriptSegment } from './youtube-transcript.service';
import { Phrase, ReadingBlock, ReadingLine, TYPICAL_CHARS_PER_SECOND, linesFrom, phraseAt, readingLines } from '../utils/reading-lines';

const STEP_MS = 100;
// The voice speeds up to this to keep up with the video; if it isn't enough, the video waits.
const MAX_RATE = 1.5;
// How late the voice can be before the video waits: the next phrase may recover it.
const MAX_DELAY_SECONDS = 1.5;
// Time for the player to obey before believing that it is paused.
const PLAY_SETTLE_MS = 3000;
// Phrases shorter than this say little about the pace of the voice.
const MIN_MEASURED_CHARS = 30;

/** Phrase being read. */
interface Speaking {
  phrase: Phrase;
  rate: number;
  /** Milliseconds read, without the pauses. */
  elapsed: number;
}

/**
 * Reads a transcript aloud along with its video, phrase by phrase, each one when the video gets to
 * it. The video leads: pausing it, moving it or changing its speed changes the reading.
 */
@Injectable({
  providedIn: 'root'
})
export class VideoReadingService {
  private player = inject(PlayerService);
  private speech = inject(SpeechService);

  /** Segment of the transcript being read. */
  readonly line = signal<number | null>(null);

  private reader: PhraseReader | null = null;
  /** Bumped on each start, so a late one is ignored. */
  private run = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private allLines: ReadingLine[] = [];
  private pending: ReadingLine[] = [];
  /** Only a selection: the video stops with it. */
  private stopsVideo = false;
  private speaking: Speaking | null = null;
  private lastStep = 0;
  private jumps = 0;
  /** The video was asked to play, and until when to wait for it. */
  private playUntil = 0;
  /** The video is paused so the voice can finish: 'asked' until the player confirms it. */
  private waiting: 'asked' | 'paused' | null = null;
  private charsPerSecond = TYPICAL_CHARS_PER_SECOND;

  /** From the start of `part`, or from where the video is when everything is read. */
  async start(owner: object, segments: TranscriptSegment[], language: string, part: { blocks: ReadingBlock[]; toEnd: boolean } | null) {
    const lines = readingLines(segments, part?.blocks ?? null);
    if (!lines.length) return;

    const opening = this.speech.open(owner, language, {
      pause: () => this.pause(),
      resume: () => this.play(),
      stopped: () => this.finish(true)
    });
    // After opening, which stops the previous reading.
    const run = ++this.run;
    this.allLines = lines;
    this.stopsVideo = !!part && !part.toEnd;
    this.charsPerSecond = TYPICAL_CHARS_PER_SECOND;

    // In the click itself, or the browser may not let the video play.
    this.player.mute();
    if (part) this.player.seekTo(lines[0].start);
    else if (this.player.state() === PlayerState.ended) this.player.seekTo(0);
    this.play();
    this.jumps = this.player.jumps();
    this.pending = linesFrom(lines, this.player.position() ?? lines[0].start);

    const reader = await opening;
    if (!reader || run !== this.run) return;
    this.reader = reader;
    this.lastStep = performance.now();
    this.timer = setInterval(() => this.step(), STEP_MS);
  }

  private play() {
    this.waiting = null;
    this.playUntil = performance.now() + PLAY_SETTLE_MS;
    this.player.play();
  }

  private pause() {
    this.waiting = null;
    this.playUntil = 0;
    this.player.pause();
  }

  private step() {
    const now = performance.now();
    const elapsed = now - this.lastStep;
    this.lastStep = now;
    if (!this.reader) return;

    if (this.jumps !== this.player.jumps()) this.jump();

    const state = this.player.state();
    if (state === PlayerState.playing) this.playUntil = 0;
    if (this.waiting === 'asked' && state === PlayerState.paused) this.waiting = 'paused';
    // The user has played it.
    if (this.waiting === 'paused' && state === PlayerState.playing) this.waiting = null;

    const paused = state === PlayerState.paused && !this.waiting && now > this.playUntil;
    this.reader.setPaused(paused);
    if (paused) return;

    const position = this.player.position();
    if (this.speaking) {
      this.speaking.elapsed += elapsed;
      this.markLine(this.speaking);
      // The browser sometimes never says that a phrase has ended.
      if (this.speaking.elapsed > this.expectedMs(this.speaking) * 3 + 5000) {
        this.reader.cancel();
        this.phraseEnded();
      } else if (!this.waiting && state === PlayerState.playing && position !== null && position > this.speaking.phrase.end + MAX_DELAY_SECONDS) {
        this.waiting = 'asked';
        this.player.pause();
      }
      return;
    }

    if (!this.pending.length || state === PlayerState.ended) return this.complete();
    if (state === PlayerState.playing && position !== null && position >= this.pending[0].start) this.speakNext(position);
  }

  /** The video has moved: goes on from there. */
  private jump() {
    this.jumps = this.player.jumps();
    this.reader?.cancel();
    this.speaking = null;
    this.line.set(null);
    this.pending = linesFrom(this.allLines, this.player.position() ?? 0);
    if (this.waiting) this.play();
  }

  private speakNext(position: number) {
    const phrase = phraseAt(this.pending, 0);
    this.pending = this.pending.slice(phrase.lines.length);

    const videoRate = this.player.rate();
    const available = Math.max(0.1, (phrase.end - position) / videoRate);
    const needed = phrase.text.length / this.charsPerSecond / available;
    const speaking = { phrase, rate: Math.min(MAX_RATE, Math.max(Math.min(1, videoRate), needed)), elapsed: 0 };
    this.speaking = speaking;
    this.markLine(speaking);

    const startedAt = performance.now();
    this.reader?.speak(phrase.text, speaking.rate, () => {
      // Steps are slower than the phrases when the page is hidden, and pauses aren't counted.
      const seconds = (speaking.elapsed + Math.min(STEP_MS, performance.now() - this.lastStep)) / 1000;
      if (phrase.text.length >= MIN_MEASURED_CHARS && seconds > 0.5 && performance.now() - startedAt < seconds * 1000 + 500) {
        const measured = phrase.text.length / seconds / speaking.rate;
        this.charsPerSecond = Math.min(30, Math.max(6, (this.charsPerSecond + measured) / 2));
      }
      this.phraseEnded();
      this.step();
    });
  }

  private phraseEnded() {
    this.speaking = null;
    this.line.set(null);
    if (this.waiting) this.play();
  }

  private expectedMs({ phrase, rate }: Speaking) {
    return phrase.text.length / this.charsPerSecond / rate * 1000;
  }

  /** Estimated from the time, as many voices don't tell which word they are saying. */
  private markLine(speaking: Speaking) {
    let chars = speaking.elapsed / this.expectedMs(speaking) * speaking.phrase.text.length;
    const { lines } = speaking.phrase;
    const line = lines.find(({ text }) => (chars -= text.length + 1) < 0) ?? lines[lines.length - 1];
    this.line.set(line.index);
  }

  /** Everything has been read. */
  private complete() {
    const reader = this.reader;
    this.finish(this.stopsVideo);
    reader?.close();
  }

  private finish(pauseVideo: boolean) {
    this.run++;
    clearInterval(this.timer);
    this.reader = null;
    this.speaking = null;
    this.waiting = null;
    this.line.set(null);
    if (pauseVideo) this.player.pause();
    this.player.restoreSound();
  }
}
