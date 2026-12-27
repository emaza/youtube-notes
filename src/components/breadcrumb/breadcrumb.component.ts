import { Component, ChangeDetectionStrategy, input, output, computed } from '@angular/core';
import { NgTemplateOutlet, TitleCasePipe } from '@angular/common';
import { CdkMenuModule } from '@angular/cdk/menu';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { Group, GroupKind } from '../../services/group.service';
import { injectGroups } from '../../services/groups';
import { GroupsRoute, groupsPath } from '../../services/browser-url.service';

/**
 * Where the page is: Home / Folders / folder / title, or the same with Collections. The last level given is the heading of the
 * page, and the others are links.
 */
@Component({
  selector: 'app-breadcrumb',
  standalone: true,
  imports: [TitleCasePipe, NgTemplateOutlet, CdkMenuModule, AppLinkDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './breadcrumb.component.html'
})
export class BreadcrumbComponent {
  private groups = injectGroups();
  groupsPath = groupsPath;

  /** What the page is under, if it is under Folders or Collections. */
  kind = input<GroupKind | null>(null);
  group = input<Group | null>(null);
  title = input<string>('');

  home = output<void>();
  openGroup = output<GroupsRoute>();

  /** To jump to another one. */
  others = computed(() => this.kind() ? this.groups[this.kind()!].groups().filter(g => g.id !== this.group()?.id) : []);
}
