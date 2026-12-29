import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ScopedApi } from '../api';
import { DtReviewService } from './service';

function setup(){
  const api={get:vi.fn(),store:{revision:1}};
  TestBed.configureTestingModule({providers:[{provide:ScopedApi,useValue:api}]});
  const service=TestBed.inject(DtReviewService);
  return {...api,service};
}
const invalid=(field:string)=>new HttpErrorResponse({
  status:422,error:{code:'VALIDATION_FAILED',errors:[{field,message:'Refresh this list.'}]},
});

describe('Review history during observation handover',()=>{
  it('pins the selected execution and exact time, including the millisecond before a correction',async()=>{
    const {get,service}=setup();
    const at='2026-12-25T10:23:59.999Z';
    const execution={id:'first',decision_id:'d',run_id:'fast',option_version_id:'fast-version'};
    const decision={id:'d',primary_run_id:'fast',option_version_id:'fast-version'};
    const row={at,decision,execution};
    get.mockReturnValueOnce(of(row));
    await expect(firstValueFrom(service.review('d','first',at))).resolves.toEqual(row);
    expect(get).toHaveBeenCalledWith('/decisions/d/review',{execution_id:'first',at});
    for(const change of [{at:'2026-12-25T10:24:00Z'},{execution:{...execution,id:'other'}},
        {execution:{...execution,run_id:'lean'}},{execution:null}]){
      get.mockReturnValueOnce(of({...row,...change}));
      await expect(firstValueFrom(service.review('d','first',at))).rejects.toThrow();
    }
  });
  it('continues the original signed snapshot and reads new receipts on the next refresh',async()=>{
    const {get,service}=setup();
    get.mockReturnValueOnce(of({items:['before'],next_cursor:'snapshot-page'}))
      .mockReturnValueOnce(of({items:['handover'],next_cursor:null}))
      .mockReturnValueOnce(of({items:['before','handover','observed'],next_cursor:null}));
    const filters={from:'2026-01-01T09:00:00Z',kind:'report'};
    await expect(firstValueFrom(service.timeline(filters))).resolves.toEqual(['before','handover']);
    await expect(firstValueFrom(service.timeline(filters))).resolves.toEqual(['before','handover','observed']);
    const start={limit:'200',consistency:'snapshot',...filters};
    expect(get.mock.calls).toEqual([start,{...start,cursor:'snapshot-page'},start].map(params=>['/timeline',params]));
  });
  it('restarts the whole read with the original filters and discards partial rows',async()=>{
    const {get,service}=setup();
    get.mockReturnValueOnce(of({items:['obsolete'],next_cursor:'page'}))
      .mockReturnValueOnce(throwError(()=>invalid('cursor')))
      .mockReturnValueOnce(of({items:['current'],next_cursor:'page'}))
      .mockReturnValueOnce(of({items:['receipt'],next_cursor:null}));
    await expect(firstValueFrom(service.timeline({kind:'report'}))).resolves.toEqual(['current','receipt']);
    const start={limit:'200',consistency:'snapshot',kind:'report'};
    const next={...start,cursor:'page'};
    expect(get.mock.calls).toEqual([start,next,start,next].map(params=>['/timeline',params]));
  });
  it('stops after one refresh and surfaces a second invalidation',async()=>{
    const {get,service}=setup();
    const failure=invalid('cursor');
    get.mockReturnValue(throwError(()=>failure));
    await expect(firstValueFrom(service.timeline())).rejects.toBe(failure);
    expect(get).toHaveBeenCalledTimes(2);
  });
  it('does not retry an unrelated validation error',async()=>{
    const {get,service}=setup();
    const failure=invalid('from');
    get.mockReturnValue(throwError(()=>failure));
    await expect(firstValueFrom(service.timeline())).rejects.toBe(failure);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('surfaces rejection of a caller-supplied cursor without starting a new read',async()=>{
    const {get,service}=setup();
    const failure=invalid('cursor');
    get.mockReturnValue(throwError(()=>failure));
    await expect(firstValueFrom(service.timeline({cursor:'changed'}))).rejects.toBe(failure);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('does not carry a retry into a new exercise or session',async()=>{
    const {get,store,service}=setup();
    const failure=invalid('cursor');
    get.mockReturnValue(throwError(()=>failure));
    const pending=service.timeline();
    store.revision++;
    await expect(firstValueFrom(pending)).rejects.toBe(failure);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
