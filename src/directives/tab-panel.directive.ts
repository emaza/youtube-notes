import { Directive, ElementRef, inject, input } from '@angular/core';
import { TabId } from '../utils/tab-layout';

/**
 * Content of a tab. It is created once and its element is moved to the window that has the tab.
 * It fills the window, and is only made invisible (not `display: none`) while another tab is
 * selected, so it keeps its scroll position.
 */
@Directive({
  selector: '[appTabPanel]',
  standalone: true,
  host: {
    role: 'tabpanel',
    class: 'absolute inset-0',
    '[class.invisible]': '!active()',
    '[id]': "'panel-' + tab()",
    '[attr.aria-labelledby]': "'tab-' + tab()"
  }
})
export class TabPanelDirective {
  tab = input.required<TabId>({ alias: 'appTabPanel' });
  active = input.required<boolean>();
  readonly element: HTMLElement = inject(ElementRef).nativeElement;
}
