import * as T from 'three';
import { placeInPatrol, rig } from './patrol-rig';
import { armParts } from './soldier-arms';
import { collar, helmetAndFace } from './soldier-head';
import { SoldierParts } from './soldier-parts';

const buckle='#343531',leather='#594a38',tread='#292721';
const greens=['#68704e','#777557','#566348','#696f55','#566447','#717557'];
const tans=['#94805f','#907856','#998463','#887458','#8e795f','#a28a6b'];

function torsoParts(detailed:boolean,variant:number,cloth:string,web:string,strap:string,trim:string){
  const p=new SoldierParts(detailed);
  p.form(cloth,[[814,92,-94,159],[904,119,-120,185],[1014,112,-116,167],
    [1283,132,-131,206],[1409,104,-109,223],[1460,81,-72,150]],0,0,'cloth',.76,16,9);
  // Contour the carrier around the ribs, tapering into the shoulder straps.
  p.form(web,[[1012,148,-140,173],[1088,164,-147,191],[1288,163,-149,201],
    [1356,148,-138,188],[1424,110,-119,128]],0,0,'webbing',.61,16);
  p.form(web,[[933,124,-127,193],[998,125,-126,185]],0,0,'webbing',.71);
  p.form(cloth,[[1424,126,-114,149],[1463,125,-99,137],[1504,119,-62,110]],0,0,'cloth',.89,16,8);
  // A compact pack lets the shoulders and waist move visibly in profile.
  p.form(web,[[1006,-129,-255,129],[1050,-112,-308,168],[1308,-109,-305,170],
    [1413,-118,-276,158],[1440,-144,-236,121]],0,0,'webbing',.5,16);
  p.form(cloth,[[1082,-286,-318,107],[1113,-261,-348,129],[1308,-265,-340,129],
    [1343,-274,-322,118]],0,0,'cloth',.52);
  p.box(trim,-347,1261,0,8,28,101,'webbing');
  for(const s of [-1,1]){
    p.box(strap,-344,1209,s*94,13,230,23,'webbing');
    p.box(buckle,-354,1194,s*94,14,38,32);
  }
  for(const z of [-97,0,97]){
    p.form(cloth,[[1056,203,151,39],[1070,216,140,46],[1228,215,143,46],[1241,199,145,41]],0,z,'cloth',.47,8);
    if(detailed){
      p.box(strap,216,1213,z,13,42,87,'webbing');
      p.box(web,218,1169,z,11,51,27,'webbing');
      p.box(buckle,226,1156,z,10,30,33);
      p.box('#878266',232,1158,z,3,6,23);
    }
  }
  if(detailed){
    p.box(buckle,130,967,0,21,47,67);
    p.box(strap,139,967,0,10,36,52,'webbing');
    for(const s of [-1,1]){
      p.panel(web,[[-130,1376],[-107,1449],[23,1478],[112,1443],[143,1351],[119,1351],[64,1419],[-112,1408]],50,s*143,'webbing');
      p.box(buckle,136,1369,s*143,22,39,52,'plain',.29);
      p.box(strap,146,1371,s*143,11,21,35,'webbing',.29);
      p.form(cloth,[[988,54,-63,31],[1026,71,-80,44],[1120,77,-84,43],[1140,63,-70,34]],0,s*181,'cloth',.57,8);
      p.box(strap,-4,1099,s*223,134,26,12,'webbing');
      p.box(web,-193,1206,s*168,124,142,40,'webbing');
      p.box(strap,-193,1251,s*190,120,34,11,'webbing');
      p.box(buckle,-193,1214,s*192,30,45,10);
      p.box(strap,-357,1198,s*94,10,12,18,'webbing');
      p.rod(buckle,[-326,1332,s*78],[-306,1371,s*78],6);
    }
    for(let j=0;j<3;j++){
      p.box(strap,162-j*4,1273+j*32,0,11,19,226,'webbing',.09);
      p.box(strap,-348,1117+j*34,0,11,17,159,'webbing');
      for(const s of [-1,1])p.box(web,-356,1117+j*34,s*35,6,19,6,'webbing');
    }
    p.box(buckle,168,1339,-38,9,36,107,'webbing');
    p.box(trim,173,1340,-38,4,11,76,'webbing');
    p.box(web,-299,1370,0,37,53,240,'webbing');
    if(variant%3===0){
      p.box(buckle,-211,1328,171,86,151,49);
      p.rod(buckle,[-215,1397,180],[-251,1653,183],5,'plain',3);
    }else if(variant%3===1){
      p.rod(cloth,[-215,1438,-154],[-215,1438,154],60,'cloth');
      for(const s of [-1,1])p.rod(buckle,[-215,1438,s*99],[-215,1438,s*124],64,'webbing');
    }else{
      p.box(strap,-300,1051,0,41,64,233,'webbing');
      p.box(buckle,-322,1047,0,10,28,52);
    }
  }
  collar(p,cloth,web);
  if(!detailed)helmetAndFace(p,variant,cloth,web);
  return p;
}

function legParts(side:number,detailed:boolean,practice:boolean,cloth:string,web:string,strap:string){
  const upper=new SoldierParts(detailed),lower=practice?new SoldierParts(detailed):upper;
  const foot=practice?new SoldierParts(detailed):upper;
  upper.form(cloth,detailed?
    [[-450,51,-57,60],[-417,85,-76,81],[-346,91,-73,80],[-325,106,-89,93],
      [-301,87,-87,88],[-218,103,-102,95],[-89,106,-108,104],[12,86,-83,88]]:
    [[-441,63,-58,62],[-327,96,-81,85],[-94,107,-105,102],[14,85,-86,86]],0,0,'cloth',.91,12,11);
  upper.form(cloth,[[-286,54,-79,18],[-267,68,-84,34],[-133,69,-83,30]],0,side*94,'cloth',.49,8);
  upper.form(web,[[-483,85,43,50],[-426,111,40,79],[-357,82,44,59]],0,0,'webbing',.68,10);
  lower.form(cloth,detailed?
    [[-855,48,-48,49],[-785,58,-62,62],[-733,72,-64,67],[-709,87,-82,72],[-688,65,-73,69],[-663,75,-92,77],
      [-615,67,-87,76],[-531,77,-99,83],[-494,62,-81,70],[-476,78,-88,85],[-416,71,-81,78],[-384,50,-54,54]]:
    [[-851,51,-53,51],[-740,65,-62,60],[-641,72,-86,74],[-521,75,-86,78],[-400,67,-75,71]],0,0,'cloth',1,12,9);
  // The sole is centred on the ankle pivot and stays flat when kneeling.
  foot.form(tread,[[-910,191,-87,67],[-881,197,-89,71]],0,0,'plain',.64);
  foot.form(leather,[[-885,194,-85,69],[-842,186,-82,66],[-816,134,-77,65],
    [-796,78,-74,62],[-769,64,-68,61]],0,0,'webbing',.69);
  if(detailed){
    upper.box(web,-7,-162,side*124,139,48,17,'webbing');
    upper.box(strap,-7,-197,side*133,26,55,9,'webbing');
    upper.form('#494940',[[-468,95,73,43],[-418,123,82,62],[-372,93,71,47]],0,0,'plain',.7,12);
    for(let i=0;i<3;i++)upper.box(strap,121-10*Math.abs(i-1),-418+(i-1)*22,0,5,6,61);
    lower.form(web,[[-557,76,-101,83],[-526,79,-102,86]],0,0,'webbing');
    foot.form('#3b3429',[[-882,198,96,64],[-850,188,102,61],[-827,163,107,54]],0,0,'plain',.7);
    foot.form('#453c2c',[[-797,79,-76,66],[-768,69,-76,64]],0,0,'webbing');
    for(let j=0;j<5;j++){
      foot.box(tread,-58+53*j,-909,0,35,8,108);
      foot.rod(strap,[132-12*j,-816+10*j,-41],[121-12*j,-811+10*j,41],4,'webbing');
    }
  }
  return {upper,lower,foot};
}

// Share immutable geometry across patrols and decks in one viewer. Every
// figure gets its own hierarchy, so animation and seeking stay independent.
function suit(blue:boolean,variant:number,detailed:boolean,practice:boolean,material:T.MeshStandardMaterial){
  const cloth=(blue?greens:tans)[variant]!;
  const web=blue?'#515842':'#695d48',strap=blue?'#757657':'#89795e',trim=blue?'#4285ae':'#b65a48';
  const torso=torsoParts(detailed,variant,cloth,web,strap,trim).mesh(material);
  const face=new SoldierParts(detailed);
  if(detailed)helmetAndFace(face,variant,cloth,web);
  const head=detailed?face.mesh(material):undefined;
  if(head){
    head.name='head';
    head.geometry.translate(-.04,-1.53,0);
    head.position.set(.04,1.53-rig.hip,0);
  }
  const limbs=[-1,1].map(side=>{
    const arm=armParts(side,detailed,practice,variant,cloth,web,trim).mesh(material);
    const {upper,lower,foot}=legParts(side,detailed,practice,cloth,web,strap);
    return {side,arm,leg:upper.mesh(material),shin:practice?lower.mesh(material):null,shoe:practice?foot.mesh(material):null};
  });
  return {torso,limbs,head};
}

type Outfit=ReturnType<typeof suit>;
export type SoldierKits=Map<string,{near:Outfit;far?:Outfit}>;

// Three applies the camera zoom when choosing a level, keeping close-up
// fittings visible even when the camera itself hasn't moved. Both levels
// hang from the same animated joint. A small hysteresis avoids flicker.
function distanceMesh(near:T.Object3D,far?:T.Object3D|null){
  if(!far)return near;
  far.visible=false;
  return new T.LOD().addLevel(near,0).addLevel(far,23,.09);
}

export function makeSoldier(id:number,index:number,blue:boolean,practice:boolean,material:T.MeshStandardMaterial,cache?:SoldierKits){
  const variant=(id*3+index*5+Math.floor(index/6)*2)%greens.length;
  const key=[blue,variant,practice].join('/');
  const pair=cache?.get(key)??{
    near:suit(blue,variant,!!cache,practice,material),
    far:cache?suit(blue,variant,false,practice,material):undefined,
  };
  cache?.set(key,pair);
  const {near:kit,far}=pair;
  const root=new T.Group(),chest=new T.Group(),legs:T.Group[]=[],knees:T.Group[]=[],boots:T.Group[]=[],arms:T.Group[]=[];
  if(practice){
    const {x,z,scale}=placeInPatrol(id,index);
    root.position.set(x,0,z);
    root.scale.setScalar(scale);
  }else root.position.set(index===0?0:-1.68,0,index===0?0:index===1?-1.57:1.57);
  chest.position.y=rig.hip;root.add(chest);
  for(const [j,{side,arm,leg,shin,shoe}] of kit.limbs.entries()){
    const low=far?.limbs[j];
    const shoulder=new T.Group(),hip=new T.Group();
    shoulder.position.set(0,rig.shoulder,.267*side);
    shoulder.add(distanceMesh(arm.clone(),low?.arm.clone()));chest.add(shoulder);arms.push(shoulder);
    hip.position.set(0,rig.hip,side*.111);
    if(shin&&shoe){
      const knee=new T.Group(),calf=distanceMesh(shin.clone(),low?.shin?.clone());
      knee.position.y=-.423;calf.position.y=.423;
      knee.add(calf);hip.add(knee);knees.push(knee);
      const boot=new T.Group(),sole=distanceMesh(shoe.clone(),low?.shoe?.clone());
      boot.position.y=-.423;sole.position.y=.846;
      boot.add(sole);knee.add(boot);boots.push(boot);
    }
    hip.add(distanceMesh(leg.clone(),low?.leg.clone()));root.add(hip);legs.push(hip);
  }
  const torso=kit.torso.clone();
  torso.position.y=-rig.hip;
  const head=kit.head?.clone();
  if(head&&far){
    const distant=far.torso.clone();
    distant.position.y=-rig.hip;
    chest.add(distanceMesh(new T.Group().add(torso,head),distant));
  }else chest.add(torso);
  return {root,chest,head,legs,knees,boots,arms};
}
