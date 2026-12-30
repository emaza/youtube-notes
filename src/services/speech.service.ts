import { Injectable, inject, signal } from '@angular/core';
import { AppSettings, StorageService } from './storage.service';
import { markdownToText, wordRangeAt } from '../utils/speech-text';

// App language code (settings) -> BCP 47 tag for the speech engine.
const SPEECH_LANGS: Record<string, string> = {
  es: 'es-ES',
  en: 'en-US',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
  pt: 'pt-PT'
};

// Chrome stops long utterances (~15 s with remote voices), so text is read in chunks.
export const MAX_CHUNK_CHARS = 200;

export type VoiceSetting = 'voiceRate' | 'voicePitch' | 'voiceVolume';

/** Limits of the voice settings. Online voices don't read faster than 2. */
export const VOICE_RANGES: Record<VoiceSetting, { min: number; max: number }> = {
  voiceRate: { min: 0.5, max: 2 },
  voicePitch: { min: 0, max: 2 },
  voiceVolume: { min: 0.1, max: 1 }
};

/** Saved value of a voice setting within its limits; 1, the normal voice, if there is none. */
export function voiceSetting(settings: AppSettings | null, name: VoiceSetting): number {
  const value = settings?.[name];
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  const { min, max } = VOICE_RANGES[name];
  return Math.min(max, Math.max(min, value));
}

// CSS highlight painting the clicked word in read-only texts, which show no caret.
const START_HIGHLIGHT = 'speech-start';

// Short phrase used to preview a voice, by base language (English for the rest).
const PREVIEW_PHRASES: Record<string, string> = {
  es: 'Hola, esta es la voz seleccionada.',
  en: 'Hello, this is the selected voice.',
  fr: 'Bonjour, voici la voix sélectionnée.',
  de: 'Hallo, das ist die ausgewählte Stimme.',
  it: 'Ciao, questa è la voce selezionata.',
  pt: 'Olá, esta é a voz selecionada.'
};
const DEFAULT_PREVIEW_PHRASE = 'Hello, this is the selected voice.';

/** Base language of a BCP 47 tag, e.g. `es-ES` or `es_ES` -> `es`. */
export function baseLang(lang: string): string {
  return lang.toLowerCase().replace('_', '-').split('-')[0];
}

/** Where the user last clicked or selected inside a readable text (`[data-speech-text]`). */
export interface SpeechStartPoint {
  el: HTMLElement;
  range: Range;
}

/** Takes over the buttons of a reading made of phrases (see `SpeechService.open`). */
export interface PhraseControl {
  pause(): void;
  resume(): void;
  /** It was stopped, or another reading has started. */
  stopped(): void;
}

/** Reads phrases on demand, one at a time. */
export interface PhraseReader {
  /** `ended` is not called if the phrase is cancelled. */
  speak(text: string, rate: number, ended: () => void): void;
  cancel(): void;
  setPaused(paused: boolean): void;
  /** Ends the reading, as nothing is left. */
  close(): void;
}

/** Reads text aloud with the browser's SpeechSynthesis, one owner at a time. */
@Injectable({
  providedIn: 'root'
})
export class SpeechService {
  private storage = inject(StorageService);
  /** Speech owner used by voice previews (see `previewVoice`). */
  private previewOwner = {};
  /** Bumped on every stop/new reading, so late events of a cancelled utterance are ignored. */
  private session = 0;
  private control: PhraseControl | null = null;
  readonly supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  /** What is being read right now (e.g. a chat message), or null. */
  readonly speaking = signal<object | null>(null);
  readonly paused = signal(false);
  /** Kept when the selection moves elsewhere (e.g. to the Play button). */
  readonly startPoint = signal<SpeechStartPoint | null>(null);
  /** The clicked word, highlighted. */
  private markedWord: Range | null = null;

  /** Voices installed in the browser; they load asynchronously (see `voiceschanged`). */
  readonly voices = signal<SpeechSynthesisVoice[]>([]);

  constructor() {
    if (this.supported) {
      this.voices.set(speechSynthesis.getVoices());
      speechSynthesis.addEventListener('voiceschanged', () => this.voices.set(speechSynthesis.getVoices()));
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('selectionchange', () => this.onSelectionChange());
    }
  }

  speak(owner: object, markdown: string, language: string) {
    return this.speakText(owner, markdownToText(markdown), language);
  }

  /**
   * Reads with the language, speed, pitch and volume saved in settings; `language` is the one of
   * the text, used if none is saved.
   * `voiceURI` overrides the voice saved in settings; an empty string forces the automatic one.
   */
  async speakText(owner: object, text: string, language: string, voiceURI?: string) {
    if (!this.supported) return;
    this.stop();
    const session = this.session;
    this.speaking.set(owner);

    const settings = this.storage.getAppSettings();
    const wanted = settings?.voiceLanguage || language;
    const lang = SPEECH_LANGS[wanted] ?? wanted;
    const rate = voiceSetting(settings, 'voiceRate');
    const voice = await this.findVoice(lang, voiceURI);
    // Stopped or replaced while waiting for the voices to load.
    if (this.speaking() !== owner || this.session !== session) return;

    // A slow voice takes longer to read the same text.
    const chunks = splitIntoChunks(text, MAX_CHUNK_CHARS * Math.min(1, rate));
    if (chunks.length === 0) {
      this.speaking.set(null);
      return;
    }

    chunks.forEach((chunk, i) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.lang = lang;
      if (voice) utterance.voice = voice;
      utterance.rate = rate;
      utterance.pitch = voiceSetting(settings, 'voicePitch');
      utterance.volume = voiceSetting(settings, 'voiceVolume');
      if (i === chunks.length - 1) utterance.onend = () => this.finish(owner, session);
      utterance.onerror = () => this.finish(owner, session);
      speechSynthesis.speak(utterance);
    });
  }

  /**
   * Starts a reading whose phrases are given one by one, controlled by `control`. Null when it
   * can't be read or it was stopped while the voices were loading.
   * The language and the speed are the given ones, not those saved in settings.
   */
  async open(owner: object, language: string, control: PhraseControl): Promise<PhraseReader | null> {
    if (!this.supported) return null;
    this.stop();
    const session = this.session;
    this.speaking.set(owner);
    this.control = control;

    const settings = this.storage.getAppSettings();
    const lang = SPEECH_LANGS[language] ?? language;
    const voice = await this.findVoice(lang);
    const isOpen = () => this.session === session;
    if (!isOpen()) return null;

    // Kept while it is read: Chrome may discard it, and its events, otherwise.
    let current: SpeechSynthesisUtterance | null = null;
    const cancel = () => {
      if (!isOpen()) return;
      current = null;
      speechSynthesis.cancel();
    };
    return {
      cancel,
      speak: (text, rate, ended) => {
        if (!isOpen()) return;
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = lang;
        if (voice) utterance.voice = voice;
        utterance.rate = rate;
        utterance.pitch = voiceSetting(settings, 'voicePitch');
        utterance.volume = voiceSetting(settings, 'voiceVolume');
        utterance.onend = utterance.onerror = () => {
          if (!isOpen() || current !== utterance) return;
          current = null;
          ended();
        };
        current = utterance;
        speechSynthesis.speak(utterance);
      },
      setPaused: paused => {
        if (!isOpen() || this.paused() === paused) return;
        if (paused) speechSynthesis.pause();
        else speechSynthesis.resume();
        this.paused.set(paused);
      },
      close: () => {
        if (!isOpen()) return;
        this.control = null;
        this.stop();
      }
    };
  }

  /** Reads a short test phrase with the given voice ('' = automatic) as the preview owner. */
  previewVoice(voiceURI: string, language: string) {
    const voice = this.voices().find(v => v.voiceURI === voiceURI);
    const base = voice ? baseLang(voice.lang) : baseLang(language);
    return this.speakText(this.previewOwner, PREVIEW_PHRASES[base] ?? DEFAULT_PREVIEW_PHRASE, language, voiceURI);
  }

  /** Whether a voice preview is being read right now. */
  isPreviewing() {
    return this.speaking() === this.previewOwner;
  }

  /** Stops the voice preview, leaving any other reading untouched. */
  stopPreview() {
    if (this.isPreviewing()) this.stop();
  }

  pause() {
    if (!this.supported || !this.speaking()) return;
    if (this.control) return this.control.pause();
    speechSynthesis.pause();
    this.paused.set(true);
  }

  resume() {
    if (!this.supported || !this.speaking()) return;
    if (this.control) return this.control.resume();
    speechSynthesis.resume();
    this.paused.set(false);
  }

  stop() {
    if (!this.supported) return;
    const control = this.control;
    this.control = null;
    this.session++;
    speechSynthesis.cancel();
    // Cancelling a paused reading leaves the browser paused, and the next one silent.
    if (this.paused()) speechSynthesis.resume();
    this.speaking.set(null);
    this.paused.set(false);
    control?.stopped();
  }

  /** Forget the start point, so the next reading starts from the beginning. */
  clearStartPoint() {
    this.startPoint.set(null);
    this.markStart(null);
  }

  /** Ranges to keep when the text they are in is moved around the page. */
  startRanges(): Range[] {
    return [this.startPoint()?.range, this.markedWord].filter(range => !!range);
  }

  private onSelectionChange() {
    // Text fields handle their own cursor; here they'd look like a click on the text around them.
    if (document.activeElement instanceof HTMLTextAreaElement) return;
    const selection = document.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    const node = range.startContainer;
    const el = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-speech-text]');
    if (!el) return;
    this.startPoint.set({ el, range: range.cloneRange() });
    // A selection is already visible; a click only gets a collapsed, invisible one.
    this.markStart(range.collapsed ? wordRangeAt(range) : null);
  }

  private markStart(word: Range | null) {
    this.markedWord = word;
    if (typeof CSS === 'undefined' || !CSS.highlights) return;
    if (word) CSS.highlights.set(START_HIGHLIGHT, new Highlight(word));
    else CSS.highlights.delete(START_HIGHLIGHT);
  }

  /** Marks the reading as finished, unless it was stopped or replaced since (`session`). */
  private finish(owner: object, session: number) {
    if (this.session !== session || this.speaking() !== owner) return;
    this.speaking.set(null);
    this.paused.set(false);
  }

  /**
   * The chosen voice (`voiceURI`, or the one saved in settings) if it still exists and speaks the
   * language; otherwise the first voice for the language, preferring local ones.
   * Voices may load asynchronously.
   */
  private async findVoice(lang: string, voiceURI?: string): Promise<SpeechSynthesisVoice | undefined> {
    let voices = speechSynthesis.getVoices();
    if (voices.length === 0) {
      voices = await new Promise<SpeechSynthesisVoice[]>(resolve => {
        const done = () => resolve(speechSynthesis.getVoices());
        speechSynthesis.addEventListener('voiceschanged', done, { once: true });
        setTimeout(done, 1000);
      });
    }
    const base = baseLang(lang);
    const wanted = voiceURI ?? this.storage.getAppSettings()?.voiceURI;
    const chosen = wanted ? voices.find(v => v.voiceURI === wanted && baseLang(v.lang) === base) : undefined;
    if (chosen) return chosen;

    const matching = voices.filter(v => baseLang(v.lang) === base);
    return matching.find(v => v.lang === lang && v.localService)
      ?? matching.find(v => v.lang === lang)
      ?? matching.find(v => v.localService)
      ?? matching[0];
  }
}

/** Cuts between words what has no punctuation for too long (e.g. an auto-generated transcript). */
function splitLongSentence(sentence: string, maxChars: number): string[] {
  if (sentence.length <= maxChars) return [sentence];
  const parts: string[] = [];
  let current = '';
  for (const word of sentence.match(/\S+\s*/g) ?? []) {
    if (current && (current + word).length > maxChars) {
      parts.push(current);
      current = '';
    }
    current += word;
  }
  return current ? [...parts, current] : parts;
}

export function splitIntoChunks(text: string, maxChars = MAX_CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  for (const block of text.split(/\n+/).map(b => b.trim()).filter(Boolean)) {
    let current = '';
    for (const sentence of (block.match(/[^.!?;:]+[.!?;:]*\s*/g) ?? [block]).flatMap(s => splitLongSentence(s, maxChars))) {
      if (current && (current + sentence).length > maxChars) {
        chunks.push(current.trim());
        current = '';
      }
      current += sentence;
    }
    if (current.trim()) chunks.push(current.trim());
  }
  return chunks;
}
