
import { Component, ChangeDetectionStrategy, inject, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SavedVideoSummary } from '../../services/storage.service';
import { FolderService } from '../../services/folder.service';
import { FolderDialogsService } from '../../services/folder-dialogs.service';

@Component({
  selector: 'app-session-list',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './session-list.component.html'
})
export class SessionListComponent {
  folders = inject(FolderService);
  dialogs = inject(FolderDialogsService);

  videos = input.required<SavedVideoSummary[]>();
  currentPage = input.required<number>();
  totalPages = input.required<number>();
  searchQuery = input.required<string>();
  typeFilter = input.required<'all' | 'video' | 'short'>();
  noFolderOnly = input.required<boolean>();

  searchQueryChange = output<string>();
  filterTypeChange = output<'all' | 'video' | 'short'>();
  noFolderOnlyChange = output<boolean>();
  /** Null for the page with all of them. */
  openFolder = output<string | null>();
  selectVideo = output<SavedVideoSummary>();
  deleteVideo = output<string>();
  pageChange = output<number>();

  onSearchInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.searchQueryChange.emit(input.value);
  }
}
