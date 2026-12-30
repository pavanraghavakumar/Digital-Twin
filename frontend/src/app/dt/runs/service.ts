import { Injectable, computed, inject, signal } from '@angular/core';
import { forkJoin, map, of, type Observable } from 'rxjs';
import type {
  AutomaticStudy,BaselineHeader,CreateBaselineData,CreateBaselineResponse,GetBaselineResponse,PreviewBaselineResponse,
  ListObjectivesResponse,ListRunsResponse,GetRunResponse,GetRunPlaybackResponse,CreateRunData,CreateRunResponse,RepeatRunResponse,
} from '../../core/openapi';
import { ScopedApi, part } from '../api';
import { Action, View, collect, exact } from '../planning/state';

export type Objective=ListObjectivesResponse['items'][number];
export type Template=ListObjectivesResponse['activity_templates'][number];
export type Run=ListRunsResponse['items'][number];
export type Activity=Run['activities'][number];
export type RunBody=CreateRunData['body'];
export type Inputs=Omit<RunBody,'option_version_id'>;

@Injectable({providedIn:'root'})
export class DtSimulationService {
  private api=inject(ScopedApi);
  baselines(){return collect<BaselineHeader>(this.api,'/baselines');}
  baseline(id:string){return this.api.get<GetBaselineResponse>('/baselines/'+part(id)).pipe(exact<GetBaselineResponse>(id));}
  preview(){return this.api.get<PreviewBaselineResponse>('/baselines/preview');}
  capture(body:CreateBaselineData['body']){return this.api.post<CreateBaselineResponse>('/baselines',body);}
  objectives(){return this.api.get<ListObjectivesResponse>('/objectives',{limit:'200'});}
  catalog(){
    return forkJoin({baselines:this.baselines(),library:this.objectives()}).pipe(map(({baselines,library})=>({
      baselines,objectives:library.items,templates:library.activity_templates,
    })));
  }
  run(id:string){return this.api.get<GetRunResponse>('/runs/'+part(id)).pipe(exact<GetRunResponse>(id));}
  playback(id:string){
    return this.api.get<GetRunPlaybackResponse>('/runs/'+part(id)+'/playback').pipe(exact<GetRunPlaybackResponse>(id));
  }
  runs(){return collect<Run>(this.api,'/runs');}
  study(id:string){return this.api.get<AutomaticStudy>('/runs/'+part(id)+'/automatic-study');}
  queue(body:RunBody){return this.api.post<CreateRunResponse>('/runs',{...body,automatic_study:true});}
  repeat(id:string){return this.api.post<RepeatRunResponse>('/runs/'+part(id)+'/repeat',{});}
}

export interface Catalog {baselines:BaselineHeader[];objectives:Objective[];templates:Template[]}

/** A rehearsal's control run can have the same conditions as a base projection.
 * Only the study service sees this distinction. Keep duplicate protection while
 * the check is pending or unavailable. */
export function existingProjection(find:()=>Run|undefined){
  const api=inject(DtSimulationService);
  const candidate=computed(find);
  const id=computed(()=>candidate()?.status==='succeeded'?candidate()!.id:'');
  const check=new View(()=>id()?api.study(id()):of(null),id);
  return computed(()=>{
    const row=candidate(),verified=check.value();
    if(row && verified?.state==='unsupported' && verified.run_id===row.id &&
      verified.option_version_id===row.option_version_id && verified.generation===row.run_generation)return;
    return row;
  });
}

/** Keep the same POST and idempotency key on a deliberate retry after a lost response.
 * An accepted request stays locked until the router has opened its result. */
export class RunSubmission extends Action {
  readonly accepted=signal<Run|null>(null);
  readonly locked=()=>this.busy() || !!this.accepted();
  private intent?:{key:string;request:Observable<Run>};
  start(key:string,request:()=>Observable<Run>,open:(row:Run)=>void){
    if(this.locked())return;
    if(this.intent?.key!==key)this.intent={key,request:request()};
    const intent=this.intent;
    this.run(intent.request,row=>{
      if(this.intent!==intent)return;
      this.accepted.set(row);
      open(row);
    },()=>{if(this.intent!==intent)this.problem.set(null);});
  }
  clear(){
    this.intent=undefined;
    this.accepted.set(null);
    this.problem.set(null);
  }
}
