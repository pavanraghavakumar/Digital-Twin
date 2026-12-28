import { ObjectiveOutcomePipe } from './objective';
import { Component, computed, effect, inject } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { LabelPipe, XtPipe } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, duration, margin } from '../planning/state';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { DtSimulationService,Run } from './service';
import { readRunPage } from './paging';
import { AutoStudyComponent } from '../analysis/auto-study';
import { BusinessBridgeComponent } from '../information/business-bridge';
import { matchingPlans } from './selection';
import { of } from 'rxjs';

@Component({
  selector:'app-run-result',host:{class:'planning'},
  imports:[DatePipe,DecimalPipe,RouterLink,ObjectiveOutcomePipe,XtPipe,LabelPipe,EffortPipe,QueryStatusComponent,SubmitProblemComponent,BasisLabelComponent,PlaybackLauncherComponent,AutoStudyComponent,BusinessBridgeComponent],
  templateUrl:'./result.html',
})
export class RunResultPageComponent {
  readonly ws=new Workspace();
  readonly api=inject(DtSimulationService);
  private params=toSignal(inject(ActivatedRoute).paramMap,{requireSync:true});
  private query=toSignal(inject(ActivatedRoute).queryParamMap,{requireSync:true});
  readonly historyQuery=computed(()=>this.query().has('page')?{...this.ws.query,...readRunPage(this.query())}:this.ws.query);
  readonly id=computed(()=>this.params().get('id')!);
  readonly result=new View(()=>this.api.run(this.id()),this.id,true);
  readonly finished=computed(()=>this.result.value()?.status==='succeeded'?this.id():'');
  readonly alternatives=new View(()=>this.finished()?this.api.runs():of([] as Run[]),this.finished);
  readonly replayIds=computed(()=>matchingPlans(this.alternatives.value()??[],this.result.value()??undefined)
    .slice(0,100).map(row=>row.id));
  readonly submit=new Action();
  readonly margin=margin;
  readonly duration=duration;
  constructor(){
    // A worker transition may land during a stream outage. Poll only unfinished runs.
    effect(cleanup=>{
      const status=this.result.value()?.status;
      if(status!=='queued' && status!=='running')return;
      const timer=setInterval(()=>{if(!this.result.busy())this.result.refresh();},2500);
      cleanup(()=>clearInterval(timer));
    });
  }
  repeat(run:Run){
    if(!run.can_repeat || !this.ws.can('dt.run.execute') || run.id!==this.id() || this.result.state()!=='ready')return;
    this.submit.run(this.api.repeat(run.id),result=>{
      if(this.id()===run.id)this.ws.go(['runs',result.id]);
    });
  }
}
