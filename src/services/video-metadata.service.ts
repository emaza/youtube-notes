import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { watchUrl } from '../utils/youtube';

// The service is not ours: without an answer, go on without it.
const TIMEOUT_MS = 10_000;

/** What could be found; empty texts for the rest. */
export interface VideoMetadata {
  title: string;
  channelTitle: string;
  channelUrl: string;
}

/** Title and channel of a video, without spending YouTube API quota. */
@Injectable({
  providedIn: 'root'
})
export class VideoMetadataService {
  private http = inject(HttpClient);

  async fetch(videoId: string): Promise<VideoMetadata> {
    let data: any = null;
    try {
      data = await firstValueFrom(this.http.get(`https://noembed.com/embed?url=${watchUrl(videoId)}`).pipe(timeout(TIMEOUT_MS)));
    } catch (e) {
      console.warn('Metadata fetch failed', e);
    }
    return { title: data?.title || '', channelTitle: data?.author_name || '', channelUrl: data?.author_url || '' };
  }
}
