import { Injectable, inject } from '@angular/core';
import { forkJoin, map } from 'rxjs';
import type {
  BaselineHeader,CreateBaselineData,CreateBaselineResponse,GetBaselineResponse,PreviewBaselineResponse,
  ListObjectivesResponse,ListRunsResponse,GetRunResponse,GetRunPlaybackResponse,CreateRunData,CreateRunResponse,RepeatRunResponse,
} from '../../core/openapi';
import { ScopedApi, part } from '../api';
import { collect, exact } from '../planning/state';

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
  queue(body:RunBody){return this.api.post<CreateRunResponse>('/runs',{...body,automatic_study:true});}
  repeat(id:string){return this.api.post<RepeatRunResponse>('/runs/'+part(id)+'/repeat',{});}
}

export interface Catalog {baselines:BaselineHeader[];objectives:Objective[];templates:Template[]}
