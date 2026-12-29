import {
  Component, ChangeDetectionStrategy, DestroyRef, ElementRef, Injector, afterNextRender, afterRenderEffect, computed,
  inject, input, output, signal, untracked, viewChild
} from '@angular/core';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { PersistPanelDirective } from '../../directives/persist-panel.directive';
import { TabId } from '../../utils/tab-layout';

const TAB_LABELS: Record<TabId, string> = { chat: 'AI Chat', notes: 'My Notes', comments: 'Comments', info: 'Info', transcript: 'Transcript' };

// Width of the arrows over the ends of the tabs, plus a gap.
const ARROW_SPACE = 28;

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

  private tabListRef = viewChild.required<ElementRef<HTMLElement>>('tabList');
  private injector = inject(Injector);
  private hiddenBefore = signal(false);
  private hiddenAfter = signal(false);
  /** Shown only while there are tabs hidden on their side. */
  readonly arrows = [
    { name: 'left', direction: -1, visible: this.hiddenBefore },
    { name: 'right', direction: 1, visible: this.hiddenAfter }
  ];

  readonly labels = TAB_LABELS;
  readonly dragStartDelay = { touch: 250, mouse: 0 };

  constructor() {
    afterRenderEffect(() => {
      this.tabs();
      this.revealActive();
    });

    const observer = new ResizeObserver(() => this.revealActive());
    afterNextRender(() => observer.observe(this.tabListRef().nativeElement));
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  updateArrows() {
    const { scrollLeft, clientWidth, scrollWidth } = this.tabListRef().nativeElement;
    this.hiddenBefore.set(scrollLeft > 1);
    this.hiddenAfter.set(scrollLeft + clientWidth < scrollWidth - 1);
  }

  /** While a tab is dragged, its place in the list is changed after the event. */
  updateArrowsLater() {
    afterNextRender(() => this.updateArrows(), { injector: this.injector });
  }

  scrollTabs(direction: number) {
    const list = this.tabListRef().nativeElement;
    list.scrollBy({ left: direction * list.clientWidth / 2, behavior: 'smooth' });
  }

  /** The wheel scrolls the tabs sideways; at the end, or if they fit, it scrolls the page. */
  onWheel(event: WheelEvent) {
    // Sideways (trackpad) the browser does it, and with Ctrl it zooms.
    if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const list = this.tabListRef().nativeElement;
    const before = list.scrollLeft;
    list.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    if (list.scrollLeft !== before) event.preventDefault();
  }

  /** Scrolls the tabs, and never the page as `scrollIntoView` could, until the given one is seen. */
  reveal(tab: TabId) {
    const list = this.tabListRef().nativeElement;
    const el = list.querySelector<HTMLElement>('#tab-' + tab);
    if (el) {
      const start = el.offsetLeft - ARROW_SPACE;
      const end = el.offsetLeft + el.offsetWidth + ARROW_SPACE - list.clientWidth;
      if (list.scrollLeft > start) list.scrollLeft = start;
      else if (list.scrollLeft < end) list.scrollLeft = end;
    }
    this.updateArrows();
  }

  private revealActive() {
    const active = this.active();
    if (active) untracked(() => this.reveal(active));
    else untracked(() => this.updateArrows());
  }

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
    document.getElementById('tab-' + tabs[target])?.focus({ preventScroll: true });
  }
}
