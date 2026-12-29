import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewDecisionResponse } from '../../core/openapi';
import { ReceiptVarianceComponent } from './receipt-variance';
import { DtReviewService } from './service';

const at=(t:string)=>'2026-12-25T'+t+':00.000Z';
const row=(attempt:string,when:string)=>({
  at:at(when),committed_seq:7,
  decision:{id:'approval',decided_xt:at('09:30'),plan_name:'Selected plan'},
  execution:{id:attempt,attempt_no:attempt==='a'?1:2,started_xt:at(attempt==='a'?'09:30':'09:54')},
  activities:[],sources:[],unlinked_count:0,
} as unknown as ReviewDecisionResponse);

function mount(){
  const review=vi.fn();
  TestBed.configureTestingModule({providers:[{provide:DtReviewService,useValue:{review}}]});
  const fixture=TestBed.createComponent(ReceiptVarianceComponent);
  function select(attempt:string,when:string){
    fixture.componentRef.setInput('latest',row(attempt,'10:26'));
    fixture.componentRef.setInput('at',at(when));
    fixture.detectChanges();
    return fixture.nativeElement.textContent as string;
  }
  return {review,fixture,select};
}

describe('Receipt-bounded comparison',()=>{
  it('discloses neither a future decision nor another attempt and reuses an exact latest snapshot',()=>{
    const {select,review}=mount();
    expect(select('b','09:25')).toContain('had not been approved');
    expect(select('b','09:42')).toContain('had not started');
    expect(select('b','10:26')).toContain('Attempt 2');
    expect(review).not.toHaveBeenCalled();
  });
  it('cancels a superseded read and clears the previous time before the next response',()=>{
    const {review,fixture,select}=mount();
    const pending=new Subject<ReviewDecisionResponse>();
    const current=new Subject<ReviewDecisionResponse>();
    review.mockReturnValueOnce(pending).mockReturnValueOnce(of(row('b','10:24'))).mockReturnValueOnce(current);
    select('a','10:24');
    expect(review).toHaveBeenCalledWith('approval','a',at('10:24'));
    expect(select('b','10:24')).toContain('Attempt 2');
    pending.next(row('a','10:24'));
    expect(fixture.componentInstance.result()?.execution?.id).toBe('b');
    expect(select('b','10:23')).not.toContain('Attempt 2');
    expect(fixture.componentInstance.result()).toBeNull();
    current.next(row('b','10:23'));
    expect(fixture.componentInstance.result()?.at).toBe(at('10:23'));
  });
});
