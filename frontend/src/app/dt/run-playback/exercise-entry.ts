import { Component, computed, DestroyRef, inject, input, output, signal, ViewContainerRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom, forkJoin, map, type Observable } from 'rxjs';
import { DtStreamService } from '../../core/stream';
import { SessionStore } from '../../core/session';
import { FictionalEntryComponent } from '../../shared/playback/fictional/entry';
import { IconComponent } from '../../shared/icon';
import { DtSimulationService, type Objective, type Run, type Template } from '../runs/service';
import { DtGeographyService } from '../geography/service';
import { PlaybackDialog } from './launcher';
import { exerciseSource, objectiveSteps } from './exercise-source';

@Component({
  selector:'app-exercise-simulation',
  imports:[FictionalEntryComponent,IconComponent],
  template:`
    @if(exercise();as item){
      @if(item.code==='EX-LANTERN-01'){
        <app-fictional-entry class="map-story" (opened)="opened.emit()"/>
      }@else if(pinned()!==null){
        <div class="entry">
          <app-icon name="layers"/>
          <div><strong>{{item.name}}</strong>
            <span>{{pinned()?'Replay the plan saved with this decision.':'Replay the latest matching run or explore the objective in 3D.'}}</span>
          </div>
          <button #start type="button" aria-haspopup="dialog" [attr.aria-disabled]="busy()" (click)="open(start)">
            {{busy()?'Opening…':'View 3D simulation'}} <app-icon name="arrow"/>
          </button>
          @if(error() || player.failed()){<p role="alert">{{error() || 'The replay could not open. Try again.'}}</p>}
        </div>
      }
    }`,
  styles:`
    .entry{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin:16px 0;padding:14px 18px;
      background:var(--surface);border:1px solid var(--line);border-radius:12px}
    .entry>app-icon{color:var(--blue)}.entry div{flex:1 1 18rem;min-width:0;overflow-wrap:anywhere}
    span{display:block;color:var(--muted);font-size:.86rem;margin-top:3px}
    button{display:inline-flex;align-items:center;gap:10px;min-height:42px}p{flex-basis:100%;margin:0;color:var(--amber)}
  `,
})
export class ExerciseSimulationEntry {
  // null means a selected decision has not yet been verified.
  readonly pinned=input<string|null>('');
  readonly opened=output<void>();
  readonly busy=signal(false);
  readonly error=signal('');
  readonly player=new PlaybackDialog();
  private readonly dialog=inject(MatDialog);
  private readonly container=inject(ViewContainerRef);
  private readonly stream=inject(DtStreamService);
  private readonly store=inject(SessionStore);
  private readonly simulation=inject(DtSimulationService);
  private readonly geography=inject(DtGeographyService);
  private readonly destroy=inject(DestroyRef);
  readonly exercise=computed(()=>{
    const grant=this.store.scope(),row=this.stream.status.value();
    return grant?.permissions.includes('dt.exercise.read') && !this.store.session()?.forced &&
      row?.status==='open' && row.id===grant.exercise && row.generation===grant.generation?row:null;
  });
  async open(trigger:HTMLButtonElement){
    const exercise=this.exercise(),pinned=this.pinned(),revision=this.store.revision;
    if(!exercise || exercise.code==='EX-LANTERN-01' || pinned===null || this.busy())return;
    const valid=()=>!this.destroy.destroyed && this.store.revision===revision && trigger.isConnected &&
      this.exercise()?.generation===exercise.generation && this.pinned()===pinned;
    this.busy.set(true);this.error.set('');this.player.failed.set(false);
    try{
      const request:Observable<{runs:Run[];library:{items:Objective[];activity_templates:Template[]}}>=pinned?
        this.simulation.run(pinned).pipe(map(run=>({runs:[run],library:{items:[],activity_templates:[]}}))):
        forkJoin({runs:this.simulation.runs(),library:this.simulation.objectives()});
      const {runs,library}=await firstValueFrom(request.pipe(takeUntilDestroyed(this.destroy)));
      if(!valid())return;
      const source=exerciseSource(exercise.generation,library.items,runs,pinned);
      if(source?.run){
        const id=source.run.id;
        this.opened.emit();
        await this.player.open({id,choices:[id],exerciseTitle:exercise.name},trigger,()=>valid()?id:undefined);
        return;
      }
      const objective=source?.objective,steps=objective && objectiveSteps(objective,library.activity_templates);
      if(!objective || !steps?.length){
        this.error.set(pinned?'The selected decision has no playable projection.':'No current objective with playable tasks is available.');
        return;
      }
      const {ExercisePreview,previewData}=await import('./exercise-preview');
      if(!valid())return;
      const data=await firstValueFrom(previewData(this.geography,exercise,objective,steps).pipe(takeUntilDestroyed(this.destroy)));
      if(!valid())return;
      this.opened.emit();
      const ref=this.dialog.open(ExercisePreview,{data,viewContainerRef:this.container,
        width:'min(1480px,97vw)',maxWidth:'98vw',maxHeight:'96dvh',
        autoFocus:'first-heading',delayFocusTrap:false,restoreFocus:true,closeOnNavigation:true});
      const detach=this.destroy.onDestroy(()=>ref.close());
      ref.afterClosed().subscribe(()=>detach());
    }catch{
      if(valid())this.error.set('Could not verify the exercise data. Try opening the simulation again.');
    }finally{this.busy.set(false);}
  }
}
