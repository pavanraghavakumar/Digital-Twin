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
  it('restarts the whole read with the original filters and discards partial rows',async()=>{
    const {get,service}=setup();
    get.mockReturnValueOnce(of({items:['obsolete'],next_cursor:'page'}))
      .mockReturnValueOnce(throwError(()=>invalid('cursor')))
      .mockReturnValueOnce(of({items:['current'],next_cursor:'page'}))
      .mockReturnValueOnce(of({items:['receipt'],next_cursor:null}));
    await expect(firstValueFrom(service.timeline({kind:'report'}))).resolves.toEqual(['current','receipt']);
    const start={limit:'200',kind:'report'};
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
