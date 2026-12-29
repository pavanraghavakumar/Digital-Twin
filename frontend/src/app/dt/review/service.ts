import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, map, throwError } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type { Entry, Note, Owner, NoteInput, ReplayPictureResponse, ReviewDecisionResponse, CreateReviewNoteResponse } from '../../core/openapi';
import type { RecordTrainingObservationsResponse, TrainingObservations } from '../../core/openapi';
import { ScopedApi, part, Query } from '../api';
import { collect } from '../planning/state';

@Injectable({providedIn:'root'})
export class DtReviewService {
  private api=inject(ScopedApi);
  timeline(filters:Query={}){
    const revision=this.api.store.revision;
    // A single read may span a handover at a paused exercise clock. Continue the
    // signed first-page snapshot, then let the live stream request a fresh one.
    const query={limit:'200',consistency:'snapshot',...filters};
    const read=()=>collect<Entry>(this.api,'/timeline',query);
    return read().pipe(catchError(error=>{
      // Older servers can invalidate a cursor on any receipt. Restart the whole
      // read at most once, only while still in the original exercise session.
      if(error instanceof HttpErrorResponse && error.status===422 &&
          error.error?.code==='VALIDATION_FAILED' && Array.isArray(error.error.errors) &&
          error.error.errors.length===1 && error.error.errors[0]?.field==='cursor' &&
          !filters['cursor'] && this.api.store.revision===revision)return read();
      return throwError(()=>error);
    }));
  }
  replay(at:string){
    return this.api.get<ReplayPictureResponse>('/replay',{at}).pipe(map(value=>{
      if(Date.parse(value.at)!==Date.parse(at))throw new InvalidPayload();
      return value;
    }));
  }
  review(id:string,execution:string,at?:string){
    const query:Query={};
    if(execution)query['execution_id']=execution;
    if(at)query['at']=at;
    return this.api.get<ReviewDecisionResponse>('/decisions/'+part(id)+'/review',query).pipe(map(value=>{
      const attempt=value.execution;
      if((at && Date.parse(value.at)!==Date.parse(at)) || value.decision.id!==id || (execution && attempt?.id!==execution) ||
        (attempt && (attempt.decision_id!==id || attempt.run_id!==value.decision.primary_run_id ||
        attempt.option_version_id!==value.decision.option_version_id)))throw new InvalidPayload();
      return value;
    }));
  }
  owners(){return collect<Owner>(this.api,'/review-owners');}
  notes(){return collect<Note>(this.api,'/review-notes');}
  save(input:NoteInput){return this.api.post<CreateReviewNoteResponse>('/review-notes',input);}
  recordObservations(execution:string,input:TrainingObservations){
    return this.api.post<RecordTrainingObservationsResponse>('/executions/'+part(execution)+'/observations',input)
      .pipe(map(receipt=>{
        if(receipt.execution_id!==execution || receipt.imported_count!==input.observations.length)
          throw new InvalidPayload();
        return receipt;
      }));
  }
}
