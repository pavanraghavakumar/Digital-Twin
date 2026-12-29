import * as T from 'three';
import { camp, cargo, fence, guardPost, hangar, waterStore } from '../exercise-scene/grounds';
import { charcoal, discard, Kit, type Materials, randomFor, steel, type Spot } from '../exercise-scene/kit';
import { buildRecordModel } from './record-model';
import { shelter, warehouse } from '../exercise-scene/models';
import { vehicle } from '../exercise-scene/transport';

// Offsets within the illustration only. Never add these to measured coordinates.
export const lots={office:[0,0],shelter:[-42,0],observation:[42,0],vehicle:[0,43]} satisfies Record<string,Spot>;
export type Lot=keyof typeof lots;
export function campBuildings(k:Kit,compact=false){
  const edge=0xbbb9a9,road=0x555957;
  for(const side of [-1,1]){
    const z=side*10;
    const span=compact?62:250;
    k.box(0,z,span,6.3,.11,-.16,road);
    for(const verge of [-1,1])k.box(0,z+verge*3.08,span,.17,.14,-.16,edge);
    const marks=compact?5:21;
    for(let i=-marks;i<=marks;i++)k.box(i*5,z,2.48,.115,.018,-.044,edge);
    // The side streets stop at the cross roads. Keep every bay off the lane.
    k.box(side*12.46,0,5.25,13.44,.11,-.16,road);
    k.box(side*12.46,side*(compact?21:46),5.25,compact?15.74:65.74,.11,-.16,road);
    for(let i=-3;i<=3;i++)k.box(side*12.46,i*1.82,.14,.88,.02,-.045,edge);
    for(const x of [-3.8,3.8])k.box(x,side*6.72,1.23,1.86,.08,-.12,edge);
    for(let i=0;i<6;i++)k.box(-9.25+i*.61,z,.35,5,.02,-.045,edge);
    k.at(side*23.4,-20.7,0,0,()=>hangar(k,side===1?0x536451:0x616d78));
    k.at(side*17,17.4,0,Math.PI/2,()=>shelter(k,0,0,0xb4ac8c));
    k.at(side*23,17.4,0,Math.PI/2,()=>shelter(k,0,0,0x737e63));
    // Keep the fence clear of the two east-west road crossings.
    for(const [a,b] of [[-26,-20],[-20,-14],[-6,0],[0,6],[14,20],[20,26]] as const){
      fence(k,[side*31,a],[side*31,b],a===-26||a===-6||a===14);
    }
    for(const x of [-17,17]){
      k.post(x,z+side*3.56,.16,5.12,-.11,steel);
      k.box(x,z+side*2.94,.12,1.4,.09,4.94,steel);
      k.box(x,z+side*2.27,.48,.75,.16,4.82,charcoal);
      k.box(x,z+side*2.27,.4,.61,.06,4.8,0xffeba8);
    }
  }
  k.at(-22.3,.2,0,Math.PI/2,()=>camp(k));
  k.at(21,1.76,0,-Math.PI/2,()=>waterStore(k));
  k.at(0,-20.9,0,0,()=>camp(k));
  for(let i=0;i<3;i++){
    const x=-7+i*5.2;
    k.at(x,18,0,Math.PI,()=>cargo(k,[0x88624d,0x455f6a,0x5c6753][i]!));
    k.at(x,-31,0,0,()=>shelter(k,0,0,0x9b967d));
  }
  k.at(-7.58,-15.8,0,0,()=>guardPost(k));
  k.at(19,-5.03,0,Math.PI/2,()=>vehicle(k,'truck'));
  k.at(-18,9,0,Math.PI/2,()=>vehicle(k,'shuttle'));
  k.at(7.65,-18.1,0,0,()=>vehicle(k,'van'));
  k.at(2,24.2,0,0,()=>warehouse(k,0,0,0x667059));
  if(compact)return;
  // A residential wing, observation deck and motor pool stay in place
  // alongside the office when the operator switches between records.
  for(const side of [-1,1]){
    for(let i=0;i<3;i++){
      k.at(-50+i*7,side*19,0,side>0?Math.PI:0,()=>shelter(k,0,0,0xa7a58f));
    }
    k.box(side*5.6,43,8,13,.07,-.1,0x77786d);
    for(const x of [2.7,5.9,9.1])k.box(side*x,43,.12,11,.02,.01,0xede1ad);
    k.at(side*18.4,43,0,-side*Math.PI/2,()=>vehicle(k,side>0?'rescue':'van'));
    k.at(42,side*17,0,0,()=>guardPost(k));
    for(const [a,b] of [[0,6],[14,20],[20,26]] as const)
      fence(k,[55,side*a],[55,side*b],a!==20);
  }
  k.at(0,57,0,0,()=>hangar(k,0x687374));
  k.at(-19,35,0,Math.PI/2,()=>cargo(k,0x87493f));
  const random=randomFor('camp-verge');
  for(let i=0;i<195;i++){
    const x=(random()-.5)*133,z=(random()-.5)*122;
    if((Math.abs(x)<26&&z>28)||(Math.abs(x)<57&&Math.abs(z)<26))continue;
    if((Math.abs(x)<33&&Math.abs(z)<35)||Math.abs(Math.abs(z)-10)<5||Math.abs(Math.abs(x)-12.46)<5)continue;
    const h=2.1+random()*6;
    k.post(x,z,.29,h*.66,-.16,0x5a4b36);
    for(let j=0;j<4;j++){
      const r=h*(.38+random()*.23);
      k.part('rock',x+Math.sin(j*2)*h*.19,z+Math.cos(j*2)*h*.19,
        r,r,r*1.16,h*(.26+.065*j),[0x455437,0x536341,0x5b703f,0x788450][j]!);
    }
  }
}

/** One cached instanced environment regardless of the number of records at
 * this position. The surface uses the existing offline Poly Haven material. */
export class RecordCamp {
  readonly group=new T.Group();
  private readonly props:T.Group;
  private readonly wings=new Map<Lot,T.Group>();
  private readonly ground=new T.PlaneGeometry(300,300).rotateX(-Math.PI/2);
  private readonly material=new T.MeshStandardMaterial({roughness:1,color:0xbaa77d});
  private readonly grass:T.Texture;
  constructor(palette:Materials,redraw:()=>void){
    const k=new Kit(palette);
    campBuildings(k);
    this.props=k.finish();
    for(const type of Object.keys(lots) as Lot[]){
      const [x,z]=lots[type];
      k.box(x,z,18.7,13.18,.07,-.09,0x97998f);
      k.at(x,z,0,0,()=>buildRecordModel(k,type));
      const wing=k.finish();
      wing.traverse(node=>{if(node instanceof T.Mesh)node.receiveShadow=node.castShadow=true;});
      this.group.add(wing);this.wings.set(type,wing);
    }
    this.props.traverse(node=>{
      if(node instanceof T.Mesh&&!node.material.transparent)node.receiveShadow=node.castShadow=true;
    });
    this.grass=new T.TextureLoader().load('/battles/aerial_grass_rock_diff_1k.jpg',texture=>{
      this.material.map=texture;
      this.material.color.setHex(0xc2bd95);
      this.material.needsUpdate=true;
      redraw();
    });
    this.grass.colorSpace=T.SRGBColorSpace;
    this.grass.wrapS=this.grass.wrapT=T.RepeatWrapping;
    this.grass.repeat.set(11,11);
    this.grass.anisotropy=4;
    const ground=new T.Mesh(this.ground,this.material);
    ground.receiveShadow=true;
    ground.position.y=-.121;
    this.group.add(ground,this.props);
  }
  focus(type:Parameters<typeof buildRecordModel>[1],position:T.Vector3,scale:number){
    const lot:Lot=type==='equipment'||type==='stores'?'office':type;
    for(const [key,wing] of this.wings)wing.visible=key!==lot;
    const [x,z]=lots[lot];
    this.group.scale.setScalar(scale);
    this.group.position.set(position.x-x*scale,position.y,position.z-z*scale);
  }
  dispose(){
    for(const wing of this.wings.values())discard(wing);
    discard(this.props);this.group.removeFromParent();this.group.clear();
    this.grass.dispose();this.material.dispose();this.ground.dispose();
  }
}
