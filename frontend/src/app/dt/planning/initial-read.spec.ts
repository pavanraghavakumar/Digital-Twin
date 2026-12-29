import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ProblemHandler } from '../../core/api';
import { DtStreamService } from '../../core/stream';
import { View } from './state';

function initialFailure(){
  const changed=signal(0);
  const key=signal('first');
  const read=vi.fn(()=>of(key())).mockImplementationOnce(()=>throwError(()=>new Error('offline')));
  TestBed.configureTestingModule({providers:[
    {provide:DtStreamService,useValue:{changed}},
    {provide:ProblemHandler,useValue:{explain:()=>({code:'read_failed'})}},
  ]});
  const view=TestBed.runInInjectionContext(()=>new View(read,key,'explicit-retry'));
  TestBed.tick();
  return {view,read,changed,key};
}

describe('Initial comparison failure',()=>{
  it('preserves Retry across live events and keeps new routes independent',()=>{
    const {view,read,changed,key}=initialFailure();
    expect(view.state()).toBe('error');
    const problem=view.problem();
    expect(problem).toBeTruthy();
    changed.set(1);
    TestBed.tick();
    expect(read).toHaveBeenCalledTimes(1);
    expect(view.problem()).toBe(problem);
    key.set('second');
    TestBed.tick();
    expect(view.value()).toBe('second');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('resumes live changes on success and removes inaccessible data',()=>{
    const {view,read,changed}=initialFailure();
    view.refresh();
    expect(view.value()).toBe('first');
    expect(read).toHaveBeenCalledTimes(2);
    read.mockImplementationOnce(()=>throwError(()=>new Error('offline')));
    changed.set(1);
    TestBed.tick();
    expect(view.state()).toBe('stale');
    read.mockImplementationOnce(()=>throwError(()=>new HttpErrorResponse({status:403})));
    changed.set(2);
    TestBed.tick();
    expect(view.state()).toBe('denied');
    expect(view.value()).toBeNull();
    expect(read).toHaveBeenCalledTimes(4);
  });
});
