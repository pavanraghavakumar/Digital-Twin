import { Component, computed, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { IconComponent } from '../../shared/icon';
import type { Visual } from './playback';
import { gridSpacing, recordedLocations, recordSymbolSize } from './record-map';
import type { RecordScene } from './record-scene';
import { CameraGesture, cameraShortcut } from './viewport';
import { coordinates, earthLimit, india, turnGlobe, type EarthFrame } from './india-globe';
import type { Place } from './earth-data';
import { camps, nearbyCamp, openingOrbit, streetLevels, type Camp } from './camps';
import type { DistrictFrame } from './district';
import { layoutFor } from './camp-layouts';
import { nearExercise, pinName, type ExerciseLocation } from './exercise-location';

export interface PlacedObject {
  key:string; label:string; kind:string; x:number; y:number; visual:Visual|null;
  elevation?:number;
}

const startAngle=-.28;
const recordPitch=.53;
const groundScale=.69, upScale=Math.sqrt(1-groundScale*groundScale);

// Work in CSS pixels for both the canvas and its keyboard/touch targets. A
// zoomed camera follows the selected pose, including its height above ground.
export function reliefProjection(
  items:PlacedObject[], bounds:number[][], selected:string|null,
  width:number, height:number, scale=1, angle=startAngle,records=false,compression=groundScale,
  frameSubject=false,
) {
  const rise=Math.sqrt(1-compression*compression);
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
  const extentY=(spanY*Math.abs(c)+spanX*Math.abs(s))*compression;
  // Leave room for airborne actors outside the projected ground rectangle.
  let low=-extentY/2,high=extentY/2;
  const projected=visible.map(item=>{
    const x=item.x-cx,y=item.y-cy,depth=x*s-y*c;
    const z=altitude(item),v=depth*compression-z*rise;
    if(!target && item.kind!=='flare' && item.x>=left && item.x<=right && item.y>=bottom && item.y<=top) {
      low=Math.min(low,v);
      high=Math.max(high,v);
    }
    return {...item,u:x*c+y*s,v,depth:depth*rise+z*compression,ground:depth*compression};
  });
  const factor=Math.min(Math.max(1,width-42)/extentX,Math.max(1,height-60)/(high-low))*scale;
  // A lone model rises above its base. Reserve headroom for it in the close
  // view by shifting the whole camera, including the grid and all hit targets.
  const focused=frameSubject&&visible.length===1;
  const ox=width/2,oy=height*(focused?.588:.5)+(target?altitude(target)*rise:-(high+low)/2)*factor;
  const rows=projected.map(item=>{
    const u=ox+item.u*factor,v=oy+item.v*factor;
    const selectable=item.kind!=='scenery' && item.kind!=='flare' && u>0 && u<width && v>0 && v<height;
    const symbolSize=records?recordSymbolSize(factor,width,height,u,v,visible.length===1,scale,focused):null;
    return {...item,u,v,ground:oy+item.ground*factor,selectable,symbolSize,tag:null as {x:number;y:number}|null};
  }).sort((a,b)=>a.depth-b.depth);
  // Label boxes use CSS pixels so they remain readable on narrow screens.
  // Look for an open slot above or below each model when the camera rotates.
  const tags:{x:number;y:number}[]=[];
  const labelled=rows.filter(row=>row.selectable && (records||row.kind==='armour'||row.key===selected));
  if(records)labelled.sort((a,b)=>Number(b.key===selected)-Number(a.key===selected));
  for(const row of labelled) {
    const half=records?Math.min(width/2,96):row.kind==='armour'?34:82;
    let x=Math.max(half,Math.min(width-half,row.u));
    const lift=row.symbolSize?10*row.symbolSize+24:Math.min(56,Math.max(24,3.6*factor+14));
    const below=row.symbolSize?8*row.symbolSize+24:24;
    const gap=records?34:22,edge=records?18:11;
    const slots=[-lift,below,-lift-gap,below+gap,-lift-gap*2,below+gap*2].map(offset=>row.v+offset)
      .filter(y=>y>=edge && y<=height-edge);
    const open=(y:number)=>tags.every(tag=>Math.abs(tag.x-x)>=(records?192:68) || Math.abs(tag.y-y)>=gap);
    const y=slots.find(v=>open(v) && labelled.every(other=>other===row ||
      Math.abs(other.u-x)>39 || Math.abs(other.v-v)>17)) ?? slots.find(open) ?? (records?undefined:slots[0]);
    if(y!==undefined) {
      // Reserve the compass in the upper right corner on compact screens.
      if(records&&y<83)x=Math.max(half,Math.min(x,width-half-71));
      tags.push({x,y});
      row.tag={x:x-row.u+20,y:y-row.v+20};
    }
  }
  return {width,height,c,s,factor,cx,cy,ox,oy,compression,focused,rows};
}

// Keep the software scene-package fallback separate from the interactive
// WebGL map. Both project the supplied positions and keyboard targets together.
@Component({
  selector:'app-area-relief',
  imports:[IconComponent],
  styleUrl:'./record-map.css',
  host:{'[class.record-map]':'records()','(document:fullscreenchange)':'syncScreen()'},
  template:`
    <div class="lens" role="group" aria-label="Area camera">
      @if(records()){
        <div class="framing" role="group" aria-label="Map framing">
          @if(globeOnly()){
          <button type="button" (click)="backToExercise()"><app-icon name="location"/>Exercise scene</button>
          }@else{
          <button type="button" [attr.aria-pressed]="!earth() && !full() && scale()===1" (click)="frame(false)"><app-icon name="location"/>Fit positions</button>
          <button type="button" [attr.aria-pressed]="!earth() && full() && scale()===1" (click)="frame(true)"><app-icon name="bounds"/>Full area</button>
          }
          <button type="button" [attr.aria-pressed]="earth()" (click)="openGlobe()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.3" ry="10"/><path d="M2 12h20"/></svg>
            India globe
          </button>
        </div>
        <div class="tools">
          <button type="button" aria-label="Rotate area left" title="Rotate area left" (click)="rotate(-1)"><app-icon name="rotate"/></button>
          <button type="button" aria-label="Rotate area right" title="Rotate area right" (click)="rotate(1)"><app-icon name="rotate" class="mirror"/></button>
          <button type="button" aria-label="Zoom out of selection" [title]="district()&&currentZoom()===1?'Return to globe':'Zoom out'" [disabled]="!district()&&currentZoom()<=1" (click)="zoom(-1)">−</button>
          <span class="zoom-level" aria-live="polite">{{currentZoom()}}{{district()?'/'+levels:'×'}}</span>
          <button type="button" aria-label="Zoom into selection" [title]="atExercise()?'Open exercise scene':nextCamp()?'Open '+nextCamp()!.city+' streets':'Zoom in'" [disabled]="currentZoom()>=maxZoom()&&!nextCamp()&&!atExercise()" (click)="zoom(1)">+</button>
          <button type="button" class="reset" aria-label="Reset area camera" (click)="home()"><app-icon name="refresh"/>Reset</button>
          @if(canExpand){
            <button type="button" [attr.aria-label]="expanded()?'Exit full screen':'Full screen'"
              [title]="expanded()?'Exit full screen':'Full screen'" (click)="expand()">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path [attr.d]="expanded()?'M3 9h6V3M15 3v6h6M3 15h6v6M15 21v-6h6':'M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6'"/>
              </svg>
            </button>
          }
        </div>
      }@else{
        <button type="button" aria-label="Rotate area left" (click)="rotate(-1)">↶</button>
        <button type="button" aria-label="Rotate area right" (click)="rotate(1)">↷</button>
        <button type="button" aria-label="Zoom into selection" [disabled]="scale()>=3" (click)="zoom(1)">+</button>
        <button type="button" aria-label="Zoom out of selection" [disabled]="scale()<=1" (click)="zoom(-1)">−</button>
        <button type="button" class="reset" aria-label="Reset area camera" (click)="reset()">Reset</button>
      }
    </div>
    <div class="map" role="group" [attr.aria-label]="earth()?'Earth reference view':'Area markers in the local grid'">
      @if(records()){
        @for(version of [attempt()];track version){
          <canvas #surface tabindex="0" role="img"
            [attr.aria-label]="(district()?district()!.city+' 3D streets with a fictional camp.':earth()?'India globe.':lens().focused?'3D camp illustration.':'3D recorded positions.')+' Drag to rotate or tilt. Use arrow keys, plus, minus and Home.'"
            [attr.data-view]="district()?'streets':earth()?'earth':lens().focused?'camp':'grid'"
            [attr.data-renderer]="unavailable()?'unavailable':renderer()?'webgl':'loading'"
            (pointerdown)="start($event)" (pointermove)="drag($event)" (pointerup)="release($event)"
            (lostpointercapture)="cancel($event)" (pointercancel)="cancel($event)"
            (keydown)="keys($event)" (wheel)="wheel($event)" (webglcontextlost)="lost($event)"></canvas>
        }
        @if(unavailable()){
          <div class="empty" role="status">
            <strong>3D view unavailable</strong>
            <span>Use Linked items to inspect records, or retry with WebGL 2 enabled.</span>
            <button type="button" (click)="retry()">Retry 3D</button>
          </div>
        }@else if(!renderer()){
          <div class="empty" role="status">Preparing 3D view…</div>
        }@else if(district();as site){
          @if(streetFailed()){
            <div class="empty" role="status">
              <strong>Street data unavailable</strong>
              <button type="button" (click)="retryStreet()">Retry streets</button>
            </div>
          }@else if(streetFrame();as area){
            <button type="button" class="places-toggle" [attr.aria-pressed]="labels()" (click)="toggleLabels()">
              <app-icon [name]="labels()?'eye':'eyeOff'"/>Labels
            </button>
            @if(labels()){
              @for(road of area.roads;track road.name){
                <span class="road" [style.left.px]="road.x" [style.top.px]="road.y">{{road.name}}</span>
              }
              @if(currentZoom()<6&&area.pin;as pin){
                <button type="button" class="camp-jump" [style.left.px]="pin.x" [style.top.px]="pin.y"
                  (click)="inspectCamp()" aria-label="Inspect 3D camp">Fictional camp</button>
              }
            }
            <span class="street-caption"><b>{{site.city}} · {{site.name}} · {{layoutFor(site).description}}</b>Fictional camp · Heights may be estimated</span>
            <details class="attribution">
              <summary>© OpenStreetMap contributors · ODbL</summary>
              <span>Map data under the Open Database License 1.0</span>
              <span>https://www.openstreetmap.org/copyright</span>
              <span>https://opendatacommons.org/licenses/odbl/1-0/</span>
            </details>
          }@else{<div class="empty" role="status">Building the 3D street view…</div>}
        }@else if(earth()){
          @if(earthStatus()==='loading'){
            <div class="empty" role="status">Loading Earth imagery…</div>
          }@else if(earthStatus()==='failed'){
            <div class="empty" role="status">
              <strong>Earth imagery unavailable</strong>
              <button type="button" (click)="openGlobe()">Retry globe</button>
            </div>
          }@else if(earthFrame();as frame){
            <button type="button" class="places-toggle" [attr.aria-pressed]="labels()" (click)="toggleLabels()">
              <app-icon [name]="labels()?'eye':'eyeOff'"/>Labels
            </button>
            @for(pin of frame.pins;track pin.site?.key){
              <button type="button" class="camp-pin" [class.cluster]="!pin.site"
                [style.--bearing]="pin.angle+'deg'" [class.long]="frame.place"
                [attr.aria-label]="pin.site?'Open '+pin.site.city+' fictional camp':'Show '+camps.length+' fictional camps'"
                [attr.aria-description]="pin.site?pin.site.name+' · Fictional defence training camp':null"
                [title]="pin.site?pin.site.city+' · '+pin.site.name+' · Fictional camp':'Zoom to fictional camps'"
                [style.left.px]="pin.x" [style.top.px]="pin.y"
                (click)="pin.site?openCamp(pin.site):focusIndia()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 21 5v6c0 5-4 9-9 11-5-2-9-6-9-11V5Z M7 11l5-3 5 3M7 15l5-3 5 3"/></svg>
                @if(!pin.site){<span>{{camps.length}} camps</span>}
              </button>
            }
            @if(frame.exercise;as pin){
              @if(exercise();as active){
                <svg class="exercise-leader" aria-hidden="true">
                  <line [attr.x1]="pin.point.x" [attr.y1]="pin.point.y"
                    [attr.x2]="pin.x+pin.w/2" [attr.y2]="pin.y"/>
                  <circle [attr.cx]="pin.point.x" [attr.cy]="pin.point.y" r="5"/>
                </svg>
                <button class="exercise-pin" type="button" [style.left.px]="pin.x" [style.top.px]="pin.y"
                  [style.width.px]="pin.w" (click)="enterExercise()" [title]="active.name+' · Fictional location'"
                  [attr.aria-label]="'Open '+active.name+' in 3D scene'" aria-description="Fictional training location">
                  <app-icon name="layers"/><span>{{pinName(active.name,pin.w)}}</span>
                </button>
              }
            }
            @for(tag of labels()?frame.tags:[];track tag.name+tag.latitude){
              <button type="button" class="india" [class.left]="tag.left" [style.left.px]="tag.x" [style.top.px]="tag.y"
                [title]="'Zoom to '+tag.name" (click)="focusPlace(tag)">{{tag.name}}</button>
            }
            <span class="centre-dot" aria-hidden="true"></span>
            <span class="readout">@if(frame.place){<b>{{frame.place}}</b>}{{coordinates(frame.centre)}} · {{frame.height<0?'Depth':'Elevation'}} ~{{frame.height<0?-frame.height:frame.height}} m</span>
            <span class="earth-scale" role="img"
              [attr.aria-label]="'Approximate centre scale '+frame.scale.km+' km'">
              ~{{frame.scale.km}} km<i [style.width.px]="frame.scale.pixels"></i>
            </span>
          }
        }@else if(!locations().points.length){
          <div class="empty" role="status">
            @if(total()){
              <strong>No reported positions</strong>
              <span>Select a linked record to see its status and history.</span>
            }@else if(emptyArea();as area){
              <strong>No records in {{area.name}}</strong>
              @if(area.next;as other){
                <span>{{other.name}} has {{other.record_count}} linked {{other.record_count===1?'record':'records'}}.</span>
                <button type="button" (click)="recover.emit()">View {{other.name}} <app-icon name="right"/></button>
              }@else{
                <span>Positions will appear here when records are assigned to this area.</span>
              }
            }@else if(emptyArea()===null){
              <strong>No matching records</strong>
              <span>Your filters hide all linked items.</span>
              <button type="button" (click)="recover.emit()">Show all records</button>
            }@else{
              <strong>No reported positions</strong>
              <span>Check the linked records and search filters.</span>
            }
          </div>
        }@else{
          @if(lens().focused){
            <span class="camp-note">Illustrative camp</span>
            <span class="compass" aria-hidden="true"><span [style.transform]="north()">▲</span>N</span>
          }
          <span class="grid-note"><app-icon name="overview"/>Grid · {{spacing()}} m</span>
        }
        @if(screenProblem()){
          <button type="button" class="screen-error" (click)="screenProblem.set(false)">Full screen unavailable · Dismiss</button>
        }
      }@else{
        <canvas #surface role="img" aria-label="3D area with selectable objects"></canvas>
      }
      @for (item of records() && (earth()||!renderer()||unavailable())?[]:lens().rows;track item.key) {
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
    @if(records()&&district();as site){
      <div class="record-summary earth-summary streets">
        <div class="position" role="status">
          <strong>{{site.city}} · 3D streets</strong>
          @if(streetFrame();as data){<span>{{data.buildings}} buildings · {{data.segments}} road segments</span>}
        </div>
        <button type="button" (click)="home()">District</button>
        <button type="button" (click)="inspectCamp()">Camp close-up</button>
        <button type="button" (click)="leaveStreets()">Back to globe</button>
      </div>
    }@else if(records()&&earth()){
      <div class="record-summary earth-summary">
        <div class="position">
          <strong>Earth · NASA Blue Marble</strong>
          <span>{{exercise()?'Fictional pin':'Satellite composite'}} · Relief amplified 8×</span>
        </div>
        <select #places aria-label="Find a place in India" [disabled]="!earthFrame() || unavailable()" (change)="choosePlace(places)">
          <option value="">Find a place in India</option>
          @for(place of earthFrame()?.places;track $index){
            <option [value]="$index">{{place.name}} · {{coordinates(place)}}</option>
          }
        </select>
        <select class="camp-select" #destinations aria-label="Open a fictional camp" [disabled]="!earthFrame() || unavailable()" (change)="chooseCamp(destinations)">
          <option value="">{{camps.length}} fictional camps</option>
          @for(camp of camps;track camp.key){
            <option [value]="camp.key">{{camp.city}} · {{camp.name}}</option>
          }
        </select>
        <button type="button" (click)="focusIndia()">Focus on India</button>
        @if(exercise()){
          <button type="button" class="find-exercise" [disabled]="!earthFrame() || unavailable()"
            (click)="focusExercise()">Find exercise</button>
        }
        @if(!globeOnly()){
          <button type="button" (click)="backToExercise()">Back to exercise</button>
        }
      </div>
    }@else if(records()&&total()){
      <div class="record-summary" aria-live="polite">
        <div class="position">
          @if(locations().here[0];as row){
            <strong><app-icon name="location"/>E {{row.x}} · N {{row.y}} m</strong>
          }
          <span>{{items().length}} of {{total()}} located · {{locations().points.length}} {{locations().points.length===1?'position':'positions'}}</span>
        </div>
        @if(locations().here.length>1){
          <div class="co-located" role="group" aria-label="Records at this position">
            <span>Records here</span>
            @for(row of locations().here;track row.key){
              <button type="button" [attr.aria-pressed]="selected()===row.key" [attr.aria-description]="row.label" [title]="row.label" (click)="picked.emit(row.key)">{{row.key}}</button>
            }
          </div>
        }@else if(selected() && !locations().here.length){
          <span>Selection outside the plotted records</span>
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
  protected readonly layoutFor=layoutFor;
  protected readonly pinName=pinName;
  readonly items=input.required<PlacedObject[]>();
  readonly boundary=input.required<number[][]>();
  readonly photo=input<HTMLImageElement>();
  readonly records=input(false);
  readonly total=input(0);
  readonly emptyArea=input<{name:string;next?:{name:string;record_count:number}}|null>();
  readonly recover=output<void>();
  readonly globeOnly=input(false);
  readonly exercise=input<ExerciseLocation|null>(null);
  readonly resumeScene=output<void>();
  readonly area=input('');
  readonly full=signal(false);
  readonly locations=computed(()=>recordedLocations(this.items(),this.selected()));
  readonly spacing=computed(()=>gridSpacing(this.lens().factor));
  readonly selected=input<string|null>(null);
  readonly picked=output<string>();
  readonly scale=signal(1);
  readonly earth=signal(false);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  readonly canExpand=!!document.fullscreenEnabled;
  readonly expanded=signal(false);
  readonly screenProblem=signal(false);
  readonly labels=signal(true);
  toggleLabels(){this.labels.update(shown=>!shown);}
  syncScreen(){this.expanded.set(document.fullscreenElement===this.host.nativeElement);}
  async expand(){
    this.screenProblem.set(false);
    try{
      if(this.expanded())await document.exitFullscreen();
      else await this.host.nativeElement.requestFullscreen();
    }catch{this.screenProblem.set(true);}
  }
  readonly earthStatus=signal<'loading'|'ready'|'failed'>('loading');
  readonly earthFrame=signal<EarthFrame|null>(null);
  readonly camps=camps;
  readonly levels=streetLevels.length;
  readonly district=signal<Camp|null>(null);
  readonly streetFrame=signal<DistrictFrame|null>(null);
  readonly streetFailed=signal(false);
  private readonly retryCount=signal(0);
  private readonly atlas=signal<unknown>(null);
  private readonly orbit=signal(openingOrbit());
  private readonly earthZoom=signal(1);
  private readonly centre=signal(india);
  private readonly reload=signal(0);
  readonly currentZoom=computed(()=>this.district()?this.orbit().level:this.earth()?this.earthZoom():this.scale());
  readonly maxZoom=computed(()=>this.district()?this.levels:this.earth()?earthLimit:3);
  readonly nextCamp=computed(()=>this.earth()&&!this.district()&&this.earthZoom()===earthLimit?nearbyCamp(this.centre()):null);
  readonly atExercise=computed(()=>{
    const active=this.exercise();
    return !!active&&this.earth()&&!this.district()&&this.earthZoom()===earthLimit&&
      nearExercise(this.centre(),active.point);
  });
  readonly coordinates=coordinates;
  private readonly textures=signal(0);
  private readonly angle=signal(startAngle);
  private readonly pitch=signal(recordPitch);
  readonly renderer=signal<RecordScene|null>(null);
  readonly unavailable=signal(false);
  readonly attempt=signal(0);
  private readonly gesture=new CameraGesture();
  private readonly contacts=new Map<number,[number,number]>();
  private pinchDistance=0;
  // Both the graphics mode and Retry replace the canvas. During the switch
  // the embedded view may have no element for a change detection pass.
  private readonly surface=viewChild<ElementRef<HTMLCanvasElement>>('surface');
  private readonly size=signal({width:0,height:0});
  readonly north=computed(()=>{
    const {s,c,compression}=this.lens();
    return 'rotate('+Math.atan2(s,c*compression)+'rad)';
  });
  openGlobe(){
    this.leaveStreets();
    this.earth.set(true);
    this.centre.set(india);this.earthZoom.set(1);
    if(this.earthStatus()==='failed')this.reload.update(v=>v+1);
  }
  focusIndia(){this.leaveStreets();this.centre.set(india);this.earthZoom.set(4);}
  focusExercise(){
    const active=this.exercise();
    if(!active)return;
    this.leaveStreets();
    this.centre.set(active.point);
    this.earthZoom.set(earthLimit);
  }
  enterExercise(){
    if(!this.exercise())return;
    this.backToExercise();
  }
  openCamp(site:Camp,fromDistrictZoom=false){
    this.streetFrame.set(null);
    // A pin selects the compound. Continuous zoom enters at street scale.
    this.orbit.set(fromDistrictZoom?openingOrbit():{...openingOrbit(),level:6,pitch:.84});
    this.district.set(site);
  }
  chooseCamp(field:HTMLSelectElement){
    const site=camps.find(c=>c.key===field.value);
    if(site)this.openCamp(site);
    field.value='';
  }
  inspectCamp(){this.orbit.set({...openingOrbit(),level:7,pitch:.57});}
  retryStreet(){this.retryCount.update(n=>n+1);}
  leaveStreets(){
    this.district.set(null);this.streetFrame.set(null);
    this.renderer()?.closeStreets();
  }
  backToExercise(){
    if(this.globeOnly()){this.resumeScene.emit();return;}
    this.leaveStreets();this.earth.set(false);
  }
  focusPlace(place:Place){
    if(place.name==='India'){this.focusIndia();return;}
    this.centre.set({latitude:place.latitude,longitude:place.longitude});
    this.earthZoom.update(zoom=>Math.min(earthLimit,Math.max(10,zoom*2)));
  }
  choosePlace(field:HTMLSelectElement){
    const item=field.value!==''?this.earthFrame()?.places[Number(field.value)]:undefined;
    if(item)this.focusPlace(item);
    field.value='';
  }
  home(){
    if(this.district())this.orbit.set(openingOrbit());
    else if(this.earth())this.openGlobe();
    else this.reset();
  }
  rotate(direction:number){
    if(this.district())this.orbit.update(v=>({...v,yaw:v.yaw+direction*Math.PI/8}));
    else if(this.earth())this.centre.update(v=>turnGlobe(v,direction*18/this.earthZoom(),0));
    else this.angle.update(a=>a+direction*Math.PI/8);
  }
  zoom(direction:number){
    if(this.district()){
      if(this.orbit().level===1&&direction<0)this.leaveStreets();
      else this.orbit.update(v=>({...v,level:Math.max(1,Math.min(this.levels,v.level+direction))}));
      return;
    }
    if(this.atExercise()&&direction>0){this.enterExercise();return;}
    const site=this.nextCamp();
    if(site&&direction>0){this.openCamp(site,true);return;}
    const step=this.earth()?Math.max(1,Math.round(this.earthZoom()/5)):1;
    (this.earth()?this.earthZoom:this.scale).update(s=>Math.min(this.maxZoom(),Math.max(1,s+direction*step)));
  }
  private tilt(delta:number){
    if(this.district())this.orbit.update(v=>({...v,pitch:Math.max(.38,Math.min(1.46,v.pitch+delta))}));
    else if(this.earth())this.centre.update(v=>turnGlobe(v,0,delta*80/this.earthZoom()));
    else this.pitch.update(a=>Math.max(.28,Math.min(1.33,a+delta)));
  }
  start(e:PointerEvent){
    if(e.button!==0)return;
    const canvas=e.currentTarget as HTMLCanvasElement;
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    this.contacts.set(e.pointerId,[e.clientX,e.clientY]);
    this.gesture.begin(e);
    if(this.contacts.size===2)this.pinchDistance=this.distance();
  }
  private distance(){
    const [a,b]=this.contacts.values();
    return a&&b?Math.hypot(a[0]-b[0],a[1]-b[1]):0;
  }
  drag(e:PointerEvent){
    if(!this.contacts.has(e.pointerId))return;
    this.contacts.set(e.pointerId,[e.clientX,e.clientY]);
    if(this.contacts.size===2){
      const distance=this.distance(),delta=distance-this.pinchDistance;
      if(Math.abs(delta)>36){this.zoom(Math.sign(delta));this.pinchDistance=distance;}
      return;
    }
    const movement=this.gesture.move(e);
    if(!movement)return;
    if(this.district()){
      this.orbit.update(v=>({...v,yaw:v.yaw-movement.dx*.009}));
      this.tilt(movement.dy*.006);return;
    }
    if(this.earth()){
      const ratio=.32/this.earthZoom();
      this.centre.update(v=>turnGlobe(v,-movement.dx*ratio,movement.dy*ratio));return;
    }
    this.angle.update(a=>a-movement.dx*.009);
    this.tilt(movement.dy*.006);
  }
  cancel(e:PointerEvent){
    this.gesture.cancel(e.pointerId);
    this.contacts.delete(e.pointerId);
  }
  release(e:PointerEvent){
    if(this.gesture.end(e)){
      if(this.district()){
        const point=this.renderer()?.locate(e.clientX,e.clientY);
        if(point)this.orbit.update(v=>({...v,...point}));
      }else if(this.earth()){
        const point=this.renderer()?.place(e.clientX,e.clientY);
        if(point)this.centre.set(point);
      }else{
        const key=this.renderer()?.pick(e.clientX,e.clientY);
        if(key)this.picked.emit(key);
      }
    }
    this.cancel(e);
  }
  wheel(e:WheelEvent){
    if(document.activeElement!==e.target||!e.deltaY||e.ctrlKey||e.metaKey||e.altKey)return;
    e.preventDefault();this.zoom(-Math.sign(e.deltaY));
  }
  keys(e:KeyboardEvent){
    switch(cameraShortcut(e)){
      case 'left':this.rotate(-1);break;
      case 'right':this.rotate(1);break;
      case 'north':this.tilt(.12);break;
      case 'south':this.tilt(-.12);break;
      case 'closer':this.zoom(1);break;
      case 'farther':this.zoom(-1);break;
      case 'fit':this.home();break;
      case 'focus':if(this.earth())this.focusIndia();else this.frame(false);break;
      default:return;
    }
    e.preventDefault();
  }
  lost(e:Event){e.preventDefault();this.unavailable.set(true);}
  retry(){this.unavailable.set(false);this.attempt.update(v=>v+1);}

  frame(full:boolean){this.backToExercise();this.full.set(full);this.scale.set(1);}
  reset(){this.frame(false);this.angle.set(this.records()?-.58:startAngle);this.pitch.set(recordPitch);}
  readonly lens=computed(()=>{
    const locations=this.records()?this.locations():null;
    const bounds=locations?.extent.length&&!this.full()?locations.extent:this.boundary();
    return reliefProjection(locations?.points??this.items(),bounds,this.selected(),
      this.size().width,this.size().height,this.scale(),this.angle(),this.records(),
      this.records()?Math.sin(this.pitch()):groundScale,this.records()&&!this.full());
  });

  constructor() {
    // Reset only on an area switch, never in response to a renderer loading.
    effect(()=>{
      this.area();
      const globe=this.globeOnly();
      untracked(()=>globe?this.openGlobe():this.reset());
    });
    effect(()=>{
      if(this.globeOnly())return;
      this.selected();
      untracked(()=>{if(this.earth())this.backToExercise();});
    });
    effect(cleanup=>{
      const canvas=this.surface()?.nativeElement;
      if(!canvas)return;
      const measure=()=>this.size.set({width:canvas.clientWidth,height:canvas.clientHeight});
      const observer=new ResizeObserver(measure);
      observer.observe(canvas);
      measure();
      cleanup(()=>observer.disconnect());
    });
    effect(cleanup=>{
      if(!this.records()||this.unavailable())return;
      const canvas=this.surface()?.nativeElement;
      if(!canvas)return;
      let released=false,view:RecordScene|undefined;
      void import('./record-scene').then(({RecordScene})=>{
        if(released)return;
        view=new RecordScene(canvas,()=>this.textures.update(v=>v+1));
        this.renderer.set(view);
      }).catch(()=>{if(!released)this.unavailable.set(true);});
      cleanup(()=>{
        released=true;
        this.contacts.clear();
        this.renderer.set(null);
        view?.dispose();
      });
    });
    effect(cleanup=>{
      const view=this.renderer();
      if(!view||!this.earth())return;
      this.reload();
      this.earthStatus.set('loading');this.earthFrame.set(null);
      let stale=false;
      void view.loadGlobe().then(()=>{if(!stale)this.earthStatus.set('ready');})
        .catch(()=>{if(!stale)this.earthStatus.set('failed');});
      cleanup(()=>{stale=true;});
    });
    effect(cleanup=>{
      const view=this.renderer(),site=this.district();
      if(!view||!site)return;
      this.retryCount();
      this.streetFailed.set(false);this.streetFrame.set(null);this.atlas.set(null);
      let active=true;
      void view.loadAtlas().then(data=>{if(active)this.atlas.set(data);})
        .catch(()=>{if(active)this.streetFailed.set(true);});
      cleanup(()=>{active=false;});
    });
    effect(cleanup=>{
      const view=this.renderer();
      if(!view||!this.records()||this.unavailable())return;
      const site=this.district();
      if(site){
        const {width,height}=this.size(),orbit=this.orbit(),atlas=this.atlas();
        if(!width||!height||!atlas)return;
        const frame=requestAnimationFrame(()=>{
          try{this.streetFrame.set(view.streets(width,height,site,atlas,orbit));}
          catch{this.streetFailed.set(true);}
        });
        cleanup(()=>cancelAnimationFrame(frame));return;
      }
      if(this.earth()){
        const {width,height}=this.size(),centre=this.centre(),zoom=this.earthZoom(),point=this.exercise()?.point;
        if(!width||!height||this.earthStatus()!=='ready')return;
        const frame=requestAnimationFrame(()=>{
          try{this.earthFrame.set(view.globe(width,height,centre,zoom,point));}catch{this.earthStatus.set('failed');}
        });
        cleanup(()=>cancelAnimationFrame(frame));return;
      }
      this.textures();
      const lens=this.lens(),bounds=this.boundary(),selected=this.selected();
      const frame=requestAnimationFrame(()=>{
        try{view.draw(lens,bounds,selected);}catch{this.unavailable.set(true);}
      });
      cleanup(()=>cancelAnimationFrame(frame));
    });
    effect(()=>{
      if(this.records())return;
      const canvas=this.surface()?.nativeElement;
      if(!canvas)return;
      const ctx=canvas.getContext('2d');
      const {width,height,factor,c,s,cx,cy,ox,oy,rows}=this.lens();
      if(!ctx || !width || !height)return;
      const ratio=Math.min(devicePixelRatio||1,2,2048/Math.max(width,height));
      const w=Math.round(width*ratio),h=Math.round(height*ratio);
      if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
      ctx.setTransform(w/width,0,0,h/height,0,0);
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
        const size=data || row.kind==='armour' || row.kind==='flare'?factor:Math.max(1.4,factor);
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
