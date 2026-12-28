import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

type Datum = {id:string;count:number;color:string};
const turn=2*Math.PI;
const outer=110, inner=70, thickness=32;
const home={rotation:0, elevation:48};

// Orthographic projection of an annular sector, in degrees above the horizontal.
// The projected radii and the visible height of the walls move together as the
// view tilts. The angle of a sector always encodes its share of the full data.
export function domainSlices(groups:readonly Datum[],rotation=0,elevation=home.elevation) {
  const data=groups.filter(g=>g.count>0 && Number.isFinite(g.count));
  const total=data.reduce((n,g)=>n+g.count,0);
  const angle=Math.min(58,Math.max(38,elevation))*turn/360;
  const tilt=Math.sin(angle), depth=thickness*Math.cos(angle);
  const offset=((rotation%360)+360)%360*turn/360;
  const point=(r:number,t:number,drop=0)=>
    (120+r*Math.sin(t)).toFixed(4)+' '+(107-depth/2-r*tilt*Math.cos(t)+drop).toFixed(4);
  // Two arcs also describe a single group that occupies the whole circle.
  function sweep(r:number,a:number,b:number,drop=0) {
    const arc=' A '+r+' '+r*tilt+' 0 0 '+(b>a?1:0)+' ';
    return arc+point(r,(a+b)/2,drop)+arc+point(r,b,drop);
  }
  function wall(r:number,a:number,b:number) {
    return 'M '+point(r,a)+sweep(r,a,b)+' L '+point(r,b,depth)+sweep(r,b,a,depth)+' Z';
  }
  let previous=0;
  return data.map(g=>{
    const start=offset+turn*previous/total;
    previous+=g.count;
    const end=offset+turn*previous/total;
    const face='M '+point(outer,start)+sweep(outer,start,end)+' L '+point(inner,end)+sweep(inner,end,start)+' Z';
    // Split at the two camera tangents, including sectors that cross the seam.
    const cuts=[start,...[.25,.75,1.25,1.75].map(t=>t*turn).filter(t=>t>start && t<end),end];
    const edge=cuts.slice(1).map((b,i)=>{
      const a=cuts[i]!;
      return wall(Math.cos((a+b)/2)>0?inner:outer,a,b);
    }).join(' ');
    return {...g,start,end,face,edge};
  });
}

@Component({
  selector:'app-domain-chart',
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:`
    <svg viewBox="0 0 240 214" aria-hidden="true" focusable="false"
      (pointerdown)="begin($event)" (pointermove)="move($event)" (pointerup)="end($event)"
      (pointerleave)="inspect.emit('')" (lostpointercapture)="cancel()" (pointercancel)="cancel()">
      <defs>
        <linearGradient id="domain-side">
          <stop stop-color="#051f39" stop-opacity=".54"/>
          <stop offset=".4" stop-color="#071733" stop-opacity=".17"/>
          <stop offset="1" stop-color="#071733" stop-opacity=".49"/>
        </linearGradient>
        <linearGradient id="domain-surface" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="white" stop-opacity=".23"/>
          <stop offset=".6" stop-color="white" stop-opacity="0"/>
          <stop offset="1" stop-color="#001831" stop-opacity=".08"/>
        </linearGradient>
      </defs>
      @for (slice of slices(); track slice.id) {
        <g [class.dim]="active() && active()!==slice.id">
          <path [attr.fill]="slice.color" [attr.d]="slice.edge" [attr.data-domain]="slice.id"/>
          <path fill="url(#domain-side)" [attr.d]="slice.edge" pointer-events="none"/>
        </g>
      }
      @for (slice of slices(); track slice.id) {
        <g [class.dim]="active() && active()!==slice.id">
          <path class="surface" [attr.fill]="slice.color" [attr.d]="slice.face"
            [attr.data-count]="slice.count" [attr.data-domain]="slice.id"/>
          <path fill="url(#domain-surface)" [attr.d]="slice.face" stroke="white" pointer-events="none"
            [attr.stroke-width]="active()===slice.id?3:1.25"/>
        </g>
      }
    </svg>`,
  styles:`
    :host {position:absolute;inset:0}
    svg {
      display:block; width:100%; height:100%; stroke:none; filter:drop-shadow(0 5px 3px #0c34521c);
      touch-action:pan-y pinch-zoom; cursor:grab; user-select:none;
    }
    svg [data-domain] {cursor:pointer}
    svg:active {cursor:grabbing}
    .dim {opacity:.5}
  `,
})
export class DomainChartComponent {
  readonly data=input.required<readonly Datum[]>();
  readonly active=input('');
  readonly inspect=output<string>();
  readonly select=output<string>();
  readonly view=signal(home);
  readonly slices=computed(()=>domainSlices(this.data(),this.view().rotation,this.view().elevation));
  private drag?:{id:number;x:number;y:number;key:string;start:typeof home;moved:boolean};

  rotate(degrees:number) {
    this.view.update(v=>({...v,rotation:(v.rotation+degrees)%360}));
  }
  tilt() {
    this.view.update(v=>({...v,elevation:v.elevation>=58?38:Math.min(58,v.elevation+10)}));
  }
  reset() { this.view.set(home); }
  private key(event:PointerEvent) {
    return (event.target as Element).getAttribute('data-domain') ?? '';
  }
  begin(event:PointerEvent) {
    if (!event.isPrimary || event.button!==0) return;
    (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
    this.drag={id:event.pointerId,x:event.clientX,y:event.clientY,key:this.key(event),start:this.view(),moved:false};
  }
  move(event:PointerEvent) {
    const drag=this.drag;
    if (!drag) {
      this.inspect.emit(this.key(event));
      return;
    }
    if (event.pointerId!==drag.id) return;
    const dx=event.clientX-drag.x, dy=event.clientY-drag.y;
    if (!drag.moved && Math.hypot(dx,dy)<5) return;
    drag.moved=true;
    this.inspect.emit('');
    this.view.set({rotation:(drag.start.rotation+dx)%360,
      elevation:Math.max(38,Math.min(58,drag.start.elevation-dy*.4))});
  }
  end(event:PointerEvent) {
    const drag=this.drag;
    if (!drag || drag.id!==event.pointerId) return;
    this.drag=undefined;
    this.inspect.emit('');
    if (!drag.moved && drag.key && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5 &&
        this.slices().some(slice=>slice.id===drag.key)) this.select.emit(drag.key);
  }
  cancel() { this.drag=undefined; this.inspect.emit(''); }
}
