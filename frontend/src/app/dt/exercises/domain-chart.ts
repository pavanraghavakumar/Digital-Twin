import { Component, computed, input } from '@angular/core';

const turn=2*Math.PI;
const tilt=.78, outer=110, inner=72, depth=18;
const point=(r:number,t:number,drop=0)=>
  (120+r*Math.sin(t)).toFixed(4)+' '+(97-r*tilt*Math.cos(t)+drop).toFixed(4);

// Splitting a sweep into two arcs also renders a full turn with a single domain.
function sweep(r:number,a:number,b:number,drop=0){
  const arc=' A '+r+' '+r*tilt+' 0 0 '+(b>a?1:0)+' ';
  return arc+point(r,(a+b)/2,drop)+arc+point(r,b,drop);
}
function wall(r:number,a:number,b:number){
  return 'M '+point(r,a)+sweep(r,a,b)+' L '+point(r,b,depth)+sweep(r,b,a,depth)+' Z';
}

export function domainSlices(groups:readonly {id:string;count:number;color:string}[]){
  const data=groups.filter(g=>g.count>0 && Number.isFinite(g.count));
  const total=data.reduce((n,g)=>n+g.count,0);
  let previous=0;
  return data.map(g=>{
    const start=turn*previous/total;
    previous+=g.count;
    const end=turn*previous/total;
    const face='M '+point(outer,start)+sweep(outer,start,end)+' L '+point(inner,end)+sweep(inner,end,start)+' Z';
    // Project only the facing half of the exterior and the opposite half
    // of the central hole. Partial sectors can cross either tangent.
    const walls=[ [outer,turn/4,3*turn/4],[inner,0,turn/4],[inner,3*turn/4,turn] ] as const;
    const edge=walls.map(([radius,low,high])=>{
      const a=Math.max(start,low),b=Math.min(end,high);
      return b>a?wall(radius,a,b):'';
    }).join(' ');
    return {...g,start,end,face,edge};
  });
}

@Component({
  selector:'app-domain-chart',
  template:`
    <svg viewBox="0 0 240 214" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="domain-side">
          <stop stop-color="#051f39" stop-opacity=".54"/>
          <stop offset=".4" stop-color="#071733" stop-opacity=".17"/>
          <stop offset="1" stop-color="#071733" stop-opacity=".49"/>
        </linearGradient>
        <linearGradient id="domain-surface" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="white" stop-opacity=".23"/>
          <stop offset=".6" stop-color="white" stop-opacity="0"/>
          <stop offset="1" stop-color="#001831" stop-opacity=".08"/>
        </linearGradient>
      </defs>
      @for (slice of slices(); track slice.id) {
        <path [attr.fill]="slice.color" [attr.d]="slice.edge"/>
        <path fill="url(#domain-side)" [attr.d]="slice.edge"/>
      }
      @for (slice of slices(); track slice.id) {
        <path class="surface" [attr.fill]="slice.color" [attr.d]="slice.face"
          [attr.data-count]="slice.count" [attr.data-domain]="slice.id"/>
        <path fill="url(#domain-surface)" [attr.d]="slice.face" stroke="#ffffffad" stroke-width="1.25"/>
      }
    </svg>`,
  styles:`
    :host {position:absolute;inset:0;pointer-events:none;z-index:-1}
    svg {display:block; width:100%; height:100%; stroke:none; filter:drop-shadow(0 5px 3px #0c34521c)}
  `,
})
export class DomainChartComponent {
  readonly data=input.required<readonly {id:string;count:number;color:string}[]>();
  readonly slices=computed(()=>domainSlices(this.data()));
}
