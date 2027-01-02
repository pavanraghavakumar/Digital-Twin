/** Offline, instanced 3D stage. All animation is an absolute sample of the shared player cursor. */
import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {canvasViewport} from '../../webgl-viewport';
import {discard, Kit, Materials, randomFor} from '../../../dt/exercise-scene/kit';
import {camp, cargo, guardPost, hangar} from '../../../dt/exercise-scene/grounds';
import {vehicle} from '../../../dt/exercise-scene/transport';
import {parkedHelicopter} from '../../../dt/encounters/models';
import {footprintGeometry,footprintMaterial} from '../../../dt/geography/contact-shadow';
import { cameraCentre, type Frame, type Instance, type Piece } from './story';
import {StoryResolution} from './resolution';
import {basinRim,BasinHaze,obscuresView,truckTyre} from './basin-effects';

export interface ScreenName {label:string;x:number;y:number;kind:string}
export interface BasinView {angle:number;pitch:number;zoom:number;focus?:[number,number]}
type Shape=Piece['shape']|'shadow'|'tyre'|'panel'|'drum';
const yaw=(h:number)=>-h*Math.PI/180;
const rotation=(x=0,y=0,z=0)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z));
const vector=(x:number,y:number,z:number)=>new T.Vector3(x,z,-y);
const scale=(x:number,y:number,z:number)=>new T.Vector3(x,z,y);
const tint=new T.Color();

const surfaces:Record<string,string>={
  '#9aae86':'#787d59','#c3af8f':'#555b58','#b8a582':'#555b58',
  '#d6c9ac':'#88867b','#c6b997':'#938d7c',
};

// Both batches use the same seeded positions so trunks and crowns align.
function outskirts(place:(x:number,y:number,index:number)=>void){
  const random=randomFor('Lantern Basin outskirts');
  for(let i=0;i<230;i++){
    const x=random()*284-98,y=random()*244-92;
    if((x>-28&&x<119&&y>-19&&y<84)||(Math.abs(x-42)<12&&y>30)||(x<0&&Math.abs(y-26)<11))continue;
    place(x,y,i);
  }
  return random;
}

// Scenery shares the existing offline exercise meshes. The kit's positive
// horizontal Z axis points south, opposite to the story's northing.
function supportArea(k:Kit){
  const apron=0x787970,paint=0xd5c69f,green=0x515c43,metal=0x4a5350;
  const pad=(x:number,y:number,w:number,d:number,top:number)=>
    k.box(x,-y,w,d,.68,top-.68,apron);
  const parking=(x:number,y:number,elevation:number,types:Parameters<typeof vehicle>[1][])=>{
    const w=types.length*4.2;
    pad(x,y,w+1.1,9.4,elevation);
    for(let i=0;i<=types.length;i++)k.box(x-w/2+i*4.2,-y,.095,8,.018,elevation,paint);
    types.forEach((type,i)=>{
      const cx=x-w/2+(i+.5)*4.2;
      k.at(cx,-y,elevation,Math.PI,()=>{
        k.shadow(0,0,4,7.8,.025);
        vehicle(k,type);
      });
      k.box(cx,-y-3.8,2.6,.24,.16,elevation,0xbaa472);
    });
  };
  parking(23,38,.07,['truck','rescue','shuttle']);
  parking(-13,36,-.4,['truck','truck','van','rescue']);
  parking(63,69,-.4,['shuttle','van','truck','truck','rescue']);
  pad(42,69,26,7,-.425);
  pad(15,69,35,13,-.41);
  for(const x of [4,15,26])k.at(x,-69,-.37,0,()=>hangar(k,x===15?0x7a795e:green));
  // The east access lane links the quartermaster's compound and canvas tents.
  pad(104,30,5.2,56,-.43);
  pad(104,28,24,5,-.41);
  for(const y of [12,45])for(const x of [96,112]){
    k.at(x,-y,-.36,0,()=>camp(k));
  }
  for(let i=0;i<3;i++)k.at(109,-20-i*2.34,-.54,0,()=>cargo(k,i===1?0x866b4d:green));
  k.at(30.9,-52,.04,-Math.PI/2,()=>guardPost(k));
  k.at(-6,-19.1,-.42,0,()=>guardPost(k));
  for(const x of [36.1,47.9])for(const y of [47,50,54,57]){
    k.post(x,-y,.22,.86,.04,0xd2a042);
    k.post(x,-y,.23,.24,.49,metal);
  }
  // A braced relay mast at the back of the container apron.
  k.at(83,-53,.06,0,()=>{
    k.box(0,0,3.2,3.2,.36,0,0xaba998);
    for(const side of [-1,1])for(const end of [-1,1]){
      k.box(side*.84,end*.84,.13,.13,10.6,.35,metal);
      for(let i=0;i<5;i++){
        k.at(0,0,.38+i*2.1,side*Math.PI/2+(end<0?Math.PI/2:0),()=>{
          k.box(0,.84,1.8,.11,.11,0,metal);
          k.part('block',0,.84,.105,.105,2.65,-.27,0x8b918b,0,i%2?.67:-.67);
        });
      }
    }
    k.box(0,0,2.27,2.27,.18,10.85,metal);
    k.post(0,0,.16,4.9,11,metal);
    for(const s of [-1,1]){
      k.box(s*.6,0,1.17,.1,.12,11.88,metal);
      k.box(s*1.16,0,.3,.58,2.27,11.26,0xd0cdbf);
    }
    k.post(0,0,.25,.24,15.87,0xe27449);
  });
}

function trainingBase(palette:Materials){
  const k=new Kit(palette);
  const box=(color:string,x:number,y:number,z:number,w:number,d:number,h:number,angle=0,slope=0)=>{
    k.part('block',x,-y,w,d,h,z-h/2,tint.set(color).getHex(),angle,slope);
  };
  const steel='#364744',roof='#586863',olive='#6b7354',paint='#dec079',lamp='#ffe096';
  box('#737c56',44,30,-.7,1200,1200,.32);
  supportArea(k);
  // Continue the west and north approaches beyond the authored yard.
  box('#555b58',42,159,-.49,15,190,.15);
  box('#555b58',-82,26,-.49,164,11,.15);
  for(const s of [-1,1]){
    box('#a9a794',42+s*6.74,159,-.396,.14,190,.025);
    box('#a9a794',-82,26+s*4.83,-.396,164,.14,.025);
  }
  for(let i=0;i<24;i++){
    box('#dac896',42,67+i*5,-.39,.19,2.4,.03);
    box('#dad6b7',-4-i*6,26,-.39,2.5,.19,.03);
  }
  outskirts((x,y)=>box('#615543',x,y,1.5,.37,.37,4.1));
  // Split the fence at the vehicle entrances. The lowest rail sits above
  // the verge, below all the moving labels in the foreground.
  const fence=(x:number,y:number,length:number,angle=0)=>{
    const n=Math.ceil(length/3.6),dx=Math.cos(angle),dy=Math.sin(angle);
    for(let i=0;i<=n;i++)box(steel,x+dx*length*i/n,y+dy*length*i/n,.93,.16,.16,1.9);
    for(const z of [.46,1.55])box('#6a756c',x+dx*length/2,y+dy*length/2,z,length,.1,.11,angle);
  };
  fence(1,4,86);fence(1,58,32);fence(51,58,36);
  fence(87,4,54,Math.PI/2);fence(1,33,25,Math.PI/2);

  // Glass Yard maintenance bay and the lighter, twin-door Lantern Hall.
  for(const [x,y,w,d] of [[9,46,13.4,21],[77,26,15,12]] as const){
    const front=y-d/2,hall=x===77,siding=hall?'#ad9e7c':olive;
    const roofPaint=hall?'#756d59':roof;
    box(siding,x,y,3,w,d,6);
    k.shadow(x,-y,w*1.48,d*1.45,.082);
    box(steel,x,y,.42,w+.16,d+.16,.84);
    for(let j=0;j<5;j++)box(siding,x,y,6+j*.19,w*(1-j*.19),d,.21);
    for(const offset of hall?[-3.14,3.14]:[0]){
      const door=hall?5.2:9.6;
      box(steel,x+offset,front-.11,2.4,door,.3,4.8);
      for(let j=0;j<12;j++)box('#737974',x+offset,front-.29,.22+j*.37,door-.36,.14,.34);
      box(roofPaint,x+offset,front-.59,4.81,door+.4,1.22,.15);
    }
    for(let j=-3;j<=3;j++)box('#284750',x+j*1.77,front-.06,5.31,1.48,.17,.63);
    for(const side of [-1,1]){
      box(roofPaint,x+side*w/4,y,6.48,w/2+.7,d+.63,.29,0,-side*.13);
      for(let j=1;j<=10;j++){
        const offset=w*j/20;
        box(hall?'#8e856d':'#74817b',x+side*offset,y,6.66+(w/4-offset)*.13,.07,d+.62,.085);
      }
      for(let i=-2;i<=2;i++){
        box(steel,x+side*w/2,y+i*d/5,3.2,.16,.19,6);
        box('#36505a',x+side*w/2,y+(i+.5)*d/5-.15,4.61,.08,d*.135,.95);
        box('#a5aca1',x+side*w/2,y+(i+.5)*d/5-.15,5.12,.43,d*.16,.1);
      }
      if(!hall)for(const dy of [-6.7,-2.7,5.6]){
        box('#394842',x+side*3,y+dy,6.8,4.5,2.11,.21,0,-side*.13);
        for(let i=-1;i<=1;i++)
          box('#6e8b94',x+side*3,y+dy+i*.65,6.92,4.26,.59,.085,0,-side*.13);
      }
      box(paint,x+side*5.25,front-.7,.81,.31,.31,1.62);
      box(steel,x+side*5.25,front-.7,1.13,.33,.33,.33);
      box(lamp,x+side*5.3,front-.22,4.41,.93,.34,.21);
    }
    box(steel,x,y,7.08,.45,d+.66,.24);
    box('#424d49',x+2.6,y+2,6.99,2.4,2.5,.69);
    for(let j=-2;j<=2;j++)box('#89948a',x+2.6,y+2+j*.43,7.36,2.11,.2,.12);
  }
  // Retain the painted arch as the story landmark. Its narrow overhead
  // beam leaves the approaching Dusk vehicles visible from the high view.
  for(const x of [34,50]){
    box(steel,x,52,.54,2.4,2.6,1.08);
    box('#994d3a',x,52,2.76,1.38,1.64,4.64);
    for(const z of [1.43,3.92])box('#d9c9a6',x,52,z,1.42,1.68,.39);
    box(lamp,x,52,5.68,.48,.48,.48);
  }
  box('#a65b43',42,52,5.14,18.5,1.21,.52);
  box(steel,42,52,5.45,19,1.45,.16);
  for(const x of [35.8,48.2])box(paint,x,49,.07,.17,25,.038);
  for(let i=0;i<6;i++)box('#e5ddc1',42,35+i*4.7,.085,.19,2.24,.025);
  // Leave openings between the shelter blocks for both walking groups.
  for(const y of [17,24]){
    box('#b5b5a4',24,y,.68,.95,1.41,1.32);
    for(let j=-1;j<=1;j++)box(j?'#cb803e':steel,24,y+j*.45,1.35,.97,.44,.08);
  }
  const approach=Math.atan2(6,54);
  box('#717773',49,11,.012,55,5.8,.085,approach);
  for(const side of [-1,1])box(paint,49,11+side*2.64,.075,53,.13,.027,approach);
  box('#85887c',78,14,.013,16,10,.09);
  for(let j=0;j<4;j++)box('#d9cdac',73+j*3.4,10.7,.08,.15,2.75,.028);
  // The outer sections of the pedestrian lane are flush with the parade
  // square. Faded crossing paint at the hall gives the yard a human scale.
  box('#928d7e',44.5,16,.015,48,4.4,.047,Math.atan2(6,47));
  for(let j=0;j<8;j++)box('#c1bc9f',63.3+j*.62,23,.063,.34,6.4,.023);
  for(const x of [30,55])for(let j=0;j<6;j++)
    box('#bfac7e',x,31+j*1.85,.07,.16,1.05,.036);
  box('#83877b',71,46,.015,30,20,.09);
  for(const y of [37,55])box(paint,71,y,.096,28,.19,.03);
  for(let i=0;i<40;i++){
    const a=i*Math.PI/20;
    box(paint,65+6.5*Math.cos(a),46+6.5*Math.sin(a),.098,.29,1.06,.029,a);
  }
  for(const x of [63.4,66.6])box('#e3e4d1',x,46,.095,.87,6,.03);
  box('#e3e4d1',65,46,.095,2.4,.83,.03);
  k.shadow(65,-46,8.2,5.1,.117);
  for(const x of [58,72])for(const y of [39,53]){
    box(steel,x,y,.17,.31,.31,.22);
    box(lamp,x,y,.32,.21,.21,.11);
  }
  // Fixed equipment lies beyond the cast's paths on the two service pads.
  for(const [x,y,color] of [[79,41,'#52655a'],[79,47,'#7d6447'],[23,53,olive],[23,48,steel]] as const){
    box(color,x,y,1.45,8.5,3.51,2.9);
    for(let j=-5;j<=5;j++){
      box(color,x+j*.71,y,2.93,.18,3.38,.12);
      box(color,x+j*.71,y-1.79,1.44,.18,.12,2.64);
    }
    for(const side of [-1,1])box(steel,x+side*4.17,y-1.78,1.46,.17,.22,2.92);
  }
  const group=k.finish();
  for(const mesh of group.children)if(mesh instanceof T.InstancedMesh&&mesh.material===palette.paint){
    mesh.castShadow=mesh.receiveShadow=true;
  }
  return group;
}

function treeLine(material:T.Material){
  const mesh=new T.InstancedMesh(new T.SphereGeometry(.5,6,4),material,1100);
  let count=0;
  const add=(x:number,y:number,z:number,r:number,h:number,colour:string)=>{
    mesh.setMatrixAt(count,new T.Matrix4().makeScale(r,h,r).setPosition(vector(x,y,z)));
    mesh.setColorAt(count++,tint.set(colour));
  };
  const crown=(x:number,y:number,h:number,i:number)=>{
    add(x,y,h*.59,h*.61,h*.75,i%2?'#3c5135':'#445a39');
    for(let j=0;j<3;j++){
      const a=i*1.65+j*2.1;
      add(x+Math.sin(a)*h*.16,y+Math.cos(a)*h*.16,h*(.56+.1*j),h*.49,h*.53,
        ['#4a5a34','#4c6339','#5c7142','#707d4c'][(i+j)%4]!);
    }
  };
  const random=outskirts((x,y,i)=>crown(x,y,4.6+2.9*Math.abs(Math.sin(i*22)),i));
  const rows:{x:number;y:number;height:number;start:number;parts:T.Matrix4[]}[]=[];
  // Follow the exact planting strip in both reviewed versions of the set.
  for(let x=4;x<88;x+=7)for(const y of [2,60]){
    if(y===60&&x>29&&x<55)continue;
    const height=3.45+random()*1.35,start=count;
    crown(x,y,height,x+y);
    const parts:T.Matrix4[]=[];
    for(let i=start;i<count;i++){
      const part=new T.Matrix4();
      mesh.getMatrixAt(i,part);parts.push(part);
    }
    rows.push({x,y,height,start,parts});
  }
  mesh.count=count;
  mesh.castShadow=mesh.receiveShadow=true;
  // Only the two planting strips can pass between the camera and the cast.
  // Clip the matching authored trunk and all four crown parts together.
  const hidden=new Set<number>(),belowGround=new T.Matrix4().makeTranslation(0,-30,0);
  function clearView(eye:T.Vector3,focus:T.Vector3,actors:Instance[]){
    for(const {x,y,height,start,parts} of rows){
      const key=x+100*y;
      const blocked=obscuresView(eye,x,y,height,focus.x,-focus.z)||
        actors.some(({actor,pose})=>!actor.parent&&actor.model_key!=='Set'&&
          obscuresView(eye,x,y,height,pose[0],pose[1]));
      if(blocked===hidden.has(key))continue;
      if(blocked)hidden.add(key);else hidden.delete(key);
      parts.forEach((part,i)=>mesh.setMatrixAt(start+i,blocked?belowGround:part));
      mesh.instanceMatrix.needsUpdate=true;
    }
  }
  return {mesh,clearView,hidden};
}

// A small, repeatable noise tile provides gravel, worn concrete and muted
// patches of dry grass. Mipmaps suppress shimmer during camera movement.
function groundGrain(){
  const random=randomFor('Lantern ground'),pixels=new Uint8Array(128*128);
  for(let i=0;i<pixels.length;i++)pixels[i]=random()*256;
  const grain=new T.DataTexture(pixels,128,128,T.RedFormat);
  grain.wrapS=grain.wrapT=T.RepeatWrapping;
  grain.minFilter=T.LinearMipmapLinearFilter;grain.magFilter=T.LinearFilter;
  grain.generateMipmaps=true;grain.needsUpdate=true;
  return grain;
}

export class BasinRenderer {
  private readonly stage=new T.Scene();
  private readonly eye=new T.PerspectiveCamera(38,1,.25,580);
  private readonly ray=new T.Raycaster();
  private readonly floor=new T.Plane(new T.Vector3(0,1,0),0);
  private readonly gl:T.WebGLRenderer;
  private readonly meshes=new Map<Shape,T.InstancedMesh>();
  private readonly palette=new Materials();
  private readonly grain=groundGrain();
  private readonly rim=basinRim();
  private readonly parked=parkedHelicopter();
  private readonly haze=new BasinHaze();
  private readonly fixtures:T.Group;
  private readonly trees:ReturnType<typeof treeLine>;
  private readonly mist=new T.Fog('#c3d6d1',130,260);
  private readonly base=new T.Matrix4();
  private readonly matrix=new T.Matrix4();
  private readonly listeners=new AbortController();
  private disposed=false;
  private readonly resolution=new StoryResolution();
  private width=0;
  private height=0;
  constructor(private readonly surface:HTMLCanvasElement,onLoss:()=>void) {
    const gl=this.gl=new T.WebGLRenderer({canvas:surface,powerPreference:'low-power',antialias:true});
    this.stage.background=new T.Color('#b9d7e6');
    this.stage.fog=this.mist;
    const sun=new T.DirectionalLight('#ffebce',2.66);
    sun.position.copy(vector(-14,-8,55));
    sun.target.position.copy(vector(44,30,0));
    gl.shadowMap.enabled=true;gl.shadowMap.type=T.PCFShadowMap;
    sun.castShadow=true;
    Object.assign(sun.shadow.camera,{left:-61,right:61,top:61,bottom:-61,near:1,far:172});
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.049;sun.shadow.bias=-.0004;
    this.stage.add(sun,sun.target,new T.HemisphereLight('#deefff','#ad9676',1.46));
    const standard=this.palette.paint;
    standard.onBeforeCompile=shader=>{
      shader.uniforms['basinGrain']={value:this.grain};
      shader.vertexShader='varying vec3 basinPoint;\n'+shader.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        basinPoint=(instanceMatrix * vec4(transformed,1.)).xyz;
      `);
      shader.fragmentShader='varying vec3 basinPoint; uniform sampler2D basinGrain;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 groundUV=basinPoint.xz+basinPoint.y*vec2(.71,.53);
        float grit=texture2D(basinGrain,groundUV*.105).r-.5;
        float wear=texture2D(basinGrain,groundUV*.007).r-.5;
        float broad=texture2D(basinGrain,groundUV*.00088).r-.5;
        float turf=smoothstep(.028,.072,diffuseColor.g-diffuseColor.b)*step(diffuseColor.r,diffuseColor.g);
        float ground=1.-smoothstep(.08,.18,basinPoint.y);
        diffuseColor.rgb*=.96+grit*.36+ground*(wear*.25+broad*.18);
        diffuseColor.rgb=max(vec3(0.),diffuseColor.rgb+ground*turf*(broad*.19+wear*.085)*vec3(1.,.78,.3));
        vec2 joints=abs(fract(groundUV/5.)-.5)*5.;
        float slab=ground*(1.-turf)*smoothstep(.155,.23,diffuseColor.r);
        float edge=.024+max(fwidth(groundUV.x),fwidth(groundUV.y))*.26;
        diffuseColor.rgb*=1.-slab*.29*(1.-smoothstep(.0,edge,min(joints.x,joints.y)));
      `);
    };
    this.fixtures=trainingBase(this.palette);
    this.trees=treeLine(standard);
    // The apron surface is at .06 m. This is scenery, independent of the
    // saved actors, labels and cues. The rotor stays stopped on the pad.
    this.parked.position.add(vector(65,46,.06));
    this.parked.rotation.y=-2.48;
    this.stage.add(this.fixtures,this.trees.mesh,this.rim,this.haze.group,this.parked);
    const register=(key:Shape,geometry:T.BufferGeometry,count:number,material:T.Material=standard)=>{
      const batch=new T.InstancedMesh(geometry,material,count);
      batch.castShadow=batch.receiveShadow=key!=='shadow';
      batch.frustumCulled=false;batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
      batch.setColorAt(0,tint);batch.count=0;
      this.meshes.set(key,batch);this.stage.add(batch);
    };
    register('box',new T.BoxGeometry(),1024);
    register('panel',new RoundedBoxGeometry(1,1,1,1,.073),48);
    register('tyre',truckTyre(),24);
    register('drum',new T.CylinderGeometry(.5,.5,1,12),24);
    register('cone',new T.ConeGeometry(.5,1,8),100);
    register('ball',new T.SphereGeometry(.5,8,4),200);
    register('wheel',new T.CylinderGeometry(.5,.5,1,14).rotateZ(Math.PI/2),100);
    register('shadow',footprintGeometry(),64,footprintMaterial());
    surface.addEventListener('webglcontextlost',event=>{event.preventDefault();onLoss();},{signal:this.listeners.signal});
  }

  private put(shape:Shape,point:T.Vector3,size:T.Vector3,color:string,q=new T.Quaternion()){
    const mesh=this.meshes.get(shape)!;
    const n=mesh.count++;
    if(n>=mesh.instanceMatrix.count)throw Error('Story budget exceeded');
    this.matrix.compose(point,q,size).premultiply(this.base);
    mesh.setMatrixAt(n,this.matrix);mesh.setColorAt(n,tint.set(color));
  }

  // Detail the existing six-wheel silhouettes in actor space. Keep the
  // damage panels, crew seats and forward signal clear in either branch.
  private carrier(item:Instance,wide:boolean,drill:boolean){
    const amber=item.actor.model_key==='Sunbird';
    const trim=amber?'#dfa433':'#946bbc',frame=amber?'#57513c':'#41493f';
    const rubber='#1b201f',glass='#314753',metal='#535957';
    const box=(color:string,x:number,y:number,z:number,w:number,d:number,h:number)=>
      this.put('box',vector(x,y-(drill?0:item.flash*.23),z+item.impact*.19),scale(w,d,h),color);
    box(rubber,0,2.71,1.25,1.43,.12,.58);
    box(metal,0,2.8,.81,3.04,.25,.26);
    box(frame,0,1.47,2.4,2.89,1.99,.12);
    if(drill){
      const lit=item.damaged||item.flash>0;
      this.put('drum',vector(0,1.36,2.51),scale(.52,.52,.1),rubber);
      this.put('drum',vector(0,1.36,2.71),scale(.38,.38,.3),lit?'#ffc241':'#a85f1d');
      if(item.flash>0){
        this.haze.puff(this.base,vector(0,1.36,2.78),2.5*item.flash,.83*item.flash,'#ffb327',0);
      }
    }
    box(frame,0,2.49,2.07,.1,.09,.61);
    box(metal,0,-2.74,.78,2.75,.17,.22);
    box(trim,0,2.46,2.37,2.62,.09,.075);
    box('#252d2b',0,2.47,2.45,2.86,.29,.08);
    for(const s of [-1,1]){
      box(glass,s*1.366,1.57,2.05,.055,1.35,.5);
      box(trim,s*1.405,1.5,1.72,.12,1.72,.14);
      box(frame,s*1.47,1.78,1.12,.34,1.41,.14);
      box('#b7452d',s*1.04,-2.71,1.16,.48,.12,.24);
      box(frame,s*1.36,-1.64,2.24,.105,1.58,.14);
      if(wide)continue;
      // Recessed headlamp surrounds, split windscreens, steps and mudguards.
      box(rubber,s*.98,2.688,1.27,.7,.088,.4);
      box('#ded4b4',s*.98,2.763,1.27,.44,.042,.18);
      box(frame,s*.98,2.79,1.27,.038,.038,.24);
      box('#5b7580',s*.63,2.47,2.25,1.13,.028,.055);
      box(rubber,s*1.37,2.35,2.02,.07,.1,.69);
      box(frame,s*1.41,1.5,1.33,.1,1.43,.5);
      box(metal,s*1.453,1.51,1.39,.06,1.35,.042);
      box(metal,s*1.54,-.87,1,.12,3.59,.13);
      box(trim,s*1.46,1.84,1.38,.035,.42,.27);
      box(rubber,s*1.36,-2.44,.5,.52,.068,.56);
      box(metal,s*1.52,2.07,1.89,.34,.09,.09);
      box(rubber,s*1.69,2.07,2.06,.18,.19,.37);
      box(metal,s*1.37,1.16,2.06,.09,.1,.54);
      box(rubber,s*1.486,1.11,1.51,.09,.3,.07);
      box(metal,s*1.48,.82,.64,.38,.56,.13);
      box('#b2925b',s*1.29,2.7,1.29,.14,.11,.21);
      for(const y of [-2.23,-1.04])box(frame,s*1.365,y,2.18,.12,.11,amber?1.31:.71);
      for(const y of [-1.77,0,1.77]){
        box(frame,s*1.49,y,1.113,.48,1.24,.095);
        box('#232a25',s*1.49,y,1.054,.41,1.18,.034);
        this.put('wheel',vector(s*1.685,y,.53),scale(.11,.27,.27),rubber);
        for(let i=0;i<5;i++){
          const a=2*Math.PI*i/5-item.distance/.53;
          box(metal,s*1.695,y-.215*Math.sin(a),.53+.215*Math.cos(a),.045,.06,.06);
        }
      }
    }
    if(wide)return;
    for(const h of [1.04,1.14,1.24,1.34,1.44])box(metal,0,2.785,h,1.28,.045,.037);
    for(const x of [-.48,.48])box(rubber,x,2.82,1.25,.048,.035,.57);
    for(const x of [-.93,0,.93])box(metal,x,2.94,.8,.2,.078,.16);
    for(const z of [1.94,2.22])box(frame,0,-2.46,z,2.59,.1,.08);
    box(metal,1.19,.8,2.96,.053,.053,1.18);
    box(frame,1.19,.8,2.47,.17,.17,.28);
    if(amber){
      for(const x of [-1.22,1.22])box(frame,x,-1.56,2.99,.14,1.84,.13);
      for(const y of [-2.32,-.92])box(frame,0,y,3.04,2.61,.11,.1);
      this.put('drum',vector(0,-1.55,3),scale(.56,.56,.17),frame);
    }else{
      // Round casing and recessed face on the existing signal prop.
      if(!drill)this.put('drum',vector(-.52,3.33-item.flash*.23,2.51+item.impact*.19),
        scale(.154,.027,.154),rubber,rotation(Math.PI/2));
      box(frame,.64,.23,2.13,.87,.95,.24);
    }
  }

  private draw(item:Instance,t:number,wide:boolean,reduced:boolean,drill:boolean){
    const {actor,model,pose,clip,impact,flash,distance,smoke}=item;
    const person=['Luma','Vale','Crew'].includes(actor.model_key);
    const vehicle=actor.model_key==='Sunbird'||actor.model_key==='Dusk';
    this.base.compose(vector(pose[0],pose[1],pose[2]+(vehicle?.06:0)),rotation(0,yaw(pose[3])),new T.Vector3(1,1,1));
    if(!actor.parent&&(vehicle||person))this.put('shadow',vector(.17,-.1,.1),
      vehicle?scale(4.8,7.6,1):scale(1.45,1,1),'#17221e');
    const set=actor.model_key==='Set';
    if(vehicle)this.carrier(item,wide,drill);
    const amber=actor.model_key==='Sunbird';
    const uniform=actor.model_key==='Vale'?'#786844':'#4a5843';
    const skin=actor.actor_key.endsWith('-2')?'#875239':actor.actor_key.endsWith('-3')?'#c68b61':'#a57250';
    const phase=actor.actor_key.endsWith('-2')?2.3:actor.actor_key.endsWith('-3')?4.2:0;
    // The final crossing covers many metres in a few presentation seconds.
    // Lengthen the stride there instead of speeding up the limbs fivefold.
    const gait=distance*(t>=30?1.75:4.15)+phase+(actor.model_key==='Vale'?.8:0);
    const walking=clip==='walk'&&!reduced?Math.min(1,item.speed/1.25):0;
    const {smoothstep,lerp}=T.MathUtils;
    const run=walking*smoothstep(item.speed,1.8,4);
    const breathing=person&&!reduced&&!actor.parent ? .012*Math.sin(Math.min(t,40)*2.6+phase) : 0;
    const alert=reduced?1:smoothstep(t,23,23.32)*(1-smoothstep(t,29.6,30));
    const respond=clip==='respond'?(reduced?1:smoothstep(t,24,24.28))*alert:0;
    const raised=clip==='shelter'||clip==='respond'?alert:0;
    const crouch=clip==='ride'?1:raised-respond;
    for(const p of model.parts){
      if(set){
        if(p.shape==='cone')continue;
        // Re-clad only the fixed structures at their scripted locations.
        const [x,y]=p.at;
        if(p.color==='#795b43'&&this.trees.hidden.has(x+100*y))continue;
        if((x<17&&y>34&&y<58)||(x>=69&&y>=19&&y<34)||
           (x>=32&&x<=50&&y>=50&&y<=53)||(x>=23.5&&x<=24&&y>=10&&y<=24))continue;
      }
      if(wide&&(p.level==='near'||this.width<650&&p.level==='medium'&&p.color!=='#795b43'))continue;
      if(p.joint==='whole'&&item.damaged||p.joint==='dent'&&!item.damaged)continue;
      const pos=vector(...p.at),size=scale(...p.size);
      let color=set?surfaces[p.color]??p.color:p.color;
      let q=rotation(),shape:Shape=p.shape;
      if(p.joint==='wheel') {
        // Freeze the final wheel angle, including on direct seeks after an impact.
        q=rotation(-distance/.53);
        color=p.shape==='box'?'#b7b299':p.size[0]>.4?'#222624':'#6d7169';
        if(!wide&&p.shape==='wheel'&&p.size[0]>.4)shape='tyre';
      }else if(vehicle){
        // Keep the story colours on identification panels, with worn matte
        // paint on the cab, cargo body and chassis.
        if(p.color==='#db9d32'||p.color==='#8957bf'){
          color=amber?'#897a51':'#5a614b';
          if(p.at[1]<-1)color=amber?'#796e52':'#555745';
          if(!wide)shape='panel';
        }
        if(p.color==='#488496')color='#293c47';
        if(p.color==='#b88de5')color='#656353';
        if(p.joint==='whole')color=amber?'#be903d':'#766188';
        if(p.color==='#f5e9cb'&&p.at[2]>2)color='#ae9e77';
        if(!drill){
          pos.y+=impact*.19;pos.z+=flash*.23; q=rotation(impact*.04,0,impact*.05);
        }else if(p.joint==='dent'){
          color=p.size[1]>1?'#523e23':'#ffbd43';
        }
        if(p.joint==='prop'){
          if(drill)continue;
          shape='drum';
          size.set(.24,size.z,.24);
          q.multiply(rotation(Math.PI/2));
          color=p.at[1]>3?'#a18449':'#3c4340';
        }else if(p.color==='#ffc746'){
          shape='drum';size.set(.4,.31,.4);pos.y=3.22;
        }
      }else if(person){
        pos.x*=.84;size.x*=.86;
        if(p.joint==='leg')color=uniform;
        if(p.joint==='boot')color='#342f29';
        if(p.joint==='arm')color=uniform;
        if(p.joint==='hand'||p.color==='#a06445')color=skin;
        if(p.joint==='head'){
          pos.y-=.045;size.z*=.87;size.y*=.86;
          if(actor.parent)color=uniform;
        }
        if(p.joint==='torso'&&p.size[2]<.1)color='#3e4135';
        const side=Math.sign(p.at[0]);
        const stride=-walking*Math.sin(gait)*side;
        if(p.joint==='leg'||p.joint==='boot'){
          const leg=p.joint==='leg';
          pos.y=pos.y*(1-.45*crouch)+walking*Math.max(0,Math.cos(gait)*side)*(.14+.1*run);
          pos.z+=stride*(leg?.14:.31)*(1+.25*run)-crouch*(leg?.17:.32);
          if(leg)size.y*=1-.35*crouch;
          q=rotation(.46*crouch-(leg?stride*.48:0));
        }else{
          pos.y+=breathing+(.036+.03*run)*walking*Math.cos(gait*2)-.38*crouch;
          pos.z-=.15*crouch+Math.max(0,pos.y-.8)*.16*run;
          q=rotation(-.21*crouch-.16*run);
          if(p.joint==='torso'&&p.size[2]>.5){
            // Helmet and shoulder panels retain the authored section colours.
            const vest=actor.model_key==='Vale'?'#867450':'#596349';
            const gear=(x:number,y:number,z:number,w:number,d:number,h:number,paint:string)=>
              this.put('box',vector(x,y,z).applyQuaternion(q).add(pos),scale(w,d,h),paint,q);
            gear(0,0,-.025,.55,.475,.46,vest);
            gear(0,-.29,.03,.41,.2,.54,'#444a39');
            if(!wide){
              gear(0,-.29,.23,.44,.225,.13,'#6e7054');
              gear(0,.25,.082,.33,.052,.125,p.color);
              for(const s of [-1,1]){
                gear(s*.177,.15,.22,.078,.18,.24,'#484937');
                gear(s*.134,.255,-.12,.218,.13,.2,'#5a5840');
              }
            }
          }
          if(p.joint==='prop'&&respond){
            pos.z=lerp(pos.z,-.84+flash*.13,respond);pos.y=lerp(pos.y,1.39,respond);
            q=rotation(-.21*crouch-Math.PI/2*respond);
          }
          if(p.joint==='arm'||p.joint==='hand'){
            const arm=p.joint==='arm';
            pos.z+=flash*.12-stride*(arm?.14:.29)-raised*(arm?.24:.55)-run*(arm?.09:.2);
            pos.y+=raised*(arm?.05:.41)+run*(arm?.03:.14);
            q=rotation(-1.38*raised+stride*.45-.43*run);
          }
        }
      }
      this.put(shape,pos,size,color,q);
    }
    if(flash>0&&!drill){
      const size=(vehicle?1.2:.67)*flash;
      const x=vehicle?-.52:.37,y=vehicle?3.41:1.24,z=vehicle?2.51:1.39;
      this.put('ball',vector(x,y,z),scale(size,size*1.65,size),'#ffe79a');
      this.put('box',vector(x,y+1.88,z),scale(.09*flash,2.4*flash,.09*flash),'#ffcb76');
    }
    if(impact>0){
      for(const side of [-1,1]){
        this.put('ball',vector(1.54,-1.4+side*impact,1.48+impact*.4),
          scale(.38*impact,.69*impact,.23*impact),'#ffba49');
        this.haze.puff(this.base,vector(1.91*side,-1.5,.18+impact*.17),
          1.52*impact,.46*impact,'#b99c78',side*impact);
      }
    }
    if(smoke>0){
      for(let j=0;j<8;j++){
        const age=smoke-.045*j;
        if(age<=0)break;
        const drift=Math.sin(j*2.4+age*4);
        this.haze.puff(this.base,vector(1.38+age*.94+drift*.18,-1+.19*Math.cos(j*4),1.55+age*4.4),
          .9+age*2.5,(1-smoke)*.74,j%2?'#574d46':'#736c5e',j+age*drift);
      }
    }
    if(item.wheels&&t<12){
      for(let j=0;j<4;j++){
        const n=(distance*.25+j*.25)%1;
        this.haze.puff(this.base,vector(j%2?-1.04:1.04,-2.8-n*1.7,.2+n*.23),
          .8+n*1.15,.29*Math.sin(n*Math.PI),'#cfb691',j+n);
      }
    }
  }

  point(clientX:number,clientY:number):[number,number]|undefined{
    const box=this.surface.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2((clientX-box.left)*2/box.width-1,1-(clientY-box.top)*2/box.height),this.eye);
    const hit=this.ray.ray.intersectPlane(this.floor,new T.Vector3());
    if(hit&&hit.x>=0&&hit.x<=90&&hit.z<=0&&hit.z>=-60)return [hit.x,-hit.z];
    return;
  }

  render(frame:Frame,view:BasinView,playing:boolean) {
    if(this.disposed)return [];
    const width=Math.max(1,this.surface.clientWidth),height=Math.max(1,this.surface.clientHeight);
    const ratio=this.resolution.sample(performance.now(),playing,width,height,devicePixelRatio);
    if(this.width!==width||this.height!==height||this.gl.getPixelRatio()!==ratio){
      this.width=width;this.height=height;
      this.gl.setDrawingBufferSize(width,height,ratio);
      canvasViewport(this.gl);
    }
    const span=frame.camera[2],wide=span>50;
    const aspect=width/height;
    const [east,north]=view.focus??cameraCentre(frame,view.zoom);
    const {angle,pitch,zoom}=view;
    const overview=T.MathUtils.smoothstep(span,36,97);
    const focus=vector(east,north,1.5+.7*overview);
    const eye=this.eye;
    const depth=new T.Vector3().setFromSphericalCoords(1,Math.PI/2-pitch,angle);
    const right=new T.Vector3(Math.cos(angle),0,-Math.sin(angle));
    const up=new T.Vector3().crossVectors(depth,right);
    const slope=Math.tan(19*Math.PI/180)/Math.min(1,aspect);
    eye.aspect=aspect;eye.fov=2*Math.atan(slope)*180/Math.PI;
    // Fit the shot in perspective using the nearest as well as the farthest
    // corners. Resizing only changes the framing, never the scripted pose.
    let distance=0;
    for(const dx of [-1,1])for(const dz of [-1,1])for(const dy of [-1,1]){
      const corner=new T.Vector3(dx*span*.463,dy*(2.2+1.8*overview),dz*span*.301);
      distance=Math.max(distance,corner.dot(depth)+Math.max(
        Math.abs(corner.dot(right))/aspect,Math.abs(corner.dot(up)))/slope);
    }
    eye.position.copy(focus).addScaledVector(depth,Math.max(13,distance/zoom));
    eye.lookAt(focus);
    this.trees.clearView(eye.position,focus,frame.actors);
    this.mist.near=distance/zoom+45;this.mist.far=distance/zoom+184;
    this.eye.updateProjectionMatrix();this.eye.updateMatrixWorld();
    for(const mesh of this.meshes.values())mesh.count=0;
    this.haze.reset();
    for(const item of frame.actors)this.draw(item,frame.time,wide&&zoom<1.5,frame.reduced,frame.safetyDrill);
    for(const mesh of this.meshes.values()){
      mesh.visible=!!mesh.count;mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
    this.gl.render(this.stage,this.eye);
    if(this.gl.info.render.triangles>250000||this.gl.info.render.calls>180)throw Error('Renderer limit');
    // Project the labels using the same final camera and keep their screen-space
    // rectangles clear of other badges. Compact views use the map's abbreviations.
    const labels:ScreenName[]=[];
    const occupied:{x:number;y:number;half:number}[]=[];
    const compact=width<650;
    const add=(label:string,p:T.Vector3,kind:string,offset=0)=>{
      const v=p.project(this.eye);
      if(Math.abs(v.x)>=.99||Math.abs(v.y)>=1||Math.abs(v.z)>1)return;
      const half=label.length*(compact?3.75:4.3)+8;
      const projected=(v.x+1)*width/2;
      const x=Math.max(half+1,Math.min(width-half-1,projected+offset*(half+12)));
      const top=(1-v.y)*height/2;
      for(const dy of [0,-25,25,-50,50,-75,75]){
        const y=Math.min(height-2,Math.max(25,top+dy));
        if(occupied.some(r=>Math.abs(r.x-x)<r.half+half+2&&Math.abs(r.y-y)<24))continue;
        occupied.push({x,y,half});labels.push({label,x:x/width*100,y:y/height*100,kind});return;
      }
    };
    for(const {actor,pose,damaged} of frame.actors){
      if(actor.parent||actor.model_key==='Set')continue;
      const team=actor.model_key==='Luma'||actor.model_key==='Vale';
      if(team&&!actor.actor_key.endsWith('-3'))continue;
      const symbol=actor.model_key.slice(0,1)+(team?'':actor.actor_key.slice(-1));
      const name=compact?symbol:team?actor.model_key:actor.label;
      const e=pose[0]+(actor.actor_key==='dusk-1'?2:actor.actor_key==='dusk-2'?-2:0);
      const flag=compact?' ×':frame.safetyDrill?' · check':' · hit';
      add(name+(damaged?flag:''),vector(e,pose[1],team?1.4:4.5),actor.model_key,
        team?1-2*T.MathUtils.smoothstep(e,38,52):0);
    }
    if(span>50&&!compact)for(const [name,[e,n]] of Object.entries(frame.places)) {
      add(name,vector(e+(name==='Glass Yard'?-4:0),n+(name==='Square'?-9:0),name==='Painted arch'?12:5),'place');
    }
    return labels;
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.listeners.abort();
    const materials=new Set<T.Material>();
    discard(this.fixtures);
    this.rim.geometry.dispose();this.rim.material.dispose();this.haze.dispose();
    this.parked.traverse(node=>{
      if(node instanceof T.Mesh){node.geometry.dispose();node.material.dispose();}
    });
    for(const mesh of [this.trees.mesh,...this.meshes.values()]){
      mesh.geometry.dispose();mesh.dispose();
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m);
    }
    for(const light of this.stage.children)if(light instanceof T.DirectionalLight)light.shadow.dispose();
    materials.delete(this.palette.paint);this.palette.dispose();this.grain.dispose();
    materials.forEach(m=>m.dispose());this.meshes.clear();this.stage.clear();this.gl.dispose();
  }
}
