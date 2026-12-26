import { Injectable, signal } from '@angular/core';
import { VideoType } from './storage.service';
import { SearchFilters, parseFilters, serializeFilters } from '../utils/search';

// Like YouTube: a video at /watch?v=ID, a short at /shorts/ID; search and home at /.
// Folders at /folders, and each one at /folders/ID.
const WATCH_PATH = '/watch';
const SHORTS_PATH_RE = /^\/shorts\/([\w-]{11})\/?$/;
const FOLDERS_PATH = '/folders';
const FOLDERS_PATH_RE = /^\/folders(?:\/([^/]+))?\/?$/;

/** The folders page, or the page of a folder when there is an id. */
export interface FoldersRoute {
  folderId: string | null;
}

/**
 * Keeps the open video (/watch?v=, /shorts/ID) or the active search (/?q=&order=…)
 * or folder (/folders, /folders/ID) in the browser URL and its history.
 */
@Injectable({
  providedIn: 'root'
})
export class BrowserUrlService {
  private readonly available = typeof window !== 'undefined';

  /** The folders page in the current URL, or null when it is another page. */
  readonly folders = signal<FoldersRoute | null>(this.readFolders(), {
    equal: (a, b) => a === b || (!!a && !!b && a.folderId === b.folderId)
  });

  constructor() {
    // Before the other listeners, which are added by services that depend on this one.
    this.onNavigate(() => this.folders.set(this.readFolders()));
  }

  /**
   * The video in the current URL, or null when there is none. Old links
   * (/?v=…&type=video|short) are rewritten to /watch or /shorts, without a new history entry.
   */
  read(): { videoId: string; type: VideoType } | null {
    if (!this.available) return null;

    if (this.readFolders()) return null;
    const short = SHORTS_PATH_RE.exec(window.location.pathname);
    const params = new URLSearchParams(window.location.search);
    const videoId = short?.[1] ?? params.get('v');
    if (!videoId) return null;

    const type: VideoType = short || params.get('type') === 'short' ? 'short' : 'video';
    const canonical = this.videoUrl(videoId, type);
    if (canonical.href !== window.location.href) window.history.replaceState(window.history.state, '', canonical);
    return { videoId, type };
  }

  /** The search in the current URL, or null when there is none. */
  readSearch(): SearchFilters | null {
    if (!this.available || this.readFolders()) return null;
    return parseFilters(new URLSearchParams(window.location.search));
  }

  showVideo(videoId: string, type: VideoType) {
    if (!this.available) return;
    this.setBrowserUrl(this.videoUrl(videoId, type));
  }

  /** Without an id, the page with all the folders. */
  showFolders(folderId: string | null = null) {
    if (!this.available) return;
    this.setBrowserUrl(new URL(foldersPath(folderId), window.location.origin));
  }

  showSearch(filters: SearchFilters) {
    if (!this.available) return;

    const url = this.homeUrl();
    url.search = serializeFilters(filters);
    this.setBrowserUrl(url);
  }

  /** Removes the video, the search and the folder from the URL. */
  clear() {
    if (!this.available) return;
    this.setBrowserUrl(this.homeUrl());
  }

  /** Back/forward: called after the browser has already changed the URL. */
  onNavigate(callback: () => void) {
    if (this.available) window.addEventListener('popstate', callback);
  }

  private readFolders(): FoldersRoute | null {
    const match = this.available ? FOLDERS_PATH_RE.exec(window.location.pathname) : null;
    return match && { folderId: match[1] ?? null };
  }

  private videoUrl(videoId: string, type: VideoType): URL {
    return new URL(videoPath(videoId, type), window.location.origin);
  }

  private homeUrl(): URL {
    return new URL('/', window.location.origin);
  }

  /**
   * Adds a history entry so back/forward work, but only when the URL actually
   * changes: on first load, after back/forward (URL already updated) or while
   * typing a partial link, nothing is pushed.
   */
  private setBrowserUrl(url: URL) {
    if (url.href === window.location.href) return;
    window.history.pushState({}, '', url.toString());
    this.folders.set(this.readFolders());
  }
}

export function videoPath(videoId: string, type: VideoType): string {
  return type === 'short' ? `/shorts/${encodeURIComponent(videoId)}` : `${WATCH_PATH}?${new URLSearchParams({ v: videoId })}`;
}

export function foldersPath(folderId: string | null = null): string {
  return folderId ? `${FOLDERS_PATH}/${folderId}` : FOLDERS_PATH;
}
