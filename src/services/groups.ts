import { inject } from '@angular/core';
import { CollectionService } from './collection.service';
import { FolderService } from './folder.service';
import { GroupKind, GroupService } from './group.service';

/** The service of each kind of group. */
export function injectGroups(): Record<GroupKind, GroupService> {
  return { folder: inject(FolderService), collection: inject(CollectionService) };
}
