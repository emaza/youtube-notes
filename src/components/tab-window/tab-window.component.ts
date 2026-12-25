import { Component, ChangeDetectionStrategy, ElementRef, computed, input, output, viewChild } from '@angular/core';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { PersistPanelDirective } from '../../directives/persist-panel.directive';
import { TabId } from '../../utils/tab-layout';

const TAB_LABELS: Record<TabId, string> = { chat: 'AI Chat', notes: 'My Notes', comments: 'Comments' };

/**
 * Movable and resizable window whose title bar is its row of tabs. Tabs can be dragged to another
 * window of the same `cdkDropListGroup`. The content of the tabs is placed in `body` from outside,
 * as it moves between windows.
 */
@Component({
  selector: 'app-tab-window',
  standalone: true,
  imports: [DragDropModule, PersistPanelDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tab-window.component.html'
})
export class TabWindowComponent {
  /** Key its position and size are remembered under. */
  key = input.required<string>();
  tabs = input.required<readonly TabId[]>();
  active = input.required<TabId | null>();
  /** Whether the tabs can be dragged. */
  tabsMovable = input(true);

  selectTab = output<TabId>();
  /** A tab dropped here; without an index when it was dropped on the content. */
  dropTab = output<{ tab: TabId; index: number | null }>();

  private bodyRef = viewChild.required<ElementRef<HTMLElement>>('body');
  body = computed(() => this.bodyRef().nativeElement);

  readonly labels = TAB_LABELS;

  onDrop(event: CdkDragDrop<unknown, unknown, TabId>, index: number | null) {
    this.dropTab.emit({ tab: event.item.data, index });
  }

  onKeydown(event: KeyboardEvent, index: number) {
    const tabs = this.tabs();
    const targets: Record<string, number> = {
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    this.selectTab.emit(tabs[target]);
    document.getElementById('tab-' + tabs[target])?.focus();
  }
}
