import { Component, DestroyRef, ElementRef, Signal, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { ExerciseMenu } from '../../core/exercise-menu';
import { ScopedApi } from '../api';
import type { Run } from '../../core/openapi';
import { simulate, type Setting } from '../encounters/battles';
import type { Viewer } from '../encounters/viewer';
import { practiceBattle, practiceIssue, type Practice } from '../encounters/custom';
import { BattlePlayerComponent } from '../encounters/player';
import { runLandscape, type Landscape } from '../exercise-scene/locations';
import { defaultScene } from './scene';

// These are visual matches for exercises without a game in the signed brief.
// A schedule never supplies game events, scores or probabilities.
const settings:Record<Landscape,Setting>={
  TRAIL:'ridge',BRIDGE:'town',LIFT:'glacier',RUNWAY:'runway',REEF:'reef',
  DOCK:'harbour',DEPOT:'snow',FLOOD:'town',FIRE:'runway',ISLAND:'strait',
};
export function workflowBattle(run:Run,practice?:Practice){
  if(run.status!=='succeeded'||run.run_generation!==run.generation)return null;
  if(practice)return practiceIssue(practice)?null:practiceBattle(practice);
  const area=runLandscape(run);
  return defaultScene(area?settings[area]:run.scene_id);
}

/** The read grant permits a preview and playback of saved evidence.
 * Only an exercise planner can start or vary a new interactive trial here. */
export function canPlayBattle(api:ScopedApi){
  return api.allows('dt.exercise.read') && api.allows('dt.run.execute') && !api.store.session()?.forced;
}

function scopedBattle(plan:Signal<Run|null>,interactive=false){
  const api=inject(ScopedApi),owner=api.store.revision;
  // A directory refresh must not replace the units of a running trial.
  const row=inject(ExerciseMenu).current();
  return computed(()=>{
    const scope=api.store.scope(),run=plan();
    if(!scope||owner!==api.store.revision||
       !api.allows('dt.exercise.read')||api.store.session()?.forced||(interactive&&!canPlayBattle(api)))return null;
    if(!run){
      if(!row || row.id!==scope.exercise || row.generation!==scope.generation)return null;
      if(row.combat)return practiceIssue(row.combat)?null:practiceBattle(row.combat);
      const domain=row.domain;
      const code=row.code.split('-')[1]??'';
      const scene=Object.hasOwn(settings,code)?settings[code as Landscape]:
        domain==='maritime'||code==='PORT'?'harbour':domain==='air'||code==='AIR'?'runway':
        domain==='multi'||code==='LANTERN'?'strait':domain==='equipment'?'snow':'ridge';
      return defaultScene(scene);
    }
    if(scope.generation!==run.generation)return null;
    const same=row?.id===scope.exercise&&row.generation===scope.generation&&row.package_version===run.package_version;
    return workflowBattle(run,same?row.combat:undefined);
  });
}

/** One local still. No game worker or animation loop while reading a run. */
@Component({
  selector:'app-battle-preview',
  host:{'[attr.data-state]':'state()','aria-hidden':'true'},
  template:`
    <canvas #surface class="source"></canvas>
    <canvas #still [hidden]="state()!=='ready' || !game()"></canvas>
    @if(game();as scene){
      @if(state()!=='ready' && !imageFailed()){
        <img [src]="'/battles/'+scene.id+'.webp'" alt="" (error)="imageFailed.set(true)">
      }
      <div><span>{{scene.domain}} · {{scene.practiceSeed?'Exercise':'Library'}} practice
        @if(state()==='unavailable'){ · {{imageFailed()?'Preview unavailable':'Setting preview'}}}
      </span>
        <strong>{{scene.name}}</strong>
      </div>
    }
  `,
  styles:[`
    :host,canvas,img {position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
    .source {visibility:hidden}
    canvas,img {object-fit:cover}
    canvas[hidden] {display:none}
    div {position:relative;display:grid;gap:3px;color:white;padding:16px 18px 32px;
      background:linear-gradient(#001528eb,transparent);overflow-wrap:anywhere}
    div span {color:#a6f1ff;font-size:.79rem;font-weight:600}
    div strong {font-size:clamp(1rem,1.7vw,1.45rem);line-height:1.2}
  `],
})
export class BattlePreviewComponent {
  readonly plan=input<Run|null>(null);
  readonly game=scopedBattle(this.plan);
  readonly state=signal<'loading'|'ready'|'unavailable'>('loading');
  readonly imageFailed=signal(false);
  private surface=viewChild.required<ElementRef<HTMLCanvasElement>>('surface');
  private still=viewChild.required<ElementRef<HTMLCanvasElement>>('still');
  private destroy=inject(DestroyRef);
  private viewer?:Viewer;
  constructor(){
    afterNextRender(()=>void this.draw());
    this.destroy.onDestroy(()=>this.dispose());
  }
  private dispose(){this.viewer?.dispose(true);this.viewer=undefined;}
  private async draw(){
    try{
      if(!this.game() || typeof CanvasRenderingContext2D==='undefined'){
        this.state.set('unavailable');
        return;
      }
      const {Viewer}=await import('../encounters/viewer');
      if(this.destroy.destroyed)return;
      const battle=this.game(),canvas=this.surface().nativeElement,still=this.still().nativeElement;
      const context=still.getContext('2d');
      if(!battle||!context){this.state.set('unavailable');return;}
      const sim=simulate(battle,1,[0,0,0,0]);
      const viewer=this.viewer=new Viewer(canvas,sim,()=>this.state.set('unavailable'));
      await viewer.loaded;
      if(this.destroy.destroyed||this.state()==='unavailable')return;
      if(this.game()!==battle){this.state.set('unavailable');return;}
      viewer.camera('Director');
      viewer.render(sim,(sim.events[0]?.at??1)+.25,false,undefined,false);
      still.width=canvas.width;still.height=canvas.height;
      context.drawImage(canvas,0,0);
      this.state.set('ready');
    }catch{this.state.set('unavailable');}
    finally{this.dispose();}
  }
}

@Component({
  selector:'app-workflow-battle',imports:[BattlePlayerComponent],
  styles:[`
    :host {display:block;min-height:0;flex:1;background:#031b33;color:#f7fbff}
    .unavailable {display:grid;justify-items:center;align-content:center;height:100%;gap:1rem;padding:1rem}
  `],
  template:`
    @if(game();as battle){
      @for(round of [variation()];track round){
        <app-battle-player [battle]="battle" [run]="round" [soundSession]="sound"
          [context]="context()" [hasTimeline]="!!plan()"
          (variation)="another()" (timeline)="timeline.emit()" (leave)="dialog.close()"/>
      }
    }@else{
      <div class="unavailable">
        <p role="status">Battle practice is unavailable for this exercise version.</p>
        @if(plan()){<button type="button" (click)="timeline.emit()">Plan timeline</button>}
        <button class="quiet" type="button" (click)="dialog.close()">Close</button>
      </div>
    }
  `,
})
export class WorkflowBattleComponent {
  readonly plan=input<Run|null>(null);
  readonly context=computed(()=>{
    const run=this.plan();
    return run?run.option_name+' v'+run.version_no:'Exercise records';
  });
  readonly timeline=output<void>();
  readonly dialog=inject(MatDialogRef);
  readonly variation=signal(1);
  readonly sound={enabled:false,volume:55};
  readonly game=scopedBattle(this.plan,true);
  constructor(){
    // Let the player handle Escape for its blueprint and full-screen view first.
    const previous=this.dialog.disableClose;
    this.dialog.disableClose=true;
    inject(DestroyRef).onDestroy(()=>this.dialog.disableClose=previous);
  }
  another(){if(this.game())this.variation.update(n=>n+1);}
}
