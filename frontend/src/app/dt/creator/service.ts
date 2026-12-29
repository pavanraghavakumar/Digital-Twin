import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map, timeout } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type {
  Draft, GenerateExerciseDraftResponse, GetCreatorResponse,
  SaveExerciseDraftResponse, ValidateExerciseDraftResponse,
} from '../../core/openapi';
import { base, synthetic, writeOptions } from '../api';
import { Checked, Section, Team, suggestsCombat, validDraft } from './model';

const url=base+'/dt/creator';
const text=(value:unknown)=>typeof value==='string' && value.trim().length>0;
const scoped=(draft:Draft,team:Team)=>({draft,scope_id:team.id,generation:team.generation});

function availability(info:GetCreatorResponse){
  synthetic(info);
  if(typeof info.ready!=='boolean' || typeof info.can_save!=='boolean' || !text(info.provider)
    || (info.key_management_enabled!==undefined && typeof info.key_management_enabled!=='boolean')
    || (info.deepseek_available!==undefined && typeof info.deepseek_available!=='boolean')
    || 'api_key' in info || !Array.isArray(info.scopes)
    || info.scopes.some(s=>!s || ![s.id,s.code,s.name,s.generation].every(text)))throw new InvalidPayload();
  return info;
}

@Injectable({providedIn:'root'})
export class CreatorService {
  private readonly http=inject(HttpClient);

  status(){
    return this.http.get<GetCreatorResponse>(url).pipe(timeout(15_000),map(availability));
  }

  configure(apiKey?:string){
    const body=apiKey===undefined ? {action:'remove'} : {action:'save',api_key:apiKey};
    return this.http.post<GetCreatorResponse>(url+'/provider',body,writeOptions()).pipe(
      timeout(20_000),map(availability));
  }

  generate(description:string,section:Section|'all',externalConsent:boolean,current?:Draft){
    const includeCombat=section==='combat' || (section==='all' && suggestsCombat(description));
    return this.http.post<GenerateExerciseDraftResponse>(url+'/generate',
      {description,section,external_consent:externalConsent,...(section==='all' ? {} : {current}),
        ...(includeCombat ? {include_combat:true} : {})},writeOptions()).pipe(
      // Creating both parts may take two independent offline generation passes.
      timeout(includeCombat && section==='all' ? 780_000 : 390_000),map(result=>{
        const draft=synthetic(result).draft;
        if(!validDraft(draft) || !text(result.provider)
          || (section==='all' && !!draft.combat!==includeCombat) || (section==='combat' && !draft.combat))
          throw new InvalidPayload();
        return result;
      }));
  }

  validate(draft:Draft,team:Team){
    return this.http.post<ValidateExerciseDraftResponse>(url+'/validate',scoped(draft,team),writeOptions()).pipe(
      timeout(60_000),map((result):Checked=>{
        synthetic(result);
        if(!/^EX-AI-[A-Z0-9]{8}$/.test(result.code) || !text(result.token) || !text(result.sha256)
          || !Number.isSafeInteger(result.max_staff_min) || result.max_staff_min<=0
          || !Array.isArray(result.assignments) || !result.assignments.length
          || result.assignments.some(a=>!a || !text(a.username) || !text(a.role)))throw new InvalidPayload();
        // One key per reviewed save. Retrying a lost response must return the same exercise.
        return {...result,draft,team,saveKey:crypto.randomUUID()};
      }));
  }

  save({draft,team,token,code,saveKey}:Checked){
    return this.http.post<SaveExerciseDraftResponse>(url+'/save',
      {...scoped(draft,team),code,token,confirmed:true},{headers:{'Idempotency-Key':saveKey}}).pipe(
      timeout(60_000),map(result=>{
        synthetic(result);
        if(result.code!==code || ![result.id,result.generation,result.name].every(text)
          || typeof result.can_open!=='boolean' || result.id===team.id)throw new InvalidPayload();
        return result;
      }));
  }
}
