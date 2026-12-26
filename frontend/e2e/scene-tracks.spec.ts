import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SceneIndex, type Scene, type Visual } from '../src/app/dt/geography/playback';
import { transportReturn } from '../src/app/dt/geography/environment';

function pose(row:Visual){
  return {key:row.actor.actor_key,position:row.pose,visible:row.visible,clip:row.state.clip,
    attachment:row.state.attachment,parent:row.state.parent,source:row.state.source_ref,caption:row.caption};
}

for(const code of ['EX-AIR-01','EX-PORT-01'] as const){
  test(code+' · seeking through the packaged scene preserves poses, bindings and source IDs',()=>{
    const raw=readFileSync(resolve('../fixtures',code,'scene.json'),'utf8');
    const scene=JSON.parse(raw) as Scene;
    const air=code==='EX-AIR-01';
    const count=air?42:34;
    const index=new SceneIndex(scene);
    const frame=(time:number)=>index.sample(time,'scripted',scene.area,{});
    const checkpoints=air?[13,27,43,52,65,90]:[25,38,44,52,56,90];
    const original=new Map<number,ReturnType<typeof pose>[]>();
    const actors=frame(0);
    expect(actors).toHaveLength(count);
    expect(new Set(actors.map(v=>v.actor.actor_key)).size).toBe(count);
    expect(actors.filter(v=>v.model.category==='person')).toHaveLength(8);
    expect(actors.filter(v=>v.model.category==='vehicle')).toHaveLength(air?8:9);
    for(let i=0;i<=scene.duration*2;i++){
      const time=i/2;
      const state=frame(time);
      const missing=state.filter(v=>!v.pose || !v.pose.every(Number.isFinite) || !v.caption || !v.state.source_ref ||
        v.field!==null || (v.state.parent && !state.some(parent=>parent.actor.actor_key===v.state.parent)));
      expect(missing.map(v=>v.actor.actor_key),'unbound at '+time+'s').toEqual([]);
      if(checkpoints.includes(time))original.set(time,state.map(pose));
    }
    for(const time of [...checkpoints].reverse().concat([checkpoints[1]!,checkpoints[3]!,90])){
      const paused=index.sample(time,'scripted',scene.area,{paused:true});
      expect(paused.map(pose)).toEqual(original.get(time));
      expect(paused.every(v=>!v.animate)).toBe(true);
      const reduced=index.sample(time,'scripted',scene.area,{reduced:true});
      expect(reduced.every(v=>!v.animate && v.caption===v.state.still)).toBe(true);
      expect(reduced.map(v=>v.state.source_ref)).toEqual(paused.map(v=>v.state.source_ref));
    }
    const actor=(t:number,key:string)=>frame(t).find(v=>v.actor.actor_key===key)!;
    if(air){
      expect(actor(13,'PILOT-1').state.parent).toBe('JET-01');
      expect(actor(27,'JET-01').state.clip).toBe('takeoff');
      expect(actor(27,'JET-01').pose![2]).toBe(0);
      expect(actor(35,'JET-01').pose![2]).toBe(19);
      expect(actor(27,'UTILITY').state.clip).toBe('hover');
      expect(actor(43,'IMAGERY').state.clip).toBe('operate');
      expect(actor(90,'JET-01').pose![2]).toBe(0);
      const extension=new SceneIndex(transportReturn(scene));
      const end=()=>extension.sample(130,'scripted',scene.area,{}).map(pose);
      const returned=end();
      expect(returned.find(v=>v.key==='LIFT')?.clip).toBe('parked');
      for(const t of [120,55,100,13])extension.sample(t,'scripted',scene.area,{});
      expect(end()).toEqual(returned);
    }else{
      expect(actor(38,'TUG').state.clip).toBe('moored');
      expect(actor(44,'SUB').pose![2]).toBe(-9);
      expect(actor(56,'SUB').pose![2]).toBe(0);
      expect(actor(52,'CRANE').state.clip).toBe('lift');
      expect(actor(52,'DECK-PLANE').state.parent).toBe('CARRIER');
      expect(actor(90,'CRANE').state.clip).toBe('idle');
    }
    expect(scene).toEqual(JSON.parse(raw));
  });
}
