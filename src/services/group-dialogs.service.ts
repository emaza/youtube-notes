import { Injectable, signal } from '@angular/core';
import { Group, GroupKind } from './group.service';
import { injectGroups } from './groups';

export type GroupDialog =
  /** `videoId`: video to put in the new group. */
  | { kind: 'create'; of: GroupKind; videoId?: string }
  | { kind: 'rename'; of: GroupKind; group: Group }
  | { kind: 'delete'; of: GroupKind; group: Group }
  | { kind: 'addVideo'; of: GroupKind; group: Group }
  | { kind: 'moveVideo'; videoId: string }
  | { kind: 'collections'; videoId: string };

/** The open window about folders and collections, if any. The app shows it, wherever it was asked for. */
@Injectable({
  providedIn: 'root'
})
export class GroupDialogsService {
  private groups = injectGroups();

  current = signal<GroupDialog | null>(null);

  open(dialog: GroupDialog) {
    this.dismissError();
    this.current.set(dialog);
  }

  close() {
    this.current.set(null);
  }

  /** Why the last change was not made. */
  error() {
    return this.groups.folder.error() ?? this.groups.collection.error();
  }

  dismissError() {
    this.groups.folder.error.set(null);
    this.groups.collection.error.set(null);
  }
}
