import { Component, ChangeDetectionStrategy, input, output, linkedSignal, signal } from '@angular/core';
import { TitleCasePipe } from '@angular/common';
import { ModalComponent } from '../modal/modal.component';
import { Group, GroupKind } from '../../services/group.service';
import { injectGroups } from '../../services/groups';

/** Asks for the name of a new folder or collection, or for another one for `group`. */
@Component({
  selector: 'app-group-name-modal',
  standalone: true,
  imports: [TitleCasePipe, ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './group-name-modal.component.html'
})
export class GroupNameModalComponent {
  private groups = injectGroups();

  kind = input.required<GroupKind>();
  group = input<Group>();
  /** Video to put in the new group. */
  videoId = input<string>();

  close = output<void>();

  name = linkedSignal(() => this.group()?.name ?? '');
  error = signal<string | null>(null);

  onInput(event: Event) {
    this.name.set((event.target as HTMLInputElement).value);
    this.error.set(null);
  }

  save(event: Event) {
    event.preventDefault();
    const groups = this.groups[this.kind()];
    const id = this.group()?.id;
    this.error.set(groups.nameError(this.name(), id));
    if (this.error()) return;
    const saved = id ? groups.rename(id, this.name()) : groups.create(this.name(), this.videoId());
    if (saved) this.close.emit();
  }
}
