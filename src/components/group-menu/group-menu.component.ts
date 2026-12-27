import { Component, ChangeDetectionStrategy, inject, input } from '@angular/core';
import { TitleCasePipe } from '@angular/common';
import { CdkMenuModule } from '@angular/cdk/menu';
import { Group, GroupKind } from '../../services/group.service';
import { GroupDialogsService } from '../../services/group-dialogs.service';

/** Button with the actions on a folder or collection. */
@Component({
  selector: 'app-group-menu',
  standalone: true,
  imports: [TitleCasePipe, CdkMenuModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './group-menu.component.html'
})
export class GroupMenuComponent {
  dialogs = inject(GroupDialogsService);

  kind = input.required<GroupKind>();
  group = input.required<Group>();
}
