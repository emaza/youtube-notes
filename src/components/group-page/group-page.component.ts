import { Component, ChangeDetectionStrategy, inject, input, output, computed, signal } from '@angular/core';
import { TitleCasePipe } from '@angular/common';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { BreadcrumbComponent } from '../breadcrumb/breadcrumb.component';
import { GroupVideosComponent } from '../group-videos/group-videos.component';
import { ViewSwitchComponent } from '../view-switch/view-switch.component';
import { GroupKind } from '../../services/group.service';
import { GroupDialogsService } from '../../services/group-dialogs.service';
import { injectGroups } from '../../services/groups';
import { SessionListService } from '../../services/session-list.service';
import { GroupsView, SavedVideoSummary, StorageService } from '../../services/storage.service';
import { GroupsRoute, groupsPath } from '../../services/browser-url.service';
import { plural } from '../../utils/plural';

/** Page of a folder or collection. */
@Component({
  selector: 'app-group-page',
  standalone: true,
  imports: [TitleCasePipe, AppLinkDirective, BreadcrumbComponent, GroupVideosComponent, ViewSwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './group-page.component.html'
})
export class GroupPageComponent {
  private groups = injectGroups();
  private sessions = inject(SessionListService);
  private storage = inject(StorageService);
  dialogs = inject(GroupDialogsService);
  plural = plural;
  groupsPath = groupsPath;
  readonly views: readonly GroupsView[] = ['grid', 'table'];

  kind = input.required<GroupKind>();
  groupId = input.required<string>();

  home = output<void>();
  openGroup = output<GroupsRoute>();
  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();

  group = computed(() => this.groups[this.kind()].get(this.groupId()));
  videoCount = computed(() => this.sessions.videosIn(this.kind(), this.groupId()).length);
  view = signal<GroupsView>(this.storage.getAppSettings()?.videosView === 'table' ? 'table' : 'grid');

  setView(view: GroupsView) {
    this.view.set(view);
    this.storage.saveAppSettings({ videosView: view });
  }
}
