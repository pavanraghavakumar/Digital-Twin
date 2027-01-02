import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { BaselineDetail } from '../../core/openapi';
import type { Projection } from '../run-playback/projection';
import { DtSimulationService, type Run } from '../runs/service';
import { projectedSites, sameBaseline, type Landscape } from './locations';
import { ExerciseScene } from './view';
import { ExerciseMenu } from '../../core/exercise-menu';

/** A saved projection is only drawn over its own sealed baseline. Missing or
 * inaccessible positions stay on the activity timeline, with no live lookup. */
@Component({
  selector:'app-exercise-replay',
  imports:[ExerciseScene],
  template:`
    @if(sites().length){
      <app-exercise-scene [area]="area()" [sites]="sites()" [projected]="true" [selected]="selected()" [exerciseName]="exerciseName()"
        (picked)="focus.set($event)" (suspended)="suspended.emit()"/>
      <div role="group" aria-label="Inspect saved locations">
        <button type="button" class="quiet" (click)="focus.set(null)" [attr.aria-pressed]="!focus()">Follow task</button>
        @for(site of sites();track site.key){
          <button type="button" class="quiet" (click)="focus.set(site.key)"
            [attr.aria-pressed]="focus()===site.key">{{site.index}} · {{site.label}}</button>
        }
      </div>
      @if(unplaced()){<p>{{unplaced()}} tasks have no saved position. Follow them in Projected activities.</p>}
    }@else if(failed() || snapshot()){
      <p role="status">Locations for this saved baseline are unavailable. Use the station diagram or follow Projected activities.</p>
      <button type="button" class="quiet" (click)="retry()">Retry locations</button>
    }@else{
      <p role="status">Checking the saved locations…</p>
    }
  `,
  styles:`
    :host{display:block}
    [role=group]{display:flex;flex-wrap:wrap;gap:.4rem;margin-block:.6rem}
    [role=group] button{min-height:36px;max-width:100%;font-size:.85rem;overflow-wrap:anywhere;white-space:normal}
    [role=group] button[aria-pressed=true]{border-color:currentColor;background:var(--field);color:var(--aqua)}
  `,
})
export class ExerciseReplay {
  private readonly api=inject(DtSimulationService);
  readonly area=input.required<Landscape>();
  readonly run=input.required<Run>();
  // The replay dialog lives outside the route that owns the live feed.
  // Use verified navigation metadata only. Positions always come from the run.
  private readonly menu=inject(ExerciseMenu);
  readonly exerciseName=computed(()=>{
    const status=this.menu.current();
    return status?.generation===this.run().run_generation?status.name:this.run().baseline_name;
  });
  readonly rows=input.required<Projection[]>();
  readonly suspended=output<void>();
  readonly focus=signal<string|null>(null);
  readonly snapshot=signal<BaselineDetail|null>(null);
  readonly failed=signal(false);
  private readonly attempt=signal(0);
  private readonly captured=computed(()=>{
    const snapshot=this.snapshot();
    return snapshot&&sameBaseline(this.run(),snapshot)?snapshot.records:[];
  });
  readonly sites=computed(()=>projectedSites(this.area(),this.captured(),this.rows()));
  readonly selected=computed(()=>this.focus()??this.sites().find(p=>p.tone==='working')?.key??
    this.sites().find(p=>p.tone==='pending')?.key??this.sites().filter(p=>p.activity).at(-1)?.key??null);
  readonly unplaced=computed(()=>this.rows().length-this.sites().filter(p=>p.activity).length);
  constructor(){
    effect(cleanup=>{
      const run=this.run();
      this.attempt();
      this.snapshot.set(null);this.focus.set(null);this.failed.set(false);
      // Track the chosen run and explicit retries only. HTTP session refreshes
      // must not cancel and restart the very request that refreshed the session.
      const request=untracked(()=>this.api.baseline(run.baseline_id).subscribe({
        next:snapshot=>{
          if(sameBaseline(run,snapshot))this.snapshot.set(snapshot);
          else this.failed.set(true);
        },
        error:()=>this.failed.set(true),
      }));
      cleanup(()=>request.unsubscribe());
    });
  }
  retry(){this.attempt.update(n=>n+1);}
}
