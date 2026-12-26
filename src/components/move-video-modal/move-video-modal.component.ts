import { Component, ChangeDetectionStrategy, inject, input, output, computed, linkedSignal } from '@angular/core';
import { ModalComponent } from '../modal/modal.component';
import { FolderService } from '../../services/folder.service';
import { SessionListService } from '../../services/session-list.service';

/** Chooses the folder of a video, or none. */
@Component({
  selector: 'app-move-video-modal',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './move-video-modal.component.html'
})
export class MoveVideoModalComponent {
  folders = inject(FolderService);
  private sessions = inject(SessionListService);

  videoId = input.required<string>();

  close = output<void>();
  newFolder = output<void>();

  title = computed(() => this.sessions.savedVideos().find(v => v.videoId === this.videoId())?.title);
  /** Null for none. */
  selected = linkedSignal<string | null>(() => this.folders.folderOf(this.videoId())?.id ?? null);

  move() {
    const folderId = this.selected();
    const moved = folderId ? this.folders.move([this.videoId()], folderId) : this.folders.remove([this.videoId()]);
    if (moved) this.close.emit();
  }
}
