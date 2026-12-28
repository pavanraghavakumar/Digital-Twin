import { describe, it, expect } from 'vitest';
import type { OriginalReport, Record as InfoRecord, Source, PlanningMappings, Winner } from '../../core/openapi';
import { knownAt, layerClaims } from '../picture/synthetic-layers';
import { queryFilters } from '../picture/service';
import { project } from './information';
import { localBatch } from './intake';
import { verifiedMappings } from './mapping';
import { operational, reconcile } from './service';

const scope={exercise:'scope',generation:'first'};
const event={data_origin:'operational',scope_id:'scope',generation:'first',seq:8,predecessor:5,
  server_at:'2026-12-26T08:00:00Z',topic:'information.reports.received'};
describe('operational information boundaries',()=>{
  it('accepts an atomic batch jump once and recovers gaps and old cursors',()=>{
    expect(reconcile(event,scope,5)).toBe('refresh');
    expect(reconcile(event,scope,8)).toBe('duplicate');
    expect(reconcile(event,scope,9)).toBe('duplicate');
    expect(reconcile(event,scope,3)).toBe('resync');
    expect(reconcile({...event,topic:'resync'},scope,8)).toBe('resync');
    expect(reconcile({...event,topic:'freshness'},scope,8)).toBe('refresh');
    expect(reconcile({...event,scope_id:'foreign'},scope,5)).toBe('resync');
    expect(()=>reconcile({...event,generation:'old'},scope,5)).toThrow();
    expect(()=>operational({...event,data_origin:'synthetic'},'first')).toThrow();
  });
  it('checks link ownership, data quality, sequence, expiry and selected baseline before using a live value',()=>{
    const change={...event,topic:'information.mapping.updated'};
    expect(reconcile(change,scope,5)).toBe('refresh');
    expect(reconcile(change,scope,8)).toBe('duplicate');
    expect(reconcile(change,scope,4)).toBe('resync');
    const status:Winner={field:'status',value:'available',source:'OFFICE',trust:90,quality:80,
      observed_at:event.server_at,received_at:event.server_at,stale_at:'2026-12-26T08:01:00Z',
      confidence:72,sources:1,support:1,freshness:'current',conflict:false,report_id:'report',
      resolution_id:null,head_resolution_id:null};
    const link={source:'OFFICE',business_key:'desk',record_id:'one',name:'Desk',exercise_ref:'TF-02',
      status,version:1,mapping_seq:7,blocked:null,changed:false,captured:null,fingerprint:'a'.repeat(64)};
    const data:PlanningMappings={generation:scope.generation,operation_id:'op',seq:8,server_at:event.server_at,
      baseline_id:'frozen',items:[link],detached:[],
      targets:[{exercise_ref:'TF-02',name:'Team',availability:'known_limited',mapping_seq:7}]};
    expect(verifiedMappings(data,'frozen')).toEqual(data);
    expect(()=>verifiedMappings(data,'another')).toThrow();
    expect(()=>verifiedMappings({...data,seq:7},'frozen',data)).toThrow();
    expect(()=>verifiedMappings({...data,detached:['TF-02']},'frozen')).toThrow();
    expect(()=>verifiedMappings({...data,items:[link,link]},'frozen')).toThrow();
    expect(()=>verifiedMappings({...data,targets:[]},'frozen')).toThrow();
    for(const change of [{quality:101},{confidence:0},{source:'OTHER'},{value:'unknown'},
      {conflict:true},{stale_at:event.server_at},{stale_at:'invalid'}]){
      const row={...link,status:{...status,...change}};
      expect(()=>verifiedMappings({...data,items:[row]},'frozen')).toThrow();
      expect(verifiedMappings({...data,items:[{...row,blocked:'Review evidence'}]},'frozen').items[0]?.blocked)
        .toBe('Review evidence');
    }
  });
  it('accepts local envelopes only for the specific authorised business source',()=>{
    const writer={id:'abc',enabled:true,writable:true,adapter:'business_v1'} as Source;
    const data=JSON.stringify({adapter:'business_v1',reports:[{source_id:'abc'}]});
    expect(localBatch(data,writer).reports.length).toBe(1);
    expect(()=>localBatch(data,{...writer,id:'other'})).toThrow();
    expect(()=>localBatch(data,{...writer,writable:false})).toThrow();
    expect(()=>localBatch(data,{...writer,adapter:'operator_v1'})).toThrow();
    expect(()=>localBatch(data.replace('business_v1','business_v2'),writer)).toThrow();
    expect(()=>localBatch('{"adapter":"business_v1","url":"denied","reports":[{"source_id":"abc"}]}',writer)).toThrow();
  });
  it('keeps the origin and partial or missing locations distinct between areas',()=>{
    const entries=[{id:'one',area:'A',x_m:0,y_m:0},{id:'two',area:'B',x_m:1,y_m:2},
      {id:'three',area:'A',x_m:null,y_m:null}] as InfoRecord[];
    expect(project(entries,'A')).toEqual([{row:entries[0],left:50,top:50}]);
    expect(project(entries,'B')[0]?.row.id).toBe('two');
  });
  it('uses the available extent for sub-metre positions along a single axis',()=>{
    const point=(x_m:number,y_m:number)=>({area:'A',x_m,y_m}) as InfoRecord;
    const origin=point(0,0);
    const horizontal=project([origin,point(.01,0)],'A');
    expect(horizontal.map(p=>p.top)).toEqual([50,50]);
    expect(horizontal[0]?.left).toBeCloseTo(6);
    expect(horizontal[1]?.left).toBeCloseTo(94);
    const vertical=project([origin,point(0,-.01)],'A');
    expect(vertical.map(p=>p.left)).toEqual([50,50]);
    expect(vertical[0]?.top).toBeCloseTo(12);
    expect(vertical[1]?.top).toBeCloseTo(88);
  });
});
describe('authored synthetic layers',()=>{
  it('retains exact and prefix identifiers through URL filtering',()=>{
    expect(queryFilters({ref_prefix:' F11-',exercise_ref:'F11-0001',cursor:'old'})).toEqual({ref_prefix:'F11-',exercise_ref:'F11-0001'});
  });
  it('uses receipt time for visibility and observation time for a winning profile correction',()=>{
    const at=(n:number)=>new Date(n*60000).toISOString();
    const row=(source:string,observed:number,received:number,value:string):OriginalReport=>({
      source,observed_xt:at(observed),received_xt:at(received),values:{availability:value},
      profile:{family:'staff',profile:'status',profile_version:1,layer:'land',area:'A',quality:90,unit:'code'},
      area_id:'A',association:'resolved',association_reason:null,basis:'recorded',data_origin:'synthetic',
      entity_id:'client',external_ref:String(observed),id:source+observed,location_id:null,payload_digest:'digest',
      position:null,receipt_seq:received,shared_ref:'client',source_event_key:source+observed,summary:null,withdraws_id:null,
    });
    const rows=[row('a',1,2,'available'),row('b',2,3,'limited'),row('b',3,8,'available')];
    const early=layerClaims(knownAt(rows,Date.parse(at(7))),'availability',10);
    expect(early?.conflict).toBe(true);
    expect(early?.winner.values['availability']).toBe('limited');
    const late=layerClaims(knownAt(rows,Date.parse(at(8))),'availability',10);
    expect(late?.conflict).toBe(false);
    expect(late?.winner.values['availability']).toBe('available');
  });
});
