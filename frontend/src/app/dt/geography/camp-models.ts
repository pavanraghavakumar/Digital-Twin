import { amber, charcoal, Kit, light, orange, steel, white } from '../exercise-scene/kit';
import { camp, cargo, guardPost, hangar, waterStore } from '../exercise-scene/grounds';
import { crane, pad, tower, warehouse } from '../exercise-scene/models';
import { transportModel, vehicle } from '../exercise-scene/transport';
import type { Feature, Layout, Placement } from './camp-layouts';

const stone=0xa59882,glass=0x254357,cream=0xf2e4c5,tyre=0x1c2226;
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

const olive=0x50593f,canvas=0x8b865e,field=0x343e32,slate=0x46535a;

// Prefabricated modules on concrete footings, with louvres, sun hoods
// and folded steel seams. The mountain huts use a steeper roof.
function quarters(k:Kit,type:'barracks'|'ridge'|'hq'|'hall'){
  const short=type==='barracks',alpine=type==='ridge',hq=type==='hq',navy=type==='hall';
  const w=short?9:alpine?15:19,d=short?5.5:8,h=short?2.84:alpine?3.36:4.2;
  const trim=navy?0x264458:field,wall=navy?0x899797:alpine?0x716849:0x86896a;
  k.box(0,0,w+.76,d+.76,.24,0,stone);
  k.box(0,0,w,d,h-.24,.24,wall);
  for(const s of sides)k.at(0,0,0,s<0?Math.PI:0,()=>{
    k.box(0,d/2,w+.16,.14,.42,.24,trim);
    for(let i=-w/2;i<=w/2;i++)k.box(i,d/2,.066,.085,h-.27,.26,trim);
    for(let i=-d/2;i<=d/2;i++)k.box(w/2,i,.1,.075,h-.27,.26,trim);
    for(const side of sides){
      k.box(side*(w/2-.1),d/2,.26,.2,h-.24,.24,trim);
      const n=short?1:3;
      for(let i=1;i<=n;i++){
        const x=side*(i*(w/2-1)/(n+.2)),y=short?1.21:1.5;
        k.box(x,d/2+.07,1.86,.14,1.04,y,trim);
        k.box(x,d/2+.14,1.64,.06,.85,y+.1,glass);
        k.box(x,d/2+.18,.074,.08,.9,y+.08,light);
        k.box(x,d/2+.32,2,.8,.12,y+1.07,trim);
      }
    }
    k.box(0,d/2+.11,1.61,.21,2.25,.24,trim);
    k.box(0,d/2+.24,1.22,.09,2.03,.24,slate);
    k.box(0,d/2+.3,.83,.055,.46,1.56,glass);
    k.box(0,d/2+.48,2.07,1.17,.14,2.48,trim);
    k.box(0,d/2+.49,1.96,.91,.14,0,stone);
    for(let i=0;i<6;i++)k.box(w/2+.06,0,.13,1.7,.086,1.47+i*.14,trim);
  });
  if(hq||navy){
    k.box(0,0,w+.76,d+.74,.27,h,trim);
    k.box(0,0,w+.4,d+.41,.12,h+.26,navy?0x7a8686:0x6d7458);
    for(const s of sides){
      k.box(s*w*.35,-1,3.72,2.25,.77,h+.38,slate);
      for(const u of [-.84,.84])k.post(s*w*.35+u,-1,1.32,.1,h+1.15,charcoal);
    }
    if(hq){
      k.box(0,0,7.3,5,1.18,h+.38,wall);
      k.box(0,0,7.33,5.05,1.22,h+1.56,glass);
      for(const s of sides)for(let i=-3;i<=3;i++)k.box(i*1.2,s*2.53,.105,.13,1.3,h+1.52,trim);
      k.box(0,0,7.92,5.6,.28,h+2.78,trim);
      k.post(0,0,1.29,.44,h+3.06,slate);
      k.post(0,0,.18,3.61,h+3.5,light);
      for(const y of [4.1,5.4,6.7])k.box(0,0,2.24,.11,.11,h+y,slate);
      k.post(0,0,.21,.24,h+7.1,orange);
    }else for(let i=-3;i<=3;i++)k.box(i*1.47,1.63,1.4,2.28,.19,h+.4,glass);
  }else{
    const pitch=alpine?.56:.22, rise=Math.tan(pitch)*(d/2+.5);
    for(let i=0;i<18;i++)k.box(0,0,w,d*(1-i/18),rise/18+.02,h+i*rise/18,wall);
    roof(k,w,d,h,pitch,alpine?slate:olive);
    if(alpine){
      k.post(-4,-1,.67,3.68,h,slate);
      k.post(-4,-1,.92,.18,h+3.68,light);
    }
  }
}

// Striped edge blocks, equipment cases and a fictional unit pennant.
function parade(k:Kit){
  k.post(0,0,6.2,.22,0,stone);
  k.part('ring',0,0,5.8,5.8,.01,.23,white);
  k.post(0,0,1.92,.43,.23,olive);
  k.post(0,0,.15,8.22,.66,steel);
  k.post(0,0,.21,.21,8.88,amber);
  for(let i=0;i<12;i++){
    const z=.16*Math.sin(i*.54);
    k.box(.13+i*.23,z,.25,.14,1.49,7.23+.035*z,field);
    k.box(.13+i*.23,z,.25,.15,.21,7.66+Math.abs(5-i)*.076,amber);
  }
  for(const s of sides)for(let i=-3;i<=3;i++){
    k.box(s*3.73,i*1.13,.52,1.12,.43,0,i%2?stone:field);
  }
}

function barrier(k:Kit){
  for(let i=-3;i<=3;i++){
    const x=i*1.34;
    k.box(x,0,1.3,.82,.4,0,0x99896c);
    k.box(x,0,1.3,.57,.53,.4,0x9c957d);
    k.box(x,0,1.3,.58,.12,.81,i%2?field:canvas);
  }
  for(const s of sides)k.post(s*4.54,0,.14,1.4,0,slate);
}

function freight(k:Kit,large:boolean){
  const w=large?34:15,d=large?9:10,h=large?6:5;
  const trim=large?field:olive;
  k.box(0,0,w,d,h,0,0x999b84);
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
  roof(k,w,d,h,.14,large?olive:slate);
  for(const x of large?[-12,-4,4,12]:[-4,4])k.box(x,0,1.8,.89,.42,h+.66,0xe0e6e6);
}

function wheels(k:Kit,z:number,width:number,r:number){
  for(const side of sides){
    k.part('drum',side*width,z,r*2,r*2,.31,r-.155,tyre,0,Math.PI/2);
    k.part('drum',side*(width+.16),z,r*1.2,r*1.2,.04,r-.02,light,0,Math.PI/2);
  }
}

export function streetCar(k:Kit,paint:number){
  const w=1.83,d=4.34,top=1.53;
  k.box(0,0,w-.06,d,.39,.34,charcoal);
  k.box(0,0,w,d,top*.48,.42,paint);
  k.box(0,-d/2-.05,w*.49,.07,.23,.63,charcoal);
  k.box(0,.13,w-.19,2.53,top*.47,top*.49,glass);
  k.box(0,.13,w-.18,2.25,.13,top-.1,paint);
  for(const s of sides){
    wheels(k,s*d*.325,w/2-.105,.34);
    k.box(0,s*d/2,w+.07,.16,.2,.39,steel);
    for(const x of sides)k.box(x*w*.32,s*(d/2+.04),w*.22,.09,.18,.74,s===1?0xc7361f:white);
    k.box(s*(w/2+.087),-.89,.23,.32,.15,1.13,charcoal);
    k.box(s*(w/2-.09),.13,.08,.14,.6,top-.63,charcoal);
    k.box(s*(w/2-.16),.13,.16,2.26,.18,top,steel);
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
    case 'hq':case 'hall':case 'ridge':case 'barracks':return quarters(k,type);
    case 'depot':case 'terminal':return freight(k,type==='terminal');
    case 'shade':case 'palm':case 'pines':return plant(k,type,1,true);
    case 'booth':return guardPost(k);
    case 'canopy':
      for(const x of [-2.91,2.91])for(const z of [-1.34,1.34])k.post(x,z,.16,3.23,0,steel);
      for(let i=-4;i<=4;i++)k.box(i*.76,0,.78,3.48,.18,3.14,i%2?canvas:olive);
      break;
    case 'parade':return parade(k);
    case 'barrier':return barrier(k);
    case 'garage':warehouse(k,0,0,olive);break;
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
        k.at(i*5.03,0,level*1.8,0,()=>cargo(k,[olive,canvas,slate,field][i+1+level]!));
      break;
    case 'boat':return trailer(k);
    case 'tanker':vehicle(k,'fieldTanker');break;
    case 'van':case 'shuttle':case 'truck':case 'rescue':vehicle(k,type);break;
  }
}
