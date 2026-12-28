import { describe, expect, it } from 'vitest';
import type { Exercise } from '../api';
import { directoryEntry, matches, profile, searchTerms } from './catalogue';

const packages=[
  ['NORTH','North Hall garrison readiness','land','TF-02'],
  ['AIR','Cloud Field airbase readiness','air','POST-01'],
  ['PORT','Blue Quay naval support','maritime','BERTH-01'],
  ['YARD','Glass Yard depot inspection','logistics','depot register'],
  ['LANTERN','Lantern Basin joint muster','multi-domain','Luma'],
  ['TRAIL','Granite motor pool','land','workshop tags'],
  ['BRIDGE','Willow engineer school','land','practice ramp'],
  ['LIFT','Summit aviation support','air','aircrew register'],
  ['RUNWAY','Kestrel airbase readiness','air','lighting'],
  ['REEF','Shoal naval school','maritime','cadet berth'],
  ['DOCK','Tern naval dockyard','maritime','sling certificates'],
  ['DEPOT','Cedar defence stores','logistics','cooling cabinet'],
  ['FLOOD','Alder pump readiness','equipment','pump identifiers'],
  ['FIRE','Juniper fire readiness','equipment','crew register'],
  ['ISLAND','Coral joint handover','multi-domain','joint training station'],
] as const;

describe('Versioned defence readiness catalogue',()=>{
  it('indexes all fifteen distinct packages by their own training evidence and correct domain',()=>{
    const seen=new Set<string>();
    for(const [id,name,domain,evidence] of packages){
      const row={id,name,code:'EX-'+id+'-01',package_version:'1.1.0',status:'open'} as Exercise;
      const entry=directoryEntry(row,'DT_PLANNER');
      expect(entry.brief.illustration).toBe(row.code);
      expect(entry.brief.training?.compare).toBeTruthy();
      expect(entry.brief.training?.check).toBeTruthy();
      expect(matches(entry,searchTerms('defence readiness '+evidence),domain,'open')).toBe(true);
      expect(matches(entry,searchTerms(evidence),'emergency','')).toBe(false);
      seen.add(entry.brief.objective);
    }
    expect(seen.size).toBe(15);
  });

  it('separates clock-based cases from the ten two-pause cases',()=>{
    const guides=packages.map(([id,name])=>profile({name,code:'EX-'+id+'-01',package_version:'1.1.0'}));
    expect(guides.filter(g=>g.training?.schedule)).toHaveLength(10);
    expect(guides.filter(g=>g.training?.captureAtStart).map(g=>g.illustration)).toEqual(['EX-PORT-01','EX-YARD-01']);
    expect(guides.find(g=>g.illustration==='EX-AIR-01')?.training?.capture).toContain('14:07');
    expect(guides.find(g=>g.illustration==='EX-ISLAND-01')?.training?.schedule).toEqual({deadline:55,effort:163});
  });

  it('preserves historical evidence and never assigns a bundled guide by code or title alone',()=>{
    const previous={name:'Flood evacuation',code:'EX-FLOOD-01',package_version:'1.0.0'};
    expect(profile(previous)).toMatchObject({domain:'emergency',historical:true});
    expect(profile(previous).training).toBeUndefined();
    for(const changed of [
      {...previous,package_version:'1.1.0'}, {...previous,name:'Alder pump readiness'},
      {...previous,name:'Custom',package_version:'1.1.0'},
      {name:'Alder pump readiness',code:'EX-AI-ABCDEF12',package_version:'1.1.0'},
    ]){
      expect(profile(changed).illustration).toBe('other');
      expect(profile(changed).training).toBeUndefined();
      expect(profile(changed).change).toBeUndefined();
    }
  });
});
