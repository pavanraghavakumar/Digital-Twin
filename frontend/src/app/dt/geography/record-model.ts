import { amber, charcoal, Kit, steel, white } from '../exercise-scene/kit';
import { vehicle } from '../exercise-scene/transport';
import type { PlacedObject } from './relief';

// A symbol describes a type of record. It supplies no measured dimensions,
// team, heading, availability, or extra position to the exercise.
export function recordModel(row:Pick<PlacedObject,'kind'|'label'>){
  if(/\b(vehicle|truck|car|transport|van)\b/i.test(row.label))return 'vehicle';
  if(/shelter|barracks/i.test(row.label))return 'shelter';
  if(/observation|lookout/i.test(row.label))return 'observation';
  if(/hall|store|depot|warehouse|workshop/i.test(row.label))return 'stores';
  if(row.kind==='site'||/desk|office|building/i.test(row.label))return 'office';
  return 'equipment';
}

type Model=ReturnType<typeof recordModel>;
const glass=0x203b4c,trim=0x364248,frame=0xc7ccbe,stone=0xa9a999;

function windowBay(k:Kit,x:number,z:number){
  k.box(x,z,2.06,.15,1.74,1.51,trim);
  k.box(x,z+.08,1.88,.07,1.55,1.6,glass);
  k.box(x,z+.12,1.88,.04,.35,2.76,0x668795);
  k.box(x,z+.16,.07,.05,1.55,1.6,frame);
  k.box(x,z+.17,1.89,.05,.07,2.71,frame);
  k.box(x,z+.18,2.22,.42,.12,1.46,frame);
}

// A towable cabin, unfolded stairs and a raised glazed booth. Both axles
// sit under the cabin and the four corner jacks land on the hardstand.
function mobilePost(k:Kit){
  const panel=0x9dada1;
  k.box(0,0,8.8,3.61,.36,.82,charcoal);
  k.box(0,0,8.48,3.48,2.74,1.18,panel);
  k.box(0,0,8.8,3.74,.2,3.92,trim);
  for(const side of [-1,1]){
    const z=side*1.82;
    for(const x of [-3.91,3.91]){
      k.post(x,z,.64,.15,0,steel);
      k.post(x,z,.17,1.25,.15,frame);
      k.box(x,z,.3,.35,.5,.92,amber);
    }
    for(const x of [-1.54,-.25])k.at(x,z,0,Math.PI/2,()=>{
      k.part('drum',0,0,.99,.99,.49,.25,charcoal,0,Math.PI/2);
      k.part('drum',-side*.25,0,.61,.61,.12,.435,steel,0,Math.PI/2);
      k.part('drum',-side*.32,0,.32,.32,.09,.45,trim,0,Math.PI/2);
    });
    for(const x of [-2.48,-.33,1.4]){
      k.box(x,z,1.59,.15,1.16,2.26,trim);
      k.box(x,z+side*.08,1.4,.055,.99,2.36,glass);
      k.box(x,z+side*.12,1.4,.055,.17,3.18,0x77929b);
    }
    k.box(0,z,8.42,.1,.17,1.58,0xe1b757);
    for(const x of [-2.77,2.77])k.post(x,side*1.33,.18,1.56,4.08,steel);
    k.box(0,side*1.35,5.98,.17,1.52,4.34,glass);
    for(const x of [-2.93,-.98,.98,2.93])k.box(x,side*1.47,.13,.12,1.63,4.28,frame);
    k.box(side*2.92,0,.16,2.8,1.52,4.34,glass);
  }
  k.box(0,0,6.18,3.05,.35,4.09,trim);
  k.box(0,0,6.54,3.36,.23,5.86,frame);
  k.box(3.03,1.87,1.29,.17,2.41,1.18,trim);
  k.box(3.03,1.98,1.07,.08,2.27,1.19,frame);
  k.box(3.03,2.04,.8,.09,.83,2.46,glass);
  for(let i=0;i<6;i++){
    k.box(3.03,2.31+i*.41,1.61,.43,.16,1.02-i*.2,steel);
    if(i===0||i===5)for(const x of [2.23,3.83])k.post(x,2.31+i*.41,.082,1.07,1.06-i*.2,amber);
  }
  for(const x of [2.23,3.83])k.part('block',x,3.335,2.34,.1,.095,1.58,amber,Math.PI/2,.454);
  k.post(-3.72,-1.07,.21,3.78,4.1,steel);
  k.post(-3.72,-1.07,.25,.32,7.88,amber);
  k.link([-4.35,1.3],[-6.7,0],.18,.19,.82,steel);
  k.link([-4.35,-1.3],[-6.7,0],.18,.19,.82,steel);
  k.post(-6.7,0,.25,.92,0,trim);
}

function building(k:Kit,type:'shelter'|'stores'|'office'){
  const siding=type==='shelter'?0xbab190:type==='stores'?0x9caaad:0xd4d2bd;
  const metal=type==='shelter'?0x536053:type==='stores'?0x495863:0x405b65;
  const bay=type==='stores';
  k.box(0,0,14.15,9.16,.38,0,stone);
  k.box(0,0,13.25,8.46,.55,.36,0x6d7772);
  k.box(0,0,13.1,8.35,3.88,.87,siding);
  for(const sign of [-1,1]){
    k.at(0,0,0,sign===1?0:Math.PI,()=>{
      for(let i=-12;i<=12;i++)k.box(i*.52,4.18,.043,.055,3.72,.91,0x878b7d);
      for(const x of [-6.52,-2.28,2.28,6.52])k.box(x,4.19,.19,.16,4.25,.44,metal);
      for(const x of [-4.37,4.37])windowBay(k,x,4.22);
      if(bay){
        k.box(0,4.21,4.15,.17,3.68,.38,trim);
        for(let i=0;i<14;i++)k.box(0,4.31,3.86,.08,.224,.4+i*.244,0x879393);
      }else{
        k.box(0,4.22,2.13,.18,3.28,.38,trim);
        for(const s of [-1,1]){
          k.box(s*.49,4.33,.94,.09,3.03,.4,metal);
          k.box(s*.49,4.39,.71,.05,1.31,1.88,glass);
          k.box(s*.16,4.46,.07,.09,.58,1.59,white);
          k.post(s*1.54,5.43,.09,3.69,0,steel);
        }
        k.box(0,5.02,3.5,1.78,.16,3.63,metal);
        k.box(0,5.88,3.5,.085,.075,3.72,frame);
      }
      k.box(0,5.01,4.31,1.9,.17,0,stone);
      k.box(0,4.79,4.31,1.48,.18,.17,0xbdbdb0);
      for(const x of [-2.06,2.06]){
        k.post(x,5.92,.18,1.19,0,amber);
        k.post(x,5.92,.19,.24,.82,trim);
      }
      k.box(0,4.23,13.93,.21,.26,4.5,trim);
    });
    k.at(0,0,0,sign*Math.PI/2,()=>{
      for(const x of [-1.97,1.97])windowBay(k,x,6.57);
      for(const x of [-4.15,4.15])k.post(x,6.67,.14,4.4,.33,metal);
    });
    if(type==='office')continue;
    // A low pitched, ribbed standing-seam roof. The overlap at the ridge
    // closes the gap at glancing camera angles.
    const slope=.247;
    k.part('block',0,sign*2.25,4.74,13.91,.24,5.12,metal,Math.PI/2,sign*slope);
    for(let i=-9;i<=9;i++)k.part('block',i*.73,sign*2.25,4.74,.062,.08,5.35,0x899488,Math.PI/2,sign*slope);
    for(const x of [-6.95,6.95])k.part('block',x,sign*2.25,4.79,.14,.29,5.11,trim,Math.PI/2,sign*slope);
  }
  if(type==='office'){
    k.box(0,0,14.1,9.1,.31,4.71,trim);
    k.box(0,0,13.63,8.64,.12,5.02,stone);
    for(const side of [-1,1]){
      k.box(0,side*4.42,14.1,.24,.38,5.02,frame);
      k.box(side*6.95,0,.2,8.67,.38,5.02,frame);
    }
    k.box(-3,-1.42,2.98,1.61,.79,5.14,frame);
    for(const x of [-3.72,-2.28]){
      k.post(x,-1.42,1.12,.09,5.93,trim);
      k.post(x,-1.42,.31,.11,6,steel);
    }
    k.box(2.21,1.15,6.99,4.17,.26,5.14,steel);
    for(let i=0;i<5;i++)for(const z of [.13,2.16])
      k.box(-.53+i*1.37,z,1.32,1.97,.08,5.4,0x304960);
    k.post(4,-2.4,.12,2.85,5.14,steel);
    k.box(4,-2.4,1.51,.1,.12,7.75,frame);
    k.post(4,-2.4,.19,.16,7.99,amber);
    return;
  }
  // Keep the gable below the metal so it cannot protrude through the pitch.
  for(let i=0;i<16;i++)k.box(0,0,13.1,8.3-i*.5,.068,4.68+i*.063,siding);
  k.box(0,0,14,.31,.2,5.79,trim);
  if(type==='shelter'){
    // Flashed steel flues with rain caps and a louvred vent at each end.
    for(const x of [-4.3,4.3]){
      k.post(x,-1.2,.68,.5,5.27,trim);
      k.post(x,-1.2,.42,1.26,5.62,steel);
      k.post(x,-1.2,.44,.14,6.78,charcoal);
      k.post(x,-1.2,.65,.1,6.93,frame);
    }
    for(const sign of [-1,1]){
      k.box(sign*6.58,0,.15,1.31,.54,4.22,trim);
      for(let i=0;i<4;i++)k.box(sign*6.67,0,.07,1.24,.06,4.28+i*.12,frame);
    }
  }
}

export function buildRecordModel(k:Kit,type:Model){
  if(type==='vehicle'){
    // Use the same wheel, chassis and workshop body as the exercise replay.
    k.at(0,0,0,Math.PI,()=>{
      vehicle(k,'truck');
      for(const side of [-1,1]){
        k.box(side*1.255,-1.97,.07,1.45,.11,1.48,0xacb18b);
        k.box(side*1.11,-3.1,.14,.09,.13,1.12,amber);
        k.box(side*1.28,-2.53,.12,.16,.48,1.58,trim);
        k.post(side*.8,-2.63,.09,.08,2.4,amber);
        k.box(side*1.274,-1.61,.06,.29,.06,1.34,trim);
        k.box(side*1.285,-1.27,.045,.035,.71,.96,charcoal);
        k.box(side*1.228,.99,.045,3.81,.067,1.22,frame);
        k.box(side*1.12,-1.26,.39,.42,.07,.47,steel);
        for(const z of [-2,.87,2.28]){
          const across=Math.PI/2;
          k.part('drum',side*1.41,z,.38,.38,.06,.48,steel,0,across);
          k.part('drum',side*1.45,z,.18,.18,.08,.47,trim,0,across);
        }
      }
    });
    return 2.45;
  }
  if(type==='equipment'){
    for(const x of [-2.7,2.7]){
      k.box(x,0,5.26,6.48,3.41,.16,0x7e8059);
      for(const z of [-2.81,2.81])k.box(x,z,5.4,.26,3.76,0,charcoal);
      for(const z of [-1.45,0,1.45])k.box(x,z,5.38,.15,3.73,0,0x525d46);
      k.box(x,3.26,2.4,.05,.74,1.84,frame);
    }
  }else if(type==='observation')mobilePost(k);
  else building(k,type);
  return 1;
}
