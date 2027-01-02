import { Component, computed, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { map, of, switchMap } from 'rxjs';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { XtPipe, type ExerciseStatus } from '../api';
import { areaLandscape, recordedSites, type Landscape, type Site } from '../exercise-scene/locations';
import { ExerciseScene } from '../exercise-scene/view';
import { loadArea } from '../geography/area-load';
import { PlayerClock, SceneIndex } from '../geography/playback';
import type { DtGeographyService } from '../geography/service';
import type { Objective, Template } from '../runs/service';
import { taskSiteKeys } from './exercise-source';
import { activityKind } from './activity-kind';

interface Preview {
  exercise:ExerciseStatus; objective:Objective; steps:Template[];
  area:Landscape|null; sites:Site[]; tour:SceneIndex|null;
}

export function previewData(api:DtGeographyService,exercise:ExerciseStatus,objective:Objective,steps:Template[]){
  const base:Preview={exercise,objective,steps,area:null,sites:[],tour:null};
  if(!exercise.views.some(view=>view==='geography'||view==='training_areas'))return of(base);
  return api.areas().pipe(switchMap(areas=>{
    const place=areas.find(a=>areaLandscape(exercise.code,a.code))??areas.find(a=>a.record_count>0);
    if(!place)return of(base);
    return loadArea(api,place.id,null).pipe(map(({snapshot,scene})=>{
      const area=areaLandscape(exercise.code,snapshot.code);
      const sites=area?recordedSites(area,snapshot.records):[];
      return {...base,area:sites.length?area:null,sites,tour:scene?new SceneIndex(scene):null};
    }));
  }));
}

@Component({
  selector:'app-exercise-preview',
  imports:[MatDialogModule,XtPipe,ExerciseScene],
  templateUrl:'./exercise-preview.html',
  styleUrl:'./exercise-preview.css',
  host:{'(document:visibilitychange)':'visibility()'},
})
export class ExercisePreview {
  readonly data=inject<Preview>(MAT_DIALOG_DATA);
  private readonly ref=inject(MatDialogRef<ExercisePreview>);
  private readonly store=inject(SessionStore);
  private readonly stream=inject(DtStreamService);
  private readonly canvas=viewChild<ElementRef<HTMLCanvasElement>>('screen');
  private readonly field=viewChild(ExerciseScene);
  private readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly steps=this.data.steps;
  // Each stop gets equal viewing time. Only saved runs have an execution clock.
  readonly duration=this.data.tour?.scene.duration??this.steps.length*6;
  readonly interval=this.duration/this.steps.length;
  private readonly clock=new PlayerClock('scripted',this.data.objective.id,this.duration,[]);
  readonly at=signal(0);
  readonly playing=signal(false);
  readonly failed=signal(false);
  readonly ready=signal(false);
  readonly step=computed(()=>Math.min(this.steps.length-1,Math.floor(this.at()/this.interval)));
  readonly focus=signal<string|null>(null);
  private readonly taskSites=taskSiteKeys(this.steps,this.data.sites,this.data.exercise.code);
  readonly selected=computed(()=>this.focus()??this.taskSites[this.step()]??null);
  private progress(i:number){
    return Math.min(1,Math.max(0,this.at()/this.interval-i));
  }
  readonly sites=computed(()=>this.data.sites.map(p=>{
    const i=this.taskSites.indexOf(p.key);
    if(i<0)return p;
    const step=this.steps[i]!,progress=this.progress(i);
    return {...p,activity:step.code,progress,
      work:{kind:activityKind(step.code,step.name),staff:step.modes[0]?.staff??0,
        active:i===this.step()&&progress<1,finished:progress===1}};
  }));
  private stations(){
    // Only North Hall has these specific workstation models. Other packages
    // without placed records use the generic task diagram.
    const north=this.data.exercise.code==='EX-NORTH-01';
    return this.steps.map((t,i)=>({
      activity:{binding:north&&t.code==='INSPECT'?'HALL':north&&t.code==='EQUIP'?'EQUIPMENT':null,
        activity_code:t.code,activity_name:t.name,staff:t.modes[0]?.staff??0},
      progress:this.progress(i),finished:this.progress(i)===1,
      state:i===this.step()&&this.progress(i)<1?'In progress':'Waiting',
    }));
  }
  constructor(){
    const owner=this.store.revision;
    effect(()=>{
      const row=this.stream.status.value(),scope=this.store.scope(),x=this.data.exercise;
      if(owner!==this.store.revision || scope?.exercise!==x.id || scope.generation!==x.generation ||
        !scope.permissions.includes('dt.exercise.read') || this.store.session()?.forced ||
        row?.id!==x.id || row.generation!==x.generation || row.status!=='open')this.ref.close();
    });
    effect(()=>{
      const state=this.field()?.state();
      if(state)this.ready.set(state!=='loading');
    });
    effect(cleanup=>{
      if(!this.playing())return;
      let frame=0,last=0;
      const tick=(now:number)=>{
        if(now-last>=40){
          last=now;
          this.at.set(this.clock.tick());
          if(!this.clock.playing){this.playing.set(false);return;}
        }
        frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
      cleanup(()=>cancelAnimationFrame(frame));
    });
    effect(cleanup=>{
      const canvas=this.canvas()?.nativeElement,tour=this.data.tour;
      if(!canvas)return;
      let disposed=false,frame=0,release=()=>{};
      const failure=()=>{
        if(disposed)return;
        this.failed.set(true);this.ready.set(true);this.pause();
      };
      const paint=(draw:(time:number,changed:boolean)=>void)=>{
        let last=-1;
        const render=()=>{
          if(disposed)return;
          const time=this.at();
          try{draw(time,time!==last);}catch{failure();return;}
          last=time;this.ready.set(true);
          frame=requestAnimationFrame(render);
        };
        frame=requestAnimationFrame(render);
      };
      canvas.addEventListener('webglcontextlost',failure);
      if(tour){
        import('../geography/renderer').then(({YardRenderer})=>{
          if(disposed)return;
          const stage=new YardRenderer(canvas,key=>this.focus.set(key),failure);
          release=()=>stage.dispose();
          paint((time,changed)=>{
            if(changed||stage.needsDraw)stage.render(tour.sample(time,'scripted',tour.scene.area,
              {reduced:this.reduced}),this.focus(),time,true);
          });
        }).catch(failure);
      }else{
        import('./stage').then(({ProjectedStage})=>{
          if(disposed)return;
          const stage=new ProjectedStage(canvas,this.stations(),false,failure,this.reduced);
          release=()=>stage.dispose();
          paint((_,changed)=>{if(changed)stage.render(this.stations());});
        }).catch(failure);
      }
      cleanup(()=>{disposed=true;cancelAnimationFrame(frame);canvas.removeEventListener('webglcontextlost',failure);release();});
    });
  }
  play(){
    if(this.at()>=this.duration)this.clock.reset();
    this.focus.set(null);this.at.set(this.clock.position);this.clock.play();this.playing.set(true);
  }
  pause(){this.clock.pause();this.playing.set(false);this.at.set(this.clock.position);}
  visibility(){if(document.hidden)this.pause();}
  choose(index:number){
    this.pause();this.focus.set(null);this.clock.seek(index*this.interval);this.at.set(this.clock.position);
  }
  inspect(key:string){this.pause();this.focus.set(key);}
}
