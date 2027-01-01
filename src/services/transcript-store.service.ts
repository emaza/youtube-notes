import { Injectable, signal } from '@angular/core';
import type { Transcript } from './youtube-transcript.service';

interface SavedTranscript {
  videoId: string;
  transcript: Transcript;
  savedAt: number;
  /** Approximate bytes, indexed so the total is known without reading the texts. */
  size: number;
}

const DB_NAME = 'yt-notetaker';
const STORE = 'transcripts';
const SIZE_INDEX = 'size';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Transcripts kept in IndexedDB, one per video: localStorage is too small for them. If it can't be
 * used (e.g. blocked by the browser) nothing is kept, and the app works as if there were none.
 */
@Injectable({
  providedIn: 'root'
})
export class TranscriptStoreService {
  /** What is saved; updated by `refreshUsage`. */
  readonly usage = signal({ count: 0, bytes: 0 });
  /** Changes when a backup is restored, so the open video can show its transcript. */
  readonly restored = signal(0);

  /** Unsaved text of the transcripts being edited, by video, so changing video doesn't lose it. */
  private drafts = new Map<string, string>();

  private db: Promise<IDBDatabase> | null = null;

  constructor() {
    window.addEventListener('beforeunload', event => {
      if (this.drafts.size) event.preventDefault();
    });
  }

  getDraft(videoId: string): string | null {
    return this.drafts.get(videoId) ?? null;
  }

  setDraft(videoId: string, text: string | null) {
    if (text !== null) this.drafts.set(videoId, text);
    else this.drafts.delete(videoId);
  }

  async get(videoId: string): Promise<Transcript | null> {
    try {
      const saved = await this.run<SavedTranscript | undefined>('readonly', store => store.get(videoId));
      return saved?.transcript ?? null;
    } catch (e) {
      console.warn('Could not read the saved transcript', e);
      return null;
    }
  }

  /** Returns whether it could be saved. */
  save(videoId: string, transcript: Transcript): Promise<boolean> {
    return this.write(store => store.put(toSaved(videoId, transcript)));
  }

  /** All of them by video id, for a backup. Unlike the rest, it fails if they can't be read. */
  async getAll(): Promise<Record<string, Transcript>> {
    const saved = await this.run<SavedTranscript[]>('readonly', store => store.getAll());
    return Object.fromEntries(saved.map(({ videoId, transcript }) => [videoId, transcript]));
  }

  /**
   * Saves the transcripts of a backup over the current ones, all or none, and returns how many.
   * What doesn't look like a transcript is ignored.
   */
  async restore(backup: unknown): Promise<number> {
    const entries = Object.entries(backup && typeof backup === 'object' ? backup : {})
      .filter((entry): entry is [string, Transcript] => VIDEO_ID_RE.test(entry[0]) && isTranscript(entry[1]));
    if (!entries.length) return 0;

    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      for (const [videoId, transcript] of entries) transaction.objectStore(STORE).put(toSaved(videoId, transcript));
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
    for (const [videoId] of entries) this.drafts.delete(videoId);
    this.restored.update(n => n + 1);
    await this.refreshUsage();
    return entries.length;
  }

  delete(videoId: string) {
    this.drafts.delete(videoId);
    return this.write(store => store.delete(videoId));
  }

  clear() {
    this.drafts.clear();
    return this.write(store => store.clear());
  }

  async refreshUsage() {
    try {
      const db = await this.open();
      const usage = await new Promise<{ count: number; bytes: number }>((resolve, reject) => {
        const total = { count: 0, bytes: 0 };
        const request = db.transaction(STORE).objectStore(STORE).index(SIZE_INDEX).openKeyCursor();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return resolve(total);
          total.count++;
          total.bytes += cursor.key as number;
          cursor.continue();
        };
      });
      this.usage.set(usage);
    } catch (e) {
      console.warn('Could not read the saved transcripts', e);
      this.usage.set({ count: 0, bytes: 0 });
    }
  }

  private async write(action: (store: IDBObjectStore) => IDBRequest): Promise<boolean> {
    let done = true;
    try {
      await this.run('readwrite', action);
    } catch (e) {
      console.warn('Could not change the saved transcripts', e);
      done = false;
    }
    await this.refreshUsage();
    return done;
  }

  /** Resolves once the transaction is complete, so what was written is really saved. */
  private async run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'videoId' }).createIndex(SIZE_INDEX, 'size');
      };
      request.onsuccess = () => {
        // The browser can close it (e.g. the site's data was deleted): open it again next time.
        request.result.onclose = () => (this.db = null);
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    }).catch(e => {
      this.db = null;
      throw e;
    });
    return this.db;
  }
}

function toSaved(videoId: string, transcript: Transcript): SavedTranscript {
  return { videoId, transcript, savedAt: Date.now(), size: new Blob([JSON.stringify(transcript)]).size };
}

function isTranscript(value: any): value is Transcript {
  return typeof value?.language === 'string'
    && typeof value.languageCode === 'string'
    && Array.isArray(value.segments)
    && value.segments.length > 0
    && value.segments.every((s: any) => Number.isFinite(s?.start) && typeof s.text === 'string');
}
