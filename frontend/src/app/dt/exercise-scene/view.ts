import { LiveTime } from '../../shared/live-time';
import { Component, computed, effect, ElementRef, input, output, signal, untracked, viewChild } from '@angular/core';
import { AreaReliefComponent } from '../geography/relief';
import { ExerciseGlobe } from '../geography/exercise-globe';
import { trainingLocations } from '../geography/exercise-location';
import { landscapes, type Landscape, type Site, type Tag } from './locations';
import type { ExerciseRenderer, Move } from './renderer';
import { activityLabels } from '../run-playback/activity-kind';

const keys:Readonly<Record<string,Move>>={
  ArrowLeft:'left',ArrowRight:'right',KeyF:'focus',Equal:'closer',NumpadAdd:'closer',
  Minus:'farther',NumpadSubtract:'farther',KeyT:'above',Home:'overview',
};

@Component({
  selector:'app-exercise-scene',
  imports:[LiveTime, AreaReliefComponent, ExerciseGlobe],
  host:{'[attr.data-area]':'area()','[attr.data-state]':'state()','[class.projected]':'projected()','[class.walkthrough]':'walkthrough()'},
  templateUrl:'./view.html',styleUrl:'./view.css',
})
export class ExerciseScene {
  readonly area=input.required<Landscape>();
  readonly sites=input.required<Site[]>();
  readonly selected=input<string|null>(null);
  readonly projected=input(false);
  readonly walkthrough=input(false);
  readonly exerciseName=input('');
  readonly location=computed(()=>({name:this.exerciseName()||this.profile().title,point:trainingLocations[this.area()]}));
  readonly globe=signal(false);
  readonly crossing=signal<number|null>(null);
  readonly running=signal(false);
  readonly canCross=computed(()=>!this.projected()&&!this.walkthrough()&&!!this.sites().length&&this.state()==='ready'&&
    (this.area()==='BRIDGE'||this.area()==='FLOOD'));
  readonly picked=output<string>();
  readonly suspended=output<void>();
  readonly state=signal<'loading'|'ready'|'fallback'>('loading');
  readonly tags=signal<Tag[]>([]);
  readonly markers=signal(true);
  readonly profile=computed(()=>landscapes[this.area()]);
  readonly choice=computed(()=>this.sites().find(p=>p.key===this.selected()));
  readonly activityLabels=activityLabels;
  readonly byKey=computed(()=>new Map(this.sites().map(p=>[p.key,p])));
  readonly fallbackItems=computed(()=>this.sites().map(p=>({
    key:p.key,label:p.label,kind:p.index===5?'asset':'site',x:p.x,y:p.y,elevation:p.height,visual:null,
  })));
  readonly bounds=[[0,0],[1000,700]];
  readonly attempt=signal(0);
  readonly surface=computed(()=>this.area()+'-'+this.attempt());
  readonly controls:{name:Move;label:string;shortcut?:string}[]=[
    {name:'overview',label:'Fit area',shortcut:'Home'},{name:'above',label:'Overhead',shortcut:'T'},
    {name:'focus',label:'Focus',shortcut:'F'},{name:'left',label:'Rotate left',shortcut:'←'},
    {name:'right',label:'Rotate right',shortcut:'→'},{name:'closer',label:'Zoom in',shortcut:'+'},
    {name:'farther',label:'Zoom out',shortcut:'−'},
  ];
  private readonly canvas=viewChild<ElementRef<HTMLCanvasElement>>('screen');
  private painter?:ExerciseRenderer;
  constructor(){
    effect(()=>{
      this.area();
      if(!this.canCross())this.stopCrossing();
    });
    effect(clear=>{
      if(!this.running()||!this.canCross())return;
      let previous=performance.now(),frame=0;
      const tick=(now:number)=>{
        // A click can pause or end the preview just before Angular cleans
        // up this effect. A queued frame must never restart a stopped trip.
        const current=this.crossing();
        if(!this.running()||current===null||!this.canCross())return;
        if(document.hidden){this.running.set(false);return;}
        if(now-previous>=32){
          const seconds=Math.min(24,current+Math.min(now-previous,250)/1000);
          previous=now;
          this.crossing.set(seconds);
          this.painter?.previewCrossing(seconds);
          if(seconds>=24){this.running.set(false);return;}
        }
        frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
      clear(()=>cancelAnimationFrame(frame));
    });
    effect(clear=>{
      const canvas=this.canvas()?.nativeElement,area=this.area(),low=this.attempt()>0;
      if(!canvas)return;
      let retired=false;
      this.tags.set([]);this.state.set('loading');
      const failure=()=>{
        if(retired||this.state()==='fallback')return;
        this.painter?.dispose();this.painter=undefined;
        this.tags.set([]);this.state.set('fallback');
        if(this.projected())this.suspended.emit();
      };
      import('./renderer').then(({ExerciseRenderer})=>{
        if(retired)return;
        this.painter=new ExerciseRenderer(canvas,area,low,tags=>{
          if(!retired){this.tags.set(tags);this.state.set('ready');}
        },key=>this.picked.emit(key),failure);
        this.painter.showMarkers(this.markers());
        this.paint();
      }).catch(failure);
      clear(()=>{retired=true;this.painter?.dispose();this.painter=undefined;});
    });
    // Follow the same authorised selection in the preview, even as the
    // current task advances. Retire the globe if the environment changes.
    effect(()=>{this.area();this.globe.set(false);});
    effect(()=>{if(this.state()==='fallback')this.globe.set(false);});
    effect(()=>{this.sites();this.selected();this.globe();untracked(()=>this.paint());});
  }
  private paint(){
    try{this.painter?.update(this.sites(),this.selected(),this.globe());}
    catch{
      this.painter?.dispose();this.painter=undefined;this.tags.set([]);this.state.set('fallback');
      if(this.projected())this.suspended.emit();
    }
  }
  move(cmd:Move){this.painter?.move(cmd);}
  openGlobe(){
    this.running.set(false);
    if(this.projected())this.suspended.emit();
    this.globe.set(true);
  }
  toggleCrossing(){
    if(this.crossing()===null){this.move('overview');this.seekCrossing(0);}
    if(this.crossing()===24)this.seekCrossing(0);
    this.running.update(playing=>!playing);
  }
  seekCrossing(seconds:number){
    this.running.set(false);this.crossing.set(seconds);this.painter?.previewCrossing(seconds);
  }
  stopCrossing(){
    this.running.set(false);this.crossing.set(null);this.painter?.previewCrossing(null);
  }
  toggleMarkers(){
    this.markers.update(value=>!value);
    this.painter?.showMarkers(this.markers());
  }
  retry(){this.attempt.update(count=>count+1);}
  shortcut(event:KeyboardEvent){
    const action=keys[event.code];
    if(!action||event.metaKey||event.ctrlKey||event.altKey)return;
    this.move(action);event.preventDefault();
  }
}
