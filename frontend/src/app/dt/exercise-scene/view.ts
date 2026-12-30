import { Component, computed, effect, ElementRef, input, output, signal, untracked, viewChild } from '@angular/core';
import { AreaReliefComponent } from '../geography/relief';
import { landscapes, type Landscape, type Site, type Tag } from './locations';
import type { ExerciseRenderer, Move } from './renderer';

const keys:Readonly<Record<string,Move>>={
  ArrowLeft:'left',ArrowRight:'right',KeyF:'focus',Equal:'closer',NumpadAdd:'closer',
  Minus:'farther',NumpadSubtract:'farther',KeyT:'above',Home:'overview',
};

@Component({
  selector:'app-exercise-scene',
  imports:[AreaReliefComponent],
  host:{'[attr.data-area]':'area()','[attr.data-state]':'state()','[class.projected]':'projected()'},
  templateUrl:'./view.html',styleUrl:'./view.css',
})
export class ExerciseScene {
  readonly area=input.required<Landscape>();
  readonly sites=input.required<Site[]>();
  readonly selected=input<string|null>(null);
  readonly projected=input(false);
  readonly globe=signal(false);
  readonly picked=output<string>();
  readonly suspended=output<void>();
  readonly state=signal<'loading'|'ready'|'fallback'>('loading');
  readonly tags=signal<Tag[]>([]);
  readonly markers=signal(true);
  readonly profile=computed(()=>landscapes[this.area()]);
  readonly choice=computed(()=>this.sites().find(p=>p.key===this.selected()));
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
    // Choosing a linked record returns from the independent globe. A feed
    // refresh with the same selection must not interrupt a camp visit.
    effect(()=>{this.area();this.selected();this.globe.set(false);});
    effect(()=>{this.sites();this.selected();untracked(()=>this.paint());});
  }
  private paint(){
    try{this.painter?.update(this.sites(),this.selected());}
    catch{
      this.painter?.dispose();this.painter=undefined;this.tags.set([]);this.state.set('fallback');
      if(this.projected())this.suspended.emit();
    }
  }
  move(cmd:Move){this.painter?.move(cmd);}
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
