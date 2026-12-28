import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** The data maps to the front face only. Never render an end cap for zero or missing data. */
export function barPercent(value:number|null|undefined, max:number) {
  if (value==null || !Number.isFinite(value) || !Number.isFinite(max) || max<=0) return 0;
  return Math.min(1,Math.max(0,value/max))*100;
}

/** Decorative projection for a neighbouring value label or native meter. */
@Component({
  selector:'app-depth-bar',
  changeDetection:ChangeDetectionStrategy.OnPush,
  host:{'aria-hidden':'true','[class.flat]':'flat()'},
  template:`
    <div class="track">
      @if (percent()>0) {
        <div class="measure" [style.width.%]="percent()"></div>
      }
    </div>
  `,
  styles:`
    :host {
      display:block; box-sizing:border-box; min-width:0; padding:4px 6px 0 0;
      height:calc(var(--bar-height,12px) + 4px); pointer-events:none;
    }
    .track, .measure { position:relative; height:100%; background:currentColor; }
    .track { color:var(--bar-track,#e0eaf4); isolation:isolate; }
    .measure { z-index:1; color:var(--bar-color,#087c78); }
    /* Project both faces by the same (6, -4) vector, independent of value and track width. */
    .track::before, .measure::before, .track::after, .measure::after {
      content:""; position:absolute; top:-4px; background:currentColor;
    }
    .track::before, .measure::before {
      left:0; width:calc(100% + 6px); height:4px;
      clip-path:polygon(6px 0,100% 0,calc(100% - 6px) 100%,0 100%);
      background:color-mix(in srgb,currentColor 65%,white);
    }
    .track::after, .measure::after {
      left:100%; width:6px; height:calc(100% + 4px);
      clip-path:polygon(0 4px,100% 0,100% calc(100% - 4px),0 100%);
      background:color-mix(in srgb,currentColor 74%,#0a253d);
    }
    :host(.flat) { padding-block:2px; }
    :host(.flat) div { border-radius:3px; }
    :host(.flat) div::before, :host(.flat) div::after { content:none; }
    @media(forced-colors:active) {
      .track, .measure { forced-color-adjust:none; }
      .track { color:Canvas; outline:1px solid CanvasText; outline-offset:-1px; }
      .measure { color:Highlight; }
      div::before, div::after { display:none; }
    }
  `,
})
export class DepthBarComponent {
  readonly value=input.required<number|null|undefined>();
  readonly max=input(100);
  readonly flat=input(false);
  readonly percent=computed(()=>barPercent(this.value(),this.max()));
}
