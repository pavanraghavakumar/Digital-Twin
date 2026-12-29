import { NEVER, TimeoutError, defer, finalize, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recheckCatalogue } from './recheck';

describe('Lantern access refresh',()=>{
  beforeEach(()=>{vi.useFakeTimers();});
  afterEach(()=>{vi.useRealTimers();});
  it('finishes a normal read once',()=>{
    const read=vi.fn(()=>of('current')),next=vi.fn();
    recheckCatalogue(defer(read)).subscribe(next);
    vi.advanceTimersByTime(9000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith('current');
  });
  it('aborts a silent read before retrying and forwards the new identity for verification',()=>{
    const cancelled=vi.fn(),next=vi.fn();
    let calls=0;
    const refresh=defer(()=>{
      if(++calls===1)return NEVER.pipe(finalize(cancelled));
      expect(cancelled).toHaveBeenCalledTimes(1);
      return of('changed');
    });
    recheckCatalogue(refresh).subscribe(next);
    vi.advanceTimersByTime(3999);
    expect(calls).toBe(1);
    expect(next).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(calls).toBe(2);
    expect(next).toHaveBeenCalledWith('changed');
  });
  it.each([0,401,403,503])('does not retry an explicit error with status %d',status=>{
    const failure={status},read=vi.fn(()=>throwError(()=>failure)),error=vi.fn();
    recheckCatalogue(defer(read)).subscribe({error});
    expect(error).toHaveBeenCalledWith(failure);
    vi.advanceTimersByTime(9000);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('uses a single eight-second deadline and disposes both stalled requests',()=>{
    const cancelled=vi.fn(),error=vi.fn();
    recheckCatalogue(NEVER.pipe(finalize(cancelled))).subscribe({error});
    vi.advanceTimersByTime(7999);
    expect(error).not.toHaveBeenCalled();
    expect(cancelled).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(error).toHaveBeenCalledWith(expect.any(TimeoutError));
    expect(cancelled).toHaveBeenCalledTimes(2);
  });
  it.each([2000,6000])('stops all work on close at %d ms',at=>{
    const cancelled=vi.fn(),error=vi.fn();
    const subscription=recheckCatalogue(NEVER.pipe(finalize(cancelled))).subscribe({error});
    vi.advanceTimersByTime(at);
    subscription.unsubscribe();
    vi.advanceTimersByTime(9000);
    expect(error).not.toHaveBeenCalled();
    expect(cancelled).toHaveBeenCalledTimes(at<4000?1:2);
  });
});
