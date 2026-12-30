import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { of } from 'rxjs';
import { IconComponent } from '../../shared/icon';
import { View, Workspace } from '../planning/state';
import { ObjectiveOutcomePipe } from '../runs/objective';
import { hasModifiedConditions } from '../runs/projection';
import { newestFirst } from '../runs/selection';
import { DtSimulationService, type Run } from '../runs/service';
import type { Option, Version } from './service';

interface Attempts {
  latest:Run;
  completed?:Run;
}

export function versionKey(option:string,id:string,version:number){
  return JSON.stringify([option,id,version]);
}

// A generation estimate is not a simulation. Sample cases and injected events
// also have their own outcomes and must not replace the plan's projection.
export function indexEvaluations(rows:readonly Run[],generation:string){
  const versions=new Map<string,Attempts>();
  for(const run of newestFirst(rows)){
    if(run.run_generation!==generation || hasModifiedConditions(run))continue;
    const key=versionKey(run.option_id,run.option_version_id,run.version_no);
    const entry=versions.get(key) ?? {latest:run};
    if(run.status==='succeeded')entry.completed ??= run;
    versions.set(key,entry);
  }
  return versions;
}

export interface Evaluations {
  state:ReturnType<View<Run[]>['state']>;
  versions:ReadonlyMap<string,Attempts>;
}

// One paged read per screen. A failed read must not hide saved plans or
// present a missing status as permission to start the first run again.
export function watchEvaluations(ws:Workspace,enabled:()=>boolean=()=>true){
  const api=inject(DtSimulationService);
  const available=()=>enabled() && ws.can('dt.exercise.read');
  const view=new View(()=>available()?api.runs():of([] as Run[]),()=>String(available()),'explicit-retry');
  const versions=computed(()=>indexEvaluations(view.value()??[],ws.scope.generation));
  const snapshot=computed<Evaluations>(()=>({state:available()?view.state():'denied',versions:versions()}));
  return {view,snapshot};
}

@Component({
  selector:'app-version-actions',
  imports:[RouterLink,IconComponent,ObjectiveOutcomePipe],
  templateUrl:'./evaluation.html',
  styleUrl:'./evaluation.css',
})
export class VersionActionsComponent {
  readonly ws=new Workspace();
  readonly option=input.required<Option>();
  readonly version=input.required<Version>();
  readonly baseline=input('');
  readonly history=input<Evaluations>();
  readonly detailed=input(false);
  readonly title=computed(()=>this.option().name+' v'+this.version().version_no);
  readonly attempts=computed(()=>{
    const version=this.version();
    if(version.option_id!==this.option().id || this.history()?.state==='denied' || !this.ws.can('dt.exercise.read'))return;
    return this.history()?.versions.get(versionKey(version.option_id,version.id,version.version_no));
  });
  readonly setup=computed(()=>({
    ...this.ws.query,option:this.option().id,version:this.version().id,
    baseline:this.baseline() || this.attempts()?.latest.baseline_id || this.version().evidence?.baseline_id || null,
  }));
}
