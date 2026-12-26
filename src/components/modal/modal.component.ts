import { Component, ChangeDetectionStrategy, input, output } from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';

/**
 * Window over the page, closed with Escape or by clicking outside. It keeps the keyboard focus,
 * which starts at the element with `cdkFocusInitial`. The buttons go in elements with `modalActions`.
 */
@Component({
  selector: 'app-modal',
  standalone: true,
  imports: [A11yModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './modal.component.html',
  host: { '(document:keydown.escape)': 'close.emit()' }
})
export class ModalComponent {
  heading = input.required<string>();

  close = output<void>();
}
