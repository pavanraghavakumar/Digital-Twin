import { Component, computed, input, linkedSignal } from '@angular/core';
import type { Illustration } from './catalogue';

// Only catalogue profiles can select a local scene. A replacement package
// gets a generic landscape, even when it reuses a supplied code.
@Component({
  selector: 'app-exercise-preview',
  templateUrl: './preview.html',
  styles: `
    :host { display:block; container-type:inline-size; }
    .photo { display:block; width:100%; height:var(--preview-height,clamp(118px,34cqi,162px)); object-fit:cover; }
    .photo[data-scene="EX-LIFT-01"] { object-position:50% 28%; }
    .photo[data-scene="EX-RUNWAY-01"] { object-position:50% 38%; }
    svg {
      display:block; width:100%; height:var(--preview-height,auto); aspect-ratio:12/5; stroke:none;
      background:linear-gradient(168deg,#4193c9,#bce4ef 43%,#f2f3df 68%);
    }
    @container (max-width:100px) { .photo,svg { height:var(--preview-height,46px); } }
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
  readonly setting = input<string>();
  readonly landscape = '/exercise-photos/reference.jpg';
  readonly photo = linkedSignal<string|null>(() =>{
    const setting=this.setting();
    if(setting&&/^[a-z]{3,16}$/.test(setting))return '/battles/'+setting+'.webp';
    return this.scene()==='other' ? this.landscape : '/exercise-photos/'+this.scene()+'.jpg';
  });
  recover() {
    // Stop after one generic fallback. The inline graphic works even if the asset folder is missing.
    this.photo.update(src => src && src!==this.landscape ? this.landscape : null);
  }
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
