import { Injectable, signal } from '@angular/core';
import { VideoType } from './storage.service';
import { GroupKind } from './group.service';
import { SearchFilters, parseFilters, serializeFilters } from '../utils/search';

// Like YouTube: a video at /watch?v=ID, a short at /shorts/ID; search and home at /.
// Folders at /folders, and each one at /folders/ID; the same for /collections.
const WATCH_PATH = '/watch';
const SHORTS_PATH_RE = /^\/shorts\/([\w-]{11})\/?$/;
const GROUPS_PATH_RE = /^\/(folder|collection)s(?:\/([^/]+))?\/?$/;

/** The page with all the folders or collections, or the page of one when there is an id. */
export interface GroupsRoute {
  kind: GroupKind;
  id: string | null;
}

/**
 * Keeps the open video (/watch?v=, /shorts/ID) or the active search (/?q=&order=…)
 * or folder or collection (/folders, /folders/ID, /collections…) in the browser URL and its history.
 */
@Injectable({
  providedIn: 'root'
})
export class BrowserUrlService {
  private readonly available = typeof window !== 'undefined';

  /** The page of folders or collections in the current URL, or null when it is another page. */
  readonly groups = signal<GroupsRoute | null>(this.readGroups(), {
    equal: (a, b) => a === b || (!!a && !!b && a.kind === b.kind && a.id === b.id)
  });

  constructor() {
    // Before the other listeners, which are added by services that depend on this one.
    this.onNavigate(() => this.groups.set(this.readGroups()));
  }

  /**
   * The video in the current URL, or null when there is none. Old links
   * (/?v=…&type=video|short) are rewritten to /watch or /shorts, without a new history entry.
   */
  read(): { videoId: string; type: VideoType } | null {
    if (!this.available) return null;

    if (this.readGroups()) return null;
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
    if (!this.available || this.readGroups()) return null;
    return parseFilters(new URLSearchParams(window.location.search));
  }

  showVideo(videoId: string, type: VideoType) {
    if (!this.available) return;
    this.setBrowserUrl(this.videoUrl(videoId, type));
  }

  showGroups({ kind, id }: GroupsRoute) {
    if (!this.available) return;
    this.setBrowserUrl(new URL(groupsPath(kind, id), window.location.origin));
  }

  showSearch(filters: SearchFilters) {
    if (!this.available) return;

    const url = this.homeUrl();
    url.search = serializeFilters(filters);
    this.setBrowserUrl(url);
  }

  /** Removes the video, the search and the folder or collection from the URL. */
  clear() {
    if (!this.available) return;
    this.setBrowserUrl(this.homeUrl());
  }

  /** Back/forward: called after the browser has already changed the URL. */
  onNavigate(callback: () => void) {
    if (this.available) window.addEventListener('popstate', callback);
  }

  private readGroups(): GroupsRoute | null {
    const match = this.available ? GROUPS_PATH_RE.exec(window.location.pathname) : null;
    return match && { kind: match[1] as GroupKind, id: match[2] ?? null };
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
    this.groups.set(this.readGroups());
  }
}

export function videoPath(videoId: string, type: VideoType): string {
  return type === 'short' ? `/shorts/${encodeURIComponent(videoId)}` : `${WATCH_PATH}?${new URLSearchParams({ v: videoId })}`;
}

/** Without an id, the page with all of them. */
export function groupsPath(kind: GroupKind, id: string | null = null): string {
  return `/${kind}s${id ? `/${id}` : ''}`;
}
