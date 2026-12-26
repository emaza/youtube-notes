import { Component, ChangeDetectionStrategy, input, output, signal, computed, effect, inject, untracked, viewChild, DestroyRef, ElementRef } from '@angular/core';
import { YouTubeTranscriptService, Transcript } from '../../services/youtube-transcript.service';
import { TranscriptStoreService } from '../../services/transcript-store.service';
import { SpeechService, baseLang } from '../../services/speech.service';
import { formatTime } from '../../utils/notes';
import { rangeText } from '../../utils/speech-text';
import { SpeechControlsComponent } from '../speech-controls/speech-controls.component';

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
    inject(DestroyRef).onDestroy(() => {
      this.requestId++;
      this.stopReading();
    });
  }

  /** Read from the beginning again. */
  clearStart() {
    if (this.passage()) this.speech.clearStartPoint();
  }

  /** Gets it from YouTube and saves it. The one shown, if any, stays until the new one arrives. */
  async load() {
    const id = ++this.requestId;
    const videoId = this.videoId();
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
    this.checking.set(false);
  }

  private show(transcript: Transcript | null) {
    this.stopReading();
    this.transcript.set(transcript);
  }

  private stopReading() {
    if (this.speech.speaking() === this) this.speech.stop();
  }
}
