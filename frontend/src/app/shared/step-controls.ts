import {Component, ElementRef, inject, input, ViewEncapsulation} from '@angular/core';

/** The projected range keeps native keyboard, screen reader and fine seeking
 * behaviour. Pointer controls move in labelled steps, using the same handler. */
@Component({
  selector: 'app-step-controls',
  encapsulation: ViewEncapsulation.None,
  template: `
    <button type="button" [disabled]="disabled()" (click)="move(-1)"
      [attr.aria-label]="volume() ? 'Decrease volume' : 'Back '+amount()">−{{volume() ? '' : amount()}}</button>
    <ng-content/>
    <button type="button" [disabled]="disabled()" (click)="move(1)"
      [attr.aria-label]="volume() ? 'Increase volume' : 'Forward '+amount()">+{{volume() ? '' : amount()}}</button>
  `,
  styles: `
    app-step-controls {
      display:inline-flex;position:relative;justify-content:center;align-items:center;
      gap:4px;vertical-align:middle;color:inherit;border-radius:8px;white-space:nowrap;
      font:600 13px/1.2 var(--font);font-variant-numeric:tabular-nums;
    }
    app-step-controls > button {
      display:grid;place-items:center;min-width:32px;min-height:34px;padding:5px 8px;
      border:1px solid color-mix(in srgb,currentColor 32%,transparent);border-radius:7px;
      color:inherit;background:color-mix(in srgb,currentColor 6%,transparent);font:inherit;cursor:pointer;
    }
    app-step-controls > button:enabled:hover {background:color-mix(in srgb,currentColor 15%,transparent)}
    app-step-controls > button:disabled {opacity:.5;cursor:default}
    app-step-controls > button:focus-visible,app-step-controls:has(> input:focus-visible) {outline:2px solid currentColor;outline-offset:2px}
    app-step-controls > input[type=range] {
      position:absolute!important;width:1px!important;height:1px!important;min-width:0!important;min-height:0!important;
      margin:0!important;padding:0!important;overflow:hidden;clip-path:inset(50%);pointer-events:none;
    }
    @media(max-width:570px){app-step-controls > button {padding-inline:5px}}
  `
})
export class StepControls {
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  readonly amount=input('');
  readonly increment=input(5);
  readonly disabled=input(false);
  readonly volume=input(false);

  move(direction:-1|1) {
    const field=this.host.nativeElement.querySelector<HTMLInputElement>('input[type=range]');
    if(!field || field.disabled || this.disabled())return;
    const requested=field.valueAsNumber+direction*this.increment();
    field.valueAsNumber=Math.max(Number(field.min||0),Math.min(Number(field.max||100),requested));
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
}
