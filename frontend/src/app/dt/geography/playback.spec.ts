import { describe, expect, it } from 'vitest';
import { PlayerClock, SceneIndex, receiptEvents, interpolate, position, relative, type Actor, type Family, type Fix, type Scene, type State, type Visual } from './playback';
import { AdaptiveDetail, assignDetails, limits, withinBudget, type Metrics } from './quality';
import { initialSelection } from './selection';

const origin=Date.parse('2026-01-01T09:00:00Z');
const iso=(s:number)=>new Date(origin+s*1000).toISOString();
function fix(t:number, patch:Partial<Fix>={}):Fix {
  return {entity_id:'e',exercise_ref:'mover',report_id:'fix-'+t,area_id:'yard',source:'position',
    x_m:t,y_m:42,z_m:0,orientation:{yaw:0},motion_state:'moving',observed_xt:iso(t),received_xt:iso(t),...patch};
}
function state(patch:Partial<State>={}):State {
  return {at:0,duration:90,start:[0,0,0,0],end:[90,0,0,0],clip:'moving',
    caption:'Moving',still:'Moving still',parent:null,attachment:null,visible:true,source_ref:'cue',...patch};
}
function actor(key:string,states:State[]=[state()]):Actor {
  return {actor_key:key,model_key:'vehicle',role:key,team:'yard',tint:'#331144',height:1,
    basis:'recorded',exercise_ref:key,states};
}
function scene(actors:Actor[]):Scene {
  const model={model_key:'vehicle',category:'vehicle',anchors:{seat:[1,0,2]}} as unknown as Family;
  return {id:'yard',generation:'g',name:'Yard',exercise:'example',domain:'land',area:'yard',
    start_xt:iso(0),scale:30,duration:90,version:'1.0.0',data_origin:'synthetic',layers:['vehicle'],actors,families:[model]};
}

describe('the shared, read-only presentation clock',()=>{
  it.each([['track',60],['scripted',60],['run',120],['lantern',120]] as const)('anchors %s across rates, pauses and uneven frames',(kind,expected)=>{
    let wall=0;
    const clock=new PlayerClock(kind,'pinned/revision',90,[45,5,45,30,12,120,-1],()=>wall);
    expect([clock.playing,clock.position,clock.rate,clock.eventIndex]).toEqual([false,0,1,0]);
    clock.play();wall=2000;clock.speed(2);
    expect(clock.exerciseSeconds).toBe(expected);
    wall=3500;clock.pause();wall+=52000;
    expect(clock.tick()).toBe(5);
    expect(clock.eventIndex).toBe(1);
    clock.step(1);expect(clock.position).toBe(12);
    clock.step(-1);expect(clock.position).toBe(5);
    clock.seek(-30);expect(clock.position).toBe(0);
    clock.play();wall+=65000;expect(clock.tick()).toBe(90);
    expect(clock.playing).toBe(false);
    clock.play();expect(clock.playing).toBe(false);
    clock.reset();expect([clock.position,clock.rate,clock.playing]).toEqual([0,1,false]);
    expect(()=>clock.seek(NaN)).toThrow();
    expect(()=>clock.speed(8)).toThrow();
  });

  it('uses local attachment axes and shortest headings at every seek',()=>{
    expect(interpolate([0,0,0,350],[10,6,0,10],.5)).toEqual([5,3,0,0]);
    expect(relative([10,20,0,90],[0,2,0],[0,0,0,0])).toEqual([12,20,0,90]);
    const a=actor('mover');
    const passenger=actor('passenger',[
      state({duration:5,start:[1,0,0,0],end:[6,0,2,0]}),
      state({at:5,duration:55,parent:'mover',attachment:'seat',start:[0,0,0,0],end:[0,0,0,0],clip:'seated'}),
      state({at:60,duration:30,start:[61,0,2,0],end:[76,0,0,0],clip:'exit'}),
    ]);
    const index=new SceneIndex(scene([passenger,a]));
    for(const t of [7,27,58,24,7]){
      const sample=index.sample(t,'scripted','yard');
      expect(sample).toHaveLength(2);
      expect(sample[0]!.pose![0]).toBeCloseTo(t+1,8);
      expect(sample[0]!.pose!.slice(1)).toEqual([0,2,0]);
    }
    expect(index.sample(90,'scripted','yard')[0]).toMatchObject({animate:false,pose:[76,0,0,0]});
    expect(index.sample(15,'scripted','yard',{reduced:true})[0]).toMatchObject({caption:'Moving still',animate:false});
    a.states[0]!.parent='passenger';a.states[0]!.attachment='seat';
    expect(()=>index.sample(12,'scripted','yard')).toThrow('cycle');
    expect(()=>new SceneIndex(scene([a,a]))).toThrow('catalogue');
  });
});

describe('receipt-aware geographic motion',()=>{
  it('keeps measured and illustrative endpoints separate and never extrapolates',()=>{
    const history=[fix(0),fix(90),fix(90),fix(180)];
    const mid=position(history,'yard',origin+135000);
    expect(mid.pose).toEqual([45,42,0,0]);expect(mid.reported).toEqual([90,42,0,0]);
    expect(mid.illustrative&&mid.moving).toBe(true);
    expect(position(history,'yard',origin+90000,{advanceMs:45000})).toEqual(mid);
    expect(position(history,'yard',origin+450000).pose).toEqual([180,42,0,0]);
    expect(position(history,'yard',origin+450000).moving).toBe(false);
    expect(position(history,'yard',origin+60000).fix?.report_id).toBe('fix-0');
  });
  it('keeps late history out of earlier windows and does not change the current trajectory',()=>{
    const initial=[fix(0),fix(90)];
    const late=fix(60,{received_xt:iso(110),x_m:400});
    for(const at of [100,130,200]){
      expect(position([...initial,late],'yard',origin+at*1000)).toEqual(position(initial,'yard',origin+at*1000));
    }
    expect(position([late],'yard',origin+100000).pose).toBeNull();
    const correction=fix(90,{report_id:'correction',receipt_seq:3,x_m:86});
    expect(position([correction,fix(90)],'yard',origin+95000).reported).toEqual([86,42,0,0]);
  });
  it('stops on disconnection, stale and unspecified positions, jumps and area changes',()=>{
    const points=[fix(0),fix(90)];
    for(const opts of [{offline:true},{fresh:false},{reduced:true}]){
      expect(position(points,'yard',origin+135000,opts)).toMatchObject({moving:false,pose:[90,42,0,0]});
    }
    expect(position(points,'yard',origin+391000).gap).toMatch(/Stale/);
    expect(position([fix(0),fix(360)],'yard',origin+390000).gap).toMatch(/Break/);
    expect(position([fix(0),fix(90,{discontinuity:true})],'yard',origin+100000).gap).toMatch(/Break/);
    for(const patch of [{withdrawn:true},{x_m:null},{area_id:'another'},{orientation:null}]){
      expect(position([fix(0),fix(90,patch)],'yard',origin+110000).pose).toBeNull();
    }
    expect(position([fix(0,{area_id:'another'}),fix(90)],'yard',origin+100000).gap).toMatch(/Break/);
    expect(position([fix(100,{received_xt:iso(99)})],'yard',origin+110000).pose).toBeNull();
  });
  it('stops unsupported equipment motion immediately when the matching work report is missing',()=>{
    const index=new SceneIndex(scene([actor('mover')]),[fix(0,{motion_state:'working'})]);
    expect(index.sample(1,'live','yard',{work:new Map()})[0]).toMatchObject({
      animate:false,caption:'Unknown · no matching current work report'
    });
    expect(index.sample(1,'live','yard',{work:new Map([['mover','Moving']])})[0]).toMatchObject({animate:true});
  });
  it('uses only the active snapshot, an authoritative pause and the actual final pose',()=>{
    const index=new SceneIndex(scene([actor('mover')]),[fix(0),fix(90),fix(2610),fix(2700)]);
    expect(index.sample(4,'live','yard',{current:new Map()})[0]!.pose).toBeNull();
    expect(index.sample(4,'live','yard',{paused:true})[0]).toMatchObject({animate:false,pose:[90,42,0,0]});
    expect(index.sample(90,'track','yard')[0]).toMatchObject({animate:false,pose:[2700,42,0,0]});
    expect(index.sample(4,'track','yard')[0]!.pose).toEqual([30,42,0,0]);
  });
});

describe('post-cull quality budgets',()=>{
  it('promotes a selected distant actor while keeping every excess mover identifiable',()=>{
    const view=Array.from({length:26},(_,i)=>({distance:2*i,
      item:{actor:{actor_key:String(i)},model:{category:i<14?'person':'vehicle'}} as Visual}));
    const details=assignDetails(view,'Low','25');
    expect(details.size).toBe(26);expect(details.get('25')).toBe('near');
    expect(details.get('19')).toBe('proxy');
    expect([...details.values()].filter(d=>d==='proxy')).toHaveLength(12);
    expect([...assignDetails(view,'Medium',null).values()]).not.toContain('proxy');
  });
  it('requires a smooth trial before High and records sustained reductions in order',()=>{
    const profile=new AdaptiveDetail();
    const metrics:Metrics={preset:'Medium',triangles:12000,calls:8,resourceBytes:100000,people:14,vehicles:12,
      objects:53,proxy:0,reduction:0,textureBytes:0,renderBytes:30000};
    expect(profile.set('High')).toBe(false);
    for(let i=0;i<30;i++)profile.observe(20,metrics);
    expect(profile.set('High')).toBe(true);
    for(let i=0;i<60;i++)profile.observe(60,metrics);
    expect(profile.reduction).toBe(5);expect(profile.transitions).toHaveLength(6);
    expect(withinBudget({...metrics,calls:limits.Medium.calls+1})).toBe(false);
    expect(withinBudget({...metrics,resourceBytes:limits.Medium.memory*2**20+1})).toBe(false);
    expect(withinBudget({...metrics,preset:'Low'})).toBe(false);
  });
});


describe('first selection in an authorised area', () => {
  const row = (key: string, name: string, model?: string) => ({
    key, label: name, record: {id: 'record-' + key, name}, visual: model ? {model: {model_key: model}} : null
  });
  const choices = [
    row('tree','Tree'), row('gen','Portable generator 01'), row('post','Observation post 02'),
    row('cargo','Cargo berth'), row('service','Service berth 01')
  ];
  it('uses the documented marker when a 3D model is unavailable', () => {
    expect(initialSelection('EX-YARD-01',choices,null)).toBe('gen');
    expect(initialSelection('EX-AIR-01',choices,null)).toBe('post');
    expect(initialSelection('EX-PORT-01',choices,null)).toBe('service');
    expect(initialSelection('EX-NORTH-01',choices,null)).toBe('tree');
    expect(initialSelection('EX-PORT-01',[],null)).toBeNull();
  });
  it('prefers a valid bookmark, otherwise the local model over a similar label', () => {
    const models = [...choices, row('first','East tower','observation-post')];
    expect(initialSelection('EX-AIR-01',models,'foreign-id')).toBe('first');
    expect(initialSelection('EX-AIR-01',models,'post')).toBe('post');
    expect(initialSelection('EX-AIR-01',models,'record-cargo')).toBe('cargo');
  });
});


describe('seeking confirmed evidence through a subsequent withdrawal',()=>{
  const earlier=fix(0);
  const removed=fix(90,{external_ref:'position-1',withdrawn_xt:iso(120)});
  const next=fix(180,{external_ref:'position-2'});
  const all=[earlier,removed,next];
  it('keeps the fix until withdrawal and never revives the old winner',()=>{
    const clock=new PlayerClock('track','pinned',90,receiptEvents(all,iso(0),30));
    expect(clock.events).toEqual([0,3,4,6,90]);
    expect(position(all,'yard',origin+119999).fix?.report_id).toBe(removed.report_id);
    expect(position(all,'yard',origin+120000)).toMatchObject({pose:null,reported:null,moving:false});
    expect(position(all,'yard',origin+179999).gap).toMatch(/withdrawn/i);
    expect(position(all,'yard',origin+180000)).toMatchObject({pose:[180,42,0,0],moving:false});
    expect(position(all,'yard',origin+180000).gap).toMatch(/Break/);
    expect(position(all,'yard',origin+95000).reported).toEqual([90,42,0,0]);
  });
  it('does not let a losing withdrawal replace a later measurement',()=>{
    expect(position([fix(0,{withdrawn_xt:iso(130)}),fix(90)],'yard',origin+135000))
      .toMatchObject({pose:[90,42,0,0],moving:false});
  });
  it('resolves equal-time reports by source event key, independent of insert order',()=>{
    const winner=fix(90,{source:'Z',external_ref:'a',report_id:'win',receipt_seq:1,x_m:28});
    const losing=fix(90,{source:'A',external_ref:'z',report_id:'lose',receipt_seq:2,x_m:48});
    for(const rows of [[winner,losing],[losing,winner]]){
      expect(position(rows,'yard',origin+100000).reported).toEqual([28,42,0,0]);
      const index=new SceneIndex(scene([actor('mover')]),rows);
      const snapshot=fix(90,{source:'Z',report_id:'win',x_m:28});
      expect(index.sample(4,'live','yard',{current:new Map([['mover',snapshot]])})[0]?.field?.reported)
        .toEqual([28,42,0,0]);
    }
  });
  it('pins a newer live location to the picture winner even if a stale track response differs',()=>{
    const picture=fix(90,{source:'winning-source',report_id:'new-current',x_m:14});
    const index=new SceneIndex(scene([actor('mover')]),[fix(90,{receipt_seq:3})]);
    expect(index.sample(4,'live','yard',{current:new Map([['mover',picture]])})[0]?.field?.reported)
      .toEqual([14,42,0,0]);
  });
});

describe('reduced-motion equivalence',()=>{
  it('keeps captioned scripted stills fixed between cues and holds the real end pose',()=>{
    const guide=actor('guide',[state({duration:5}),state({at:5,duration:85})]);
    const index=new SceneIndex(scene([actor('mover'),guide]));
    const still=(t:number)=>index.sample(t,'scripted','yard',{reduced:true})[0]!;
    expect(still(2).pose).toEqual(still(4.99).pose);
    expect(still(2).phase).toBe(still(4.99).phase);
    expect(still(5).pose).toEqual([5,0,0,0]);
    expect(still(90).pose).toEqual([90,0,0,0]);
  });
  it('keeps evidence breaks visible when animations are disabled',()=>{
    const points=[fix(0,{area_id:'other'}),fix(90)];
    expect(position(points,'yard',origin+100000,{reduced:true}).gap).toMatch(/Break/);
  });
});
