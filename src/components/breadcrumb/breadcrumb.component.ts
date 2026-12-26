import { Component, ChangeDetectionStrategy, inject, input, output, computed } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CdkMenuModule } from '@angular/cdk/menu';
import { AppLinkDirective } from '../../directives/app-link.directive';
import { Folder, FolderService } from '../../services/folder.service';
import { foldersPath } from '../../services/browser-url.service';

/**
 * Where the page is: Home / Folders / folder / title. The last level given is the heading of the
 * page, and the others are links.
 */
@Component({
  selector: 'app-breadcrumb',
  standalone: true,
  imports: [NgTemplateOutlet, CdkMenuModule, AppLinkDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './breadcrumb.component.html'
})
export class BreadcrumbComponent {
  private folderService = inject(FolderService);
  foldersPath = foldersPath;

  /** Whether the page is under Folders. */
  inFolders = input(false);
  folder = input<Folder | null>(null);
  title = input<string>('');

  home = output<void>();
  /** Null for the page with all of them. */
  openFolder = output<string | null>();

  /** To jump to another one. */
  otherFolders = computed(() => this.folderService.folders().filter(f => f.id !== this.folder()?.id));
}
