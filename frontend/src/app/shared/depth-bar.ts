import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** The data maps to the front face only. Never render an end cap for zero or missing data. */
export function barPercent(value:number|null|undefined, max:number) {
  if (value==null || !Number.isFinite(value) || !Number.isFinite(max) || max<=0) return 0;
  return Math.min(1,Math.max(0,value/max))*100;
}

/** Scale the projected data bar and optional percentage axis from the same denominator. */
@Component({
  selector:'app-depth-bar',
  changeDetection:ChangeDetectionStrategy.OnPush,
  host:{'aria-hidden':'true'},
  template:`
    <div class="track" [attr.data-percent]="percent()">
      @if (percent()>0) {
        <div class="measure" [style.width.%]="percent()"></div>
      }
    </div>
    @if (axis()) {
      <div class="scale">
        @for (mark of [0,25,50,75,100]; track mark) {
          <span [style.left.%]="mark">{{mark}}%</span>
        }
      </div>
    }
  `,
  styles:`
    :host {
      display:block; box-sizing:border-box; min-width:0; padding:4px 6px 0 0;
      pointer-events:none;
    }
    .track, .measure { position:relative; height:var(--bar-height,12px); background:currentColor; }
    .scale { position:relative; margin-top:3px; height:22px; font-size:12px; color:var(--muted); }
    .scale span { position:absolute; transform:translateX(-50%); padding-top:4px; white-space:nowrap; }
    .scale span:first-child { transform:none; }
    .scale span:last-child { transform:translateX(-100%); }
    .scale span::before {
      content:""; position:absolute; left:50%; top:0; width:1px; height:4px; background:var(--control);
    }
    .scale span:first-child::before { left:0; }
    .scale span:last-child::before { left:100%; }
    @container (max-width:210px) { .scale span:nth-child(even) { display:none; } }
    .track { color:var(--bar-track,#e0eaf4); isolation:isolate; }
    .track > .measure {
      z-index:1; color:var(--bar-color,#087c78); background:currentColor;
      border:0; border-radius:0; padding:0;
    }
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
    @media(forced-colors:active) {
      .track, .measure { forced-color-adjust:none; }
      .track { color:Canvas; outline:1px solid CanvasText; outline-offset:-1px; }
      .track > .measure { color:Highlight; }
      div::before, div::after { display:none; }
    }
  `,
})
export class DepthBarComponent {
  readonly value=input.required<number|null|undefined>();
  readonly max=input(100);
  readonly axis=input(false);
  readonly percent=computed(()=>barPercent(this.value(),this.max()));
}
