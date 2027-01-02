import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { directorFrame } from './action-view';
import { battles, durationOf, extendedBattle, pose, simulate, snapshot, trajectory } from './battles';
import { exchangeAt, nextExchange, picture, previousExchange } from './picture';
import { snowTracks } from './snow-tracks';

describe('battle playback',()=>{
  it('eases the camera closer and around the subject, even while the subject is stationary',()=>{
    for(const id of ['ridge','strait','canyon']){
      const sim=simulate({...battles.find(b=>b.id===id)!,elimination:true},1,[0,1,2,0]);
      const offset=(t:number)=>{
        const {position,target}=directorFrame(sim,t,1.8,46)!;
        return position.clone().sub(target);
      };
      const start=offset(0),near=offset(1.76);
      expect(near.length()).toBeLessThan(start.length()*.9);
      expect(start.angleTo(near)).toBeGreaterThan(.1);
      expect(offset(.01).length()).toBeCloseTo(start.length(),2);
      expect(offset(1.76)).toEqual(near);
    }
  });

  it('tracks a close subject through each full battle and restores the same shot after a seek',()=>{
    for(const b of battles){
      const sim=simulate({...b,elimination:true},1,[0,1,2,0]);
      const opening=directorFrame(sim,0,1.8,46)!;
      const moments=[0,...sim.events.map(e=>(e.at+e.end)/2),durationOf(sim)];
      for(const t of moments){
        const {target,position}=directorFrame(sim,t,1.8,46)!;
        const subject=sim.units.find(u=>{
          const p=pose(sim,u,t);
          return Math.hypot(target.x-p.x,target.z-p.z)<1&&Math.abs(target.y-p.y)<3;
        });
        if(!subject)throw Error(b.name+' has no camera subject at '+t);
        const range=position.distanceTo(target);
        const limit=subject.kind==='carrier'?29:subject.kind==='bomber'?17.5:
          subject.kind==='frigate'?16.25:subject.kind==='patrol'?6:12.25;
        if(range<4||range>limit)throw Error(b.name+' camera range '+range+' at '+t);
      }
      const phone=directorFrame(sim,0,.8,46)!;
      expect(phone.target).toEqual(opening.target);
      expect(phone.position.distanceTo(phone.target)).toBeGreaterThan(opening.position.distanceTo(opening.target));
      expect(directorFrame(sim,0,1.8,46)).toEqual(opening);
    }
  });

  it('opens on the objective and switches to living units between chapters at the same replay time',()=>{
    const subjects=new Set<string>();
    for(const original of battles)for(const b of [original,extendedBattle(original)]){
      const sim=simulate(b,1,[0,1,2,0]);
      const opening=directorFrame(sim,0,1.8,46)!;
      const key=sim.units.find(u=>u.kind===b.key)!;
      const start=pose(sim,key,0);
      expect([opening.target.x,opening.target.z],b.name).toEqual([start.x,start.z]);
      subjects.add(key.kind);
      for(const phase of sim.phases.slice(1)){
        const t=phase.at-.2;
        const frame=directorFrame(sim,t,1.8,46)!;
        expect(sim.units.some(u=>{
          const point=pose(sim,u,t);
          return u.lost>t&&point.x===frame.target.x&&point.z===frame.target.z;
        }),b.name+' · '+phase.name).toBe(true);
        expect(frame.position.distanceTo(frame.target)).toBeGreaterThan(7);
      }
      expect(directorFrame(sim,0,1.8,46)).toEqual(opening);
    }
    expect(subjects.size).toBe(11);
  });

  it('reconstructs tracks from the trial clock on pause, reverse seek and replay',()=>{
    const b=battles.find(b=>b.id==='snow')!;
    const sim=simulate(b,2,[0,0,0,0]);
    const tracks=snowTracks(sim,()=>2);
    try{
      const g=tracks.mesh.geometry;
      expect(g.drawRange.count).toBe(0);
      tracks.seek(10);
      const early=g.drawRange.count;
      expect(early).toBeGreaterThan(0);
      tracks.seek(b.seconds);
      expect(g.drawRange.count).toBe(g.index!.count);
      expect(g.drawRange.count).toBeGreaterThan(early);
      tracks.seek(10);
      expect(g.drawRange.count).toBe(early);
      tracks.seek(0);
      expect(g.drawRange.count).toBe(0);
      expect(g.getAttribute('position').getY(0)).toBeCloseTo(2.026);
    }finally{tracks.dispose();}
  });
  it('highlights the next exchange even while the previous impact is fading',()=>{
    let overlaps=0;
    for(const b of battles)for(let run=1;run<=20;run++){
      const sim=simulate(b,run,[0,0,0,0]);
      let cursor=0;
      for(const [i,event] of sim.events.entries()){
        const time=nextExchange(sim,cursor)!;
        if(i>0 && sim.events[i-1]!.end+.75>time)overlaps++;
        if(exchangeAt(sim,time)!==event)throw new Error('Wrong exchange in '+b.name+' at '+time);
        cursor=time;
      }
      expect(exchangeAt(sim,b.seconds)).toBeUndefined();
    }
    expect(overlaps).toBeGreaterThan(0);
  });

  it('steps back through the same exchange stops in every domain without changing the trial',()=>{
    for(const b of battles){
      const sim=simulate(b,2,[0,1,2,0]);
      let cursor=0;
      expect(previousExchange(sim,0)).toBeNull();
      expect(previousExchange({...sim,events:[]},b.seconds)).toBeNull();
      for(const event of sim.events){
        const stop=nextExchange(sim,cursor)!;
        expect(previousExchange(sim,stop)).toBe(cursor||null);
        expect(previousExchange(sim,stop+.01)).toBe(stop);
        expect(exchangeAt(sim,stop)).toBe(event);
        cursor=stop;
      }
      expect(previousExchange(sim,b.seconds)).toBe(cursor||null);
    }
  });

  it('frames actual exchanges and never invents one for a projection',()=>{
    const camera=new PerspectiveCamera(46,1,.25,660);
    for(const b of battles){
      const sim=simulate(b,3,[0,1,2,0]);
      const projection={...sim,events:[]};
      expect(directorFrame(projection,2,2,46)).toBeUndefined();
      expect(nextExchange(projection,0)).toBeNull();
      let cursor=0,framed=0;
      for(const event of sim.events){
        const t=nextExchange(sim,cursor)!;
        expect(t>cursor && event.at<t && t<event.end).toBe(true);
        cursor=t;
        for(const aspect of [1,1.7,2.6]){
          camera.aspect=aspect;camera.updateProjectionMatrix();
          const {position,target}=directorFrame(sim,t,aspect,46)!;
          camera.position.copy(position);camera.lookAt(target);camera.updateMatrixWorld();
          for(const id of [event.source,event.target]){
            const unit=sim.units[id]!;
            const {x,y,z}=pose(sim,unit,t);
            const screen=new Vector3(x,y+1,z).project(camera);
            if(Math.max(Math.abs(screen.x),Math.abs(screen.y),Math.abs(screen.z))>=1)
              throw Error(b.name+' out of frame at '+t+' with '+unit.name);
          }
          for(const f of [0,.5,1]){
            const {x,y,z}=trajectory(sim,event,f);
            const ndc=new Vector3(x,y,z).project(camera);
            if(Math.max(Math.abs(ndc.x),Math.abs(ndc.y),Math.abs(ndc.z))<1)framed++;
          }
        }
      }
      expect(framed,b.name).toBe(sim.events.length*9);
      expect(nextExchange(sim,cursor)).toBeNull();
    }
  });

  it('keeps live blueprint labels inside the map and apart from names and models',()=>{
    for(const b of battles){
      const sim=simulate(b,1,[0,1,2,0]);
      for(let t=0;t<=b.seconds;t+=2){
        const {hp}=snapshot(sim,t);
        for(const view of ['angled','top'] as const){
          const units=picture(sim,t,hp,view).units.filter(u=>u.alive);
          for(const {label} of units){
            const {x,y}=label;
            if(x<12||x>348||y<9||y>193||
              units.some(u=>Math.abs(u.x-x)<19&&Math.abs(u.y-y)<15)||
              units.some(u=>u.label!==label&&Math.abs(u.label.x-x)<24&&Math.abs(u.label.y-y)<17)){
              throw new Error('Overlapping label in '+b.name+' at '+t+' in '+view);
            }
          }
        }
      }
    }
  });
});
