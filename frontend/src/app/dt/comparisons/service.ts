import { Injectable, inject } from '@angular/core';
import type { ListComparisonsResponse, GetComparisonResponse, CreateComparisonData, CreateComparisonResponse } from '../../core/openapi';
import { ScopedApi, part } from '../api';
import { collect, exact } from '../planning/state';

export type Comparison=ListComparisonsResponse['items'][number];
export type Member=Comparison['runs'][number];
@Injectable({providedIn:'root'})
export class DtComparisonService {
  private api=inject(ScopedApi);
  list(){return collect<Comparison>(this.api,'/comparisons');}
  get(id:string){return this.api.get<GetComparisonResponse>('/comparisons/'+part(id)).pipe(exact<GetComparisonResponse>(id));}
  create(body:CreateComparisonData['body']){return this.api.post<CreateComparisonResponse>('/comparisons',body);}
}
