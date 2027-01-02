import * as T from 'three';
import { deckDelay, pose, type Event, type Simulation, type Unit } from './battles';
import { craft } from './models';
import type { SoldierKits } from './soldier';
import { animateWalker, type PatrolBurst } from './patrol';

// Ship-local stations leave the carrier runway, parked aircraft, bridge
// and aft landing circle clear. All figures share the ship's status.
export function stations(unit:Unit){
  if(unit.kind==='carrier')return [[1.6,1.72],[3,1.85],[4.48,1.72],[-4.6,1.65],[-3.2,1.8],[-1.9,1.63]] as const;
  const bow=[[2.6,1.04],[3.68,.72],[2.6,-1.04],[3.68,-.72]] as const;
  return unit.kind==='cutter'?bow:[...bow,[-4.25,.89],[-4.25,-.89]] as const;
}

export function deckCrew(unit:Unit,hull:T.Group,shadowMap?:T.Texture,kits?:SoldierKits){
  const carrier=unit.kind==='carrier';
  const deck=new T.Group();
  deck.position.y=carrier?1.448:1.098;
  hull.add(deck);
  const figures=craft({...unit,kind:'patrol'},4,kits);
  figures.hull.geometry.dispose();
  figures.hull.material.dispose();
  const sailors=stations(unit).map(([x,z],i)=>{
    const source=figures.walkers[i%4]!;
    // Aft lookouts share geometry with the first pair, with independent joints.
    const copy=(group:T.Group)=>group.clone();
    const walker=i<4?source:(()=>{
      const root=new T.Group(),chest=copy(source.chest),legs=source.legs.map(copy);
      const joints=(g:T.Group)=>g.children.filter(v=>v instanceof T.Group) as T.Group[];
      const knees=legs.flatMap(joints);
      root.add(chest,...legs);
      const head=chest.getObjectByName('head') as typeof source.head;
      return {root,chest,head,legs,knees,boots:knees.flatMap(joints),arms:joints(chest)};
    })();
    deck.add(walker.root);
    walker.root.scale.setScalar(carrier?.43:unit.kind==='cutter'?.61:.54);
    walker.root.position.z=z;
    return {walker,x,z};
  });
  const smooth=T.MathUtils.smoothstep;
  // A single instanced mesh follows the crew in the ship's local frame.
  // It stays on the deck as the hull rolls, even with shadow maps disabled.
  const contact=shadowMap?new T.InstancedMesh(
    new T.PlaneGeometry(.69,.44).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({map:shadowMap,color:'#0c121a',opacity:.69,transparent:true,
      depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}),sailors.length):undefined;
  const transform=new T.Matrix4();
  if(contact)deck.add(contact);
  return {deck,update(sim:Simulation,t:number,reduced:boolean,bursts:PatrolBurst[]){
    deck.visible=t<unit.lost;
    if(!deck.visible)return;
    const outgoing=sim.events.find(e=>e.source===unit.id&&t>=e.at-1&&t<e.at+1.26);
    const incoming=sim.events.find(e=>e.target===unit.id&&t>=e.at&&t<e.end+.72);
    const aim=(event:Event)=>{
      const point=pose(sim,sim.units[event.target]!,event.end);
      return hull.worldToLocal(new T.Vector3(point.x,point.y+1.5,point.z));
    };
    const target=outgoing?aim(outgoing):null;
    for(const [i,{walker,x,z}] of sailors.entries()){
      const phase=unit.id*2.5+i*1.63;
      const age=outgoing?t-outgoing.at-deckDelay(i):Infinity;
      const active=target&&x>0?smooth(age,-.71,-.08)*(1-smooth(age,.23,.7)):0;
      const duck=incoming?smooth(t-incoming.at,0,.34)*(1-smooth(t-incoming.end,.13,.66)):0;
      const sway=reduced?0:Math.sin(t*.94+phase);
      const aimYaw=target?T.MathUtils.clamp(Math.atan2(z-target.z,target.x-x),z>0?-1.3:-.24,z>0?.24:1.3):0;
      const watch=-Math.sign(z)*(.54+sway*.31);
      walker.root.rotation.y=watch*(1-active)+aimYaw*active;
      const ageOfShot=age>.21?age-.21:age;
      const flash=active>.46&&ageOfShot>=0&&ageOfShot<.19&&!reduced;
      const recoil=flash?Math.sin(Math.sqrt(ageOfShot/.19)*Math.PI):0;
      const step=reduced?0:Math.sin(t*1.24+phase);
      const frame={
        x:x+.085*step*(1-active),stride:.14*step*(1-active),gait:undefined,
        bend:(.51+.35*sway+.44*duck)*(1-active)+.08*active,
        present:active,lean:-.13-.22*duck*(1-active)+recoil*.074,turn:0,recoil,
        elevation:target?Math.min(.55,Math.atan2(target.y-deck.position.y-.72,Math.hypot(target.x-x,target.z-z)))+.04:0,
        burst:flash?{origin:new T.Vector3(),axis:new T.Vector3(),smoke:new T.Vector3(),age:ageOfShot}:undefined,
      };
      const burst=animateWalker(walker,frame);
      contact?.setMatrixAt(i,transform.makeTranslation(frame.x-.04,.002,z));
      if(burst){
        burst.size=walker.root.scale.x*hull.scale.x;
        burst.origin.copy(burst.tip);
        burst.axis.copy(burst.direction);
        burst.smoke.copy(burst.tip).addScaledVector(burst.direction,.15+ageOfShot*.33);
        bursts.push(burst);
      }
    }
    if(contact)contact.instanceMatrix.needsUpdate=true;
  }};
}

// Keep the camera on the starboard pair through roll and pitch. The
// position comes from replay time so a paused shot and a rewind match.
export function deckCamera(group:T.Group,carrier:boolean,t:number,ratio:number){
  const sweep=Math.sin(t*.53);
  const target=group.localToWorld(new T.Vector3(carrier?3.15:3.3,carrier?1.92:1.65,carrier?1.69:.78));
  const offset=new T.Vector3(1.55+1.35*sweep,.61+.33*Math.cos(t*.47),carrier?3.56:2.98-.32*sweep)
    .multiplyScalar(group.scale.x*ratio).applyQuaternion(group.quaternion);
  return {target,position:target.clone().add(offset)};
}
