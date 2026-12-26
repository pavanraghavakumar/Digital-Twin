import { Injectable, inject } from '@angular/core';
import type { GetOptionResponse, ListOptionsResponse, ListOptionVersionsResponse, GenerateOptionsResponse, GenerateOptionsData,
  CreateOptionData, CreateOptionResponse, CreateOptionVersionData, CreateOptionVersionResponse, DismissOptionResponse,
  SetReferenceResponse, GetOptionVersionResponse } from '../../core/openapi';
import { ScopedApi, part } from '../api';
import { exact, collect } from '../planning/state';

export type Option=ListOptionsResponse['items'][number];
export type Version=ListOptionVersionsResponse['items'][number];
export type Step=Version['plan'][number];
export type Search=GenerateOptionsResponse;
export type Shortfall=NonNullable<Search['shortfall']>;

@Injectable({providedIn:'root'})
export class DtOptionService {
  private api=inject(ScopedApi);
  list(){return collect<Option>(this.api,'/options');}
  get(id:string){return this.api.get<GetOptionResponse>('/options/'+part(id)).pipe(exact<GetOptionResponse>(id));}
  versions(id:string){return collect<Version>(this.api,'/options/'+part(id)+'/versions');}
  version(id:string,vid:string){
    return this.api.get<GetOptionVersionResponse>('/options/'+part(id)+'/versions/'+part(vid)).pipe(exact<GetOptionVersionResponse>(vid));
  }
  generate(body:GenerateOptionsData['body']){return this.api.post<GenerateOptionsResponse>('/option-generations',body);}
  create(body:CreateOptionData['body']){return this.api.post<CreateOptionResponse>('/options',body);}
  revise(id:string,version:number,body:CreateOptionVersionData['body']){
    return this.api.post<CreateOptionVersionResponse>('/options/'+part(id)+'/versions',body,version);
  }
  dismiss(item:Option){return this.api.post<DismissOptionResponse>('/options/'+part(item.id)+'/dismiss',{},item.version);}
  reference(item:Option){return this.api.post<SetReferenceResponse>('/options/'+part(item.id)+'/set-reference',{},item.version);}
}
