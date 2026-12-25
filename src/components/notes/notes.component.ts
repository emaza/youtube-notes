import { Component, ChangeDetectionStrategy, input, output, signal, computed, effect, inject, DestroyRef, viewChild, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { PersistPanelDirective } from '../../directives/persist-panel.directive';
import { markdownToHtml } from '../../utils/markdown';
import { SpeechService } from '../../services/speech.service';
import { StorageService } from '../../services/storage.service';
import { markdownSlice, rangeText } from '../../utils/speech-text';
import { Note, NoteDraft, NoteEdit, NotesOrder, formatTime, sortNotes } from '../../utils/notes';
import { SpeechControlsComponent } from '../speech-controls/speech-controls.component';
import { ConfirmationModalComponent } from '../confirmation-modal/confirmation-modal.component';

// Between notes when they are read together.
const NOTE_SEPARATOR = '\n\n';

const DRAFT = 'draft';

/** Cursor or selection in the new note's editor (`DRAFT`) or in the one of a note (its id). */
interface EditorSelection {
  editor: string;
  start: number;
  end: number;
}

@Component({
  selector: 'app-notes',
  standalone: true,
  imports: [CommonModule, DragDropModule, PersistPanelDirective, SpeechControlsComponent, ConfirmationModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notes.component.html'
})
export class NotesComponent {
  /** Saved notes, in creation order. */
  notes = input.required<Note[]>();
  draft = input.required<NoteDraft>();
  /** Note being edited, with its unsaved text. */
  edit = input<NoteEdit | null>(null);
  saveFailed = input(false);
  videoId = input<string | null>(null);
  /** Layout the panel lives in ('video' | 'short'); positions are remembered per layout. */
  layout = input('video');
  /** Settings language, used for the reading voice. */
  language = input('es');

  draftChange = output<string>();
  removeDraftTime = output<void>();
  addNote = output<void>();
  /** The text of the note being edited, or null to discard the changes. */
  editChange = output<NoteEdit | null>();
  saveEdit = output<void>();
  deleteNote = output<string>();
  /** Second of the video to go to. */
  seek = output<number>();

  toHtml = markdownToHtml;
  formatTime = formatTime;

  private speech = inject(SpeechService);
  private storage = inject(StorageService);
  private list = viewChild<ElementRef<HTMLElement>>('list');

  order = signal<NotesOrder>(this.storage.getAppSettings()?.notesOrder ?? 'newest');
  sortedNotes = computed(() => sortNotes(this.notes(), this.order()));
  noteToDelete = signal<string | null>(null);

  /** Last cursor or selection in an editor (kept while it isn't focused). */
  private editorSelection = signal<EditorSelection | null>(null);

  /** Everything that can be read, as shown: the new note and the saved ones, with unsaved changes. */
  private readable = computed(() => {
    const edit = this.edit();
    return [
      { id: DRAFT, text: this.draft().text },
      ...this.sortedNotes().map(({ id, text }) => ({ id, text: edit?.id === id ? edit.text : text }))
    ].filter(n => n.text.trim());
  });
  allText = computed(() => this.readable().map(n => n.text).join(NOTE_SEPARATOR));

  /** Notes from the cursor or selection: the one marked in the list, or an editor's. */
  passage = computed(() => {
    const list = this.list()?.nativeElement;
    const point = this.speech.startPoint();
    // Read again when the list changes, as the marked text may be gone.
    const all = this.allText();
    if (list && point?.el === list && list.contains(point.range.startContainer)) return rangeText(list, point.range);

    const selection = this.editorSelection();
    if (!selection) return null;
    let offset = 0;
    for (const { id, text } of this.readable()) {
      if (id === selection.editor) {
        const { start, end } = selection;
        // After typing, the cursor is at the end: nothing to read from there, so everything is read.
        if (start === end && !text.slice(start).trim()) return null;
        return markdownSlice(all, offset + start, end > start ? offset + end : undefined);
      }
      offset += text.length + NOTE_SEPARATOR.length;
    }
    return null;
  });

  constructor() {
    effect(() => {
      this.videoId();
      this.editorSelection.set(null);
      this.noteToDelete.set(null);
    });

    // Stop reading the notes (this panel is the speech owner) when the video is closed.
    inject(DestroyRef).onDestroy(() => {
      if (this.speech.speaking() === this) this.speech.stop();
    });
  }

  onDraftInput(event: Event) {
    this.draftChange.emit((event.target as HTMLTextAreaElement).value);
    this.onEditorSelection(event);
  }

  onEditInput(event: Event, id: string) {
    this.editChange.emit({ id, text: (event.target as HTMLTextAreaElement).value });
    this.onEditorSelection(event, id);
  }

  onEditorSelection(event: Event, editor = DRAFT) {
    const { selectionStart: start, selectionEnd: end } = event.target as HTMLTextAreaElement;
    this.clearListPoint();
    this.editorSelection.set({ editor, start, end });
  }

  startEdit({ id, text }: Note) {
    this.clearStart();
    this.editChange.emit({ id, text });
  }

  /** Read from the beginning again. */
  clearStart() {
    this.clearListPoint();
    this.editorSelection.set(null);
  }

  setOrder(event: Event) {
    const order = (event.target as HTMLSelectElement).value as NotesOrder;
    this.order.set(order);
    this.storage.saveAppSettings({ notesOrder: order });
  }

  confirmDelete() {
    const id = this.noteToDelete();
    this.noteToDelete.set(null);
    if (id === null) return;
    this.clearStart();
    this.deleteNote.emit(id);
  }

  private clearListPoint() {
    const list = this.list()?.nativeElement;
    if (list && this.speech.startPoint()?.el === list) this.speech.clearStartPoint();
  }
}
