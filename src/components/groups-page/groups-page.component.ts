import { Component, ChangeDetectionStrategy, inject, input, output, computed, signal } from '@angular/core';
import { DatePipe, TitleCasePipe } from '@angular/common';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { BreadcrumbComponent } from '../breadcrumb/breadcrumb.component';
import { GroupIconComponent } from '../group-icon/group-icon.component';
import { GroupMenuComponent } from '../group-menu/group-menu.component';
import { GroupVideosComponent } from '../group-videos/group-videos.component';
import { ViewSwitchComponent } from '../view-switch/view-switch.component';
import { GroupKind } from '../../services/group.service';
import { GroupDialogsService } from '../../services/group-dialogs.service';
import { injectGroups } from '../../services/groups';
import { SessionListService } from '../../services/session-list.service';
import { GroupsView, SavedVideoSummary, StorageService } from '../../services/storage.service';
import { GroupsRoute, groupsPath } from '../../services/browser-url.service';
import { plural } from '../../utils/plural';

/** Page with all the folders, or all the collections. */
@Component({
  selector: 'app-groups-page',
  standalone: true,
  imports: [
    DatePipe, TitleCasePipe, AppLinkDirective, BreadcrumbComponent, GroupIconComponent, GroupMenuComponent, GroupVideosComponent, ViewSwitchComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './groups-page.component.html'
})
export class GroupsPageComponent {
  private services = injectGroups();
  private sessions = inject(SessionListService);
  private storage = inject(StorageService);
  dialogs = inject(GroupDialogsService);
  plural = plural;
  groupsPath = groupsPath;
  readonly kinds: readonly GroupKind[] = ['folder', 'collection'];
  readonly views: readonly GroupsView[] = ['grid', 'table', 'preview'];

  kind = input.required<GroupKind>();

  home = output<void>();
  openGroup = output<GroupsRoute>();
  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();

  view = signal<GroupsView>(this.savedView());

  groups = computed(() => this.services[this.kind()].groups().map(group => {
    const videos = this.sessions.videosIn(this.kind(), group.id);
    return { ...group, videoCount: videos.length, noteCount: videos.reduce((total, v) => total + v.noteCount, 0) };
  }));

  // The preview has no room for the videos below the desktop width: there it is only the list.
  private desktop = window.matchMedia('(min-width: 1024px)');
  private previewedId = signal<string | null>(null);
  previewed = computed(() => this.groups().find(g => g.id === this.previewedId()) ?? this.groups()[0]);

  private savedView(): GroupsView {
    const view = this.storage.getAppSettings()?.foldersView;
    return this.views.includes(view!) ? view! : 'grid';
  }

  setView(view: GroupsView) {
    this.view.set(view);
    this.storage.saveAppSettings({ foldersView: view });
  }

  /** One of the list of the preview. */
  onListClick(id: string) {
    if (this.desktop.matches) this.previewedId.set(id);
    else this.openGroup.emit({ kind: this.kind(), id });
  }
}
