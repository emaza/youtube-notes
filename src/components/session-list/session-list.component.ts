
import { Component, ChangeDetectionStrategy, inject, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SavedVideoSummary } from '../../services/storage.service';
import { FolderService } from '../../services/folder.service';
import { GroupDialogsService } from '../../services/group-dialogs.service';
import { GroupsRoute } from '../../services/browser-url.service';
import { CollectionTagsComponent } from '../collection-tags/collection-tags.component';
import { GroupIconComponent } from '../group-icon/group-icon.component';

@Component({
  selector: 'app-session-list',
  standalone: true,
  imports: [CommonModule, CollectionTagsComponent, GroupIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './session-list.component.html'
})
export class SessionListComponent {
  folders = inject(FolderService);
  dialogs = inject(GroupDialogsService);

  videos = input.required<SavedVideoSummary[]>();
  currentPage = input.required<number>();
  totalPages = input.required<number>();
  searchQuery = input.required<string>();
  typeFilter = input.required<'all' | 'video' | 'short'>();
  noFolderOnly = input.required<boolean>();

  searchQueryChange = output<string>();
  filterTypeChange = output<'all' | 'video' | 'short'>();
  noFolderOnlyChange = output<boolean>();
  openGroup = output<GroupsRoute>();
  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();
  pageChange = output<number>();

  onSearchInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.searchQueryChange.emit(input.value);
  }
}
