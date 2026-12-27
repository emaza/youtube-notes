import { WritableSignal, computed, signal } from '@angular/core';
import { newNoteId } from '../utils/notes';

/** Folders and collections: both are named groups of saved videos. */
export type GroupKind = 'folder' | 'collection';

export interface Group {
  id: string;
  name: string;
  createdAt: number;
}

interface GroupData {
  groups: Group[];
  /** Ids of the groups of each video. */
  videoGroups: Record<string, string[]>;
}

/** How they are kept in localStorage and in the backups. */
interface GroupFormat {
  key: string;
  groupsField: string;
  videosField: string;
  /** A video is in one at most, and its id is stored instead of a list. */
  single: boolean;
}

// What fits in /folders/ID as it is.
const GROUP_ID_RE = /^[\w-]+$/;

export const STORAGE_FULL_ERROR = 'It could not be saved: the browser storage is full or blocked.';

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const newGroup = (name: string): Group => ({ id: newNoteId(), name: name.trim(), createdAt: Date.now() });

/**
 * Groups of the saved videos. They are kept apart from the videos, whose data is rewritten whole
 * on every change. Every change starts from what is stored, as another tab may have changed it.
 */
export abstract class GroupService {
  private data: WritableSignal<GroupData>;

  /** By name. */
  groups = computed(() => [...this.data().groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
  /** Why the last change (here, or of the videos put in a group) was not made. */
  error = signal<string | null>(null);

  private byId = computed(() => new Map(this.data().groups.map(g => [g.id, g])));

  constructor(readonly kind: GroupKind, private format: GroupFormat) {
    this.data = signal(this.readStored());
    // Changes made in other tabs; the key is null when everything was deleted.
    window.addEventListener('storage', ({ key }) => {
      if (key === format.key || key === null) this.data.set(this.readStored());
    });
  }

  get(id: string | null): Group | null {
    return this.byId().get(id!) ?? null;
  }

  /** The groups of a video, by name. */
  groupsOf(videoId: string | null): Group[] {
    const ids = groupIds(this.data().videoGroups, videoId!);
    return ids.length ? this.groups().filter(g => ids.includes(g.id)) : [];
  }

  has(videoId: string | null, groupId: string): boolean {
    return groupIds(this.data().videoGroups, videoId!).includes(groupId);
  }

  /** Why a group can't have that name, or null if it can. `id` is the group being renamed. */
  nameError(name: string, id?: string): string | null {
    return nameError(this.kind, this.data().groups, name, id);
  }

  /** The new group, with a video in it if given; null if it could not be created. */
  create(name: string, videoId?: string): Group | null {
    const group = newGroup(name);
    const created = this.change(data => nameError(this.kind, data.groups, name) ?? {
      groups: [...data.groups, group],
      videoGroups: videoId ? this.place(data.videoGroups, [[videoId, [group.id]]]) : data.videoGroups
    });
    return created ? group : null;
  }

  rename(id: string, name: string): boolean {
    return this.change(data => this.missing(data, id) ?? nameError(this.kind, data.groups, name, id) ?? {
      ...data,
      groups: data.groups.map(g => g.id === id ? { ...g, name: name.trim() } : g)
    });
  }

  /** Its videos are kept, out of it. */
  delete(id: string): boolean {
    return this.change(data => ({
      groups: data.groups.filter(g => g.id !== id),
      videoGroups: mapValues(data.videoGroups, (_, ids) => ids.filter(x => x !== id))
    }));
  }

  /** Puts the videos in a group: all of them or, if it can't be done, none. */
  add(videoIds: string[], groupId: string): boolean {
    return this.change(data => this.missing(data, groupId) ?? {
      ...data,
      videoGroups: this.place(data.videoGroups, videoIds.map(id => [id, [groupId]]))
    });
  }

  /** Takes the videos out of a group or, without it, out of all of them. */
  remove(videoIds: string[], groupId?: string): boolean {
    const stored = this.readStored();
    const leaves = (id: string) => !groupId || id === groupId;
    if (!videoIds.some(id => groupIds(stored.videoGroups, id).some(leaves))) return true;
    return this.change(data => ({
      ...data,
      videoGroups: mapValues(data.videoGroups, (videoId, ids) => videoIds.includes(videoId) ? ids.filter(id => !leaves(id)) : ids)
    }));
  }

  // --- Backups ---

  /** What goes in a backup; undefined if there are none. */
  getBackup(): object | undefined {
    const data = this.readStored();
    return data.groups.length ? this.encode(data) : undefined;
  }

  /**
   * Adds the groups of a backup to the current ones and puts in them its videos, if they are
   * among the saved ones. Returns how many groups it had, or null if they could not be saved.
   * What doesn't look like a group is ignored.
   */
  restore(backup: unknown, savedIds: Set<string>): number | null {
    const count = this.merge(EMPTY, backup).groups.length;
    if (!count) return 0;
    return this.change(data => this.merge(data, backup, savedIds)) ? count : null;
  }

  // --- Storage ---

  /** Applies a change only if it can be saved. `update` returns the new data, or why it can't be done. */
  protected change(update: (data: GroupData) => GroupData | string): boolean {
    const current = this.readStored();
    const result = update(current);
    if (typeof result === 'string') {
      this.data.set(current);
      this.error.set(result);
      return false;
    }
    try {
      localStorage.setItem(this.format.key, JSON.stringify(this.encode(result)));
    } catch (e) {
      console.error(`Error saving the ${this.kind}s`, e);
      this.error.set(STORAGE_FULL_ERROR);
      return false;
    }
    this.data.set(result);
    this.error.set(null);
    return true;
  }

  protected missing(data: GroupData, id: string): string | null {
    return data.groups.some(g => g.id === id) ? null : `That ${this.kind} no longer exists.`;
  }

  /** Adds groups to those of some videos, or replaces them if a video can only be in one. */
  protected place(videoGroups: GroupData['videoGroups'], added: [videoId: string, groupIds: string[]][]): GroupData['videoGroups'] {
    return {
      ...videoGroups,
      ...Object.fromEntries(added.map(([videoId, ids]) =>
        [videoId, this.format.single ? ids : [...new Set([...groupIds(videoGroups, videoId), ...ids])]]))
    };
  }

  private encode({ groups, videoGroups }: GroupData): object {
    const videos = Object.entries(videoGroups).filter(([, ids]) => ids.length);
    return {
      [this.format.groupsField]: groups,
      [this.format.videosField]: Object.fromEntries(videos.map(([videoId, ids]) => [videoId, this.format.single ? ids[0] : ids]))
    };
  }

  private readStored(): GroupData {
    try {
      return this.merge(EMPTY, JSON.parse(localStorage.getItem(this.format.key) ?? 'null'));
    } catch (e) {
      console.error(`Error reading the ${this.kind}s`, e);
      return EMPTY;
    }
  }

  /**
   * Adds to `data` the valid groups of any value: those already there, by id or else by name, are
   * joined. Its videos (only `videoIds`, if given) are put in the groups they have in it.
   */
  private merge(data: GroupData, value: any, videoIds?: Set<string>): GroupData {
    const groups = [...data.groups];
    // Id in the value -> id in the result.
    const ids = new Map<unknown, string>();
    const values = value?.[this.format.groupsField];
    for (const g of Array.isArray(values) ? values : []) {
      if (typeof g?.id !== 'string' || !GROUP_ID_RE.test(g.id) || typeof g.name !== 'string' || !g.name.trim()) continue;
      let group = groups.find(x => x.id === g.id) ?? groups.find(x => sameName(x.name, g.name));
      if (!group) {
        group = { id: g.id, name: g.name.trim(), createdAt: isDate(g.createdAt) ? g.createdAt : 0 };
        groups.push(group);
      }
      ids.set(g.id, group.id);
    }

    const placed = Object.entries(value?.[this.format.videosField] ?? {})
      .filter(([videoId]) => !videoIds || videoIds.has(videoId))
      .map(([videoId, of]): [string, string[]] => {
        const list = this.format.single ? [of] : Array.isArray(of) ? of : [];
        return [videoId, [...new Set(list.filter(id => ids.has(id)).map(id => ids.get(id)!))]];
      })
      .filter(([, list]) => list.length);
    return { groups, videoGroups: this.place(data.videoGroups, placed) };
  }
}

const EMPTY: GroupData = { groups: [], videoGroups: {} };

/** `groups` may include some that are not saved yet. */
export function nameError(kind: GroupKind, groups: { id?: string; name: string }[], name: string, id?: string): string | null {
  if (!name.trim()) return `Enter a name for the ${kind}.`;
  if (groups.some(g => (!id || g.id !== id) && sameName(g.name, name))) return `There is already a ${kind} with that name.`;
  return null;
}

// Any word can be the id of a video, also "constructor".
function groupIds(videoGroups: GroupData['videoGroups'], videoId: string): string[] {
  return Object.hasOwn(videoGroups, videoId) ? videoGroups[videoId] : [];
}

function mapValues(videoGroups: GroupData['videoGroups'], map: (videoId: string, ids: string[]) => string[]): GroupData['videoGroups'] {
  return Object.fromEntries(Object.entries(videoGroups).map(([videoId, ids]) => [videoId, map(videoId, ids)]));
}

/** Whether it is a time that can be shown as a date. */
function isDate(value: unknown): value is number {
  return typeof value === 'number' && !Number.isNaN(new Date(value).getTime());
}
