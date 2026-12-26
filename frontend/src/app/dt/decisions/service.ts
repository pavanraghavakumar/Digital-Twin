import { Injectable, inject } from '@angular/core';
import type { ListDecisionsResponse, GetDecisionResponse, RecordDecisionResponse, RecordDecisionData,
  ListExecutionsResponse, StartExecutionData, StartExecutionResponse } from '../../core/openapi';
import { ScopedApi, part } from '../api';
import { collect, exact } from '../planning/state';

export type Decision=ListDecisionsResponse['items'][number];
export type Execution=ListExecutionsResponse['items'][number];
@Injectable({providedIn:'root'})
export class DtDecisionService {
  private api=inject(ScopedApi);
  list(){return collect<Decision>(this.api,'/decisions');}
  get(id:string){return this.api.get<GetDecisionResponse>('/decisions/'+part(id)).pipe(exact<GetDecisionResponse>(id));}
  record(body:RecordDecisionData['body']){return this.api.post<RecordDecisionResponse>('/decisions',body);}
  attempts(id:string){return collect<Execution>(this.api,'/decisions/'+part(id)+'/executions');}
  start(body:StartExecutionData['body']){return this.api.post<StartExecutionResponse>('/executions',body);}
}
