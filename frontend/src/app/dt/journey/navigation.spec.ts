import {convertToParamMap} from '@angular/router';
import {describe,expect,it} from 'vitest';
import type {Journey} from '../../core/openapi';
import {destination,selection,stageState} from './navigation';

const work:Journey={generation:'scope-1',seq:8,available:true,baseline:{id:'b1',name:'Original'},
  option:{id:'o1',name:'Faster'},version_id:'v1',run_id:'r1',run_status:'succeeded'};

describe('exercise workflow',()=>{
  it('keeps the selected evidence, plan version and run across handoffs',()=>{
    expect(destination(3,'scope-1',work,2).params).toEqual({generation:'scope-1',baseline:'b1'});
    expect(destination(4,'scope-1',work,3).params).toEqual({generation:'scope-1',baseline:'b1',option:'o1',version:'v1'});
    expect(destination(5,'scope-1',work,4).params).toEqual({generation:'scope-1',run:'r1',match:'plans'});
    expect(destination(4,'scope-1',work,5).path).toEqual(['runs','r1']);
    expect(destination(0,'scope-1',work,7).params['run']).toBe('r1');
    expect(stageState(6,work)).toBe('Check approvals');
  });
  it('distinguishes missing evidence, pending processing and independent approvals',()=>{
    const current={...work,comparison_id:'pair',decision_id:'decision',review_notes:1};
    expect(destination(5,'scope-1',current,6).path).toEqual(['comparisons','pair']);
    expect(destination(6,'scope-1',current,5).path).toEqual(['decisions','decision']);
    expect(destination(7,'scope-1',current,6).params['decision']).toBe('decision');
    expect(destination(7,'scope-1',{...current,available:false},6).params).toEqual({generation:'scope-1'});
    expect(stageState(7,current)).toBe('Notes saved');
    expect(destination(5,'scope-1',{...work,run_status:'queued'},4).params).toEqual({generation:'scope-1'});
  });
  it('resolves only one explicit pin and ignores labels and claimed approval in the URL',()=>{
    const q=convertToParamMap({run:['x','y'],decision:'falsified',version:'v',baseline:'b'});
    expect(selection('runs','actual',q)).toEqual({kind:'run',key:'actual'});
    expect(selection('runs',undefined,q)).toEqual({kind:'version',key:'v'});
    expect(selection('twin',undefined,q)).toEqual({kind:'run',key:''});
    expect(selection('decisions','original',q)).toEqual({kind:'decision',key:'original'});
    expect(selection('review',undefined,convertToParamMap({}))).toEqual({kind:'workspace',key:''});
  });
});
