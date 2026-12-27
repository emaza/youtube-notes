import { Component, ChangeDetectionStrategy, inject, input, output, computed, signal } from '@angular/core';
import { ModalComponent } from '../modal/modal.component';
import { CollectionService } from '../../services/collection.service';
import { nameError } from '../../services/group.service';
import { SessionListService } from '../../services/session-list.service';
import { WorkspaceService } from '../../services/workspace.service';

/** Chooses the collections of a video, also new ones. Nothing changes until it is saved. */
@Component({
  selector: 'app-collections-modal',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './collections-modal.component.html'
})
export class CollectionsModalComponent {
  collections = inject(CollectionService);
  private sessions = inject(SessionListService);
  private workspace = inject(WorkspaceService);

  videoId = input.required<string>();

  close = output<void>();

  title = computed(() => this.sessions.savedVideos().find(v => v.videoId === this.videoId())?.title);
  /** Only what was changed here, as the rest may change in another tab. */
  private changes = signal<ReadonlyMap<string, boolean>>(new Map());
  created = signal<{ name: string; checked: boolean }[]>([]);
  newName = signal('');
  error = signal<string | null>(null);

  isChecked(id: string): boolean {
    return this.changes().get(id) ?? this.collections.has(this.videoId(), id);
  }

  toggle(id: string) {
    this.changes.set(new Map(this.changes()).set(id, !this.isChecked(id)));
  }

  toggleCreated(name: string) {
    this.created.update(list => list.map(c => c.name === name ? { ...c, checked: !c.checked } : c));
  }

  onNewName(event: Event) {
    this.newName.set((event.target as HTMLInputElement).value);
    this.error.set(null);
  }

  /** Adds the new one to the list; returns whether its name is valid. */
  create(): boolean {
    this.error.set(nameError('collection', [...this.collections.groups(), ...this.created()], this.newName()));
    if (this.error()) return false;
    this.created.update(list => [...list, { name: this.newName().trim(), checked: true }]);
    this.newName.set('');
    return true;
  }

  save() {
    // A name written but not added yet.
    if (this.newName().trim() && !this.create()) return;
    const ids = this.collections.groups().map(c => c.id);
    const changed = ids.filter(id => this.isChecked(id) !== this.collections.has(this.videoId(), id));
    const add = changed.filter(id => this.isChecked(id));
    const remove = changed.filter(id => !this.isChecked(id));
    const create = this.created().filter(c => c.checked).map(c => c.name);
    if (changed.length || create.length) {
      this.saveOpenVideo();
      if (!this.collections.update(this.videoId(), { add, remove, create })) return;
    }
    this.close.emit();
  }

  /** The open video is not saved yet if its title could not be found. */
  private saveOpenVideo() {
    if (this.videoId() !== this.workspace.videoId() || this.sessions.savedIds().has(this.videoId())) return;
    this.workspace.saveCurrentState();
    this.sessions.refresh();
  }
}
