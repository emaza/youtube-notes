import { Component, ChangeDetectionStrategy, inject, input, output, linkedSignal, signal } from '@angular/core';
import { ModalComponent } from '../modal/modal.component';
import { Folder, FolderService } from '../../services/folder.service';

/** Asks for the name of a new folder, or for another one for `folder`. */
@Component({
  selector: 'app-folder-name-modal',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folder-name-modal.component.html'
})
export class FolderNameModalComponent {
  private folders = inject(FolderService);

  folder = input<Folder>();
  /** Video to put in the new folder. */
  videoId = input<string>();

  close = output<void>();

  name = linkedSignal(() => this.folder()?.name ?? '');
  error = signal<string | null>(null);

  onInput(event: Event) {
    this.name.set((event.target as HTMLInputElement).value);
    this.error.set(null);
  }

  save(event: Event) {
    event.preventDefault();
    const id = this.folder()?.id;
    this.error.set(this.folders.nameError(this.name(), id));
    if (this.error()) return;
    const saved = id ? this.folders.rename(id, this.name()) : this.folders.create(this.name(), this.videoId());
    if (saved) this.close.emit();
  }
}
