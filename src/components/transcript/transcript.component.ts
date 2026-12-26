import { Component, ChangeDetectionStrategy, input, output, signal, effect, inject, untracked } from '@angular/core';
import { YouTubeTranscriptService, Transcript } from '../../services/youtube-transcript.service';
import { formatTime } from '../../utils/notes';

@Component({
  selector: 'app-transcript',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transcript.component.html'
})
export class TranscriptComponent {
  private transcripts = inject(YouTubeTranscriptService);

  videoId = input.required<string>();
  /** Settings language, preferred for the transcript. */
  language = input('es');

  /** Second of the video to go to. */
  seek = output<number>();

  transcript = signal<Transcript | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);

  formatTime = formatTime;

  // Bumped on each load or video change, so late responses are discarded.
  private requestId = 0;

  constructor() {
    // Nothing is fetched for a new video until requested.
    effect(() => {
      this.videoId();
      untracked(() => this.reset());
    });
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

  private reset() {
    this.requestId++;
    this.transcript.set(null);
    this.loading.set(false);
    this.error.set(null);
  }
}
