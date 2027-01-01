import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

export interface TranscriptSegment {
  /** Second of the video where it starts, with decimals (whole in the ones saved by older versions). */
  start: number;
  text: string;
}

export interface Transcript {
  /** Name of its language, as given by YouTube (it says if it is auto-generated). */
  language: string;
  /** e.g. `es` or `es-419`. */
  languageCode: string;
  /** Empty when the video has no transcript. */
  segments: TranscriptSegment[];
  /** The user has changed its text. */
  edited?: boolean;
}

/** Reads the transcript of a video through our own backend (`/api/transcript`). */
@Injectable({
  providedIn: 'root'
})
export class YouTubeTranscriptService {
  private http = inject(HttpClient);

  /** In `language` if the video has it, or else in the language spoken in the video. */
  async getTranscript(videoId: string, language: string): Promise<Transcript> {
    try {
      return await firstValueFrom(this.http.get<Transcript>('/api/transcript', { params: { videoId, language } }));
    } catch (e) {
      const message = e instanceof HttpErrorResponse ? e.error?.error : null;
      throw new Error(message || 'Could not load the transcript.');
    }
  }
}
