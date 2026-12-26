import { Injectable, computed, signal } from '@angular/core';
import { newNoteId } from '../utils/notes';

export interface Folder {
  id: string;
  name: string;
  createdAt: number;
}

interface FolderData {
  folders: Folder[];
  /** Folder of each video; a video is in one folder at most. */
  videoFolder: Record<string, string>;
}

// Not under the `yt-notetaker-` prefix: everything there is taken as a video.
const FOLDERS_KEY = 'yt-folders';
// What fits in /folders/ID as it is.
const FOLDER_ID_RE = /^[\w-]+$/;

export const STORAGE_FULL_ERROR = 'It could not be saved: the browser storage is full or blocked.';

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Folders of the saved videos. They are kept apart from the videos, whose data is rewritten whole
 * on every change. Every change starts from what is stored, as another tab may have changed it.
 */
@Injectable({
  providedIn: 'root'
})
export class FolderService {
  private data = signal<FolderData>(readStored());

  /** By name. */
  folders = computed(() => [...this.data().folders].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
  /** Why the last change (here, or of the videos put in a folder) was not made. */
  error = signal<string | null>(null);

  private byId = computed(() => new Map(this.data().folders.map(f => [f.id, f])));

  constructor() {
    // Changes made in other tabs; the key is null when everything was deleted.
    window.addEventListener('storage', ({ key }) => {
      if (key === FOLDERS_KEY || key === null) this.data.set(readStored());
    });
  }

  get(id: string | null): Folder | null {
    return this.byId().get(id!) ?? null;
  }

  folderOf(videoId: string | null): Folder | null {
    return this.get(this.data().videoFolder[videoId!]);
  }

  /** Why a folder can't have that name, or null if it can. `id` is the folder being renamed. */
  nameError(name: string, id?: string): string | null {
    return nameError(this.data(), name, id);
  }

  /** The new folder, with a video in it if given; null if it could not be created. */
  create(name: string, videoId?: string): Folder | null {
    const folder: Folder = { id: newNoteId(), name: name.trim(), createdAt: Date.now() };
    const created = this.change(data => nameError(data, name) ?? {
      folders: [...data.folders, folder],
      videoFolder: videoId ? { ...data.videoFolder, [videoId]: folder.id } : data.videoFolder
    });
    return created ? folder : null;
  }

  rename(id: string, name: string): boolean {
    return this.change(data => missingFolder(data, id) ?? nameError(data, name, id) ?? {
      ...data,
      folders: data.folders.map(f => f.id === id ? { ...f, name: name.trim() } : f)
    });
  }

  /** Its videos are left without a folder. */
  delete(id: string): boolean {
    return this.change(data => ({
      folders: data.folders.filter(f => f.id !== id),
      videoFolder: Object.fromEntries(Object.entries(data.videoFolder).filter(([, folderId]) => folderId !== id))
    }));
  }

  /** Moves the videos to a folder: all of them or, if it can't be done, none. */
  move(videoIds: string[], folderId: string): boolean {
    return this.change(data => missingFolder(data, folderId) ?? {
      ...data,
      videoFolder: { ...data.videoFolder, ...Object.fromEntries(videoIds.map(id => [id, folderId])) }
    });
  }

  /** Takes the videos out of their folders. */
  remove(videoIds: string[]): boolean {
    const ids = new Set(videoIds);
    if (!Object.keys(readStored().videoFolder).some(id => ids.has(id))) return true;
    return this.change(data => ({
      ...data,
      videoFolder: Object.fromEntries(Object.entries(data.videoFolder).filter(([id]) => !ids.has(id)))
    }));
  }

  // --- Backups ---

  /** What goes in a backup; undefined if there are no folders. */
  getBackup(): object | undefined {
    const data = readStored();
    return data.folders.length ? data : undefined;
  }

  /**
   * Adds the folders of a backup to the current ones and puts in them its videos, if they are
   * among the saved ones. Returns how many folders it had, or null if they could not be saved.
   * What doesn't look like a folder is ignored.
   */
  restore(backup: unknown, savedIds: Set<string>): number | null {
    const count = merge(EMPTY, backup).folders.length;
    if (!count) return 0;
    return this.change(data => merge(data, backup, savedIds)) ? count : null;
  }

  // --- Storage ---

  /** Applies a change only if it can be saved. `update` returns the new data, or why it can't be done. */
  private change(update: (data: FolderData) => FolderData | string): boolean {
    const current = readStored();
    const result = update(current);
    if (typeof result === 'string') {
      this.data.set(current);
      this.error.set(result);
      return false;
    }
    try {
      localStorage.setItem(FOLDERS_KEY, JSON.stringify(result));
    } catch (e) {
      console.error('Error saving the folders', e);
      this.error.set(STORAGE_FULL_ERROR);
      return false;
    }
    this.data.set(result);
    this.error.set(null);
    return true;
  }
}

const EMPTY: FolderData = { folders: [], videoFolder: {} };

function readStored(): FolderData {
  try {
    return merge(EMPTY, JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? 'null'));
  } catch (e) {
    console.error('Error reading the folders', e);
    return EMPTY;
  }
}

function nameError(data: FolderData, name: string, id?: string): string | null {
  if (!name.trim()) return 'Enter a name for the folder.';
  if (data.folders.some(f => f.id !== id && sameName(f.name, name))) return 'There is already a folder with that name.';
  return null;
}

function missingFolder(data: FolderData, id: string): string | null {
  return data.folders.some(f => f.id === id) ? null : 'That folder no longer exists.';
}

/**
 * Adds to `data` the valid folders of any value: those already there, by id or else by name, are
 * joined. Its videos (only `videoIds`, if given) go to the folder they have in it.
 */
function merge(data: FolderData, value: any, videoIds?: Set<string>): FolderData {
  const folders = [...data.folders];
  // Id in the value -> id in the result.
  const ids = new Map<unknown, string>();
  for (const f of Array.isArray(value?.folders) ? value.folders : []) {
    if (typeof f?.id !== 'string' || !FOLDER_ID_RE.test(f.id) || typeof f.name !== 'string' || !f.name.trim()) continue;
    let folder = folders.find(x => x.id === f.id) ?? folders.find(x => sameName(x.name, f.name));
    if (!folder) {
      folder = { id: f.id, name: f.name.trim(), createdAt: isDate(f.createdAt) ? f.createdAt : 0 };
      folders.push(folder);
    }
    ids.set(f.id, folder.id);
  }

  const placed = Object.entries(value?.videoFolder ?? {})
    .filter(([videoId, folderId]) => ids.has(folderId) && (!videoIds || videoIds.has(videoId)))
    .map(([videoId, folderId]) => [videoId, ids.get(folderId)!]);
  return { folders, videoFolder: { ...data.videoFolder, ...Object.fromEntries(placed) } };
}

/** Whether it is a time that can be shown as a date. */
function isDate(value: unknown): value is number {
  return typeof value === 'number' && !Number.isNaN(new Date(value).getTime());
}
