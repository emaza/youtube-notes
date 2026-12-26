import { Component, ChangeDetectionStrategy, inject, input, output, computed } from '@angular/core';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { BreadcrumbComponent } from '../breadcrumb/breadcrumb.component';
import { FolderVideosComponent } from '../folder-videos/folder-videos.component';
import { FolderService } from '../../services/folder.service';
import { FolderDialogsService } from '../../services/folder-dialogs.service';
import { SessionListService } from '../../services/session-list.service';
import { SavedVideoSummary } from '../../services/storage.service';
import { foldersPath } from '../../services/browser-url.service';
import { plural } from '../../utils/plural';

/** Page of a folder. */
@Component({
  selector: 'app-folder-page',
  standalone: true,
  imports: [AppLinkDirective, BreadcrumbComponent, FolderVideosComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folder-page.component.html'
})
export class FolderPageComponent {
  private folders = inject(FolderService);
  private sessions = inject(SessionListService);
  dialogs = inject(FolderDialogsService);
  plural = plural;
  foldersPath = foldersPath;

  folderId = input.required<string>();

  home = output<void>();
  openFolder = output<string | null>();
  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();

  folder = computed(() => this.folders.get(this.folderId()));
  videoCount = computed(() => this.sessions.byFolder().get(this.folderId())?.length ?? 0);
}
