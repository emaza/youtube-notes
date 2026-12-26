import { Component, ChangeDetectionStrategy, input, output, signal, computed, effect, inject, untracked, viewChild, DestroyRef, ElementRef } from '@angular/core';
import { YouTubeTranscriptService, Transcript } from '../../services/youtube-transcript.service';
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
  private speech = inject(SpeechService);
  private list = viewChild<ElementRef<HTMLElement>>('list');

  videoId = input.required<string>();
  /** Settings language, preferred for the transcript. */
  language = input('es');

  /** Second of the video to go to. */
  seek = output<number>();

  transcript = signal<Transcript | null>(null);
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
    // Nothing is fetched for a new video until requested.
    effect(() => {
      this.videoId();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => this.stopReading());
  }

  /** Read from the beginning again. */
  clearStart() {
    if (this.passage()) this.speech.clearStartPoint();
  }

  async load() {
    this.reset();
    const id = this.requestId;
    this.loading.set(true);
    try {
      const transcript = await this.transcripts.getTranscript(this.videoId(), this.language());
      if (id === this.requestId) this.transcript.set(transcript);
    } catch (e: any) {
      if (id === this.requestId) this.error.set(e.message);
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  private stopReading() {
    if (this.speech.speaking() === this) this.speech.stop();
  }

  private reset() {
    this.stopReading();
    this.requestId++;
    this.transcript.set(null);
    this.loading.set(false);
    this.error.set(null);
  }
}
