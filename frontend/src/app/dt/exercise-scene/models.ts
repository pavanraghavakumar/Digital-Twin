import { amber, charcoal, Kit, light, navy, ocean, orange, pool, steel, white } from './kit';
import { landscapes, type Asset, type Landscape, type Site } from './locations';

const signalRed=0xc04430;
export const tones={working:0x33c9fc,ready:0x35d9a4,warning:0xffab38,pending:0xd7e0eb,unknown:0x9eb4c6};

/** Roster details share one instanced kit. One unit represents ten local metres. */
export function rosterModel(k:Kit,area:Landscape,p:Site,s:number) {
  if(p.resource==='team'){
    for(const [x,z] of [[-.26,.13],[.26,.13],[0,-.29]] as const) {
      k.post(x*s,z*s,.31*s,.52*s,0,navy);
      k.post(x*s,z*s,.36*s,.23*s,.28*s,orange);
      k.post(x*s,z*s,.31*s,.24*s,.53*s,amber);
    }
    return .77*s;
  }
  if(p.resource==='waypoint'){
    k.post(0,0,.74*s,.13*s,0,charcoal);
    k.post(0,0,.1*s,1.35*s,.1*s,steel);
    k.box(.26*s,0,.56*s,.08*s,.4*s,1.01*s,amber);
    return 1.45*s;
  }
  if(area==='REEF'||area==='ISLAND'){
    k.box(0,0,.65*s,1.36*s,.21*s,0,navy);
    k.box(0,0,.59*s,1.19*s,.09*s,.21*s,white);
    k.box(0,-.12*s,.4*s,.53*s,.26*s,.3*s,ocean);
    k.box(0,-.12*s,.48*s,.62*s,.075*s,.56*s,white);
    return .635*s;
  }
  if(area==='LIFT'){
    k.box(0,0,.46*s,1.19*s,.35*s,.12*s,white);
    k.box(0,-.29*s,.48*s,.42*s,.26*s,.14*s,ocean);
    k.post(0,0,.1*s,.25*s,.46*s,navy);
    for(const yaw of [0,Math.PI/2])k.box(0,0,1.55*s,.075*s,.05*s,.71*s,charcoal,yaw);
    return .76*s;
  }
  k.box(0,0,.74*s,1.43*s,.24*s,.05*s,charcoal);
  k.box(0,.21*s,.75*s,.92*s,.39*s,.28*s,white);
  k.box(0,-.45*s,.72*s,.37*s,.31*s,.29*s,ocean);
  k.box(0,-.45*s,.73*s,.44*s,.08*s,.6*s,amber);
  return .68*s;
}

function vehicle(k:Kit,type:Asset){
  const van=type==='shuttle'||type==='rescue', length=van?4.5:6.6, width=van?2.3:2.65;
  const front=1.03-length/2, paint=type==='rescue'?orange:type==='shuttle'?amber:type==='van'?white:navy;
  k.shadow(0,0,width*1.45,length*1.26);
  k.box(0,0,width,length,.55,.4,charcoal);
  k.box(0,front,width,1.94,.82,.85,paint);
  k.box(0,front+.08,width-.1,1.7,.7,1.65,navy);
  k.box(0,front+.08,width,1.77,.13,2.35,paint);
  k.box(0,front-.91,.15,.12,.8,1.6,steel);
  k.box(0,front,1.12,.32,.23,2.48,type==='rescue'?pool:amber);
  if(type==='tanker'){
    k.part('drum',0,.87,2.32,2.32,1.75,.87,orange);
    for(const z of [-.2,2.03]){
      k.post(0,z,2.4,1.77,.9,orange);k.post(0,z,2.43,.3,1.71,white);
    }
  }else{
    k.box(0,1,width,length-2.1,1.7,.9,van?paint:type==='van'?white:0x899772);
    k.box(0,1,width+.03,length-2.08,.38,1.7,van?navy:ocean);
    if(type==='van')k.box(0,-.24,1.5,.93,.42,2.6,steel);
  }
  for(const s of [-1,1]){
    k.box(s*.81,-length/2,.53,.11,.24,1.02,white);
    for(const z of [front,length/2-.98]){
      k.part('drum',s*width*.49,z,1.05,1.05,.28,.39,0x142933,0,Math.PI/2);
      k.part('drum',s*(width*.49+.15),z,.47,.47,.07,.49,light,0,Math.PI/2);
    }
  }
}

function rotorcraft(k:Kit){
  k.part('rock',0,-.6,2.7,4.5,2.4,.48,white);
  k.part('rock',0,-1.48,2.53,2.7,1.86,.92,navy);
  k.box(0,2.6,.4,4.65,.52,1.35,orange);
  k.box(0,4.46,2.12,.58,.12,1.66,white);
  k.box(0,4.66,.15,.9,1.38,1.51,orange);
  k.post(0,-.25,.33,.95,2.42,charcoal);
  for(const s of [-1,1]){
    for(const z of [-1.23,.61])k.post(s*.79,z,.12,1.1,.04,steel);
    k.box(s*.79,-.36,.16,3.8,.13,.01,charcoal);
  }
  for(const angle of [.44,.44+Math.PI/2])k.at(0,-.25,3.38,angle,()=>{
    k.box(0,0,8.65,.24,.08,0,charcoal);
    for(const s of [-1,1])k.box(s*4.16,0,.35,.25,.1,0,amber);
  });
}

function aeroplane(k:Kit){
  k.box(0,.2,1.38,8.6,1.06,.68,white);
  k.part('rock',0,-3.55,1.58,2.76,1.43,.49,white);
  k.box(0,-2.77,1.44,1.4,.78,1.25,navy);
  k.box(0,-.53,11.4,1.47,.24,1.91,white);
  k.box(0,3.6,4,.97,.18,1.55,white);
  k.box(0,3.75,.22,1.31,1.5,1.5,orange);
  for(const s of [-1,1]){
    k.box(s*5.4,-.53,.64,1.49,.28,1.9,orange);
    k.box(s*2.12,-.71,.86,1.92,.78,1.3,steel);
    k.box(s*2.12,-1.69,.12,.11,2.3,.49,charcoal);
    k.post(s*.58,.8,.15,1.1,.05,steel);
    k.box(s*.58,.8,.26,.65,.53,0,charcoal);
  }
}

function vessel(k:Kit,type:Asset){
  const ferry=type==='ferry', cargo=type==='skiff';
  const w=ferry?4.15:3.1,d=ferry?9:6.35;
  k.box(0,0,w,d,.95,.03,navy);
  k.box(0,0,w+.07,d+.08,.24,.86,orange);
  k.box(0,0,w*.94,d,.2,1.1,light);
  k.part('rock',0,-d*.43,w*1.12,d*.65,1.27,.14,navy);
  k.box(0,-d*.19,w*.82,d*.35,.71,1.3,white);
  k.box(0,-d*.19,w*.79,d*.33,.59,2.01,navy);
  k.box(0,-d*.19,w*.89,d*.38,.24,2.6,white);
  k.post(0,-d*.19,.12,1.23,2.82,steel);
  k.box(.25,-d*.19,.55,.1,.36,3.66,amber);
  for(const s of [-1,1]){
    k.box(s*w*.44,.13,.08,d*.89,.32,1.27,white);
    if(ferry||cargo)k.box(s*w*.21,d*.25,w*.32,d*.32,.76,1.31,s>0?ocean:amber);
  }
}

export function shelter(k:Kit,x:number,z:number,paint:number){
  k.box(x,z,3.95,2.75,1.46,.26,white);
  k.part('roof',x,z,4.28,3.06,.95,1.71,paint);
  k.box(x+.51,z+1.4,.82,.12,1.29,.28,navy);
  k.box(x-.78,z+1.42,1.03,.11,.51,.94,ocean);
}

export function warehouse(k:Kit,x:number,z:number,paint:number){
  k.box(x,z,6.1,4.6,2.32,.24,light);
  k.box(x,z,6.38,4.88,.4,2.56,paint);
  for(let i=-2;i<=2;i++)k.box(x+i,z,.095,4.84,.08,2.96,white);
  for(const i of [-1,1]){
    k.box(x+i*1.44,z+2.34,2.08,.16,1.87,.25,navy);
    for(let j=0;j<3;j++)k.box(x+i*1.44,z+2.46,1.84,.08,.13,.73+j*.42,steel);
    k.box(x+i*1.44,z-1.52,1.12,.8,.4,2.97,light);
  }
}

export function pad(k:Kit,x:number,z:number){
  k.post(x,z,7.45,.19,.18,charcoal);
  k.part('ring',x,z,6.31,6.31,.01,.39,white);
  for(const s of [-1,1])k.box(x+s*.93,z,.49,3.25,.02,.41,amber);
  k.box(x,z,2.17,.56,.02,.41,amber);
}

export function tower(k:Kit,x:number,z:number){
  k.box(x,z,2.25,2.22,4.5,.25,light);
  k.box(x,z,3.57,3.57,.48,4.72,white);
  k.box(x,z,3.35,3.35,1.33,5.21,navy);
  k.box(x,z,3.66,3.66,.23,6.55,orange);
  for(const s of [-1,1])for(const t of [-1,1])k.post(x+s*1.58,z+t*1.58,.17,1.34,5.18,white);
  k.post(x,z,.11,1.87,6.78,steel);
  k.post(x,z,.21,.24,8.61,signalRed);
}

export function crane(k:Kit,x:number,z:number){
  for(const side of [-1,1]){
    k.box(x+side*1.17,z,.42,3.52,.55,.28,charcoal);
    for(const t of [-1,1])k.box(x+side*1.17,z+t*1.28,.36,.38,4.93,.72,amber);
    k.box(x,z+side*1.28,3.05,.4,.35,5.31,amber);
  }
  k.box(x,z,3.15,2.72,.35,5.63,amber);k.box(x-.41,z,.62,7.34,.5,6.07,amber);
  k.box(x+1.08,z-.92,1.14,1.28,.97,5.98,navy);k.post(x-.41,z+3.36,.085,2.66,3.49,charcoal);
  k.box(x-.41,z+3.36,1.81,.83,.74,2.83,orange);
}

function stores(k:Kit,x:number,z:number){
  for(let j=0;j<3;j++){
    k.box(x+j*1.22-1.22,z,1.16,2.96,1.12,.26,[orange,navy,amber][j]!);
    k.box(x+j*1.22-1.22,z,1.12,2.96,.086,1.38,light);
  }
}

function facility(k:Kit,area:Landscape,n:number){
  const paint=[ocean,orange,navy,amber,navy,steel][n-1]!;
  switch(area){
    case 'LIFT': case 'RUNWAY':
      if(area==='RUNWAY'&&n===4){tower(k,0,0);return 8.9;}
      if(area==='LIFT'&&(n===3||n===6)){pad(k,0,0);return .6;}
      if(area==='RUNWAY'&&n===3){
        for(let i=-2;i<3;i++){k.post(i*1.45,0,.21,1.9,.25,steel);k.post(i*1.45,0,.42,.31,2.15,amber);}
        return 2.5;
      }
      break;
    case 'REEF': case 'ISLAND':
      if(area==='ISLAND'&&n===1){pad(k,0,0);return .6;}
      if(area==='REEF'&&n===2){
        k.post(0,0,2.26,4.83,.23,white);
        for(const h of [1.1,2.85])k.post(0,0,2.29,.71,h,signalRed);
        k.post(0,0,3.17,.34,5.04,navy);k.post(0,0,1.48,1.05,5.38,amber);
        k.part('canopy',0,0,2.52,2.52,1.09,6.43,orange);return 7.6;
      }
      if(n===3||n===6){crane(k,0,0);return 6.8;}
      break;
    case 'DOCK':
      if(n===3){crane(k,0,0);return 6.8;}
      if(n===1){stores(k,0,0);return 1.6;}
      break;
    case 'DEPOT':
      if(n===1||n===6){
        for(const x of [-1.64,1.64]){
          k.post(x,0,2.93,3.9,.22,white);k.post(x,0,2.95,.7,2.84,ocean);
          k.post(x,0,1.4,.23,4.12,steel);
        }
        return 4.4;
      }
      break;
    case 'FLOOD': case 'FIRE':
      if(n===2&&area==='FIRE'){
        k.post(0,0,4.02,3.21,.2,steel);k.post(0,0,4.05,.74,2.55,pool);
        k.post(0,0,3.46,.1,3.42,ocean);return 3.6;
      }
      if(n===4||(area==='FIRE'&&n===6)){
        shelter(k,-2.17,0,white);shelter(k,2.17,0,white);
        k.box(0,0,2.6,1.03,.17,2.74,signalRed);k.box(0,0,1.04,2.42,.17,2.74,signalRed);return 2.94;
      }
      break;
    case 'TRAIL': case 'BRIDGE':
      if(n===1){tower(k,0,0);return 8.9;}
      if(n===2){stores(k,0,0);return 1.6;}
  }
  if(n===1||n===4||n===6){
    shelter(k,0,0,paint);k.post(-2.91,0,.13,4.22,.2,steel);k.box(-2.39,0,1.05,.11,.51,3.8,paint);
    return 4.51;
  }
  warehouse(k,0,0,paint);return 3.49;
}

export function model(k:Kit,area:Landscape,site:Site){
  const type=landscapes[area].asset;
  if(site.index===5){
    if(type==='helicopter'){rotorcraft(k);return 3.5;}
    if(type==='aircraft'){aeroplane(k);return 3.15;}
    if(type==='ferry'||type==='launch'||type==='skiff'){vessel(k,type);return 4.1;}
    vehicle(k,type);return 2.91;
  }
  k.box(0,0,9.2,8.7,.31,-.1,0xa8b7af);
  k.box(0,-.28,8.83,7.78,.04,.21,0x7b9190);
  k.shadow(0,0,8.5,7.3,.26);
  return facility(k,area,site.index);
}
