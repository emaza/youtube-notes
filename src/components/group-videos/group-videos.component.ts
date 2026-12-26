import { Component, ChangeDetectionStrategy, inject, input, output, computed } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { CollectionTagsComponent } from '../collection-tags/collection-tags.component';
import { VideoMenuComponent } from '../video-menu/video-menu.component';
import { FolderService } from '../../services/folder.service';
import { Group, GroupKind } from '../../services/group.service';
import { SessionListService } from '../../services/session-list.service';
import { GroupsView, SavedVideoSummary } from '../../services/storage.service';
import { GroupsRoute, groupsPath, videoPath } from '../../services/browser-url.service';
import { plural } from '../../utils/plural';

/** The videos of a folder or collection, with the actions on each one. */
@Component({
  selector: 'app-group-videos',
  standalone: true,
  imports: [DatePipe, AppLinkDirective, CollectionTagsComponent, VideoMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './group-videos.component.html'
})
export class GroupVideosComponent {
  private sessions = inject(SessionListService);
  folders = inject(FolderService);
  plural = plural;
  videoPath = videoPath;
  groupsPath = groupsPath;

  kind = input.required<GroupKind>();
  group = input.required<Group>();
  view = input<GroupsView>('grid');

  openGroup = output<GroupsRoute>();
  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();

  videos = computed(() => this.sessions.videosIn(this.kind(), this.group().id));
}
