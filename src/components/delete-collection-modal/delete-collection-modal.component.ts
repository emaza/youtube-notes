import { Component, ChangeDetectionStrategy, inject, input, output, computed } from '@angular/core';
import { ModalComponent } from '../modal/modal.component';
import { CollectionService } from '../../services/collection.service';
import { Group } from '../../services/group.service';
import { SessionListService } from '../../services/session-list.service';
import { plural } from '../../utils/plural';

/** Deletes a collection, never its videos. */
@Component({
  selector: 'app-delete-collection-modal',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delete-collection-modal.component.html'
})
export class DeleteCollectionModalComponent {
  private collections = inject(CollectionService);
  private sessions = inject(SessionListService);
  plural = plural;

  collection = input.required<Group>();

  close = output<void>();

  videoCount = computed(() => this.sessions.videosIn('collection', this.collection().id).length);

  confirm() {
    if (this.collections.delete(this.collection().id)) this.close.emit();
  }
}
