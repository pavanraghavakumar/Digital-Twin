import {initialSelection} from './selection';
import {describe,expect,it} from 'vitest';
import {conditions,daylights,drop,environment,groundShadow,normal,rotorTime,transportReturn} from './environment';
import {SceneIndex,type Scene,type State} from './playback';

describe('local training presentation',()=>{
  it('keeps projected shadows on the ground through turns, takeoff and changing light',()=>{
    const day=environment(normal,0).sunPosition;
    const dusk=environment({...normal,daylight:'Dusk'},0).sunPosition;
    const parked=groundShadow([70,40,0,90],day);
    const flying=groundShadow([70,40,15,90],day);
    expect(parked).toEqual([70,.075,-40]);
    expect(flying).toEqual([78,.075,-50]);
    expect(groundShadow([70,40,15,240],day)).toEqual(flying);
    expect(groundShadow([70,40,15,90],dusk)[0]).toBeGreaterThan(flying[0]);
    for(const height of [.01,.1,.69,.7,1,12,24]){
      const [x,y,z]=groundShadow([70,40,height,0],day);
      expect(y).toBe(parked[1]);
      expect((x-70)*day[1]).toBeCloseTo(-height*day[0]);
      expect((z+40)*day[1]).toBeCloseTo(-height*day[2]);
    }
  });
  it('softens direct sunlight under cloud, gives wet surfaces a sheen and cools night lighting',()=>{
    for(const daylight of daylights){
      const clear=environment({...normal,daylight},0);
      for(const weather of conditions.slice(1)){
        const cloudy=environment({...normal,daylight,weather},0);
        expect(cloudy.intensity).toBeLessThan(clear.intensity);
        expect(cloudy.ambient).toBeGreaterThan(clear.ambient);
        expect(cloudy.shadow).toBeLessThan(clear.shadow);
        expect(cloudy.fogFar).toBeGreaterThan(cloudy.fogNear);
        if(cloudy.wet)expect(cloudy.roughness).toBeLessThan(clear.roughness);
      }
    }
    expect(new Set(daylights.map(daylight=>environment({...normal,daylight},0).groundLight)).size).toBe(3);
  });
  it('samples all twelve combinations without an independent animation clock',()=>{
    for(const daylight of daylights)for(const weather of conditions){
      const state={daylight,weather,reduced:false};
      const original=environment(state,18.1);
      expect(original.wet).toBe(weather==='Light rain');
      expect(original.fogNear<80).toBe(weather==='Mist');
      expect(original.ambient).toBeGreaterThan(1);
      expect(drop(17,original.phase)).toEqual(drop(17,environment(state,18.1).phase));
      expect(environment({...state,reduced:true},90).phase).toBe(0);
      expect(original).toEqual(environment(state,18.1));
    }
    expect(environment(normal,0).phase).toBe(0);
  });
  it('retains the 90-second tour and preserves a child through the optional return',()=>{
    const state:State={at:0,duration:90,clip:'climb',start:[1,1,0,0],end:[1,1,18,0],caption:'Departure',still:'Departure',
      parent:null,attachment:null,visible:true,source_ref:'LIFT-0'};
    const actor={actor_key:'LIFT',states:[state],model_key:'transport',basis:'recorded'};
    const scene={id:'cloud-field',start_xt:'2026-12-25T14:00:00Z',data_origin:'synthetic',scale:30,duration:90,
      actors:[actor,{...actor,actor_key:'PILOT',states:[{...state,start:[0,0,0,0],end:[0,0,0,0],parent:'LIFT',attachment:'cockpit'}]}],
      families:[{model_key:'transport',anchors:{cockpit:[0,2,1]}}],
      return_track:[{...state,at:90,duration:40,start:state.end,end:[5,7,0,0]}]} as unknown as Scene;
    const extension=transportReturn(scene);
    expect(scene.duration).toBe(90);expect(extension.duration).toBe(130);
    const index=new SceneIndex(extension);
    expect(index.sample(130,'scripted','CLOUD')[1]?.pose).toEqual([5,9,1,0]);
    expect(index.sample(90,'scripted','CLOUD')[1]?.pose).toEqual([1,3,19,0]);
    expect(()=>transportReturn({...scene,return_track:[state]})).toThrow();
  });
});

it('opens the delayed report station in preference to the secondary observation post',()=>{
  const rows=['POST-02','POST-01'].map(key=>({key,label:key==='POST-02'?'Observation post':'Reporting post',record:null,visual:null}));
  expect(initialSelection('EX-AIR-01',rows,null)).toBe('POST-01');
  expect(initialSelection('EX-AIR-01',rows,'POST-02')).toBe('POST-02');
});

it('integrates a rotor start, cruise and stop without a seek discontinuity',()=>{
  const states=[{at:0,duration:5,clip:'parked'},{at:5,duration:4,clip:'spinup'},{at:9,duration:8,clip:'cruise'},
    {at:17,duration:6,clip:'shutdown'},{at:23,duration:10,clip:'parked'}] as State[];
  expect([5,9,17,23,30].map(t=>rotorTime(states,t))).toEqual([0,2,10,13,13]);
  for(const t of [5,9,17,23])expect(rotorTime(states,t-.000001)).toBeCloseTo(rotorTime(states,t),5);
  expect(rotorTime(states,11)).toBe(4);
});
