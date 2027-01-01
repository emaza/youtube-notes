import { Component, ChangeDetectionStrategy, input, output, signal, computed, effect, inject, untracked, viewChild, DestroyRef, ElementRef, Injector, afterNextRender } from '@angular/core';
import { YouTubeTranscriptService, Transcript } from '../../services/youtube-transcript.service';
import { TranscriptStoreService } from '../../services/transcript-store.service';
import { SpeechService, baseLang } from '../../services/speech.service';
import { StorageService } from '../../services/storage.service';
import { VideoReadingService } from '../../services/video-reading.service';
import { formatTime } from '../../utils/notes';
import { rangeBlocks, rangeText } from '../../utils/speech-text';
import { textToTranscript, transcriptToText } from '../../utils/transcript-text';
import { SpeechControlsComponent } from '../speech-controls/speech-controls.component';

// After the user scrolls the text, it doesn't follow the reading for this long.
const SCROLL_REST_MS = 5000;

@Component({
  selector: 'app-transcript',
  standalone: true,
  imports: [SpeechControlsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transcript.component.html'
})
export class TranscriptComponent {
  private transcripts = inject(YouTubeTranscriptService);
  private store = inject(TranscriptStoreService);
  private speech = inject(SpeechService);
  private storage = inject(StorageService);
  private reading = inject(VideoReadingService);
  private injector = inject(Injector);
  private scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private editor = viewChild<ElementRef<HTMLTextAreaElement>>('editor');
  private list = viewChild<ElementRef<HTMLElement>>('list');

  videoId = input.required<string>();
  /** Settings language, preferred for the transcript. */
  language = input('es');

  /** Second of the video to go to. */
  seek = output<number>();

  transcript = signal<Transcript | null>(null);
  /** Looking for a saved transcript. */
  checking = signal(false);
  loading = signal(false);
  error = signal<string | null>(null);

  /** Text of the whole transcript while editing, with its times, or null. */
  edits = signal<string | null>(null);
  saving = signal(false);
  /** Why it couldn't be saved or copied. */
  editError = signal<string | null>(null);
  copied = signal(false);
  /** Asking before replacing an edited transcript. */
  confirmingUpdate = signal(false);

  readonly canRead = this.speech.supported;
  /** Play starts the video and the reading together. */
  sync = signal(this.storage.getAppSettings()?.syncTranscript ?? false);
  readWithVideo = () => this.startWithVideo();
  /** Line being read along with the video. */
  currentLine = computed(() => this.speech.speaking() === this ? this.reading.line() : null);
  private scrolledAt = -Infinity;

  formatTime = formatTime;

  // Lines are cut anywhere in a sentence, so they are joined to be read without pauses.
  allText = computed(() => this.transcript()?.segments.map(s => s.text).join(' ') ?? '');
  /** The voice follows the transcript, which may not be in the settings language. */
  speechLanguage = computed(() => baseLang(this.transcript()?.languageCode || this.language()));

  /** From the clicked word to the end, or the selected text; null reads everything. */
  passage = computed(() => {
    const list = this.list()?.nativeElement;
    const point = this.speech.startPoint();
    if (!list || point?.el !== list) return null;
    const passage = rangeText(list, point.range);
    return passage && { ...passage, text: passage.text.replace(/\s+/g, ' ').trim() };
  });

  // Bumped on each load or video change, so late responses are discarded.
  private requestId = 0;

  constructor() {
    // A new video shows its saved transcript; without one, nothing is fetched until requested.
    effect(() => {
      const videoId = this.videoId();
      this.store.restored();
      untracked(() => this.showSaved(videoId));
    });
    effect(() => {
      const line = this.currentLine();
      if (line !== null) untracked(() => this.reveal(line));
    });
    inject(DestroyRef).onDestroy(() => {
      this.requestId++;
      this.stopReading();
    });
  }

  toggleSync() {
    // The one in course can't change its way of reading.
    this.stopReading();
    this.sync.update(sync => !sync);
    this.storage.saveAppSettings({ syncTranscript: this.sync() });
  }

  onUserScroll() {
    this.scrolledAt = performance.now();
  }

  private startWithVideo() {
    const segments = this.transcript()?.segments ?? [];
    const list = this.list()?.nativeElement;
    const passage = this.passage();
    const range = this.speech.startPoint()?.range;
    const blocks = list && passage && range
      ? rangeBlocks(list, range, [...list.querySelectorAll<HTMLElement>('[data-line]')])
      : null;
    this.scrolledAt = -Infinity;
    this.reading.start(this, segments, this.speechLanguage(), blocks && { blocks, toEnd: passage!.toEnd });
  }

  /** Scrolls only the text, and only when the line is near its edges or out of view. */
  private reveal(line: number) {
    const scroller = this.scroller()?.nativeElement;
    const row = this.list()?.nativeElement.children[line];
    if (!scroller || !row || performance.now() - this.scrolledAt < SCROLL_REST_MS) return;
    const box = scroller.getBoundingClientRect();
    const { top, bottom } = row.getBoundingClientRect();
    if (top >= box.top + box.height * 0.1 && bottom <= box.top + box.height * 0.8) return;
    scroller.scrollBy({ top: top - box.top - box.height * 0.3, behavior: 'smooth' });
  }

  /** Read from the beginning again. */
  clearStart() {
    if (this.passage()) this.speech.clearStartPoint();
  }

  startEdit() {
    const transcript = this.transcript();
    if (!transcript || this.loading()) return;
    this.stopReading();
    this.clearStart();
    this.error.set(null);
    this.keepScroll(() => this.edits.set(transcriptToText(transcript.segments)));
  }

  onEditInput(event: Event) {
    const text = (event.target as HTMLTextAreaElement).value;
    this.edits.set(text);
    this.editError.set(null);
    this.store.setDraft(this.videoId(), text);
  }

  async copyEdit() {
    try {
      await navigator.clipboard.writeText(this.edits() ?? '');
      this.editError.set(null);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch (e) {
      console.warn('Could not copy the transcript', e);
      this.editError.set('The browser did not allow copying. Select the text and copy it with the keyboard.');
    }
  }

  cancelEdit() {
    if (this.saving()) return;
    this.store.setDraft(this.videoId(), null);
    this.keepScroll(() => this.closeEdit());
  }

  /** If the text can't be understood nothing is saved, and the edit stays open. */
  async saveEdit() {
    const transcript = this.transcript();
    const text = this.edits();
    if (!transcript || text === null || this.saving()) return;
    if (text === transcriptToText(transcript.segments)) return this.cancelEdit();

    let edited: Transcript;
    try {
      edited = { ...transcript, segments: textToTranscript(text), edited: true };
    } catch (e: any) {
      this.editError.set(e.message);
      return;
    }
    const id = this.requestId;
    const videoId = this.videoId();
    this.saving.set(true);
    this.editError.set(null);
    const saved = await this.store.save(videoId, edited);
    if (saved) this.store.setDraft(videoId, null);
    if (id !== this.requestId) return;
    this.saving.set(false);
    if (saved) this.keepScroll(() => this.show(edited));
    else this.editError.set('Your changes could not be saved. The browser storage may be full or blocked.');
  }

  private closeEdit() {
    this.edits.set(null);
    this.saving.set(false);
    this.editError.set(null);
    this.copied.set(false);
  }

  /** The text and its editor are different elements: goes to about the same place in the new one. */
  private keepScroll(change: () => void) {
    const current = () => (this.editor() ?? this.scroller())?.nativeElement;
    const before = current();
    const position = before ? before.scrollTop / before.scrollHeight : 0;
    change();
    afterNextRender(() => {
      const after = current();
      if (!after) return;
      if (after instanceof HTMLTextAreaElement) {
        after.setSelectionRange(0, 0);
        after.focus({ preventScroll: true });
      }
      after.scrollTop = position * after.scrollHeight;
    }, { injector: this.injector });
  }

  /** What the user has edited is not replaced without asking. */
  update() {
    if (this.transcript()?.edited) this.confirmingUpdate.set(true);
    else this.load();
  }

  /** Gets it from YouTube and saves it. The one shown, if any, stays until the new one arrives. */
  async load() {
    const id = ++this.requestId;
    const videoId = this.videoId();
    this.confirmingUpdate.set(false);
    this.loading.set(true);
    this.error.set(null);
    try {
      const transcript = await this.transcripts.getTranscript(videoId, this.language());
      if (id !== this.requestId) return;
      this.show(transcript);
      if (transcript.segments.length) await this.store.save(videoId, transcript);
    } catch (e: any) {
      if (id === this.requestId) this.error.set(e.message);
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  private async showSaved(videoId: string) {
    const id = ++this.requestId;
    this.show(null);
    this.loading.set(false);
    this.error.set(null);
    this.checking.set(true);
    const saved = await this.store.get(videoId);
    if (id !== this.requestId) return;
    this.show(saved);
    const draft = this.store.getDraft(videoId);
    if (saved && draft !== null) this.edits.set(draft);
    this.checking.set(false);
  }

  private show(transcript: Transcript | null) {
    this.stopReading();
    this.closeEdit();
    this.confirmingUpdate.set(false);
    this.transcript.set(transcript);
  }

  private stopReading() {
    if (this.speech.speaking() === this) this.speech.stop();
  }
}
