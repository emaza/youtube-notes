import { Component, ChangeDetectionStrategy, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { VideoInfo, VideoInfoService } from '../../services/video-info.service';
import { parseDescription } from '../../utils/description';

/** What YouTube shows in the box under the video. Requested with a button and never saved. */
@Component({
  selector: 'app-video-info',
  standalone: true,
  imports: [DatePipe, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './video-info.component.html'
})
export class VideoInfoComponent {
  private service = inject(VideoInfoService);

  videoId = input.required<string>();
  seek = output<number>();

  info = signal<VideoInfo | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);
  parts = computed(() => parseDescription(this.info()?.description ?? ''));

  // Changes with each video, so the response of a previous one is discarded.
  private requestId = 0;

  constructor() {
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
      const info = await this.service.get(this.videoId());
      if (id === this.requestId) this.info.set(info);
    } catch (e: any) {
      if (id === this.requestId) this.error.set(e.message);
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  private reset() {
    this.requestId++;
    this.info.set(null);
    this.loading.set(false);
    this.error.set(null);
  }
}
