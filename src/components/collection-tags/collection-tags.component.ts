import { Component, ChangeDetectionStrategy, inject, input, output, computed } from '@angular/core';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { CollectionService } from '../../services/collection.service';
import { GroupDialogsService } from '../../services/group-dialogs.service';
import { GroupsRoute, groupsPath } from '../../services/browser-url.service';

/** The collections of a video, as links to them. */
@Component({
  selector: 'app-collection-tags',
  standalone: true,
  imports: [AppLinkDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './collection-tags.component.html'
})
export class CollectionTagsComponent {
  private collections = inject(CollectionService);
  dialogs = inject(GroupDialogsService);
  groupsPath = groupsPath;

  videoId = input.required<string>();
  /** How many are shown; the rest are only counted. */
  max = input(Infinity);

  openGroup = output<GroupsRoute>();

  private all = computed(() => this.collections.groupsOf(this.videoId()));
  shown = computed(() => this.all().slice(0, this.max()));
  rest = computed(() => this.all().slice(this.max()).map(c => c.name));
}
