import { Component, ChangeDetectionStrategy, inject, output, computed, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { BreadcrumbComponent } from '../breadcrumb/breadcrumb.component';
import { FolderMenuComponent } from '../folder-menu/folder-menu.component';
import { FolderVideosComponent } from '../folder-videos/folder-videos.component';
import { FolderService } from '../../services/folder.service';
import { FolderDialogsService } from '../../services/folder-dialogs.service';
import { SessionListService } from '../../services/session-list.service';
import { FoldersView, SavedVideoSummary, StorageService } from '../../services/storage.service';
import { foldersPath } from '../../services/browser-url.service';
import { plural } from '../../utils/plural';

/** Page with all the folders. */
@Component({
  selector: 'app-folders-page',
  standalone: true,
  imports: [DatePipe, AppLinkDirective, BreadcrumbComponent, FolderMenuComponent, FolderVideosComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folders-page.component.html'
})
export class FoldersPageComponent {
  private folderService = inject(FolderService);
  private sessions = inject(SessionListService);
  private storage = inject(StorageService);
  dialogs = inject(FolderDialogsService);
  plural = plural;
  foldersPath = foldersPath;
  readonly views: { id: FoldersView; label: string }[] = [{ id: 'grid', label: 'Grid' }, { id: 'preview', label: 'Preview' }];

  home = output<void>();
  openFolder = output<string | null>();
  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();

  tab = signal<'folders' | 'collections'>('folders');
  view = signal<FoldersView>(this.storage.getAppSettings()?.foldersView === 'preview' ? 'preview' : 'grid');

  folders = computed(() => this.folderService.folders().map(folder => {
    const videos = this.sessions.byFolder().get(folder.id) ?? [];
    return { ...folder, videoCount: videos.length, noteCount: videos.reduce((total, v) => total + v.noteCount, 0) };
  }));

  // The preview has no room for the videos below the desktop width: there it is only the list.
  private desktop = window.matchMedia('(min-width: 1024px)');
  private previewedId = signal<string | null>(null);
  previewed = computed(() => this.folders().find(f => f.id === this.previewedId()) ?? this.folders()[0]);

  setView(view: FoldersView) {
    this.view.set(view);
    this.storage.saveAppSettings({ foldersView: view });
  }

  /** A folder of the list of the preview. */
  onListClick(id: string) {
    if (this.desktop.matches) this.previewedId.set(id);
    else this.openFolder.emit(id);
  }
}
