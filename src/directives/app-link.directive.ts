import { Directive, input, output } from '@angular/core';

/** Link to another page of the app: opens it here without loading it again, or as any link in a new tab. */
@Directive({
  selector: 'a[appLink]',
  host: { '[attr.href]': 'appLink()', '(click)': 'onClick($event)' }
})
export class AppLinkDirective {
  appLink = input.required<string>();
  follow = output<void>();

  onClick(event: MouseEvent) {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.follow.emit();
  }
}
