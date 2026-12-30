import { ExerciseArenaComponent } from '../run-playback/exercise-arena';
import { NgTemplateOutlet } from '@angular/common';
import { WorkflowHeader } from '../../core/workflow-header';
import { ObjectiveOutcomePipe } from '../runs/objective';
import { Component, computed, effect, inject } from '@angular/core';
import { toObservable, toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { auditTime, forkJoin, of, skip } from 'rxjs';
import { LoadStatusComponent } from '../../admin/results';
import { DtStreamService } from '../../core/stream';
import { ExerciseMenu } from '../../core/exercise-menu';
import { IconComponent } from '../../shared/icon';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { LabelPipe, XtPipe } from '../api';
import { DtComparisonService } from '../comparisons/service';
import { DtDecisionService } from '../decisions/service';
import { DtPictureService } from '../picture/service';
import { QueryStatusComponent, View, Workspace } from '../planning/state';
import { DtReviewService } from '../review/service';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { matchingPlans, newestFirst, selectedRun } from '../runs/selection';
import { DtSimulationService } from '../runs/service';
import { AvailabilityChartComponent } from './availability-chart';
import { AutoStudyComponent } from '../analysis/auto-study';
import { BusinessBridgeComponent } from '../information/business-bridge';

@Component({
  selector:'app-digital-twin', host:{class:'planning'},
  imports:[ExerciseArenaComponent,NgTemplateOutlet,RouterLink, IconComponent, ObjectiveOutcomePipe,XtPipe, LabelPipe, EffortPipe, BasisLabelComponent, LoadStatusComponent, QueryStatusComponent, PlaybackLauncherComponent, AvailabilityChartComponent,AutoStudyComponent,BusinessBridgeComponent],
  templateUrl:'./twin.html', styleUrl:'./twin.css',
})
export class DigitalTwinPageComponent {
  readonly workflow=inject(WorkflowHeader);
  private readonly menu=inject(ExerciseMenu);
  readonly practice=computed(()=>{
    const current=this.menu.current();
    return current && current.id===this.ws.scope.exercise && current.generation===this.ws.scope.generation
      ? current.combat : undefined;
  });
  readonly ws=new Workspace();
  readonly stream=inject(DtStreamService);
  private readonly picture=inject(DtPictureService);
  private readonly simulation=inject(DtSimulationService);
  private readonly comparisons=inject(DtComparisonService);
  private readonly decisions=inject(DtDecisionService);
  private readonly reviews=inject(DtReviewService);
  private readonly params=toSignal(inject(ActivatedRoute).queryParamMap,{requireSync:true});
  readonly pinned=computed(()=>this.params().getAll('run'));
  readonly summary=new View(()=>this.picture.summary(),()=>'',true);
  readonly recordTypes=computed(()=>{
    const types=this.summary.value()?.record_types??[];
    return types.length>3 ? types.length+' configured' : types.map(type=>type.name).join(' · ');
  });
  readonly evidence=new View(()=>forkJoin({
    baselines:this.simulation.baselines(), runs:this.simulation.runs(),
    comparisons:this.comparisons.list(), decisions:this.decisions.list(),
  }));
  readonly baselines=computed(()=>newestFirst(this.evidence.value()?.baselines??[]));
  readonly runs=computed(()=>newestFirst(this.evidence.value()?.runs??[]));
  readonly run=computed(()=>selectedRun(this.runs(),this.pinned()));
  readonly alternatives=computed(()=>matchingPlans(this.runs(),this.run()));
  readonly matches=computed(()=>this.alternatives().map(r=>r.id));
  readonly studyVersions=computed(()=>this.alternatives().slice(1,8).map(r=>r.option_version_id));
  readonly decision=computed(()=>this.evidence.value()?.decisions.find(d=>d.current));
  readonly review=new View(()=>{
    const decision=this.decision();
    return decision?this.reviews.review(decision.id,''):of(null);
  },()=>this.decision()?.id??'',true);
  readonly comparison=computed(()=>{
    const run=this.run();
    if(!run)return undefined;
    return newestFirst(this.evidence.value()?.comparisons??[]).find(c=>c.runs.some(r=>r.run_id===run.id));
  });
  readonly baseline=computed(()=>this.baselines().find(b=>b.id===this.run()?.baseline_id) ??
    (!this.pinned().length && !this.run() ? this.baselines()[0] : undefined));
  readonly ready=computed(()=>this.evidence.state()==='ready' && this.stream.status.state()==='ready');

  constructor(){
    effect(cleanup=>{
      this.stream.transition.set(this.summary.value()?.next_transition_xt??null);
      cleanup(()=>this.stream.transition.set(null));
    });
    // Reports update the picture immediately. Coalesce bursts of worker events
    // before reading the planning history. Never overwrite a pinned selection.
    toObservable(this.stream.changed).pipe(skip(1),auditTime(1500),takeUntilDestroyed())
      .subscribe(()=>{if(!this.evidence.busy())this.evidence.refresh();});
    effect(cleanup=>{
      if(!this.runs().some(r=>r.status==='queued'||r.status==='running'))return;
      const timer=setInterval(()=>{if(!this.evidence.busy())this.evidence.refresh();},3500);
      cleanup(()=>clearInterval(timer));
    });
  }

  choose(id:string){
    if(this.runs().some(run=>run.id===id))this.ws.go(['twin'],{run:id});
  }
}
