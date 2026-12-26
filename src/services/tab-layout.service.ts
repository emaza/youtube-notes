import { Injectable, inject, signal } from '@angular/core';
import { StorageService } from './storage.service';
import { TabId, TabLayout, WindowId, moveTab, normalizeTabLayout } from '../utils/tab-layout';

/** Which tabs each window of the video page has. Saved in the settings, for all the videos. */
@Injectable({
  providedIn: 'root'
})
export class TabLayoutService {
  private storage = inject(StorageService);

  readonly layout = signal(normalizeTabLayout(this.storage.getAppSettings()?.tabLayout));

  select(window: WindowId, tab: TabId) {
    const layout = this.layout();
    this.save({ ...layout, [window]: { ...layout[window], active: tab } });
  }

  move(tab: TabId, to: WindowId, index: number | null) {
    this.save(moveTab(this.layout(), tab, to, index));
  }

  private save(tabLayout: TabLayout) {
    this.layout.set(tabLayout);
    this.storage.saveAppSettings({ tabLayout });
  }
}
