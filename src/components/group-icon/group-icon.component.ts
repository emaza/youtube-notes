import { Component, ChangeDetectionStrategy, input } from '@angular/core';
import { GroupKind } from '../../services/group.service';

/** Icon of a folder or a collection; its size and color are those of the element. */
@Component({
  selector: 'app-group-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './group-icon.component.html',
  host: { class: 'block shrink-0', 'aria-hidden': 'true' }
})
export class GroupIconComponent {
  kind = input.required<GroupKind>();
}
