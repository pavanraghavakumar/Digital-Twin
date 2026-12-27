import { Injectable, inject } from '@angular/core';
import { forkJoin, map, retry, throwError, timer } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type { ListRecordsResponse, GetSummaryResponse } from '../../core/openapi';
import { Query, ScopedApi } from '../api';

export type PictureRecord = ListRecordsResponse['items'][number];
export type Summary = GetSummaryResponse;
export type Picture = { rows:ListRecordsResponse, summary:Summary };
export const availability = [
  ['known_available','Available'],['known_limited','Limited'],['known_unavailable','Unavailable'],['unknown','Unknown'],
] as const;

export const filterKeys = ['q','exercise_ref','ref_prefix','area_id','record_type','availability','freshness','has_conflict','readiness_only','match_none'] as const;
export function queryFilters(values:Query) {
  const result:Query = {};
  for (const key of filterKeys) {
    const value = values[key]?.trim();
    if (value) result[key]=value;
  }
  return result;
}

export class InconsistentRead extends Error {}
export const retryRead = {count:2,delay:(err:unknown) => err instanceof InconsistentRead ? timer(35) : throwError(()=>err)};

const count = (n:unknown)=> typeof n==='number' && Number.isSafeInteger(n) && n>=0;
function verifySummary(summary:Summary) {
  if (!count(summary.total) || !summary.counts || !summary.filters ||
      availability.some(([key])=>!count(summary.counts[key]) || !summary.filters[key]) ||
      availability.reduce((sum,[key])=>sum+summary.counts[key]!,0)!==summary.total ||
      !Array.isArray(summary.areas) || !Array.isArray(summary.record_types)) throw new InvalidPayload();
  return summary;
}

export function verifyPicture(page:Picture) {
  const {rows,summary} = page;
  if (rows.committed_seq!==summary.committed_seq) throw new InconsistentRead();
  if (!count(rows.total) || !Array.isArray(rows.items) || rows.items.length>rows.total ||
      new Set(rows.items.map(item=>item.id)).size!==rows.items.length) throw new InvalidPayload();
  verifySummary(summary);
  return page;
}

@Injectable({providedIn:'root'})
export class DtPictureService {
  private api = inject(ScopedApi);
  summary() {
    return this.api.get<GetSummaryResponse>('/summary',{group_by:'area'}).pipe(map(verifySummary));
  }
  load(filters:Query, cursor:string|null) {
    const query = queryFilters(filters);
    return forkJoin({
      rows:this.api.get<ListRecordsResponse>('/records',{...query,limit:'50',...(cursor ? {cursor} : {})}),
      summary:this.api.get<GetSummaryResponse>('/summary',{...query,group_by:'area'}),
    }).pipe(map(verifyPicture),retry(retryRead));
  }
}
