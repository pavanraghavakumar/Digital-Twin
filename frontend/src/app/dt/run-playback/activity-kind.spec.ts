import { describe, expect, it } from 'vitest';
import air from '../../../../../fixtures/EX-AIR-01/activities.json';
import bridge from '../../../../../fixtures/EX-BRIDGE-01/activities.json';
import depot from '../../../../../fixtures/EX-DEPOT-01/activities.json';
import dock from '../../../../../fixtures/EX-DOCK-01/activities.json';
import fire from '../../../../../fixtures/EX-FIRE-01/activities.json';
import flood from '../../../../../fixtures/EX-FLOOD-01/activities.json';
import island from '../../../../../fixtures/EX-ISLAND-01/activities.json';
import lantern from '../../../../../fixtures/EX-LANTERN-01/activities.json';
import lift from '../../../../../fixtures/EX-LIFT-01/activities.json';
import north from '../../../../../fixtures/EX-NORTH-01/activities.json';
import port from '../../../../../fixtures/EX-PORT-01/activities.json';
import reef from '../../../../../fixtures/EX-REEF-01/activities.json';
import runway from '../../../../../fixtures/EX-RUNWAY-01/activities.json';
import trail from '../../../../../fixtures/EX-TRAIL-01/activities.json';
import yard from '../../../../../fixtures/EX-YARD-01/activities.json';
import { activityKind, activityLabels, type ActivityKind } from './activity-kind';

describe('activity illustrations',()=>{
  it('uses the saved work descriptions across all built-in exercises, including misleading transport codes',()=>{
    const kinds=(tasks:{code:string;name:string}[])=>tasks.map(a=>activityKind(a.code,a.name));
    const signOff=['review','review','review','report'];
    const handover=['review','review','review','transfer'];
    for(const exercise of [bridge,depot,island,reef,runway,trail])expect(kinds(exercise)).toEqual(signOff);
    for(const exercise of [dock,fire])expect(kinds(exercise)).toEqual(handover);
    // LIFT checks the physical kit contents and seals before checking a receipt.
    expect(kinds(lift)).toEqual(['review','inspect','review','transfer']);
    expect(kinds(flood)).toEqual(['review','review','review','review']);
    expect(kinds(air)).toEqual(['review']);
    expect(kinds(lantern)).toEqual(['brief','brief','brief']);
    expect(kinds(north)).toEqual(['inspect','review','report']);
    expect(kinds(port)).toEqual(['service']);
    expect(kinds(yard)).toEqual(['inspect','review','report']);
  });

  it('chooses the first action in the Pier Watch brief even when the suffixes are identical',()=>{
    const steps=['Prepare safety kits and hand over the equipment',
      'Inspect safety kits and hand over the equipment','Hand over the equipment within 90 minutes'];
    expect(steps.map((name,i)=>activityKind('ACTION-'+(i+1),name))).toEqual(['prepare','inspect','transfer']);
    expect(activityKind('ACTION-1',steps[1])).toBe('inspect');
  });

  it('distinguishes work in place from explicit transport in free-form tasks',()=>{
    const examples:Record<ActivityKind,string[]>={
      prepare:['Gather tools','Task 1: Stage crates for transport','Organise first aid supplies'],
      inspect:['Test pump pressure','Check vehicle brakes','Inspect the aircraft before taxi','Inspect kits and record defects'],
      service:['Repair the launch','Refuel the trucks','Service the engine'],
      transfer:['Load crates','Unload the transport boat','Confirm the kit hand-over','Transfer fuel','Transport crew handover'],
      review:['Review vehicle movements','Check receipts','Verify transport records','Transport vehicle maintenance log'],
      report:['Sign the transfer log','Record inspection results','Document the handover'],
      brief:['Brief the team','Assign personnel','Gather the crews','Deliver a safety briefing to the crew'],
      travel:['Deliver supplies','Transport kits','Move the convoy to the gate','Sail to the pier','Drive trucks across the bridge',
        'Transfer the equipment between depots'],
      progress:['Await instructions','Do not move the trucks','Unknown activity','Delay pending clearance','Hold aircraft',
        'Move the crew on foot','Transport readiness status'],
    };
    for(const [kind,examplesForKind] of Object.entries(examples)){
      for(const name of examplesForKind)expect(activityKind('ACTION-1',name),name).toBe(kind);
    }
    expect(new Set(Object.values(activityLabels)).size).toBe(Object.keys(examples).length);
  });

  it('recognises legacy workstations and falls back safely for ambiguous or missing descriptions',()=>{
    expect(['INSPECT','EQUIP','SERVICE','REPORT'].map(code=>activityKind(code))).toEqual(['inspect','prepare','service','report']);
    for(const code of ['FLY','SAIL','TRANSIT','EVACUATE','ACTION-1','toString','__proto__']){
      expect(activityKind(code,null)).toBe('progress');
      expect(activityKind(code,'  ')).toBe('progress');
    }
    expect(activityKind('SERVICE','No action required')).toBe('progress');
  });
});
