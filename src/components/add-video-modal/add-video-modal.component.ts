import { Component, ChangeDetectionStrategy, DestroyRef, inject, input, output, computed, signal } from '@angular/core';
import { ModalComponent } from '../modal/modal.component';
import { FolderService } from '../../services/folder.service';
import { Group, GroupKind } from '../../services/group.service';
import { injectGroups } from '../../services/groups';
import { SessionListService } from '../../services/session-list.service';
import { plural } from '../../utils/plural';
import { extractVideoId, videoTypeOf } from '../../utils/youtube';

/** Puts videos in a folder or collection without opening them: one from its link, and any of the saved ones. */
@Component({
  selector: 'app-add-video-modal',
  standalone: true,
  imports: [ModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './add-video-modal.component.html'
})
export class AddVideoModalComponent {
  folders = inject(FolderService);
  private groups = injectGroups();
  private sessions = inject(SessionListService);
  private destroyRef = inject(DestroyRef);

  kind = input.required<GroupKind>();
  group = input.required<Group>();

  close = output<void>();

  plural = plural;

  link = signal('');
  private checked = signal<ReadonlySet<string>>(new Set());
  query = signal('');
  saving = signal(false);
  invalidLink = signal(false);

  /** Saved videos that can be added. */
  others = computed(() => this.sessions.savedVideos().filter(v => !this.isHere(v.videoId)));
  filtered = computed(() => {
    const query = this.query().toLowerCase().trim();
    return this.others().filter(v => v.title.toLowerCase().includes(query) || v.channelTitle?.toLowerCase().includes(query));
  });

  /** Saved videos chosen, also those hidden by the filter. */
  selected = computed(() => new Set(this.others().map(v => v.videoId).filter(id => this.checked().has(id))));
  /** Of those shown by the filter. */
  allSelected = computed(() => this.filtered().length > 0 && this.filtered().every(v => this.selected().has(v.videoId)));
  someSelected = computed(() => !this.allSelected() && this.filtered().some(v => this.selected().has(v.videoId)));

  linkId = computed(() => extractVideoId(this.link().trim()));
  linkAlreadyHere = computed(() => this.isHere(this.linkId()));
  /** Everything to add, each video once. */
  videoIds = computed(() => {
    const id = this.linkId();
    return [...new Set(id && !this.linkAlreadyHere() ? [...this.selected(), id] : this.selected())];
  });
  /** Those taken from other folders; adding to a collection moves nothing. */
  moved = computed(() => this.kind() === 'folder' ? this.videoIds().filter(id => this.folders.folderOf(id)) : []);
  /** The button is enabled with a wrong link, to say what is wrong with it. */
  canAdd = computed(() => this.videoIds().length > 0 || (!!this.link().trim() && !this.linkId()));

  private isHere(videoId: string | null): boolean {
    return this.groups[this.kind()].has(videoId, this.group().id);
  }

  onLink(event: Event) {
    this.link.set((event.target as HTMLInputElement).value);
    this.invalidLink.set(false);
  }

  toggle(videoId: string) {
    this.setSelected([videoId], !this.selected().has(videoId));
  }

  /** Those shown by the filter; the rest stay as they are. */
  toggleAll() {
    this.setSelected(this.filtered().map(v => v.videoId), !this.allSelected());
  }

  private setSelected(videoIds: string[], selected: boolean) {
    const ids = new Set(this.selected());
    for (const id of videoIds) selected ? ids.add(id) : ids.delete(id);
    this.checked.set(ids);
  }

  async add(event: Event) {
    event.preventDefault();
    const linkId = this.linkId();
    this.invalidLink.set(!!this.link().trim() && !linkId);
    if (this.invalidLink() || !this.videoIds().length || this.saving()) return;
    this.saving.set(true);
    const link = linkId && !this.linkAlreadyHere() ? { videoId: linkId, type: videoTypeOf(this.link()) } : null;
    const added = await this.sessions.addToGroup(this.kind(), this.group().id, [...this.selected()], link, () => this.destroyRef.destroyed);
    this.saving.set(false);
    if (added) this.close.emit();
  }
}
