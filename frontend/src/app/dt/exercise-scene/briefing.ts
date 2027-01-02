import * as T from 'three';
import { modelMaterial } from '../encounters/models';
import { makeSoldier, type SoldierKits } from '../encounters/soldier';
import { rig } from '../encounters/patrol-rig';
import { amber, Kit, Materials, steel } from './kit';

const rubber=0x202a2e,frame=0x414c4e,sage=0x677052,paper=0xdedcca;
const uniforms=new WeakMap<Materials,{fabric:T.MeshStandardMaterial;kits:SoldierKits}>();
const screens=new WeakMap<Materials,Map<boolean,T.Mesh>>();

// A training illustration, never a graph of invented readings. Only use a
// vehicle drawing where the sealed station description mentions road vehicles.
function screen(palette:Materials,vehicle:boolean){
  if(typeof CanvasRenderingContext2D==='undefined'||typeof document==='undefined')return;
  const cache=screens.get(palette)??new Map<boolean,T.Mesh>();
  const found=cache.get(vehicle);
  if(found)return found.clone();
  const canvas=document.createElement('canvas');
  canvas.width=1024;canvas.height=448;
  const c=canvas.getContext('2d');
  if(!c)return;
  const bg=c.createLinearGradient(0,0,260,448);
  bg.addColorStop(0,'#24445b');bg.addColorStop(1,'#0c2539');
  c.fillStyle=bg;c.fillRect(0,0,1024,448);
  c.fillStyle='#97d5ed1c';
  for(let x=0;x<1024;x+=32)c.fillRect(x,0,1,448);
  for(let y=0;y<448;y+=32)c.fillRect(0,y,1024,1);
  c.fillStyle='#0b2030';c.fillRect(0,0,1024,84);
  c.fillStyle='#f0b741';c.fillRect(34,22,9,40);
  c.font='bold 42px Arial';c.fillStyle='#f3f8ff';
  c.fillText(vehicle?'VEHICLE BRIEFING':'TEAM BRIEFING',66,57);
  c.fillStyle='#92d2e2';c.font='bold 28px Arial';c.textAlign='right';c.fillText('TRAINING',986,52);
  c.lineJoin='round';c.lineWidth=5;c.strokeStyle='#bce7f4';c.fillStyle='#25506a';
  if(vehicle){
    const truck=new Path2D('M106 324V272L131 250H183L226 163H381V272H408V148H885L913 182V315H875L861 292H151L138 324Z');
    c.fill(truck);c.stroke(truck);
    c.fillStyle='#112e42';
    c.fillRect(309,182,52,66);c.strokeRect(309,182,52,66);
    const glass=new Path2D('M210 248L241 182H290V248Z');
    c.fill(glass);c.stroke(glass);
    c.strokeRect(408,264,505,26);c.strokeRect(412,298,132,46);
    c.lineWidth=3;
    for(let x=465;x<892;x+=65)c.strokeRect(x,153,8,106);
    // Door, footboard, mirror, rear flap and the undercarriage.
    c.stroke(new Path2D('M184 250H366V309H304L263 265H206M304 319H375V331H304Z M208 210H177V235H190V210 M158 326H98V303H159 M872 318V355H889V317 M381 272V186H398V272'));
    c.fillStyle='#a5ccdc';
    c.fillRect(336,260,20,6);
    for(let y=275;y<=297;y+=8)c.fillRect(319,y,37,3);
    c.fillRect(549,315,361,13);
    for(const x of [438,514])c.fillRect(x,299,7,45);
    for(const x of [233,648,792]){
      c.fillStyle='#112e42';
      c.lineWidth=5;
      for(const r of [61,40,16]){
        c.beginPath();c.arc(x,331,r,0,2*Math.PI);c.fill();c.stroke();
      }
      c.save();c.translate(x,331);
      for(let n=0;n<20;n++){
        c.rotate(Math.PI/10);
        c.fillStyle='#658998';c.fillRect(-4,48,8,11);
        if(n%2){c.fillStyle='#bce7f4';c.fillRect(-3,25,6,6);}
      }
      c.restore();
      c.fillStyle='#ffca67';c.fillRect(x-7,324,14,14);
    }
    c.fillStyle='#ffca67';c.fillRect(115,282,31,13);c.fillRect(894,271,16,14);
  }else{
    // A stack of briefing sheets. Leave every check box blank.
    c.strokeRect(266,144,525,238);
    c.fillRect(236,120,525,238);c.strokeRect(236,120,525,238);
    for(let i=0;i<3;i++){
      c.strokeRect(272,151+66*i,34,34);
      c.fillStyle='#a4d0d9';c.fillRect(338,164+66*i,i===2?272:370,8);
    }
  }
  const map=palette.own(new T.CanvasTexture(canvas));
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  const face=new T.Mesh(palette.own(new T.PlaneGeometry(2.34,1.024)),
    palette.own(new T.MeshBasicMaterial({map,toneMapped:false})));
  face.position.set(0,1.619,-.205);
  cache.set(vehicle,face);screens.set(palette,cache);
  return face.clone();
}

function station(k:Kit){
  // Folding work table with anti-slip feet, latches, cable rail and display mounts.
  k.box(0,0,2.92,1,.087,.775,frame);
  k.box(0,0,2.96,1.04,.018,.862,0x8c907a);
  k.box(0,.495,1.08,.055,.125,.708,rubber);
  for(const side of [-1,1]){
    const x=side*1.24;
    for(const z of [-.39,.39]){
      k.post(x,z,.058,.77,0,frame);k.post(x,z,.086,.058,0,rubber);
      k.post(x,z,.072,.078,.635,steel);
    }
    k.box(x,0,.047,.81,.046,.21,frame);
    k.box(x,.51,.087,.035,.092,.767,steel);
    k.box(x,.528,.053,.012,.073,.778,rubber);
    k.box(side*.87,-.24,.092,.09,.21,.88,rubber);
    k.box(side*.87,-.24,.32,.37,.022,.88,frame);
  }
  k.box(0,-.291,2.5,.147,1.18,1.02,frame);
  k.box(0,-.224,2.45,.035,1.138,1.045,rubber);
  for(const x of [-1.22,1.22])for(const y of [1.02,2.085]){
    k.box(x,-.288,.095,.18,.115,y,rubber);
    k.box(x,-.194,.022,.01,.022,y+.04,steel);
  }
  // Closed equipment cases beneath the table.
  for(const side of [-1,1]){
    const x=side*.54;
    k.box(x,0,.95,.73,.48,0,sage);
    k.box(x,0,.99,.76,.04,.41,rubber);
    k.box(x,0,.99,.76,.09,.45,0x505d45);
    for(const offset of [-.34,.34]){
      k.box(x+offset,.375,.09,.04,.17,.29,frame);
      k.box(x+offset,.4,.056,.016,.097,.35,steel);
    }
    k.box(x,.37,.29,.03,.09,.2,rubber);
    k.box(x,.4,.21,.04,.032,.238,steel);
  }
  // Paper check sheet and pencil beside a handheld radio.
  k.at(.84,.205,.88,-.19,()=>{
    k.box(0,0,.43,.52,.022,0,rubber);k.box(0,0,.395,.49,.014,.022,paper);
    k.box(0,-.22,.17,.044,.012,.036,steel);
    for(let i=0;i<6;i++)k.box(-.035,-.157+i*.058,.25,.012,.003,.036,frame);
    k.box(.151,0,.018,.342,.02,.036,amber);
  });
  k.box(-.93,.18,.14,.104,.255,.88,rubber);
  k.post(-.98,.18,.015,.23,1.135,rubber);
  k.post(-.89,.18,.03,.035,1.135,steel);
  k.box(-.93,.236,.105,.01,.058,1.034,0x87af9c);
  for(let i=0;i<4;i++)k.box(-.93,.236,.105,.01,.009,.919+i*.025,frame);
  k.shadow(-.38,-.33,3.8,1.42,.01);
}

function crew(palette:Materials,index:number){
  let wardrobe=uniforms.get(palette);
  if(!wardrobe){
    wardrobe={fabric:palette.own(modelMaterial('fabric')),kits:new Map()};
    uniforms.set(palette,wardrobe);
  }
  const person=makeSoldier(0,index,true,false,wardrobe.fabric,wardrobe.kits);
  person.root.traverse(part=>{
    // Orthographic close-ups still have a long camera distance. Keep the
    // detailed unarmed uniform visible when switching between cameras.
    if(part instanceof T.LOD)part.autoUpdate=false;
    if(part instanceof T.Mesh)palette.own(part.geometry);
  });
  // The unarmed rig has an elbow bend baked into each sleeve. Fit the prop
  // in that reference pose so it follows the glove through every seek.
  const prop=new Kit(palette);
  if(index===0){
    prop.part('block',.66,.136,.58,.014,.014,-.092,rubber,.05,.02);
    prop.box(.95,.121,.038,.019,.027,-.091,amber);
  }else{
    prop.box(.413,.267,.022,.364,.278,-.205,rubber);
    prop.box(.398,.267,.011,.326,.235,-.186,steel);
    prop.box(.427,.267,.008,.09,.023,-.098,frame);
  }
  const held=prop.finish();
  held.rotation.z=-rig.raise;
  person.arms[0]!.add(held);
  return person;
}

export function briefing(palette:Materials,root:T.Group,base:Kit,operators:number,label:string){
  station(base);
  const face=screen(palette,/\b(?:vehicles?|trucks?|vans?|motor pool)\b/i.test(label));
  if(face)root.add(face);
  const slider=new Kit(palette);
  slider.box(0,0,.074,.01,.029,0,amber);
  const pointer=slider.finish();
  pointer.name='briefing-pointer';pointer.position.set(0,1.061,-.19);root.add(pointer);
  base.box(0,-.202,2.34,.008,.017,1.067,steel);
  const people=Array.from({length:operators},(_,i)=>{
    const person=crew(palette,i),side=i===0?-1:1,x=side*1.73,z=i===0?.445:.47;
    person.root.name='briefing-crew';
    person.root.position.set(x,0,z);
    person.root.rotation.y=i===0?.43:Math.PI-.54;
    person.root.scale.setScalar(i===0?1.045:1);
    person.legs[0]!.rotation.z=.105;person.legs[1]!.rotation.z=-.09;
    root.add(person.root);
    base.shadow(x-.38,z-.33,.97,.69,.01);
    return person;
  });
  return (p:number,active:boolean,finished:boolean,reduced:boolean)=>{
    pointer.position.x=2.25*((reduced?Math.floor(4*p)/4:p)-.5);
    const moving=active&&!finished&&!reduced;
    const gesture=moving?Math.sin(Math.PI*p)**2:0;
    for(const [i,{head,arms,chest}] of people.entries()){
      const nod=moving?Math.sin(p*Math.PI*6+i)*.055:0;
      chest.rotation.z=-.045-nod*.35;
      head!.rotation.y=(i===0?1:-1)*(.07+.26*gesture);
      head!.rotation.z=-.09+nod;
      arms[0]!.rotation.z=rig.raise+(i===0?.16+.3*gesture:-.47+nod);
      arms[1]!.rotation.z=rig.raise+(i===0?-.69:-.47+nod);
    }
  };
}
