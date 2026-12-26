import { Component, ChangeDetectionStrategy, inject, input, output, computed } from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { Folder, FolderService } from '../../services/folder.service';
import { FolderDialogsService } from '../../services/folder-dialogs.service';
import { SessionListService } from '../../services/session-list.service';
import { SavedVideoSummary } from '../../services/storage.service';
import { videoPath } from '../../services/browser-url.service';
import { plural } from '../../utils/plural';

/** The videos of a folder, with the actions on each one. */
@Component({
  selector: 'app-folder-videos',
  standalone: true,
  imports: [CdkMenuModule, AppLinkDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folder-videos.component.html'
})
export class FolderVideosComponent {
  private sessions = inject(SessionListService);
  folders = inject(FolderService);
  dialogs = inject(FolderDialogsService);
  plural = plural;
  videoPath = videoPath;

  folder = input.required<Folder>();

  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();

  videos = computed(() => this.sessions.byFolder().get(this.folder().id) ?? []);
}
