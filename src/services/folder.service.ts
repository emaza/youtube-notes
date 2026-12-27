import { Injectable } from '@angular/core';
import { Group, GroupService } from './group.service';

/** Folders of the saved videos; a video is in one at most. */
@Injectable({
  providedIn: 'root'
})
export class FolderService extends GroupService {
  constructor() {
    // Not under the `yt-notetaker-` prefix: everything there is taken as a video.
    super('folder', { key: 'yt-folders', groupsField: 'folders', videosField: 'videoFolder', single: true });
  }

  folderOf(videoId: string | null): Group | null {
    return this.groupsOf(videoId)[0] ?? null;
  }
}
