
import { Component, ChangeDetectionStrategy, signal, inject, computed, effect, afterNextRender, viewChild, viewChildren, Injector, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { WorkspaceService } from './services/workspace.service';
import { SessionListService } from './services/session-list.service';
import { StorageService, SavedVideoSummary } from './services/storage.service';
import { PwaService } from './services/pwa.service';
import { PlayerService } from './services/player.service';
import { YouTubeSearchService, SearchResult } from './services/youtube-search.service';
import { ConfirmationModalComponent } from './components/confirmation-modal/confirmation-modal.component';
import { HeaderComponent } from './components/header/header.component';
import { SessionListComponent } from './components/session-list/session-list.component';
import { VideoPlayerComponent } from './components/video-player/video-player.component';
import { AssistantComponent } from './components/assistant/assistant.component';
import { NotesComponent } from './components/notes/notes.component';
import { SettingsModalComponent } from './components/settings-modal/settings-modal.component';
import { CommentsComponent } from './components/comments/comments.component';
import { TranscriptComponent } from './components/transcript/transcript.component';
import { SearchResultsComponent } from './components/search-results/search-results.component';
import { TabWindowComponent } from './components/tab-window/tab-window.component';
import { TabPanelDirective } from './directives/tab-panel.directive';
import { SpeechService } from './services/speech.service';
import { TranscriptStoreService } from './services/transcript-store.service';
import { TabLayoutService } from './services/tab-layout.service';
import { TAB_IDS, TabId, TabLayout, WindowId } from './utils/tab-layout';
import { moveElement } from './utils/move-element';
import { buildVideoUrl, watchUrl } from './utils/youtube';
import { SearchFilters, normalizeFilters } from './utils/search';
import { LANGUAGES } from './utils/languages';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    DragDropModule,
    ConfirmationModalComponent,
    HeaderComponent,
    SessionListComponent,
    VideoPlayerComponent,
    AssistantComponent,
    NotesComponent,
    SettingsModalComponent,
    CommentsComponent,
    TranscriptComponent,
    SearchResultsComponent,
    TabWindowComponent,
    TabPanelDirective
  ],
})
export class AppComponent {
  // Services
  workspace = inject(WorkspaceService);
  sessions = inject(SessionListService);
  storageService = inject(StorageService);
  pwaService = inject(PwaService);
  player = inject(PlayerService);
  search = inject(YouTubeSearchService);
  tabLayout = inject(TabLayoutService);
  private transcriptStore = inject(TranscriptStoreService);
  private speech = inject(SpeechService);
  private injector = inject(Injector);

  // Local UI State
  isDeleteModalOpen = signal(false);
  videoToDeleteId = signal<string | null>(null);
  isSettingsModalOpen = signal(false);
  importStatusMessage = signal<string | null>(null);
  
  noteToDelete = signal<string | null>(null);

  // Tabs State. Below the desktop width there is a single window with all the tabs, whose selected
  // one is kept apart so the saved desktop layout isn't touched.
  private desktop = window.matchMedia('(min-width: 1024px)');
  isDesktop = signal(this.desktop.matches);
  private mobileTab = signal<TabId>('chat');
  windows = computed<TabLayout>(() => this.isDesktop()
    ? this.tabLayout.layout()
    : { left: { tabs: [...TAB_IDS], active: this.mobileTab() }, right: { tabs: [], active: null } });

  private tabWindows = viewChildren(TabWindowComponent);
  private tabPanels = viewChildren(TabPanelDirective);
  private notesPanel = viewChild(NotesComponent);

  isShort = computed(() => this.workspace.currentVideoType() === 'short');
  layout = computed(() => this.isShort() ? 'short' : 'video');
  
  // Constants
  availableLanguages = LANGUAGES;

  constructor() {
    this.desktop.addEventListener('change', ({ matches }) => {
      const { left, right } = this.tabLayout.layout();
      if (!matches) this.mobileTab.set((left.active ?? right.active)!);
      this.isDesktop.set(matches);
    });

    effect(() => this.placePanels());

    effect(() => {
      this.workspace.videoId();
      this.noteToDelete.set(null);
    });

    // The whole page scrolls: opening a video from down a list must start at the top.
    effect(() => {
      this.workspace.videoId();
      window.scrollTo(0, 0);
    });
  }

  // --- Tabs ---

  isActive(tab: TabId) {
    const { left, right } = this.windows();
    return left.active === tab || right.active === tab;
  }

  selectTab(window: WindowId, tab: TabId) {
    if (this.isDesktop()) this.tabLayout.select(window, tab);
    else this.mobileTab.set(tab);
  }

  /** Moves the content of each tab to the window that has it, as it was (it isn't created again). */
  private placePanels() {
    const windows = this.windows();
    const [left, right] = this.tabWindows();
    if (!left || !right) return;

    const ranges = untracked(() => this.speech.startRanges());
    const restore = this.tabPanels().flatMap(({ tab, element }) => {
      const host = (windows.left.tabs.includes(tab()) ? left : right).body();
      return element.parentElement === host ? [] : [moveElement(element, host, ranges)];
    });
    // The new window may not be rendered yet (e.g. the right one when leaving the mobile width).
    if (restore.length) afterNextRender(() => restore.forEach(fn => fn()), { injector: this.injector });
  }

  // --- Handlers ---

  onUrlChange(newUrl: string) {
    this.workspace.loadVideo(newUrl);
  }

  /** Logo and the input's clear button: closes the video and the search. */
  goHome() {
    this.search.clear(false);
    this.workspace.resetWorkspace();
  }

  onSearch(filters: SearchFilters) {
    if (!normalizeFilters(filters)) return;
    this.workspace.closeVideo();
    this.search.search(filters);
  }

  openSearchResult(result: SearchResult) {
    this.workspace.loadVideo(watchUrl(result.videoId), result.title);
  }

  saveSearchResult(result: SearchResult) {
    const channelUrl = result.channelId ? `https://www.youtube.com/channel/${result.channelId}` : '';
    this.sessions.save(result.videoId, result.title, result.channelTitle, channelUrl);
  }

  loadSavedVideo(summary: SavedVideoSummary) {
    this.workspace.loadVideo(buildVideoUrl(summary.videoId, summary.type), summary.title, summary.type);
  }

  openDeleteModal(videoId: string) {
    this.videoToDeleteId.set(videoId);
    this.isDeleteModalOpen.set(true);
  }

  confirmDelete() {
    const id = this.videoToDeleteId();
    if (id) {
      this.workspace.deleteVideo(id);
    }
    this.isDeleteModalOpen.set(false);
    this.videoToDeleteId.set(null);
  }

  confirmDeleteNote() {
    const id = this.noteToDelete();
    this.noteToDelete.set(null);
    if (id === null) return;
    this.notesPanel()?.clearStart();
    this.workspace.deleteNote(id);
  }

  // --- Import/Export ---

  async exportData() {
    let transcripts: object | undefined;
    if (this.storageService.getAppSettings()?.backupTranscripts) {
      try {
        transcripts = await this.transcriptStore.getAll();
      } catch (e) {
        console.error('Error reading the transcripts', e);
        this.importStatusMessage.set('Nothing was exported: the saved transcripts could not be read. Uncheck them to export the rest.');
        return;
      }
    }
    const data = this.storageService.getBackupData(transcripts);
    const blob = new Blob([data], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yt-notetaker-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    window.URL.revokeObjectURL(url);
    this.isSettingsModalOpen.set(false);
  }

  triggerImport() {
    const fileInput = document.getElementById('importFile') as HTMLInputElement;
    if (fileInput) {
      fileInput.click();
    }
  }

  onImportData(file: File | undefined) {
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const content = e.target?.result as string;
        const count = this.storageService.restoreBackupData(content);
        this.sessions.refresh();
        
        let restored = `${count} sessions`;
        let warning = '';
        try {
          const transcripts = await this.transcriptStore.restore(this.storageService.getBackupTranscripts(content));
          if (transcripts) restored += ` and ${transcripts} transcripts`;
        } catch (error) {
          console.error('Error restoring the transcripts', error);
          warning = ' The transcripts could not be saved.';
        }
        this.importStatusMessage.set(`Successfully restored ${restored}.${warning}`);
        
        // Reload current session if active
        const currentUrl = this.workspace.youtubeUrl();
        if (currentUrl) this.workspace.loadVideo(currentUrl);
        
      } catch (error) {
        this.importStatusMessage.set('Error importing file. Invalid JSON.');
      }
    };
    reader.readAsText(file);
  }
}
