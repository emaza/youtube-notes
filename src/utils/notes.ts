/** One note of a video. */
export interface Note {
  id: string;
  /** Markdown. */
  text: string;
  /** Second of the video the note is about; null when it has no timestamp. */
  time: number | null;
  createdAt: number;
}

/** New note being written, not saved in the list yet. */
export interface NoteDraft {
  text: string;
  time: number | null;
}

/** Unsaved changes to the text of an existing note. */
export interface NoteEdit {
  id: string;
  text: string;
}

export type NotesOrder = 'newest' | 'oldest' | 'time';

export const EMPTY_DRAFT: NoteDraft = { text: '', time: null };

// Fixed, so reading the same old data again always gives the same note.
const LEGACY_NOTE_ID = 'legacy';

export function newNoteId(): string {
  // Not crypto.randomUUID(): it doesn't exist on plain http (e.g. a LAN address).
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Notes of a saved video in any format: the current list, or the single text used by older
 * versions and backups, kept whole as one note without timestamp. Applying it again to its own
 * result changes nothing.
 */
export function normalizeNotes(value: unknown, savedAt = 0): Note[] {
  if (typeof value === 'string') {
    return value.trim() ? [{ id: LEGACY_NOTE_ID, text: value, time: null, createdAt: savedAt }] : [];
  }
  if (!Array.isArray(value)) return [];

  const ids = new Set<string>();
  return value.filter(n => typeof n?.text === 'string').map((n, i) => {
    let id = typeof n.id === 'string' && n.id ? n.id : `note-${i}`;
    while (ids.has(id)) id += `-${i}`;
    ids.add(id);
    return { id, text: n.text, time: normalizeTime(n.time), createdAt: Number.isFinite(n.createdAt) ? n.createdAt : savedAt };
  });
}

export function normalizeDraft(value: any): NoteDraft {
  return typeof value?.text === 'string' ? { text: value.text, time: normalizeTime(value.time) } : EMPTY_DRAFT;
}

/** Null when there is no pending edit or its note no longer exists. */
export function normalizeEdit(value: any, notes: Note[]): NoteEdit | null {
  return typeof value?.text === 'string' && notes.some(n => n.id === value.id) ? { id: value.id, text: value.text } : null;
}

/** Sorted copy; `notes` is in creation order. By time, notes without timestamp go last. */
export function sortNotes(notes: Note[], order: NotesOrder): Note[] {
  if (order === 'newest') return [...notes].reverse();
  if (order === 'oldest') return [...notes];
  return [...notes].sort((a, b) => {
    if (a.time === null || b.time === null) return Number(a.time === null) - Number(b.time === null);
    return a.time - b.time;
  });
}

/** Seconds as `m:ss` or `h:mm:ss`. */
export function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = String(Math.floor(seconds) % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function normalizeTime(time: unknown): number | null {
  return typeof time === 'number' && Number.isFinite(time) && time >= 0 ? Math.floor(time) : null;
}
