import { Injectable, inject } from '@angular/core';
import { forkJoin, map, retry } from 'rxjs';
import type {
  GetRecordResponse, RecordEvidenceResponse, RecordHistoryResponse, CreateAssumptionData, CreateAssumptionResponse,
  ListReportsResponse, GetReportResponse,
} from '../../core/openapi';
import { InvalidPayload } from '../../core/identity';
import { ScopedApi, part } from '../api';
import { InconsistentRead, retryRead } from '../picture/service';

export type EvidenceItem = RecordEvidenceResponse['items'][number];
export type Assumption = RecordEvidenceResponse['assumptions'][number];
export type Conflict = RecordEvidenceResponse['conflicts'][number];
export type Field = GetRecordResponse['fields'][number];
export type Evidence = {record:GetRecordResponse;evidence:RecordEvidenceResponse;history:RecordHistoryResponse};
export type Report = ListReportsResponse['items'][number];

export function latest(items:Assumption[],field:string) {
  const same = items.filter(a => a.field_code===field);
  const retired = new Set(same.map(a=>a.supersedes_id));
  return same.find(a=>!retired.has(a.id));
}

@Injectable({providedIn:'root'})
export class DtFusionService {
  private readonly api = inject(ScopedApi);
  detail(id:string,evidence?:string,history?:string) {
    const path = '/records/'+part(id);
    return forkJoin({
      record:this.api.get<GetRecordResponse>(path),
      evidence:this.api.get<RecordEvidenceResponse>(path+'/evidence',evidence ? {cursor:evidence} : {}),
      history:this.api.get<RecordHistoryResponse>(path+'/history',history ? {cursor:history} : {}),
    }).pipe(map(view => {
      if (view.record.id!==id || !Array.isArray(view.record.fields) || !Array.isArray(view.evidence.items) ||
          !Array.isArray(view.history.items) || !Array.isArray(view.evidence.assumptions) ||
          !Array.isArray(view.evidence.conflicts)) throw new InvalidPayload();
      if (view.record.committed_seq !== view.evidence.committed_seq ||
          view.evidence.committed_seq !== view.history.committed_seq) throw new InconsistentRead();
      return view;
    }),retry(retryRead));
  }

  assume(id:string,body:CreateAssumptionData['body']) {
    return this.api.post<CreateAssumptionResponse>('/records/'+part(id)+'/assumptions',body).pipe(map(result=>{
      if (!result.id || result.basis!=='assumed' || result.entity_id!==id ||
          result.field_code!==body.field_code || result.value!==body.value) throw new InvalidPayload();
      return result;
    }));
  }
  unresolved(cursor?:string) {
    return this.api.get<ListReportsResponse>('/reports',{association:'unresolved',...(cursor ? {cursor} : {})});
  }
  original(id:string) {
    return this.api.get<GetReportResponse>('/reports/'+part(id)).pipe(map(report=>{
      if (report.id!==id || report.basis!=='recorded') throw new InvalidPayload();
      return report;
    }));
  }
}
