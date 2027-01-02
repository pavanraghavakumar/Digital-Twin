import * as T from 'three';
import { Kit, Materials, amber, charcoal, steel } from '../exercise-scene/kit';
import { taskModel } from '../exercise-scene/task-model';
import { naval, sea, terrain, type Battle, type Unit } from '../encounters/battles';
import type { WorkPad } from './scene';

/** A stationary maintenance platform, or a quay on water. The environment's
 * original model is parked behind the crew. Its pose has no schedule clock. */
export function workPad(palette:Materials,at:WorkPad,battle:Battle,unit:Unit,asset:T.Group){
  const work=taskModel(palette,at.kind,at.staff),pad=new Kit(palette);
  const marine=sea(battle),afloat=naval(unit.kind);
  const depth=afloat?2.6:8.8,back=1.3-depth;
  const deck=marine?.94:Math.max(.62,terrain(battle,at.x,at.z)+.44);
  pad.box(0,1.3-depth/2,12.4,depth,1.6,-1.64,charcoal);
  pad.box(0,1.3-depth/2,12.6,depth,.11,-.11,steel);
  for(const x of [-5.8,5.8]){
    pad.box(x,1.3-depth/2,.085,depth,.018,0,amber);
    if(marine)for(const z of [back+.38,.95]){
      pad.post(x,z,.28,.45,0,charcoal);
      pad.post(x,z,.36,.1,.43,amber);
    }
  }
  for(let x=-5;x<=5;x++)pad.box(x,1.06,.56,.09,.018,0,amber);
  const group=pad.finish();
  group.name='work-area';
  group.position.set(at.x,deck,at.z);
  // A patrol is a group of animated people, not a static prop. Render only
  // the operators on that pad, within the staffing limit.
  asset.visible=unit.kind!=='patrol';
  if(asset.visible){
    const bounds=new T.Box3().setFromObject(asset),span=bounds.getSize(new T.Vector3());
    const factor=Math.min(1,(afloat?15:10.6)/span.x,(afloat?5.2:6.1)/span.z);
    asset.scale.multiplyScalar(factor);
    asset.position.set(0,afloat?-deck:-bounds.min.y*factor,afloat?-4.65:-4.05);
  }
  group.add(asset,work.root);
  return {group,work};
}
