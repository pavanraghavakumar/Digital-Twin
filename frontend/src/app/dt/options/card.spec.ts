import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { SessionStore } from '../../core/session';
import { activityRange, OptionCardComponent } from './list';
import type { Option } from './service';

function render(){
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient()]});
  const session=TestBed.inject(SessionStore);
  session.establish({actor:'viewer',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'n1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read']}]});
  session.select('north','n1');
  const item:Option={id:'a',generation_id:null,is_reference:true,status:'candidate',name:'Current plan',version:1,
    head:{id:'v1',option_id:'a',version_no:1,content_sha256:'hash',created_at:'2026-01-01T10:00:00Z',
      created_by:null,derived_from_id:null,plan:[
        {code:'A',staff:1,duration_min:5,predecessors:[]},
        {code:'B',staff:3,duration_min:null,predecessors:['A']},
      ],rationale:{reason:'Exercise plan',assumptions:[],changes:[],completion_xt:null,staff_min:null,
        reference_version_id:null,delta_min:null,delta_staff_min:null}}};
  const fixture=TestBed.createComponent(OptionCardComponent);
  const show=(option:Option)=>{
    fixture.componentRef.setInput('option',option);
    fixture.detectChanges();
  };
  show(item);
  return {fixture,show,item,element:fixture.nativeElement as HTMLElement};
}

describe('Saved option summaries',()=>{
  it('reports only complete per-activity ranges',()=>{
    expect(activityRange([])).toBeNull();
    expect(activityRange([8,undefined])).toBeNull();
    expect(activityRange([null,15,12])).toBeNull();
    expect(activityRange([2,2])).toBe('2');
    expect(activityRange([9,12,0,8])).toBe('0–12');
  });
  it('keeps the reference and steps visible to a viewer without offering execution',()=>{
    const {fixture,element}=render();
    expect(element.textContent).toContain('Reference');
    expect(element.textContent).toContain('1–3 staff');
    expect(element.textContent).toContain('Mode duration');
    expect(element.textContent).not.toContain('Projected');
    expect(element.querySelector('a.inspect')?.getAttribute('href')).toContain('/options/a?generation=n1');
    expect(element.querySelector('a.cta')).toBeNull();
    expect(element.querySelector('.task-sequence')).toBeNull();
    element.querySelector('button')!.click();
    fixture.detectChanges();
    expect(element.querySelector('.task-sequence')?.textContent).toContain('After A');
  });
  it('updates a dismissed plan without substituting activity values for a partial projection',()=>{
    const {show,item,element}=render();
    show({...item,is_reference:false,status:'dismissed',head:{...item.head,version_no:2,
      rationale:{...item.head.rationale,staff_min:0,assumptions:['Availability assumed']}}});
    expect(element.textContent).toContain('Dismissed');
    expect(element.textContent).not.toContain('Reference');
    expect(element.textContent).toContain('Projected');
    expect(element.textContent).toContain('0 staff-minutes');
    expect(element.textContent).toContain('Unknown finish');
    expect(element.textContent).toContain('1 assumption');
  });
});
