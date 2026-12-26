import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type { Entry, Note, Owner, NoteInput, ReplayPictureResponse, ReviewDecisionResponse, CreateReviewNoteResponse } from '../../core/openapi';
import { ScopedApi, part, Query } from '../api';
import { collect } from '../planning/state';

@Injectable({providedIn:'root'})
export class DtReviewService {
  private api=inject(ScopedApi);
  timeline(filters:Query={}){return collect<Entry>(this.api,'/timeline',filters);}
  replay(at:string){
    return this.api.get<ReplayPictureResponse>('/replay',{at}).pipe(map(value=>{
      if(Date.parse(value.at)!==Date.parse(at))throw new InvalidPayload();
      return value;
    }));
  }
  review(id:string,execution:string){
    return this.api.get<ReviewDecisionResponse>('/decisions/'+part(id)+'/review',execution?{execution_id:execution}:{}).pipe(map(value=>{
      const attempt=value.execution;
      if(value.decision.id!==id || (execution && attempt?.id!==execution) ||
        (attempt && (attempt.decision_id!==id || attempt.run_id!==value.decision.primary_run_id ||
        attempt.option_version_id!==value.decision.option_version_id)))throw new InvalidPayload();
      return value;
    }));
  }
  owners(){return collect<Owner>(this.api,'/review-owners');}
  notes(){return collect<Note>(this.api,'/review-notes');}
  save(input:NoteInput){return this.api.post<CreateReviewNoteResponse>('/review-notes',input);}
}
