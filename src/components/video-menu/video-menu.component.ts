import { Component, ChangeDetectionStrategy, inject, input, output } from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { Group, GroupKind } from '../../services/group.service';
import { GroupDialogsService } from '../../services/group-dialogs.service';
import { injectGroups } from '../../services/groups';
import { SavedVideoSummary } from '../../services/storage.service';

/** Button with the actions on a video of a folder or collection. */
@Component({
  selector: 'app-video-menu',
  standalone: true,
  imports: [CdkMenuModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './video-menu.component.html'
})
export class VideoMenuComponent {
  groups = injectGroups();
  dialogs = inject(GroupDialogsService);

  video = input.required<SavedVideoSummary>();
  /** What it is shown in. */
  kind = input.required<GroupKind>();
  group = input.required<Group>();

  deleteVideo = output<string>();
}
