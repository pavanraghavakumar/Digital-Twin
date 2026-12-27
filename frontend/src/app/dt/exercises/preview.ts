import { Component, computed, input } from '@angular/core';
import type { Illustration } from './catalogue';

// Self-contained vector illustrations. No URL, record coordinates, remote
// image service, credentials or extra exercise requests are needed.
@Component({
  selector: 'app-exercise-preview',
  templateUrl: './preview.html',
  styles: `
    :host { display:block; }
    svg {
      display:block; width:100%; height:auto; aspect-ratio:12/5; stroke:none;
      background:linear-gradient(168deg,#4193c9,#bce4ef 43%,#f2f3df 68%);
    }
    .dawn { background:linear-gradient(165deg,#375781,#96bdd1 34%,#ffd4a2 60%,#ffe7c7); }
    .dusk { background:linear-gradient(157deg,#12365b,#3c719e 42%,#ffb371 70%); }
    .smoke { background:linear-gradient(164deg,#897785,#e8a877 48%,#ffe3b8); }
    .snow { background:linear-gradient(155deg,#145786,#63c0df 33%,#deedf4 67%); }
    .lagoon { background:linear-gradient(168deg,#2986bd,#78d3e0 37%,#fff4d5 62%); }
  `,
})
export class ExercisePreview {
  readonly scene = input.required<Illustration>();
  readonly name = input.required<string>();
  readonly coastal = computed(() =>
    ['EX-PORT-01','EX-REEF-01','EX-DOCK-01','EX-ISLAND-01','EX-LANTERN-01'].includes(this.scene()));
  readonly warehouses = computed(() => ['EX-NORTH-01','EX-YARD-01','EX-DEPOT-01'].includes(this.scene()));
  readonly airfield = computed(() => ['EX-AIR-01','EX-RUNWAY-01'].includes(this.scene()));
  readonly light = computed(() => {
    switch(this.scene()){
      case 'EX-TRAIL-01': case 'EX-NORTH-01': case 'EX-DOCK-01': return 'dawn';
      case 'EX-LANTERN-01': case 'EX-DEPOT-01': case 'EX-RUNWAY-01': return 'dusk';
      case 'EX-FIRE-01': return 'smoke';
      case 'EX-LIFT-01': return 'snow';
      case 'EX-REEF-01': case 'EX-ISLAND-01': return 'lagoon';
      default: return 'morning';
    }
  });
  readonly trucks = computed(() => {
    switch(this.scene()){
      case 'EX-TRAIL-01': return ['translate(104 154) scale(.69)', 'translate(268 172) scale(1.1)'];
      case 'EX-BRIDGE-01': return ['translate(234 121) scale(.7)'];
      case 'EX-DEPOT-01': return ['translate(163 166) scale(1.34)'];
      case 'EX-NORTH-01': return ['translate(76 163) scale(.93)', 'translate(295 169) scale(1.08)'];
      case 'EX-YARD-01': return ['translate(291 169) scale(1.05)'];
      case 'EX-FIRE-01': return ['translate(217 163) scale(1.15)'];
      default: return [];
    }
  });
}
