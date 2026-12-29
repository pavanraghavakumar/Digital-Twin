import { amber, charcoal, Kit, light, orange, steel, white } from '../exercise-scene/kit';
import { camp, cargo, guardPost, hangar, waterStore } from '../exercise-scene/grounds';
import { crane, pad, tower, warehouse } from '../exercise-scene/models';
import { transportModel, vehicle } from '../exercise-scene/transport';
import type { Feature, Layout, Placement } from './camp-layouts';

const stone=0xa59882,glass=0x254357,cream=0xf2e4c5,timber=0x75442b,tyre=0x1c2226;
const sides=[-1,1];

// A pitched, seamed roof. The slopes meet over the ridge. All horizontal
// dimensions are measured in the same metres as the street geometry.
function roof(k:Kit,w:number,d:number,y:number,angle:number,paint:number){
  const depth=(d/2+.5)/Math.cos(angle),rise=depth*Math.sin(angle);
  for(const side of sides){
    const z=side*(d/4+.25);
    k.part('block',0,z,depth,w+1,.22,y+rise/2-.11,paint,Math.PI/2,side*angle);
    for(let x=-w/2;x<=w/2;x+=1.16)
      k.part('block',x,z,depth,.075,.065,y+rise/2+.1,charcoal,Math.PI/2,side*angle);
  }
  k.box(0,0,w+1,.31,.2,y+rise,charcoal);
}

function pavilion(k:Kit,type:'lodge'|'bungalow'|'clinic'|'hall'|'chalet'){
  const small=type==='bungalow',alpine=type==='chalet',medical=type==='clinic';
  const w=small?9:medical?21:alpine?15:19,d=small?5.5:8;
  const floors=small?1:2,h=floors*3.18+.24;
  const trim=medical?0x167b89:alpine?timber:type==='hall'?0x215677:0xa95532;
  k.box(0,0,w+.6,d+.6,.24,0,0xa69e8e);
  k.box(0,0,w,d,h-.24,.24,medical?white:alpine?0xd6b389:cream);
  for(let level=0;level<floors;level++){
    const y=level*3.18+.24;
    for(const s of sides){
      k.at(0,0,y,s<0?Math.PI:0,()=>{
        k.box(0,d/2,w+.16,.21,.26,2.88,trim);
        const count=small?1:3;
        for(let i=-count;i<=count;i++){
          const x=i*w/(count*2+1),door=!i&&!level;
          k.box(x,d/2+.04,1.76,.13,door?2.58:1.74,door?0:.79,trim);
          k.box(x,d/2+.125,1.55,.08,door?2.43:1.56,door?.03:.88,glass);
          k.box(x,d/2+.18,1.59,.06,.27,2.08,0x7295a0);
          k.box(x,d/2+.21,.07,.04,door?2.43:1.56,door?.03:.88,light);
          if(!door)k.box(x,d/2+.17,1.93,.41,.12,.76,white);
        }
        for(const z of [-d*.27,0,d*.27]){
          k.box(w/2,z,.13,1.5,1.64,.86,glass);
          k.box(w/2+.06,z,.43,1.72,.14,2.48,white);
        }
      });
    }
  }
  if(medical||type==='hall'){
    k.box(0,0,w+.76,d+.74,.29,h,trim);
    k.box(0,0,w+.4,d+.41,.18,h+.28,white);
    for(const s of sides){
      k.box(s*w*.36,-1,3.72,2.25,.77,h+.46,light);
      for(const u of [-.84,.84])k.post(s*w*.36+u,-1,1.32,.1,h+1.23,charcoal);
    }
    if(medical){
      k.box(0,0,5,1.22,.05,h+.47,trim);
      k.box(0,0,1.22,5,.05,h+.47,trim);
    }else{
      for(let i=-3;i<=3;i++)k.box(i*1.47,1.63,1.4,2.28,.19,h+.47,glass);
    }
    k.box(0,d/2+1,6,2.25,.21,3.02,trim);
    for(const x of [-2.6,2.6])k.post(x,d/2+1.83,.17,3.02,0,steel);
  }else{
    const pitch=alpine?.58:.32;
    const rise=Math.tan(pitch)*(d/2+.5);
    for(let i=0;i<18;i++)k.box(0,0,w,d*(1-i/18),rise/18+.02,h+i*rise/18,alpine?timber:cream);
    roof(k,w,d,h,pitch,alpine?0x914331:small?0x4b6258:0xb95c36);
    const z=d/2+.8;
    k.box(0,z,w+.5,1.8,.24,0,0xb7a995);
    k.box(0,z,w+.76,2,.2,3.18,trim);
    for(const f of [-.47,-.24,-.1,.1,.24,.47])k.box(w*f,z+.74,.18,.18,3.04,.2,trim);
    if(!small){
      for(let i=-9;i<=9;i++)k.box(w*i/18,z+.78,.065,.06,1.06,3.35,trim);
      k.box(0,z+.78,w+.2,.15,.14,4.34,trim);
      k.box(-w*.32,-1,.94,.84,3.4,h,0x8e755c);
      k.box(-w*.32,-1,1.16,1,.17,h+3.33,steel);
    }
  }
}

function freight(k:Kit,large:boolean){
  const w=large?34:15,d=large?9:10,h=large?6:5;
  const trim=large?0xb04d2d:0x287581;
  k.box(0,0,w,d,h,0,0xd7d5c9);
  for(const s of sides){
    k.box(0,s*d/2,w,.18,.74,h-1.1,trim);
    k.box(s*w/2,0,.28,d+.4,h,0,steel);
    for(let z=-3;z<=3;z+=2)k.box(s*w/2,z,.36,1.68,1.07,h-2.05,glass);
  }
  for(const x of large?[-13,-8,-3,3,8,13]:[-4,0,4]){
    k.box(x,d/2,3.84,.27,3.97,0,charcoal);
    for(let j=0;j<13;j++)k.box(x,d/2+.15,3.47,.12,.264,j*.29,0x869399);
    k.box(x,d/2+.68,3.95,1.41,.19,4.12,trim);
    for(const s of sides)k.post(x+s*1.83,d/2+.52,.21,1.18,0,amber);
  }
  roof(k,w,d,h,.14,large?0x617385:0xb3c2bf);
  for(const x of large?[-12,-4,4,12]:[-4,4])k.box(x,0,1.8,.89,.42,h+.66,0xe0e6e6);
}

function wheels(k:Kit,z:number,width:number,r:number){
  for(const side of sides){
    k.part('drum',side*width,z,r*2,r*2,.31,r-.155,tyre,0,Math.PI/2);
    k.part('drum',side*(width+.16),z,r*1.2,r*1.2,.04,r-.02,light,0,Math.PI/2);
  }
}

export function passenger(k:Kit,kind:'bus'|'ambulance'|'car'|'pickup',paint:number){
  const bus=kind==='bus',medical=kind==='ambulance',pickup=kind==='pickup';
  const w=bus?2.49:medical?2.18:1.83,d=bus?9:medical?5.8:pickup?4.86:4.34;
  const top=bus?3.1:medical?2.47:pickup?1.87:1.53;
  const stripe=medical?0xe1792d:0x247b8b;
  k.box(0,0,w-.06,d,.39,.34,charcoal);
  k.box(0,0,w,d,top*.48,.42,paint);
  for(const s of sides){
    wheels(k,s*d*.325,w/2-.105,bus?.49:medical?.4:.34);
    k.box(0,s*d/2,w+.07,.16,.2,.39,steel);
    for(const x of sides)k.box(x*w*.32,s*(d/2+.04),w*.22,.09,.18,.74,s===1?0xc7361f:white);
    k.box(s*(w/2+.087),bus?-4:-.89,.23,.32,.15,bus?2.03:1.13,charcoal);
  }
  k.box(0,-d/2-.05,w*.49,.07,.23,.63,charcoal);
  if(bus||medical){
    k.box(0,0,w-.11,d-.09,top*.51,top*.48,glass);
    k.box(0,0,w+.03,d,.19,top-.19,paint);
    k.box(0,.74,w*.72,1.72,.23,top,light);
    for(const s of sides){
      k.box(s*w/2,0,.065,d,.29,top*.44,stripe);
      const n=bus?7:4;
      for(let i=0;i<=n;i++)k.box(s*(w/2-.05),-d/2+i*d/n,.1,.13,top*.45,top*.5,paint);
      if(medical){
        k.box(s*w/2,1,.09,3.56,1.31,.93,paint);
        k.box(s*(w/2+.06),1,.06,1.16,.26,1.63,stripe);
        k.box(s*(w/2+.06),1,.06,.26,1.16,1.18,stripe);
        k.box(s*.57,-2,.77,.34,.21,top,0x3889cd);
      }
    }
  }else{
    const z=pickup?-.44:.13,len=pickup?2.08:2.53;
    k.box(0,z,w-.19,len,top*.47,top*.49,glass);
    k.box(0,z,w-.18,len-.28,.13,top-.1,paint);
    for(const s of sides){
      k.box(s*(w/2-.09),z,.08,.14,.6,top-.63,charcoal);
      k.box(s*(w/2-.16),z,.16,len-.27,.18,top,steel);
    }
    if(pickup)k.box(0,1.49,w-.21,1.58,.18,1.2,charcoal);
  }
}

function trailer(k:Kit){
  for(const z of [-.37,.54])wheels(k,z,1.18,.36);
  k.box(0,0,2.43,6,.24,.56,steel);
  for(let i=0;i<17;i++){
    const z=(i-8)*.41,w=2.3*Math.min(1,.18+i*.18);
    k.box(0,z,w,.42,.49,.81,white);
    k.box(0,z,w+.08,.42,.21,1.27,orange);
    k.box(0,z,w*.8,.42,.09,1.48,steel);
  }
  k.box(0,0,1.77,2.33,.94,1.57,white);
  k.box(0,0,1.69,2.3,.58,2.49,glass);
  k.box(0,0,1.95,2.6,.12,3,white);
  k.post(0,0,.13,1.04,3.11,steel);
  k.box(0,3.45,.84,.77,1.08,.9,charcoal);
}

export function plant(k:Kit,kind:Layout['tree'],scale:number,detailed:boolean){
  const palm=kind==='palm',pine=kind==='pines',h=scale*(palm?8:pine?9:6.4);
  k.post(0,0,.32*scale,h*(palm?.92:.7),0,0x685241);
  if(pine){
    for(let i=0;i<4;i++){
      const w=(.46-i*.077)*h;
      k.part('canopy',0,0,w,w,.44*h,(.14+i*.14)*h,[0x244436,0x29513c,0x376048,0x486b49][i]!,i*.7);
    }
  }else if(palm){
    for(let i=0;i<10;i++)k.at(0,0,h*.9,i*2.4,()=>{
      const green=i%2?0x517537:0x395c2e;
      k.part('rock',.89*scale,0,2.5*scale,.86*scale,.39*scale,i%3*.31,green,0,.19);
      k.part('rock',2.12*scale,0,1.89*scale,.66*scale,.31*scale,i%3*.31-.19,green,0,-.61);
    });
  }else{
    const size=h*.59;
    for(let i=0;i<(detailed?13:4);i++){
      const f=1-i*.035;
      k.part('rock',Math.sin(i*2.4)*size*.35,Math.cos(i*2.4)*size*.35,size*f,size*f,size*f,
        h*(.29+(i%3)*.114),[0x395728,0x4a6c37,0x607f37,0x779447][i%4]!,i*.37);
    }
  }
}

export function placeFeature(k:Kit,[kind,x,z,angle=0]:Placement){
  k.at(x,z,.04,angle*Math.PI/180,()=>build(k,kind));
}
function build(k:Kit,type:Feature){
  switch(type){
    case 'lodge':case 'clinic':case 'hall':case 'chalet':case 'bungalow':return pavilion(k,type);
    case 'depot':case 'terminal':return freight(k,type==='terminal');
    case 'shade':case 'palm':case 'pines':return plant(k,type,1,true);
    case 'booth':return guardPost(k);
    case 'canopy':
      for(const x of [-2.91,2.91])for(const z of [-1.34,1.34])k.post(x,z,.16,3.23,0,steel);
      for(let i=-4;i<=4;i++)k.box(i*.76,0,.78,3.48,.18,3.14,i%2?0x238c96:white);
      break;
    case 'fountain':
      k.post(0,0,6,.48,0,cream);k.post(0,0,5.47,.12,.4,0x3d9eaa);
      k.post(0,0,.73,1.04,.52,stone);k.post(0,0,2.43,.25,1.49,cream);
      k.post(0,0,.34,.71,1.73,light);
      break;
    case 'garage':warehouse(k,0,0,0x378695);break;
    case 'tanks':return waterStore(k);
    case 'silo':
      k.post(0,0,7.44,.42,0,steel);k.post(0,0,6.9,7.21,.42,light);
      for(const y of [1.3,4,6.7])k.post(0,0,7,.54,y,0x217e94);
      k.post(0,0,7.16,.22,7.63,white);k.post(0,0,1,.42,7.85,steel);
      for(const x of [-.4,.4])k.post(x,3.52,.1,8.11,0,amber);
      for(let i=0;i<20;i++)k.box(0,3.56,.86,.1,.1,.32+i*.4,amber);
      break;
    case 'lamp':
      k.post(0,0,.14,4.9,0,steel);
      k.box(0,.45,.14,1,.13,4.85,steel);k.box(0,.95,.47,.77,.16,4.76,cream);break;
    case 'tower':tower(k,0,0);break;
    case 'crane':crane(k,0,0);break;
    case 'helipad':
      pad(k,0,0,16);
      k.at(0,0,.19,-2.44,()=>transportModel(k,'LIFT'));break;
    case 'tents':return camp(k);
    case 'hangar':return hangar(k,0x445c74);
    case 'crates':case 'cases':
      for(let i=-1;i<=1;i++)for(let level=0;level<(i?2:1);level++)
        k.at(i*5.03,0,level*1.8,0,()=>cargo(k,[0xab563f,0xb8a371,0x456680,0x46746e][i+1+level]!));
      break;
    case 'boat':return trailer(k);
    case 'car':case 'bus':case 'ambulance':case 'pickup':return passenger(k,type,type==='pickup'?0xe4b855:white);
    case 'van':case 'shuttle':case 'truck':case 'rescue':case 'tanker':vehicle(k,type);break;
  }
}
