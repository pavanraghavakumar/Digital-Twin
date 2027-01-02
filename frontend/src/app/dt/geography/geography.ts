import { LiveTime } from '../../shared/live-time';
import { Component, DestroyRef, ElementRef, afterNextRender, afterRenderEffect, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription, forkJoin } from 'rxjs';
import { loadArea } from './area-load';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { DtExerciseService, LabelPipe, XtPipe, type Exercise, type ExerciseStatus } from '../api';
import { EvidencePanelComponent } from '../fusion/evidence';
import type { PictureRecord } from '../picture/service';
import { DtGeographyService, restricted, type Area, type AreaSnapshot } from './service';
import { daylights,conditions,transportReturn,type Daylight,type Weather } from './environment';
import { PlayerClock, SceneIndex, speeds, receiptEvents, withdrawnAt, type Fix, type Mode, type Preset, type Visual } from './playback';
import { reductions, type Metrics } from './quality';
import type { CameraAction, YardRenderer } from './renderer';
import { initialSelection } from './selection';
import { cameraShortcut } from './viewport';
import { AreaReliefComponent } from './relief';
import { ExerciseGlobe } from './exercise-globe';
import { legacyLocation } from './exercise-location';
import { areaLandscape, recordedSites } from '../exercise-scene/locations';
import { ExerciseScene } from '../exercise-scene/view';
import { IconComponent } from '../../shared/icon';
import { DtReviewService } from '../review/service';
import { SyntheticLayersComponent } from '../picture/synthetic-layers';
import { ExerciseSimulationEntry } from '../run-playback/exercise-entry';

interface Row {key:string;label:string;record:PictureRecord|null;visual:Visual|null;kind:string;status:string}
const disabledGraphics='Hardware acceleration is unavailable. Showing simplified 3D models with software rendering.';
const menu:{command:CameraAction;label:string}[]=[
  {command:'fit',label:'Fit area'},{command:'focus',label:'Focus'},{command:'closer',label:'Zoom in'},
  {command:'farther',label:'Zoom out'},{command:'left',label:'Orbit left'},{command:'right',label:'Orbit right'},
  {command:'north',label:'Pan north'},{command:'south',label:'Pan south'},{command:'west',label:'Pan west'},
  {command:'east',label:'Pan east'},{command:'above',label:'Overhead'}
];

@Component({
  selector:'app-geography',templateUrl:'./geography.html',styleUrl:'./geography.css',
  imports:[LiveTime, RouterLink,IconComponent,LabelPipe,XtPipe,DecimalPipe,EvidencePanelComponent,ExerciseSimulationEntry,SyntheticLayersComponent,AreaReliefComponent,ExerciseScene,ExerciseGlobe],
})
export class Geography {
  readonly session=inject(SessionStore);
  readonly stream=inject(DtStreamService);
  private readonly service=inject(DtGeographyService);
  private readonly exercise=inject(DtExerciseService);
  private readonly route=inject(ActivatedRoute);
  private readonly router=inject(Router);
  private readonly destroy=inject(DestroyRef);
  readonly surfaces=signal([0]);
  readonly canvas=viewChild.required<ElementRef<HTMLCanvasElement>>('viewport');
  readonly opener=viewChild<ElementRef<HTMLButtonElement>>('opener');
  private readonly evidenceRegion=viewChild<ElementRef<HTMLElement>>('evidenceRegion');
  private evidenceTrigger?:HTMLButtonElement;
  readonly title=viewChild<ElementRef<HTMLElement>>('detailTitle');
  readonly motion=signal(matchMedia('(prefers-reduced-motion: reduce)').matches);
  readonly exercises=signal<Exercise[]>([]);
  readonly portals=computed(()=>this.exercises().filter(x=>x.status==='open' &&
    (x.views.includes('geography') || x.views.includes('training_areas'))));
  readonly areas=signal<Area[]>([]);
  readonly snapshot=signal<AreaSnapshot|null>(null);
  readonly selectedArea=signal('');
  readonly emptyArea=computed(()=>{
    if(this.rows().length)return null;
    const area=this.areas().find(a=>a.id===this.selectedArea());
    const next=this.areas().find(a=>a.id!==area?.id&&a.record_count>0);
    return area?{name:area.name,next}:null;
  });
  readonly selection=signal<string|null>(null);
  readonly mode=signal<Mode>('live');
  readonly query=signal('');
  readonly hidden=signal<string[]>([]);
  readonly time=signal(0);
  readonly rate=signal(1);
  readonly playing=signal(false);
  readonly loading=signal(true);
  readonly error=signal('');
  readonly graphicsError=signal('');
  readonly graphics=signal(false);
  readonly metrics=signal<Metrics|null>(null);
  readonly preset=signal<Preset>('Medium');
  readonly profiled=signal(false);
  readonly follow=signal(false);
  readonly summary=signal<ExerciseStatus|null>(null);
  readonly evidence=signal(false);
  readonly changes=signal<string[]>([]);
  readonly index=signal<SceneIndex|null>(null);
  readonly frame=signal<Visual[]>([]);
  readonly rates=speeds;
  readonly cameras=menu;
  readonly reductions=reductions;
  readonly daylights=daylights;
  readonly conditions=conditions;
  readonly daylight=signal<Daylight>('Daylight');
  readonly weather=signal<Weather>('Clear');
  readonly cutaway=signal(true);
  readonly extended=signal(false);
  private original:SceneIndex|null=null;
  readonly submarine=computed(()=>this.frame().find(v=>v.actor.actor_key==='SUB'));
  private readonly reviews=inject(DtReviewService);
  private readonly verifiedReceipt=signal<string|null>(null);
  readonly serviceBoard=computed(()=>{
    const r=this.snapshot()?.records.find(r=>r.exercise_ref==='BERTH-01');
    const note=r?.fields.find(f=>f.field_code==='status_note'&&!!f.report_id&&!f.has_conflict);
    return {record:r,receipt:note?.report_id&&note.report_id===this.verifiedReceipt()&&note.received_xt&&Date.parse(note.received_xt)<=this.instant()&&this.mode()!=='scripted'?note:null};
  });
  readonly presets:Preset[]=['Low','Medium','High'];
  readonly modes:{mode:Mode,label:string}[]=[{mode:'live',label:'Live · Recorded'},{mode:'track',label:'Track replay · Recorded'},{mode:'scripted',label:'Yard tour · Scripted'}];
  readonly offline=computed(()=>['retrying','resync'].includes(this.stream.connection()));
  readonly scene=computed(()=>this.index()?.scene??null);
  readonly globe=signal(false);
  readonly globeExercise=computed(()=>{
    const status=this.stream.status.value(),area=this.snapshot();
    return status && area && area.generation===this.session.scope()?.generation &&
      status.generation===area.generation?legacyLocation(status.code,status.name):null;
  });
  readonly landscape=computed(()=>{
    const area=this.snapshot();
    if(!area || area.generation!==this.session.scope()?.generation || area.scene_id)return null;
    return areaLandscape(this.stream.status.value()?.code,area.code);
  });
  readonly fieldSites=computed(()=>{
    const area=this.landscape();
    return area?recordedSites(area,this.filtered().flatMap(row=>row.record?[row.record]:[])):[];
  });
  readonly tourLabel=computed(()=>{
    const scene=this.scene();
    // Keep the control and spoken instructions consistent with the area heading
    // even when a package gives the underlying scene a longer training title.
    return !scene||scene.domain==='land'?'Yard tour · Scripted':(this.snapshot()?.name||scene.name)+' tour · Scripted';
  });
  readonly guideHint=computed(()=>{
    if(this.landscape())return this.offline()||this.error()?'Updates interrupted. Showing the last confirmed positions.':
      'Choose a number to inspect its latest report. Use Play in 3D on a saved projection to replay a plan.';
    if(!this.scene()){
      if(this.stream.status.value()?.code==='EX-LANTERN-01')return 'Open Lantern Basin above the map to compare the two stories.';
      return this.error()?'Use Linked items while the scene is unavailable. Retry area to check again.':
        'This map shows exercise reports. Select a position or a linked item to inspect its evidence. Practice games run separately in 3D Combat.';
    }
    if(this.mode()==='live'){
      const feed=this.stream.status.value()?.feed;
      const state=this.offline()||this.error()?'Live updates interrupted.':
        feed?.state==='blocked'||feed?.not_responding||feed?.error?'Live feed stalled.':
        feed?.state==='paused'?'Live feed paused.':'Live follows exercise reports.';
      return state+' For animation, choose '+this.tourLabel()+' and press Play below the scene.';
    }
    if(this.end()===0)return 'No replay time yet. Return to Live for new reports or choose '+this.tourLabel()+' and press Play.';
    if(this.motion()&&this.playing())return 'Reduced motion is on. The scene changes in steps. Pause or use Next event to inspect a cue.';
    if(this.playing())return 'Pause to inspect a moment. Close playback returns to Live.';
    if(this.time()>=this.end())return 'Playback finished. Reset playback to start again or close it to return to Live.';
    return 'Paused. Press Play below the scene or use Next event to step through it.';
  });
  readonly end=computed(()=>{
    const scene=this.scene();
    return !scene?0:this.mode()==='scripted'?scene.duration:Math.max(0,Math.min(scene.duration,
      (Date.parse(this.snapshot()?.exercise_xt??'')-Date.parse(scene.start_xt))/(scene.scale*1000)));
  });
  readonly instant=computed(()=>{
    const scene=this.scene();
    return scene&&this.mode()!=='live'?Date.parse(scene.start_xt)+this.time()*scene.scale*1000:Date.parse(this.snapshot()?.exercise_xt??'');
  });
  readonly rows=computed<Row[]>(()=>{
    const records=new Map((this.snapshot()?.records??[]).map(r=>[r.exercise_ref,r]));
    const result:Row[]=[];
    for(const v of this.frame()){
      const key=v.actor.actor_key;
      const record=records.get(key)??null;
      records.delete(key);
      const status=v.actor.basis==='decorative'?'Decorative':this.mode()==='scripted'?'Scripted':
        this.mode()==='track'?(v.field?.pose?v.field.fix?.motion_state??'Unknown':'Unknown'):record?.availability??'Unknown';
      result.push({key,label:v.actor.role,record,visual:v,kind:v.model.category,status});
    }
    for(const record of records.values())result.push({key:record.exercise_ref,label:record.name,
      record,visual:null,kind:record.kind,status:this.mode()==='live'?record.availability??'Unknown':'Unknown'});
    return result;
  });
  readonly filtered=computed(()=>{
    const needle=this.query().trim().toLowerCase();
    return this.rows().filter(row=>!this.hidden().includes(row.kind)&&
      [row.key,row.label,row.visual?.actor.team??'',row.kind].join(' ').toLowerCase().includes(needle));
  });
  readonly selected=computed(()=>this.rows().find(r=>r.key===this.selection())??null);
  readonly canFocus=computed(()=>{
    const row=this.selected();
    return !!row?.visual?.pose && !this.hidden().includes(row.kind);
  });
  readonly history=computed(()=>{
    const row=this.selected();
    return row?.visual ? (this.index()?.tracks.get(row.key)??[]).filter(f=>Date.parse(f.received_xt)<=this.instant())
      .sort((a,b)=>Date.parse(b.received_xt)-Date.parse(a.received_xt)):[];
  });
  readonly currentEvents=computed(()=>{
    const scene=this.scene();
    if(!scene||this.mode()!=='scripted')return [];
    return scene.actors.flatMap(a=>a.states.filter(s=>s.at<=this.time()&&a.states.length>1).map(s=>
      ({at:s.at,key:a.actor_key,caption:s.caption,source:s.source_ref}))).sort((a,b)=>b.at-a.at);
  });
  private player?:PlayerClock;
  private viewport?:YardRenderer;
  private request?:Subscription;
  private overview?:Subscription;
  private briefing?:Subscription;
  private generation='';
  private lastUpdate=0;
  private epoch=0;
  private animation=0;
  private redraw=true;
  private renderedCutaway=false;
  private drawTime=0;
  private statsTime=0;
  private requested=false;
  private sampledAt=0;
  private lastInstant='';
  private advanceMs=0;
  private viewReady=false;
  private current=new Map<string,Fix|null>();
  private fresh=new Map<string,boolean>();
  private work=new Map<string,string>();
  constructor(){
    // Move focus on opening only. Live refreshes and pagination must leave the reader in place.
    afterRenderEffect(()=>{
      const region=this.evidenceRegion()?.nativeElement;
      if(!region)return;
      region.focus({preventScroll:true});
      region.scrollIntoView({block:'start',behavior:'instant'});
    });
    effect(clear=>{
      const snapshot=this.snapshot();
      this.verifiedReceipt.set(null);
      if(!snapshot||snapshot.scene_id!=='blue-quay')return;
      const berth=snapshot.records.find(r=>r.exercise_ref==='BERTH-01');
      const note=berth?.fields.find(f=>f.field_code==='status_note'&&!f.has_conflict);
      if(!berth||!note?.report_id||!note.received_xt||!note.value?.startsWith('SERVICE complete · '))return;
      // A matching status string alone cannot certify service. Require a committed,
      // decision-bound outcome with the same report, subject and receipt time.
      const request=this.reviews.timeline({kind:'outcome',to:snapshot.exercise_xt}).subscribe({
        next:events=>{
          if(this.snapshot()===snapshot&&events.some(item=>item.kind==='outcome'&&item.label==='SERVICE'
            &&item.report_id===note.report_id&&item.entity_id===berth.id&&item.receipt_xt===note.received_xt
            &&item.completed_xt&&Date.parse(item.completed_xt)<=Date.parse(item.receipt_xt)))this.verifiedReceipt.set(note.report_id);
        },error:()=>this.verifiedReceipt.set(null)
      });
      clear(()=>request.unsubscribe());
    });
    this.session.accessLost.pipe(takeUntilDestroyed()).subscribe(()=>this.clear());
    effect(()=>{
      const scope=this.session.scope();
      const stamp=this.stream.changed();
      const status=this.stream.status.value();
      untracked(()=>{
        if(!scope||!scope.permissions.includes('dt.exercise.read')){this.clear();return;}
        if(!status||status.generation!==scope.generation||status.status!=='open'){
          if(this.generation&&(this.generation!==scope.generation||status&&status.status!=='open'))this.clear();
          return;
        }
        if(scope.generation!==this.generation){
          this.bookmark();
          this.clear();
          this.generation=scope.generation;
          this.loadOverview();
        }else if(stamp!==this.lastUpdate&&this.mode()==='live'&&this.selectedArea())this.reload(true);
        // The stream signal and its status response belong to the same refresh.
        this.lastUpdate=stamp;
      });
    });
    effect(()=>{
      const lost=this.offline();
      untracked(()=>{if(lost&&this.mode()==='live')this.syncFrame();});
    });
    afterNextRender(()=>{
      this.viewReady=true;
      if(this.index())void this.openCanvas();
      this.animation=requestAnimationFrame(this.loop);
    });
    this.destroy.onDestroy(()=>{this.bookmark();this.clear();cancelAnimationFrame(this.animation);});
  }
  saveView(){this.bookmark();}
  closePlayer(){this.switchMode('live');this.title()?.nativeElement.focus();}
  private bookmark(){
    if(this.generation!==this.session.scope()?.generation||!this.selectedArea())return;
    this.service.remember({area:this.selectedArea(),selected:this.selection(),query:this.query(),mode:this.mode(),
      cursor:this.time(),preset:this.preset(),layers:this.hidden()});
  }
  private clear(){
    this.epoch++;this.lastInstant='';this.requested=false;this.generation='';this.request?.unsubscribe();this.overview?.unsubscribe();this.briefing?.unsubscribe();
    this.cleanup();this.snapshot.set(null);this.areas.set([]);this.exercises.set([]);this.selectedArea.set('');
    this.error.set('');this.graphicsError.set('');this.query.set('');this.hidden.set([]);this.selection.set(null);
    this.mode.set('live');this.time.set(0);this.evidence.set(false);this.changes.set([]);
  }
  private cleanup(){
    this.globe.set(false);
    this.clearExtension();
    this.briefing?.unsubscribe();this.player=undefined;this.playing.set(false);this.index.set(null);this.frame.set([]);
    this.current.clear();this.fresh.clear();this.work.clear();this.summary.set(null);this.follow.set(false);
    this.disposeCanvas();
  }
  private disposeCanvas(){
    this.viewport?.dispose();this.viewport=undefined;this.graphics.set(false);this.metrics.set(null);this.profiled.set(false);
  }
  private failure(err:unknown){
    if(restricted(err)){
      this.service.forget();this.clear();this.loading.set(false);
      this.error.set('Access or generation changed. Return to exercises to verify your current assignment.');
      return;
    }
    this.loading.set(false);
    this.error.set(this.snapshot()?'Refresh interrupted. Displaying the last confirmed snapshot.':'Unable to load this permitted area. Retry the request.');
    this.syncFrame();
  }
  private loadOverview(){
    this.loading.set(true);
    this.overview?.unsubscribe();
    this.overview=forkJoin({exercises:this.exercise.list(),areas:this.service.areas()}).subscribe({
      next:({exercises,areas})=>{
        this.exercises.set(exercises.items);this.areas.set(areas);
        const bookmark=this.service.recall(),params=this.route.snapshot.queryParamMap;
        // Keep explicit links, including an intentional visit to an empty area.
        // Do not reopen an empty placeholder or carry filters into another area.
        const requested=areas.find(a=>a.id===params.get('area_id'));
        const saved=areas.find(a=>a.id===bookmark?.area&&a.record_count>0);
        const area=requested??saved??areas.find(a=>a.record_count>0)??areas[0];
        const state=bookmark?.area===area?.id?bookmark:null;
        this.selection.set(params.get('selected')??state?.selected??null);
        this.query.set(state?.query??'');this.hidden.set(state?.layers??[]);
        this.mode.set(state?.mode??'live');this.time.set(state?.cursor??0);
        this.preset.set(bookmark?.preset==='Low'?'Low':'Medium');
        this.selectedArea.set(area?.id??'');
        if(!this.selectedArea()){this.loading.set(false);return;}
        this.reload();
      },error:err=>this.failure(err)
    });
  }
  recoverRecords(){
    const next=this.emptyArea()?.next;
    if(next)this.changeArea(next.id);
    else {this.query.set('');this.hidden.set([]);this.redraw=true;}
  }
  changeArea(id:string){
    if(!this.areas().some(a=>a.id===id))return;
    this.epoch++;this.request?.unsubscribe();this.cleanup();this.snapshot.set(null);this.selection.set(null);
    this.selectedArea.set(id);this.query.set('');this.hidden.set([]);this.mode.set('live');this.evidence.set(false);
    this.time.set(0);
    void this.router.navigate([],{relativeTo:this.route,queryParams:{selected:null,area_id:id},
      queryParamsHandling:'merge',replaceUrl:true});
    this.reload();
  }
  private reload(background=false){
    if(!this.generation||this.session.scope()?.generation!==this.generation)return;
    if(background&&this.request&&!this.request.closed){this.requested=true;return;}
    const epoch=++this.epoch,area=this.selectedArea();
    this.request?.unsubscribe();this.requested=false;
    if(!background)this.loading.set(true);
    this.error.set('');
    const saved=background?this.scene():null;
    this.request=loadArea(this.service,area,saved).subscribe({
      next:payload=>{
        if(epoch!==this.epoch)return;
        this.snapshot.set(payload.snapshot);
        this.loading.set(false);if(!background)this.graphicsError.set('');
        if(payload.scene){
          try{
            // A graphics retry fetches the unextended package. Rebuild the
            // optional track only from the newly authorised version, before
            // constructing the clock so it cannot clamp a late return to 90 s.
            const before=this.scene(), scene=payload.scene;
            const same=before?.generation===scene.generation && before.id===scene.id &&
              before.area===scene.area && before.version===scene.version;
            const extend=same && this.mode()==='scripted' && this.extended() && !!scene.return_track?.length;
            const base=new SceneIndex(scene,payload.fixes);
            this.original=extend?base:null;
            this.extended.set(extend);
            this.index.set(extend?new SceneIndex(transportReturn(scene),payload.fixes):base);
            this.capturePositions();
            if(!background||!this.player)this.newPlayer(this.time(),same?this.rate():1);
            this.syncFrame();
            if(!this.viewport&&!this.graphicsError())void this.openCanvas();
          }catch{this.markersOnly(true);}
        } else this.markersOnly(payload.unavailable);
        this.selection.set(initialSelection(this.stream.status.value()?.code??'',this.rows(),this.selection()));
        this.redraw=true;
        if(this.requested)queueMicrotask(()=>{if(this.epoch===epoch)this.reload(true);});
      },
      error:err=>this.failure(err)
    });
  }
  private markersOnly(unavailable:boolean){
    this.cleanup();
    this.mode.set('live');this.time.set(0);this.hidden.set([]);
    this.graphicsError.set('');
    if(unavailable)this.error.set('The detailed scene or its track is unavailable. Showing the verified area records.');
  }
  private capturePositions(){
    const instant=this.snapshot()!.exercise_xt;
    if(this.lastInstant!==instant){
      this.lastInstant=instant;this.sampledAt=performance.now();this.advanceMs=0;
    }
    this.current=new Map();this.fresh=new Map();this.work.clear();
    for(const r of this.snapshot()?.records??[]){
      const p=r.position;
      const fix=p&&p.report_id?{...p,report_id:p.report_id,source:p.source??'Unknown',
        exercise_ref:r.exercise_ref,entity_id:r.id,area_id:r.area_id}:null;
      this.current.set(r.exercise_ref,fix&&fix.observed_xt&&fix.received_xt?{
        ...fix,observed_xt:fix.observed_xt,received_xt:fix.received_xt,
        orientation:fix.orientation['yaw']===undefined?null:{yaw:fix.orientation['yaw']}
      }:null);
      this.fresh.set(r.exercise_ref,r.freshness==='current');
      const work=r.fields.find(f=>f.field_code==='status_note');
      if(work?.value&&work.freshness==='current'&&work.observed_xt===fix?.observed_xt&&!work.has_conflict)
        this.work.set(r.exercise_ref,work.value);
    }
  }
  private async openCanvas(){
    if(!this.viewReady||!this.index()||this.viewport)return;
    const epoch=this.epoch;
    try{
      const {YardRenderer}=await import('./renderer');
      if(epoch!==this.epoch||!this.index()||this.viewport||this.destroy.destroyed)return;
      this.viewport=new YardRenderer(this.canvas().nativeElement,(key,display)=>{
        this.select(key);if(display)this.brief();
      },()=>this.loss());
      this.viewport.preset(this.preset());
      this.graphics.set(true);this.redraw=true;
    }catch{if(epoch===this.epoch)this.loss();}
  }
  private loss(){
    this.globe.set(false);
    this.pause();this.disposeCanvas();
    this.changes.update(log=>['Graphics lost · Paused at last confirmed cursor',...log].slice(0,20));
    this.surfaces.update(([key])=>[(key??0)+1]);
    this.graphicsError.set(disabledGraphics);
  }
  retry(low=false){
    if(low)this.preset.set('Low');
    this.disposeCanvas();this.pause();this.graphicsError.set('');
    if(!this.selectedArea()||!this.generation){
      if(this.session.scope()){this.generation=this.session.scope()!.generation;this.loadOverview();}
    }else this.reload();
  }
  private newPlayer(at=0,rate=1){
    const s=this.scene();if(!s)return;
    const cuts=this.mode()==='track'?
      receiptEvents([...(this.index()?.tracks.values()??[])].flat(),s.start_xt,s.scale):this.index()!.events;
    this.player=new PlayerClock(this.mode()==='scripted'?'scripted':'track',this.generation+'/'+s.version,this.end(),cuts);
    this.player.seek(at);this.player.speed(rate);
    this.time.set(this.player.position);this.rate.set(rate);this.playing.set(false);
  }
  private liveRunning(){
    const feed=this.stream.status.value()?.feed;
    return this.mode()==='live'&&feed?.state==='running'&&!feed.error&&!this.offline()&&!this.error();
  }
  private syncFrame(){
    const index=this.index();if(!index)return;
    if(this.mode()==='live')this.time.set(this.end());
    const live=this.mode()==='live';
    const moving=live&&this.liveRunning();
    const speed=this.stream.status.value()?.feed.speed??1;
    this.advanceMs=moving&&!this.motion()?Math.max(0,Math.min(3000,performance.now()-this.sampledAt))*30*speed:0;
    this.frame.set(index.sample(this.time(),this.mode(),this.selectedArea(),{
      reduced:this.motion(),paused:live&&!moving,advanceMs:this.advanceMs,
      confirmedMs:live?Date.parse(this.lastInstant):undefined,
      offline:this.mode()==='live'&&(this.offline()||!!this.error()),
      work:live?this.work:undefined,current:live?this.current:undefined,fresh:this.mode()==='live'?this.fresh:undefined
    }));
    this.redraw=true;
  }
  private loop=(now:number)=>{
    if(this.destroy.destroyed)return;
    if(this.player?.playing&&now-this.drawTime>=30){
      this.drawTime=now;this.time.set(this.player.tick());this.playing.set(this.player.playing);this.syncFrame();
    }
    if(this.index()&&this.liveRunning()&&!this.motion()&&now-this.drawTime>=32
       &&this.advanceMs<90000*(this.stream.status.value()?.feed.speed??1)){
      this.drawTime=now;this.syncFrame();
    }
    if(this.viewport&&(this.redraw||this.viewport.needsDraw||this.renderedCutaway!==this.cutaway())){
      try{
        this.renderedCutaway=this.cutaway();
        const m=this.viewport.render(this.frame().filter(v=>!this.hidden().includes(v.model.category)),this.selection(),this.time()+this.advanceMs/30000,true,
          {daylight:this.daylight(),weather:this.weather(),reduced:this.motion()},this.renderedCutaway);
        if(m&&(now-this.statsTime>500||(!this.playing()&&!this.liveRunning()))){
          this.metrics.set(m);this.profiled.set(this.viewport.quality.profiled);this.statsTime=now;
          this.changes.set([...this.viewport.quality.transitions]);
        }
        if(this.viewport.following!==this.follow())this.follow.set(this.viewport.following);
        this.redraw=false;
      }catch{this.loss();}
    }
    this.animation=requestAnimationFrame(this.loop);
  };
  environment(daylight:Daylight,weather:Weather){
    if(!daylights.includes(daylight)||!conditions.includes(weather))return;
    this.daylight.set(daylight);this.weather.set(weather);this.redraw=true;
  }
  // A closed base-select opens on an arrow instead of stepping the scene.
  // Keep single-key previews here. An open picker owns navigation and Escape.
  stepEnvironment(event:KeyboardEvent,field:'daylight'|'weather'){
    const select=event.target;
    if(!(select instanceof HTMLSelectElement)||event.defaultPrevented||event.isComposing||
       event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||
       getComputedStyle(select).appearance!=='base-select'||select.matches(':open'))return;
    let index=select.selectedIndex;
    switch(event.key){
      case 'Home':index=0;break;
      case 'End':index=select.options.length-1;break;
      case 'ArrowUp':index--;break;
      case 'ArrowDown':index++;break;
      default:return;
    }
    event.preventDefault();
    if(index<0||index>=select.options.length||index===select.selectedIndex)return;
    if(field==='daylight')this.environment(daylights[index]!,this.weather());
    else this.environment(this.daylight(),conditions[index]!);
  }
  returnTrack(){
    const idx=this.index();
    if(!idx||this.mode()!=='scripted'||!idx.scene.return_track)return;
    this.pause();
    if(this.extended()&&this.original){this.index.set(this.original);this.original=null;}
    else{this.original=idx;this.index.set(new SceneIndex(transportReturn(idx.scene)));}
    this.extended.update(v=>!v);this.newPlayer(this.time());this.syncFrame();
  }
  private clearExtension(){
    if(this.original)this.index.set(this.original);
    this.original=null;this.extended.set(false);
  }
  switchMode(mode:Mode){
    this.clearExtension();
    // Pin the complete snapshot when leaving Live. A late background refresh must
    // not replace the time range and receipts underneath an already open player.
    if(mode!=='live'&&this.request&&!this.request.closed) {
      this.epoch++;this.request.unsubscribe();this.requested=false;this.loading.set(false);
      if(!this.viewport&&!this.graphicsError())void this.openCanvas();
    }
    this.briefing?.unsubscribe();
    this.pause();this.mode.set(mode);this.summary.set(null);this.evidence.set(false);this.newPlayer();this.syncFrame();
    if(mode==='live')this.reload();
  }
  toggle(){
    if(!this.player||this.mode()==='live')return;
    if(this.player.playing){this.pause();return;}
    this.player.play();this.playing.set(this.player.playing);
  }
  pause(){if(this.player){this.player.pause();this.time.set(this.player.position);this.playing.set(false);this.syncFrame();}}
  step(by:1|-1){this.player?.step(by);this.seek(this.player?.position??0);}
  seek(value:number){
    if(!this.player)return;this.player.seek(value);this.time.set(this.player.position);this.playing.set(this.player.playing);
    this.syncFrame();
  }
  speed(value:number){this.player?.speed(value);this.rate.set(value);this.seek(this.player?.position??0);}
  reset(){this.player?.reset();this.rate.set(1);this.seek(0);this.camera('fit');}
  reduced(){this.motion.update(m=>!m);this.syncFrame();}
  select(key:string){
    if(!this.rows().some(row=>row.key===key))return;
    this.selection.set(key);this.evidence.set(false);this.summary.set(null);this.redraw=true;
    const id=this.selected()?.record?.id??key;
    if(id)void this.router.navigate([], {relativeTo:this.route,queryParams:{selected:id,area_id:this.selectedArea()},
      queryParamsHandling:'merge',replaceUrl:true});
    this.bookmark();
  }
  camera(cmd:CameraAction){
    if(cmd==='focus'&&!this.canFocus())return;
    this.viewport?.command(cmd);this.follow.set(this.viewport?.following??false);
  }
  inspectSelection(){this.title()?.nativeElement.focus();}
  trackActor(){
    if(this.viewport&&(this.canFocus()||this.follow())){this.viewport.following=!this.viewport.following;this.follow.set(this.viewport.following);this.redraw=true;}
  }
  keys(e:KeyboardEvent){
    const action=cameraShortcut(e);
    if(action){e.preventDefault();this.camera(action);}
  }
  layer(name:string){
    this.hidden.update(set=>set.includes(name)?set.filter(s=>s!==name):[...set,name]);this.redraw=true;
  }
  quality(level:Preset){
    if(this.viewport?.preset(level)){this.preset.set(level);this.redraw=true;}
  }
  showEvidence(trigger?:HTMLButtonElement){
    if(!this.evidence()){
      this.evidenceTrigger=trigger;
      this.evidence.set(true);
      return;
    }
    this.evidence.set(false);
    const origin=this.evidenceTrigger?.isConnected ? this.evidenceTrigger : this.opener()?.nativeElement;
    this.evidenceTrigger=undefined;
    origin?.focus({preventScroll:true});
    origin?.scrollIntoView({block:'center',behavior:'instant'});
  }
  brief(){
    const epoch=this.epoch,actor=this.selection();
    this.briefing?.unsubscribe();
    this.briefing=this.exercise.status().subscribe({next:x=>{
      if(this.epoch===epoch&&this.selection()===actor&&x.generation===this.generation){this.summary.set(x);this.camera('interior');}
    },error:err=>{this.summary.set(null);this.failure(err);}});
  }
  closeBrief(){this.summary.set(null);this.camera('focus');this.opener()?.nativeElement.focus();}
  withdrawn(fix:Fix){return withdrawnAt(fix,this.instant());}
  coordinate(row:Row,axis:0|1){
    const pos=row.visual?.pose,point=row.record?.position;
    if(row.visual)return pos?.[axis]??null;
    if(this.mode()!=='live')return null;
    return (axis===0?point?.x_m:point?.y_m)??null;
  }
  readonly placed=computed(()=>this.filtered().flatMap(row=>{
    const x=this.coordinate(row,0),y=this.coordinate(row,1);
    if(x===null||y===null||!Number.isFinite(x)||!Number.isFinite(y)||row.visual?.visible===false)return [];
    return [{key:row.key,label:row.label,kind:row.kind,visual:row.visual,x,y}];
  }));
}
