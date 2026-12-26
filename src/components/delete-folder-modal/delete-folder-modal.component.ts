import { Component, ChangeDetectionStrategy, inject, input, output, computed, signal } from '@angular/core';
import { ModalComponent } from '../modal/modal.component';
import { FolderService } from '../../services/folder.service';
import { Group } from '../../services/group.service';
import { SessionListService } from '../../services/session-list.service';
import { WorkspaceService } from '../../services/workspace.service';
import { plural } from '../../utils/plural';

/** Deletes a folder, always in two steps: what to delete, and a summary to confirm it. */
@Component({
  selector: 'app-delete-folder-modal',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delete-folder-modal.component.html'
})
export class DeleteFolderModalComponent {
  private folders = inject(FolderService);
  private sessions = inject(SessionListService);
  private workspace = inject(WorkspaceService);
  plural = plural;

  folder = input.required<Group>();

  close = output<void>();

  videos = computed(() => this.sessions.videosIn('folder', this.folder().id));
  deleteVideos = signal(false);
  /** Second step: the videos as they are told in the summary, so nothing else is deleted. */
  summary = signal<{ videoIds: string[]; notes: number } | null>(null);

  next() {
    // Notes may have been written in another tab.
    this.sessions.refresh();
    this.summary.set({
      videoIds: this.videos().map(v => v.videoId),
      notes: this.videos().reduce((total, v) => total + v.noteCount, 0)
    });
  }

  confirm() {
    if (!this.folders.delete(this.folder().id)) return;
    if (this.deleteVideos()) this.workspace.deleteVideos(this.summary()!.videoIds);
    this.close.emit();
  }
}
