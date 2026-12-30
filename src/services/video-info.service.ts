import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

export interface VideoInfo {
  /** Plain text written by the creator. */
  description: string;
  publishedAt: string;
  /** Null when the creator hides it. */
  viewCount: number | null;
}

/** Reads the information of a video through our own backend (`/api/video-info`). Nothing is saved. */
@Injectable({
  providedIn: 'root'
})
export class VideoInfoService {
  private http = inject(HttpClient);

  async get(videoId: string): Promise<VideoInfo> {
    try {
      return await firstValueFrom(this.http.get<VideoInfo>('/api/video-info', { params: { videoId } }));
    } catch (e) {
      const message = e instanceof HttpErrorResponse ? e.error?.error : null;
      throw new Error(message || 'Could not load the video information.');
    }
  }
}
