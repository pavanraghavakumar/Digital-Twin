import { amber, charcoal, Kit, light, navy, orange, steel, white, type Spot } from './kit';

// Scenery is built into the landscape's shared primitive batches. These props
// have no record keys, activity state or picking targets.
const olive=0x535f49, canvas=0x948e64, windowBlue=0x264953, concrete=0x939c94;
const signs=[-1,1];

export function fence(k:Kit,a:Spot,b:Spot,first:boolean){
  if(first)k.box(...a,.15,.15,1.22,-.08,charcoal);
  k.box(...b,.15,.15,1.22,-.08,charcoal);
  for(const y of [.16,.94])k.link(a,b,.085,.085,y,steel);
}

// Open boom, painted kerb and low glass guard booth on the verge. The long
// side of the booth faces the road. The local origin is the centre of its slab.
export function guardPost(k:Kit){
  k.box(0,0,3.85,2.82,.13,-.13,concrete);
  k.shadow(0,0,3.35,3,.02);
  k.box(0,0,2.4,1.8,1.04,0,olive);
  k.box(0,0,2.38,1.78,.79,1.04,windowBlue);
  k.box(0,0,2.88,2.29,.18,1.83,light);
  k.box(0,0,2.62,2.08,.12,2.01,olive);
  for(const s of signs){
    for(const t of signs)k.box(s*1.15,t*.86,.13,.13,.8,1.04,light);
    k.box(0,s*.89,.09,.09,.79,1.04,light);
    k.post(s*1.61,-1.04,.21,.78,0,amber);
    k.post(s*1.61,-1.04,.22,.21,.39,charcoal);
  }
  k.box(0,-1.24,3.58,.22,.18,0,charcoal);
  for(let i=-2;i<=2;i++)k.box(.72*i,-1.24,.36,.23,.19,0,white);
  k.box(-1.59,-.52,.38,.54,1,0,orange);
  for(let i=0;i<6;i++)k.box(-1.59,-.52,.16,.18,.44,1+i*.44,i%2?orange:white);
}

/** One clear-span shed, with its open side and stand facing local +Z. */
export function hangar(k:Kit,paint:number){
  k.box(0,0,10.3,11,.16,-.16,concrete);
  k.shadow(0,-1.76,11.9,10,.02);
  k.box(0,-1.8,8.84,5.85,2.96,0,light);
  k.box(0,1.15,7.9,.16,2.62,0,windowBlue);
  k.box(0,1.24,7.98,.14,.26,2.53,paint);
  for(const s of signs){
    k.box(s*3.1,1.28,1.64,.18,2.51,0,steel);
    k.box(s*2.32,1.39,.15,.08,2.51,0,white);
    k.box(s*4.43,-1.8,.075,5.43,.64,2.05,windowBlue);
    for(let j=-2;j<=2;j++)k.box(s*4.49,-1.8+j*1.05,.14,.14,2.93,0,paint);
    // Overlapping ribbed panels form a low pitched roof with a ridge cap.
    k.part('block',s*2.32,-1.8,4.84,6.65,.26,3.18,paint,0,-s*.16);
    for(const z of [-4.74,-3.43,-2.12,-.81,.5,1.13])
      k.part('block',s*2.32,z,4.84,.09,.09,3.4,light,0,-s*.16);
    k.box(s*3.89,3.32,.13,3.94,.024,0,white);
    k.box(s*3.28,5.23,1.35,.13,.024,0,white);
    k.post(s*4.28,1.85,.18,.74,0,amber);
  }
  k.box(0,-1.8,7.6,5.76,.24,2.92,light);
  k.box(0,-1.8,5.64,5.76,.18,3.16,light);
  k.box(0,-1.8,2.92,5.76,.24,3.34,light);
  k.box(0,-1.8,.81,6.54,.17,3.64,steel);
  k.box(0,3.42,.16,3.85,.026,0,amber);
  k.box(0,2.71,2.64,.16,.026,0,amber);
}

/** Canvas ridge tents in pairs on a gravel bed with a boarded aisle. */
export function camp(k:Kit){
  k.box(0,0,10.8,11.5,.13,-.13,0xb6ab89);
  k.box(0,0,1.35,11.5,.038,0,canvas);
  for(const x of [-2.97,2.97])for(const z of [-2.74,2.74]){
    const cloth=x*z>0?olive:0x786f49;
    k.shadow(x,z,5.16,5.9,.024);
    k.box(x,z,3.23,4.16,1.05,0,cloth);
    k.box(x,z,1.82,4.16,.51,1.05,cloth);
    k.box(x,z+2.09,1.04,.075,1.38,0,0x293932);
    for(const s of signs){
      k.part('block',x+s*.88,z,2.12,4.62,.14,1.38,cloth,0,-s*.5);
      for(const t of signs)k.post(x+s*1.62,z+t*2.1,.085,1.08,0,canvas);
    }
    k.box(x,z,.14,4.71,.12,1.87,canvas);
  }
}

export function cargo(k:Kit,paint:number){
  k.box(0,0,4.48,1.96,1.73,0,paint);
  for(const s of signs){
    k.box(s*2.24,0,.09,1.96,1.73,0,charcoal);
    for(const t of signs)k.box(s*2.3,t*.53,.06,.08,1.61,.04,light);
    k.box(0,s*.94,4.5,.11,.11,1.66,steel);
  }
  for(let i=-2;i<=2;i++)k.box(i*.79,0,.1,1.78,.08,1.71,paint);
}

// A service rack beside the engineering school or motor pool.
export function workYard(k:Kit){
  k.box(0,0,9,7,.13,-.13,0xb0ac93);
  for(const x of [-2.4,2.4])k.box(x,-1.24,.44,3.24,.32,0,0x765d45);
  for(const z of [-2.24,-1.2,-.16]){
    k.box(0,z,7.28,.94,.13,.32,charcoal);
    k.box(0,z,7.28,.28,.48,.45,steel);
    k.box(0,z,7.28,.94,.13,.93,light);
  }
  for(let i=-2;i<=2;i++){
    k.part('drum',1.49*i,2,1.26,1.26,2.02,-.38,steel,Math.PI/2,Math.PI/2);
    k.part('drum',1.49*i,2,.93,.93,2.05,-.395,charcoal,Math.PI/2,Math.PI/2);
  }
}

export function waterStore(k:Kit){
  k.box(0,0,9,6.5,.14,-.14,concrete);
  for(const x of [-2.05,2.05]){
    k.shadow(x,0,4.85,5.25,.015);
    k.post(x,0,3.65,2.61,0,steel);
    k.post(x,0,3.69,.5,1.66,0x328e9f);
    k.post(x,0,3.78,.18,2.61,light);
    k.post(x,0,1.15,.22,2.79,charcoal);
    k.post(x,2.16,.31,1.09,0,orange);
    k.box(x,1.9,.23,.56,.23,.87,orange);
  }
  k.box(0,2.16,4.12,.25,.23,.87,orange);
}

/** A piled quay or jetty. The deck and all mooring details meet at y = 0. */
export function jetty(k:Kit,w:number,d:number){
  k.box(0,0,w,d,.31,-.31,0x90999a);
  for(const s of signs){
    k.box(s*(w/2-.26),0,.14,d-.2,.027,0,amber);
    for(const t of signs){
      k.post(s*(w/2-.49),t*(d/2-.58),.34,.72,-.3,charcoal);
      k.post(s*(w/2-.49),t*(d/2-.58),.46,.12,.41,light);
      k.box(s*w/2,t*d*.2,.25,.93,.51,-.37,navy);
    }
  }
}
