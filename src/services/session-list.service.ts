import { Injectable, Signal, signal, computed, inject } from '@angular/core';
import { StorageService, SavedVideoSummary, VideoType } from './storage.service';
import { FolderService } from './folder.service';
import { GroupKind, STORAGE_FULL_ERROR } from './group.service';
import { injectGroups } from './groups';
import { VideoMetadataService } from './video-metadata.service';

export type SessionTypeFilter = 'all' | 'video' | 'short';

/** Saved sessions, and how the home page shows them: search, filters and pagination. */
@Injectable({
  providedIn: 'root'
})
export class SessionListService {
  private storageService = inject(StorageService);
  private folders = inject(FolderService);
  private groups = injectGroups();
  private metadata = inject(VideoMetadataService);

  savedVideos = signal<SavedVideoSummary[]>([]);
  searchQuery = signal<string>('');
  typeFilter = signal<SessionTypeFilter>('all');
  noFolderOnly = signal(false);
  currentPage = signal(1);
  readonly ITEMS_PER_PAGE = 12;

  filteredVideos = computed(() => {
    const query = this.searchQuery().toLowerCase().trim();
    const type = this.typeFilter();
    let items = this.savedVideos();

    if (type !== 'all') {
      items = items.filter(v => v.type === type);
    }

    if (this.noFolderOnly()) {
      items = items.filter(v => !this.folders.folderOf(v.videoId));
    }

    if (!query) return items;

    return items.filter(v =>
      v.title.toLowerCase().includes(query) ||
      (v.channelTitle && v.channelTitle.toLowerCase().includes(query))
    );
  });

  /** Videos of each folder and of each collection, by its id. */
  private byGroup: Record<GroupKind, Signal<Map<string, SavedVideoSummary[]>>> = {
    folder: computed(() => this.groupVideos('folder')),
    collection: computed(() => this.groupVideos('collection'))
  };

  savedIds = computed(() => new Set(this.savedVideos().map(v => v.videoId)));

  totalPages = computed(() => Math.ceil(this.filteredVideos().length / this.ITEMS_PER_PAGE));

  paginatedVideos = computed(() => {
    const videos = this.filteredVideos();
    const total = this.totalPages();
    let page = this.currentPage();

    // Defensive check: If current page is beyond total pages (e.g. after filtering), use page 1 for slicing
    if (page > total && total > 0) {
      page = 1;
    }

    const startIndex = (page - 1) * this.ITEMS_PER_PAGE;

    // Safety check
    if (videos.length === 0) return [];

    return videos.slice(startIndex, startIndex + this.ITEMS_PER_PAGE);
  });

  constructor() {
    this.refresh();
    // Videos saved or deleted in other tabs, but not every change to their notes.
    window.addEventListener('storage', ({ key, oldValue, newValue }) => {
      if (key === null || oldValue === null || newValue === null) this.refresh();
    });
  }

  /** The saved videos of a folder or collection. */
  videosIn(kind: GroupKind, id: string): SavedVideoSummary[] {
    return this.byGroup[kind]().get(id) ?? [];
  }

  private groupVideos(kind: GroupKind): Map<string, SavedVideoSummary[]> {
    const videos = new Map<string, SavedVideoSummary[]>();
    for (const video of this.savedVideos()) {
      for (const { id } of this.groups[kind].groupsOf(video.videoId)) {
        if (!videos.has(id)) videos.set(id, []);
        videos.get(id)!.push(video);
      }
    }
    return videos;
  }

  /** Reloads the list from storage (after saving, deleting or importing). */
  refresh() {
    this.savedVideos.set(this.storageService.getAllSavedVideos());
  }

  /**
   * Saves a video as an empty session (no notes or chat yet) without opening it, unless it is
   * already saved. Returns whether it is saved.
   */
  save(videoId: string, title: string, channelTitle: string, channelUrl: string, type: VideoType = 'video'): boolean {
    const saved = !!this.storageService.getVideoData(videoId)
      || this.storageService.saveVideoData(videoId, { title, channelTitle, channelUrl, notes: [], messages: [], type });
    this.refresh();
    return saved;
  }

  /**
   * Puts saved videos in a folder or collection and, with them, the one of a link, which is saved first if it
   * isn't: all of them or none. If its title can't be found it is saved without it: it is listed as
   * untitled, and opening it looks for the title again.
   * `cancelled` tells if it was cancelled meanwhile, and then nothing is saved.
   */
  async addToGroup(
    kind: GroupKind, groupId: string, videoIds: string[], link: { videoId: string; type: VideoType } | null, cancelled: () => boolean
  ): Promise<boolean> {
    const groups = this.groups[kind];
    let newId: string | null = null;
    if (link && groups.get(groupId) && !this.storageService.getVideoData(link.videoId)) {
      const { title, channelTitle, channelUrl } = await this.metadata.fetch(link.videoId);
      if (cancelled()) return false;
      // It may have been saved in another tab meanwhile.
      if (!this.storageService.getVideoData(link.videoId)) newId = link.videoId;
      if (!this.save(link.videoId, title, channelTitle, channelUrl, link.type)) {
        groups.error.set(STORAGE_FULL_ERROR);
        return false;
      }
    }

    const ids = new Set(link ? [...videoIds, link.videoId] : videoIds);
    if (groups.add([...ids], groupId)) return true;
    // Just saved above, so there is nothing in it to lose.
    if (newId) {
      this.storageService.deleteVideoData(newId);
      this.refresh();
    }
    return false;
  }

  setSearchQuery(query: string) {
    this.searchQuery.set(query);
    this.currentPage.set(1);
  }

  setNoFolderOnly(only: boolean) {
    this.noFolderOnly.set(only);
    this.currentPage.set(1);
  }

  setTypeFilter(type: SessionTypeFilter) {
    this.typeFilter.set(type);
    this.currentPage.set(1);
  }
}
