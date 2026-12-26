import { Injectable, inject, signal } from '@angular/core';
import { Folder, FolderService } from './folder.service';

export type FolderDialog =
  /** `videoId`: video to put in the new folder. */
  | { kind: 'create'; videoId?: string }
  | { kind: 'rename'; folder: Folder }
  | { kind: 'delete'; folder: Folder }
  | { kind: 'addVideo'; folder: Folder }
  | { kind: 'moveVideo'; videoId: string };

/** The open window about folders, if any. The app shows it, wherever it was asked for. */
@Injectable({
  providedIn: 'root'
})
export class FolderDialogsService {
  private folders = inject(FolderService);

  current = signal<FolderDialog | null>(null);

  open(dialog: FolderDialog) {
    this.folders.error.set(null);
    this.current.set(dialog);
  }

  close() {
    this.current.set(null);
  }
}
