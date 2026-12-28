import { Component, computed, effect, ElementRef, input, output, signal, viewChild } from '@angular/core';
import type { Visual } from './playback';
import { drawRecordGrid, gridSpacing, recordedLocations } from './record-map';

export interface PlacedObject {
  key:string; label:string; kind:string; x:number; y:number; visual:Visual|null;
  elevation?:number;
}

const startAngle=-.28;
const groundScale=.69, upScale=Math.sqrt(1-groundScale*groundScale);

// Work in CSS pixels for both the canvas and its keyboard/touch targets. A
// zoomed camera follows the selected pose, including its height above ground.
export function reliefProjection(
  items:PlacedObject[], bounds:number[][], selected:string|null,
  width:number, height:number, scale=1, angle=startAngle,records=false,
) {
  const visible=items.filter(item=>Number.isFinite(item.x) && Number.isFinite(item.y)
    && Number.isFinite(item.elevation??0)
    && (!item.visual || (item.visual.visible && item.visual.pose?.every(Number.isFinite))));
  const altitude=(item:PlacedObject)=>(item.elevation??0)+(item.visual?.pose?.[2]??0);
  const target=scale>1 ? visible.find(item=>item.key===selected && item.kind!=='flare') : undefined;
  const xs=bounds.map(p=>p[0]!).filter(Number.isFinite),ys=bounds.map(p=>p[1]!).filter(Number.isFinite);
  const left=xs.length?Math.min(...xs):0,right=xs.length?Math.max(...xs):150;
  const bottom=ys.length?Math.min(...ys):0,top=ys.length?Math.max(...ys):100;
  const cx=target?.x??(left+right)/2, cy=target?.y??(top+bottom)/2;
  const c=Math.cos(angle),s=Math.sin(angle);
  const spanX=Math.max(1,right-left),spanY=Math.max(1,top-bottom);
  const extentX=spanX*Math.abs(c)+spanY*Math.abs(s);
  const extentY=(spanY*Math.abs(c)+spanX*Math.abs(s))*groundScale;
  // Leave room for airborne actors outside the projected ground rectangle.
  let low=-extentY/2,high=extentY/2;
  const projected=visible.map(item=>{
    const x=item.x-cx,y=item.y-cy,depth=x*s-y*c;
    const z=altitude(item),v=depth*groundScale-z*upScale;
    if(!target && item.kind!=='flare' && item.x>=left && item.x<=right && item.y>=bottom && item.y<=top) {
      low=Math.min(low,v);
      high=Math.max(high,v);
    }
    return {...item,u:x*c+y*s,v,depth:depth*upScale+z*groundScale,ground:depth*groundScale};
  });
  const factor=Math.min(Math.max(1,width-42)/extentX,Math.max(1,height-60)/(high-low))*scale;
  const ox=width/2,oy=height/2+(target?altitude(target)*upScale:-(high+low)/2)*factor;
  const rows=projected.map(item=>{
    const u=ox+item.u*factor,v=oy+item.v*factor;
    const selectable=item.kind!=='scenery' && item.kind!=='flare' && u>0 && u<width && v>0 && v<height;
    return {...item,u,v,ground:oy+item.ground*factor,selectable,tag:null as {x:number;y:number}|null};
  }).sort((a,b)=>a.depth-b.depth);
  // Label boxes use CSS pixels so they remain readable on narrow screens.
  // Look for an open slot above or below each model when the camera rotates.
  const tags:{x:number;y:number}[]=[];
  const labelled=rows.filter(row=>row.selectable && (records||row.kind==='armour'||row.key===selected));
  if(records)labelled.sort((a,b)=>Number(b.key===selected)-Number(a.key===selected));
  for(const row of labelled) {
    const half=row.kind==='armour'?34:82;
    const x=Math.max(half,Math.min(width-half,row.u));
    const lift=records?Math.min(142,Math.max(54,9*factor+22)):Math.min(56,Math.max(24,3.6*factor+14));
    const slots=[-lift,24,-lift-22,46,-lift-44,68].map(offset=>row.v+offset)
      .filter(y=>y>=11 && y<=height-11);
    const open=(y:number)=>tags.every(tag=>Math.abs(tag.x-x)>=(records?165:68) || Math.abs(tag.y-y)>=(records?28:22));
    const y=slots.find(v=>open(v) && labelled.every(other=>other===row ||
      Math.abs(other.u-x)>39 || Math.abs(other.v-v)>17)) ?? slots.find(open) ?? (records?undefined:slots[0]);
    if(y!==undefined) {
      tags.push({x,y});
      row.tag={x:x-row.u+20,y:y-row.v+20};
    }
  }
  return {width,height,c,s,factor,cx,cy,ox,oy,rows};
}

// Software orthographic projection for devices without WebGL and records that
// lack a scene package. Only the supplied positions are used for placement.
@Component({
  selector:'app-area-relief',
  styleUrl:'./record-map.css',
  host:{'[class.record-map]':'records()'},
  template:`
    <div class="lens" role="group" aria-label="Area camera">
      @if(records()){
        <div class="framing" role="group" aria-label="Map framing">
          <button type="button" [attr.aria-pressed]="!full() && scale()===1" (click)="frame(false)">Fit positions</button>
          <button type="button" [attr.aria-pressed]="full() && scale()===1" (click)="frame(true)">Full area</button>
        </div>
      }
      <button type="button" aria-label="Rotate area left" (click)="rotate(-1)">↶</button>
      <button type="button" aria-label="Rotate area right" (click)="rotate(1)">↷</button>
      <button type="button" aria-label="Zoom into selection" [disabled]="scale()>=3" (click)="zoom(1)">+</button>
      <button type="button" aria-label="Zoom out of selection" [disabled]="scale()<=1" (click)="zoom(-1)">−</button>
      <button type="button" class="reset" aria-label="Reset area camera" (click)="reset()">Reset</button>
    </div>
    <div class="map" role="group" aria-label="Area markers in the local grid">
      <canvas #surface role="img" aria-label="3D area with selectable objects"></canvas>
      @if(records()){
        @if(!locations().points.length){
          <div class="empty" role="status">
            <strong>{{total()?'No reported positions':'No matching records'}}</strong>
            <span>{{total()?'Select a linked record to see its status and history.':'Check the selected area and search filters.'}}</span>
          </div>
        }@else{
          <span class="grid-note">Grid · {{spacing()}} m</span>
        }
      }
      @for (item of lens().rows;track item.key) {
        @if (item.selectable) {
          <button type="button" class="marker" [style.left.px]="item.u" [style.top.px]="item.v"
            [attr.aria-label]="'Select '+item.label" [title]="item.label"
            [attr.aria-pressed]="item.key===selected()" (click)="picked.emit(item.key)">
            @if (item.tag; as tag) {
              <span [class.red]="item.kind==='armour' && !item.key.startsWith('Atlas')"
                [style.left.px]="tag.x" [style.top.px]="tag.y">{{item.label}}</span>
            }
          </button>
        }
      }
    </div>
    @if(records()){
      <div class="record-summary" aria-live="polite">
        <span>{{items().length}} of {{total()}} located · {{locations().points.length}} {{locations().points.length===1?'position':'positions'}}</span>
        @if(locations().here.length>1){
          <div class="co-located" role="group" aria-label="Records at this position">
            <span>Same position · Select one of {{locations().here.length}} reports</span>
            @for(row of locations().here;track row.key){
              <button type="button" [attr.aria-pressed]="selected()===row.key" [title]="row.label" (click)="picked.emit(row.key)">{{row.key}}</button>
            }
          </div>
        }@else if(selected() && !locations().here.length){
          <span>Selection outside the plotted records</span>
        }@else if(locations().here[0];as row){
          <span>E {{row.x}} · N {{row.y}} m</span>
        }
      </div>
    }`,
  styles:`
    :host { display:grid; position:absolute; inset:0; grid-template-rows:auto minmax(0,1fr); overflow:hidden; }
    .map { position:relative; overflow:hidden; }
    canvas { display:block; position:absolute; inset:0; width:100%; height:100%; }
    .marker { position:absolute; width:40px; height:40px; padding:0; transform:translate(-50%,-50%); background:transparent; border:0; }
    .marker[aria-pressed=true] { outline:2px solid #ffe4a5; z-index:1; }
    .marker:enabled:hover,.marker:focus-visible { background:#ffffff25; outline:2px solid var(--aqua); z-index:2; }
    .marker span { position:absolute; transform:translate(-50%,-50%); pointer-events:none;
      font:600 12px/16px var(--font); padding:2px 5px; color:white; background:#122f50ee; border-radius:4px;
      white-space:nowrap; overflow:hidden; max-width:160px; text-overflow:ellipsis; }
    .marker span.red { background:#67251dee; }
    .lens { display:flex; justify-content:center; align-items:center; background:#0b1725; }
    .lens button { padding:4px; width:44px; max-width:18%; font-size:20px; }
    .lens button.reset { width:60px; max-width:28%; font-size:13px; }
  `,
})
export class AreaReliefComponent {
  readonly items=input.required<PlacedObject[]>();
  readonly boundary=input.required<number[][]>();
  readonly photo=input<HTMLImageElement>();
  readonly records=input(false);
  readonly total=input(0);
  readonly area=input('');
  readonly full=signal(false);
  readonly locations=computed(()=>recordedLocations(this.items(),this.selected()));
  readonly spacing=computed(()=>gridSpacing(this.lens().factor));
  readonly selected=input<string|null>(null);
  readonly picked=output<string>();
  readonly scale=signal(1);
  private readonly angle=signal(startAngle);
  private readonly surface=viewChild.required<ElementRef<HTMLCanvasElement>>('surface');
  private readonly size=signal({width:0,height:0});
  rotate(direction:number){this.angle.update(a=>a+direction*Math.PI/8);}
  zoom(direction:number){this.scale.update(s=>Math.min(3,Math.max(1,s+direction)));}

  frame(full:boolean){this.full.set(full);this.scale.set(1);}
  reset(){this.frame(false);this.angle.set(startAngle);}
  readonly lens=computed(()=>{
    const locations=this.records()?this.locations():null;
    const bounds=locations?.extent.length&&!this.full()?locations.extent:this.boundary();
    return reliefProjection(locations?.points??this.items(),bounds,this.selected(),
      this.size().width,this.size().height,this.scale(),this.angle(),this.records());
  });

  constructor() {
    effect(()=>{this.area();this.reset();});
    effect(cleanup=>{
      const canvas=this.surface().nativeElement;
      const measure=()=>this.size.set({width:canvas.clientWidth,height:canvas.clientHeight});
      const observer=new ResizeObserver(measure);
      observer.observe(canvas);
      measure();
      cleanup(()=>observer.disconnect());
    });
    effect(()=>{
      const canvas=this.surface().nativeElement,ctx=canvas.getContext('2d');
      const {width,height,factor,c,s,cx,cy,ox,oy,rows}=this.lens();
      if(!ctx || !width || !height)return;
      const ratio=Math.min(devicePixelRatio||1,2,2048/Math.max(width,height));
      const w=Math.round(width*ratio),h=Math.round(height*ratio);
      if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
      ctx.setTransform(w/width,0,0,h/height,0,0);
      if(this.records()){
        drawRecordGrid(ctx,this.lens(),this.boundary(),groundScale);
      }else{
      const ground=ctx.createLinearGradient(0,0,0,height);
      ground.addColorStop(0,'#798970');ground.addColorStop(1,'#b2aa7c');
      ctx.fillStyle=ground;ctx.fillRect(0,0,width,height);
      const aerial=this.photo();
      if(aerial) {
        ctx.save();
        ctx.translate(ox,oy);
        ctx.transform(c*factor,s*factor*groundScale,-s*factor,c*factor*groundScale,0,0);
        ctx.drawImage(aerial,-230-cx,-230+cy,460,460);
        ctx.restore();
      }
      for(let i=1;i<=Math.min(3600,width*height/250);i++){
        ctx.fillStyle=i%2?'#f7f0b014':'#353a2316';
        ctx.fillRect(i*223.19%width,(i*i*1.83)%height,2+i%8,1+i%3);
      }
      }
      const face=(points:number[][],fill:string)=>{
        ctx.fillStyle=fill;ctx.beginPath();
        for(const p of points)ctx.lineTo(p[0]!,p[1]!);
        ctx.closePath();ctx.fill();
      };
      for(const row of [...rows.filter(r=>r.kind==='scenery'),...rows.filter(r=>r.kind!=='scenery')]){
        const data=row.visual;
        const pose=data?.pose;
        const heading=(pose?.[3]??0)*Math.PI/180;
        const a=c*Math.cos(heading)-s*Math.sin(heading),b=s*Math.cos(heading)+c*Math.sin(heading);
        const size=this.records()?Math.min(15,Math.max(2.9,factor),height/19,width/22):
          data || row.kind==='armour' || row.kind==='flare'?factor:Math.max(1.4,factor);
        const point=(x:number,y:number,z:number)=>[row.u+(x*a+y*b)*size,
          row.v+(x*b-y*a)*size*groundScale-z*size*upScale];
        const block=(x:number,y:number,z:number,w:number,d:number,h:number,paint:string)=>{
          const bottom=[point(x-w/2,y-d/2,z-h/2),point(x+w/2,y-d/2,z-h/2),
            point(x+w/2,y+d/2,z-h/2),point(x-w/2,y+d/2,z-h/2)];
          const top=bottom.map(p=>[p[0]!,p[1]!-h*size*upScale]);
          for(let i=0;i<4;i++){
            const j=(i+1)%4;
            if(bottom[i]![0]!>=bottom[j]![0]!)continue;
            const side=[bottom[i]!,bottom[j]!,top[j]!,top[i]!];
            face(side,paint);face(side,i%2?'#07192673':'#17242c44');
          }
          face(top,paint);
        };
        if(this.records() && row.key===this.selected()){
          const half=Math.max(22,size*(row.kind==='site'?9:6.4));
          const arm=Math.min(15,half*.4);
          ctx.save();ctx.translate(row.u,row.ground);
          ctx.lineWidth=2.2;ctx.strokeStyle='#70efdd';
          for(const x of [-1,1])for(const y of [-1,1]){
            const dx=x*half,dy=y*half*groundScale;
            ctx.beginPath();ctx.moveTo(dx-arm*x,dy);ctx.lineTo(dx,dy);
            ctx.lineTo(dx,dy-arm*y);ctx.stroke();
          }
          ctx.restore();
        }
        if(row.kind!=='scenery' && row.kind!=='flare'){
          ctx.fillStyle='#202d254f';ctx.beginPath();ctx.ellipse(row.u+3,row.ground+2,size*2.2,size,0,0,Math.PI*2);ctx.fill();
        }
        if(row.kind==='armour') {
          const blue=row.key.startsWith('Atlas'), colour=blue?'#53654c':'#966943';
          for(const side of [-1,1])block(0,side*1.42,.65,6.7,.75,1.3,'#222c32');
          block(0,0,1.28,6.5,3.4,.91,colour);
          block(0,0,2.12,3.5,2.3,.95,colour);
          block(0,0,2.64,.46,2.2,.09,blue?'#4ce3ff':'#ff7154');
          block(3.8*(blue?1:-1),0,2.18,5.1,.25,.25,'#333d34');
        }else if(row.kind==='flare') {
          block(0,0,1.8,1.65,1.65,2,'#ff9229');block(0,0,3.2,1,1,1.4,'#fff8bb');
        }else if(data && pose){
          for(const p of data.model.parts) {
            const [x,y,z]=p.at, [w,d,h]=p.size;
            block(x,y,z*data.actor.height,w,d,h*data.actor.height,p.color==='#ff00ff'?data.actor.tint:p.color);
          }
        }else if(row.kind==='site'||/hall|store|shelter|desk|building/i.test(row.label)){
          block(0,0,.12,15,11,.24,'#7897ab');
          block(0,0,3,13,9,6,'#a5ae92');block(0,0,6.3,14,10,.6,'#364840');
          block(0,0,6.69,12.8,8.8,.23,'#647968');
          for(let x=-6;x<=6;x+=1.5)block(x,0,6.87,.17,8.8,.14,'#85967a');
          block(-3,1,7.35,3.4,2.45,.92,'#bdced6');
          block(-3,1,7.87,2.7,1.88,.13,'#3c5151');
          block(4,1,8.82,.27,.27,4.1,'#293e43');
          block(4,1,10.35,2.2,.28,.28,'#b7c7b5');
          block(4,1,10.98,.36,.36,.36,'#ffc657');
          for(const sign of [-1,1]){
            block(0,sign*4.55,2,2.75,.25,4,'#254e69');
            block(0,sign*4.85,4.12,3.6,1,.27,'#38b6ab');
            for(const x of [-5,-2.8,2.8,5])block(x,sign*4.55,3.6,1.32,.17,1.55,'#32627c');
            for(const y of [-3,0,3])block(sign*6.53,y,3.6,.15,1.6,1.55,'#32627c');
          }
        }else if(/vehicle|truck|car|transport/i.test(row.label)){
          block(0,0,1.2,4.5,10,1.2,'#222b30');block(0,0,2.1,5.2,9.5,1.8,'#566859');
          for(const sign of [-1,1])for(const y of [-3.6,-1.1,3.1])
            block(sign*2.38,y,1.01,.94,1.95,1.98,'#222b30');
          block(0,-1.79,3.82,4.96,5.74,1.67,'#788057');
          for(const y of [-4.4,-2.5,-.63,.8])block(0,y,3.87,5.03,.17,1.75,'#4b5844');
          block(0,2.96,3.6,4.7,3,1.5,'#344759');block(0,2.96,4.5,5,3.4,.35,'#86947b');
        }else{
          block(0,0,1.6,5,4,3.2,'#be8146');block(0,0,3.4,5.2,4.2,.4,'#e9cd8d');
        }
      }
    });
  }
}
