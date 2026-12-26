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

  private db: Promise<IDBDatabase> | null = null;

  async get(videoId: string): Promise<Transcript | null> {
    try {
      const saved = await this.run<SavedTranscript | undefined>('readonly', store => store.get(videoId));
      return saved?.transcript ?? null;
    } catch (e) {
      console.warn('Could not read the saved transcript', e);
      return null;
    }
  }

  async save(videoId: string, transcript: Transcript) {
    const size = new Blob([JSON.stringify(transcript)]).size;
    const saved: SavedTranscript = { videoId, transcript, savedAt: Date.now(), size };
    await this.write(store => store.put(saved));
  }

  delete(videoId: string) {
    return this.write(store => store.delete(videoId));
  }

  clear() {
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

  private async write(action: (store: IDBObjectStore) => IDBRequest) {
    try {
      await this.run('readwrite', action);
    } catch (e) {
      console.warn('Could not change the saved transcripts', e);
    }
    await this.refreshUsage();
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
