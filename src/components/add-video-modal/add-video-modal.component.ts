import { Component, ChangeDetectionStrategy, DestroyRef, inject, input, output, computed, signal } from '@angular/core';
import { ModalComponent } from '../modal/modal.component';
import { Folder, FolderService } from '../../services/folder.service';
import { SessionListService } from '../../services/session-list.service';
import { extractVideoId, videoTypeOf } from '../../utils/youtube';

/** Puts a video in a folder without opening it: from its link, or one of the saved ones. */
@Component({
  selector: 'app-add-video-modal',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './add-video-modal.component.html'
})
export class AddVideoModalComponent {
  folders = inject(FolderService);
  private sessions = inject(SessionListService);
  private destroyRef = inject(DestroyRef);

  folder = input.required<Folder>();

  close = output<void>();

  link = signal('');
  /** Saved video chosen instead of a link. */
  selected = signal<string | null>(null);
  query = signal('');
  saving = signal(false);
  invalidLink = signal(false);

  /** Saved videos that can be added. */
  others = computed(() => this.sessions.savedVideos().filter(v => this.folders.folderOf(v.videoId)?.id !== this.folder().id));
  filtered = computed(() => {
    const query = this.query().toLowerCase().trim();
    return this.others().filter(v => v.title.toLowerCase().includes(query) || v.channelTitle?.toLowerCase().includes(query));
  });

  videoId = computed(() => this.selected() ?? extractVideoId(this.link().trim()));
  currentFolder = computed(() => this.folders.folderOf(this.videoId()));
  alreadyHere = computed(() => this.currentFolder()?.id === this.folder().id);

  onLink(event: Event) {
    this.link.set((event.target as HTMLInputElement).value);
    this.selected.set(null);
    this.invalidLink.set(false);
  }

  select(videoId: string) {
    this.selected.set(videoId);
    this.link.set('');
    this.invalidLink.set(false);
  }

  async add(event: Event) {
    event.preventDefault();
    const videoId = this.videoId();
    this.invalidLink.set(!videoId);
    if (!videoId || this.alreadyHere() || this.saving()) return;
    this.saving.set(true);
    // The type only counts for videos not saved yet, which always come from a link.
    const added = await this.sessions.addToFolder(videoId, videoTypeOf(this.link()), this.folder().id, () => this.destroyRef.destroyed);
    this.saving.set(false);
    if (added) this.close.emit();
  }
}
