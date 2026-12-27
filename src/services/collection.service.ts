import { Injectable } from '@angular/core';
import { GroupService, nameError, newGroup } from './group.service';

export interface CollectionChanges {
  /** Ids of the collections to put the video in. */
  add: string[];
  /** Ids of those to take it out of. */
  remove: string[];
  /** Names of new ones with the video in them. */
  create: string[];
}

/** Collections of the saved videos: labels, as a video can be in several, whatever its folder. */
@Injectable({
  providedIn: 'root'
})
export class CollectionService extends GroupService {
  constructor() {
    // Not under the `yt-notetaker-` prefix: everything there is taken as a video.
    super('collection', { key: 'yt-collections', groupsField: 'collections', videosField: 'videoCollections', single: false });
  }

  /** Changes the collections of a video: everything at once or, if it can't be done, nothing. */
  update(videoId: string, { add, remove, create }: CollectionChanges): boolean {
    return this.change(data => {
      const groups = [...data.groups];
      for (const name of create) {
        const error = nameError(this.kind, groups, name);
        if (error) return error;
        groups.push(newGroup(name));
      }
      const missing = add.map(id => this.missing(data, id)).find(error => error);
      if (missing) return missing;
      const added = [...add, ...groups.slice(data.groups.length).map(g => g.id)];
      const videoGroups = this.place(data.videoGroups, [[videoId, added]]);
      return { groups, videoGroups: { ...videoGroups, [videoId]: videoGroups[videoId].filter(id => !remove.includes(id)) } };
    });
  }
}
