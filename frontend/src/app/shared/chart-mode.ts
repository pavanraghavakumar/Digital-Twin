import {Component,input,model} from '@angular/core';

@Component({
  selector:'app-chart-mode',
  template:`
    <div role="group" [attr.aria-label]="label()">
      <button type="button" title="Show depth" [attr.aria-pressed]="!flat()" (click)="flat.set(false)">3D</button>
      <button type="button" title="Show flat chart" [attr.aria-pressed]="flat()" (click)="flat.set(true)">2D</button>
    </div>`,
  styles:`
    :host {display:inline-block; flex:none; vertical-align:middle}
    div {display:flex; gap:2px; padding:2px; background:#edf3fa; border:1px solid #d2dfed; border-radius:11px}
    button {font-size:13px; font-weight:650; color:var(--muted); padding:5px; border-radius:8px; width:43px; min-height:40px}
    button[aria-pressed=true] {color:white; background:#183148; box-shadow:0 1px 3px #0c294732}
    button:enabled:hover:not([aria-pressed=true]) {background:#d6e7f7; color:#123651}
    button:focus-visible {outline:2px solid var(--blue); outline-offset:1px}
    @media (forced-colors: active) {button[aria-pressed=true] {border:2px solid Highlight}}
    @media print { :host {display:none} }
  `,
})
export class ChartModeComponent {
  readonly label=input.required<string>();
  readonly flat=model(false);
}
