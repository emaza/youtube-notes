import { Component, ChangeDetectionStrategy, input, output } from '@angular/core';
import { GroupsView } from '../../services/storage.service';

/** Buttons to choose how a list is shown. */
@Component({
  selector: 'app-view-switch',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './view-switch.component.html'
})
export class ViewSwitchComponent {
  views = input.required<readonly GroupsView[]>();
  view = input.required<GroupsView>();

  viewChange = output<GroupsView>();

  readonly labels: Record<GroupsView, string> = { grid: 'Grid', table: 'Table', preview: 'Preview' };
}
