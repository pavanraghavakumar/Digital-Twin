import { Box3, Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { directorFrame } from './action-view';
import { airborne, battles, pose, simulate, terrain, town, trajectory } from './battles';
import { buildingHalfWidth, settlementLots, streetCentres, streetHalfWidth } from './street-layout';

describe('Clear sightlines in built-up scenes',()=>{
  it.each(battles.filter(b=>town(b)||b.id==='outpost'||b.id==='runway'))(
    '$id keeps models and exchanges clear of every facade',battle=>{
      const buildings=settlementLots(battle).map(({x,z,depth})=>{
        // Include the projected windowsills, roof fittings and the tallest
        // building permitted at this location, independent of the scene seed.
        const top=terrain(battle,x,z)+(town(battle)?14.1:8.1);
        return new Box3(new Vector3(x-buildingHalfWidth,-4,z-depth-.24),
          new Vector3(x+buildingHalfWidth,top,z+depth+.24));
      });
      expect(buildings.length).toBeGreaterThan(0);
      const point=new Vector3(),intersection=new Vector3(),ray=new Ray();
      for(const run of [1,3,11]){
        const sim=simulate(battle,run,[0,1,2,0]);
        const active={...sim,units:sim.units.map(u=>({...u,lost:Infinity}))};
        for(let t=0;t<=battle.seconds;t+=.5)for(const actor of active.units){
          const {x,y,z}=pose(active,actor,t);
          point.set(x,y,z);
          const radius=airborne(actor.kind)?8.5:6.6;
          if(buildings.some(box=>box.distanceToPoint(point)<radius))
            throw new Error(actor.name+' enters a building at '+t);
          if(town(battle)&&!airborne(actor.kind)&&
            !streetCentres.some(centre=>Math.abs(z-centre)+2<streetHalfWidth))
            throw new Error(actor.name+' leaves the road at '+t);
        }
        for(const event of sim.events){
          for(const f of [0,.5,1]){
            const {x,y,z}=trajectory(sim,event,f);
            point.set(x,y,z);
            if(buildings.some(box=>box.distanceToPoint(point)<2))
              throw new Error('Exchange passes through a building at '+event.at);
            if(!town(battle))continue;
            for(const aspect of [1.78,.78]){
              const frame=directorFrame(sim,event.at,aspect,46)!;
              ray.origin.copy(frame.position);
              ray.direction.subVectors(point,frame.position).normalize();
              const length=frame.position.distanceTo(point);
              if(buildings.some(box=>ray.intersectBox(box,intersection)&&
                frame.position.distanceTo(intersection)<length))
                throw new Error('Building blocks the director view at '+event.at);
            }
          }
        }
      }
    });
});
