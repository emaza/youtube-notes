import { Component, ChangeDetectionStrategy, inject, input } from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { Folder } from '../../services/folder.service';
import { FolderDialogsService } from '../../services/folder-dialogs.service';

/** Button with the actions on a folder. */
@Component({
  selector: 'app-folder-menu',
  standalone: true,
  imports: [CdkMenuModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folder-menu.component.html'
})
export class FolderMenuComponent {
  dialogs = inject(FolderDialogsService);

  folder = input.required<Folder>();
}
