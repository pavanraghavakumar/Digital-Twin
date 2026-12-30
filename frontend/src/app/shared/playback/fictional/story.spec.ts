import { describe, expect, it } from 'vitest';
import type { LanternStoryboard } from '../../../core/openapi';
import type { Story } from '../story-scorecard/score';
import { Viewed, assemble, frameAt, nextStep, type Script } from './story';
import fixture from '../../../../../../fixtures/EX-LANTERN-01/scene.json';

function board(story:Story,vale:number|null=story==='A'?39:null){
  const scene={...fixture,branch:fixture.branches.find(item=>item.key===story)} as unknown as Script;
  const saved={story,milestones:[{team:'Luma',completed_min:37,started_min:30,status:'completed'},
    {team:'Vale',completed_min:vale,started_min:30,status:vale?'completed':'incomplete'}]} as LanternStoryboard;
  return assemble(saved,scene);
}
const actor=(story:Story,time:number,id:string,still=false)=>frameAt(board(story),time,still).actors.find(a=>a.actor.actor_key===id)!;

describe('Lantern viewing coverage',()=>{
  it.each(['A','B'] as const)('guides a paused viewer through gaps, both stories and comparison starting with %s',first=>{
    const viewed=new Viewed(),other=first==='A'?'B':'A';
    const help=(story:Story|null,time=0,playing=false)=>nextStep(story,viewed.snapshot(),time,playing,false,false);
    expect(help(null)).toContain('starts paused');
    expect(help(first)).toContain('Play to start');
    expect(help(first,3,true)).toEqual(help(first,35,true));
    expect(help(first,12)).toContain('Play to resume');
    viewed.credit(first,0,10);
    viewed.credit(first,11,45);
    expect(help(first,45)).toContain('Replay');
    viewed.credit(first,10,11);
    expect(help(first,45)).toContain('Choose Story '+other);
    expect(help(first,0)).toContain('Choose Story '+other);
    viewed.credit(other,0,45);
    expect(help(other,45)).toContain('Compare endings');
    expect(nextStep(other,viewed.snapshot(),45,false,true,false)).toContain('Checking');
    expect(nextStep(null,viewed.snapshot(),45,false,false,true)).toContain('Back to return');
  });
  it.each(['AB','BA'])('unions disjoint intervals in either order %s without inferring seeks',order=>{
    const viewed=new Viewed();
    for(const key of order as Iterable<Story>){
      viewed.credit(key,45,45);viewed.credit(key,0,12);viewed.credit(key,22,45);
      viewed.credit(key,31,44);viewed.credit(key,20,14);
      expect(viewed.seconds(key)).toBe(35);
      expect(viewed.complete(key)).toBe(false);
      viewed.credit(key,10,21.99);
      expect(viewed.complete(key)).toBe(false);
      viewed.credit(key,21.99,22);
      expect(viewed.complete(key)).toBe(true);
    }
    expect(viewed.snapshot()).toEqual({A:true,B:true});
    viewed.clear();
    for(const [a,b] of [[-1,45],[0,46],[NaN,45],[0,Infinity]] as const)viewed.credit('A',a,b);
    expect(viewed.snapshot()).toEqual({A:false,B:false});
  });
  it('covers the full authored event sequence, including the final hold',()=>{
    const viewed=new Viewed();
    for(const key of ['B','A'] as const){
      const cuts=board(key).cuts;
      expect(cuts[0]).toBe(0);expect(cuts.at(-1)).toBe(45);
      cuts.slice(1).forEach((t,i)=>viewed.credit(key,cuts[i]!,t));
      expect(viewed.complete(key)).toBe(true);
    }
  });
});

describe('real Lantern package, sampled without persisted animation state',()=>{
  const a=board('A'),b=board('B'),changed=board('A',41);
  it.each([a,b])('keeps the maintenance drill distinct from an archived battle for story $saved.story',source=>{
    const drill={...source,saved:{...source.saved,package_version:'1.1.0' as const}};
    const original={...source,saved:{...source.saved,package_version:'1.0.0' as const}};
    const signal=frameAt(drill,22.2);
    expect(signal.safetyDrill).toBe(true);
    expect(signal.actors.filter(i=>i.flash).map(i=>i.actor.actor_key)).toEqual(['dusk-1']);
    expect(frameAt(drill,22.2,true).actors.some(i=>i.flash)).toBe(false);
    for(const t of [24.2,25.7,28.2,39,40,45,0]){
      const current=frameAt(drill,t),legacy=frameAt(original,t);
      expect(current.actors.some(i=>i.smoke||i.impact||i.flash)).toBe(false);
      expect(current.actors.map(i=>i.pose)).toEqual(legacy.actors.map(i=>i.pose));
      expect(current.actors.filter(i=>i.clip==='maintenance').map(i=>i.actor.actor_key))
        .toEqual(legacy.actors.filter(i=>i.clip==='damaged').map(i=>i.actor.actor_key));
      expect(current.count).toBe(legacy.count);
    }
    expect(frameAt(original,25.7).actors.some(i=>i.impact&&i.smoke)).toBe(true);
  });
  it('shares every opening pose, crew attachment and forecast through the exact handoff',()=>{
    for(const t of [0,5.5,8,11.99,12,15,17.99,18]){
      expect(frameAt(a,t)).toEqual(frameAt(b,t));
      const crew=actor('A',t,'crew-2'),vehicle=actor('A',t,'dusk-2');
      expect(Math.hypot(crew.pose[0]-vehicle.pose[0],crew.pose[1]-vehicle.pose[1])).toBeLessThan(2);
      expect(crew.pose[2]).toBeGreaterThan(0);
      expect(frameAt(a,t).forecast!==null).toBe(t>=12);
    }
  });
  it('reveals only at second 22 and clears later effects and facts on backward seeks',()=>{
    expect(frameAt(a,21.99).verdict).toBeNull();
    expect(frameAt(b,21.99).verdict).toBeNull();
    expect(frameAt(a,22).verdict).toBe('Both stayed. Forecast correct.');
    expect(frameAt(b,22).verdict).toBe('One left. Forecast wrong.');
    expect(actor('A',22,'dusk-2').pose[1]).toBe(37);
    expect(actor('B',22,'dusk-2').pose[1]).toBe(52);
    expect(actor('A',22.2,'dusk-1').flash).toBeGreaterThan(0);
    expect(actor('A',22.2,'dusk-1',true).flash).toBe(0);
    expect(actor('A',23.2,'luma-1').clip).toBe('shelter');
    expect(actor('A',24.2,'vale-1').clip).toBe('respond');
    expect(actor('B',24.2,'vale-1').clip).toBe('shelter');
    expect(actor('B',25.7,'sunbird-1').impact).toBeGreaterThan(0);
    expect(actor('B',25.7,'sunbird-1').smoke).toBeGreaterThan(0);
    expect(frameAt(b,30).actors.filter(x=>x.damaged).length).toBe(2);
    expect(frameAt(b,0).actors.some(x=>x.damaged||x.smoke||x.flash)).toBe(false);
    expect(frameAt(b,0).forecast).toBeNull();
  });
  it('keeps scripted damage independent of changed A and camera, and holds deadline coordinates through 45',()=>{
    for(const [source,count,affected] of [[a,2,['dusk-1','sunbird-1']],[b,1,['sunbird-1','sunbird-2']],
      [changed,1,['dusk-1','sunbird-1']]] as const){
      expect(frameAt(source,39.99).count).toBeNull();
      const deadline=frameAt(source,40);
      expect(deadline.count).toBe(count);
      expect(deadline.actors.filter(x=>x.damaged).map(x=>x.actor.actor_key).sort()).toEqual(affected);
      for(const time of [40,41,44.99,45]){
        for(const fixed of [true,false]){
          const last=frameAt(source,time,false,fixed);
          expect(last.count).toBe(count);
          expect(last.actors.map(x=>x.pose)).toEqual(deadline.actors.map(x=>x.pose));
        }
      }
    }
    expect(actor('B',42,'vale-2').pose.slice(0,2)).toEqual([21,13]);
    expect(actor('A',42,'vale-2').pose.slice(0,2)).toEqual([68,19]);
    expect(frameAt(changed,41).actors.find(x=>x.actor.actor_key==='vale-2')!.pose[0]).toBeLessThan(68);
  });
});
