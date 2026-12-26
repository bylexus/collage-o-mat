import {
  DestroyRef,
  Directive,
  inject,
  Injectable,
  input,
  OnInit,
  signal,
  TemplateRef,
} from '@angular/core';

/** Place of page content in the main toolbar: left (`start`) or right (`title`) of the app title. */
export type ToolbarSlot = 'start' | 'title';

/** Page content in the main toolbar (see `ToolbarContent`); `null`: the page has none. */
@Injectable({ providedIn: 'root' })
export class ToolbarSlots {
  readonly start = signal<TemplateRef<unknown> | null>(null);
  readonly title = signal<TemplateRef<unknown> | null>(null);
}

/**
 * Shows an `<ng-template appToolbarContent="…">` of a page in the main toolbar (`AppShell`), as
 * long as the template exists.
 */
@Directive({ selector: 'ng-template[appToolbarContent]' })
export class ToolbarContent implements OnInit {
  readonly slot = input.required<ToolbarSlot>({ alias: 'appToolbarContent' });

  private readonly slots = inject(ToolbarSlots);
  private readonly template = inject<TemplateRef<unknown>>(TemplateRef);
  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    const slot = this.slots[this.slot()];
    slot.set(this.template);
    this.destroyRef.onDestroy(() =>
      // Keeps the template of a next page that is shown already.
      slot.update((current) => (current === this.template ? null : current)),
    );
  }
}
