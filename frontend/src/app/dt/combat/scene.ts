import * as T from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import {canvasViewport} from '../../shared/webgl-viewport';
import { craft } from '../encounters/models';
import { separateLabels, sightlines, vehicleLabel } from './framing';
import { valleySurface } from './ground-detail';
import { renderContext } from '../render-context';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { cues, heightField, position, units, type Exchange } from './scenario';

export type Viewpoint = 'Valley' | 'Overhead' | 'Blue' | 'Red';

// A whorl of tapered boughs. Different tip lengths, lifted inner branches
// and a darker underside keep the silhouette readable from overhead.
function pineWhorl(){
  const shape=new T.ConeGeometry(.5,1,18,1);
  const points=shape.getAttribute('position');
  const colours:number[]=[];
  for(let i=0;i<points.count;i++){
    const x=points.getX(i),z=points.getZ(i),y=points.getY(i);
    const spoke=Math.round(Math.atan2(x,z)*9/Math.PI);
    const tip=spoke%2===0;
    const spread=(tip?1:.56)+.13*Math.sin(spoke*4);
    points.setXYZ(i,x*spread,y<0&&!tip?-.18:y,z*spread);
    const light=y>0?1.32:tip?.92:.48;
    colours.push(light,light,light);
  }
  shape.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  shape.computeVertexNormals();
  return shape;
}

// Group repeated shapes into a single draw per material and shape. The terrain,
// buildings and vehicles are original geometry with no network assets.
function shapes(parent:T.Object3D) {
  type Part={mesh:T.InstancedMesh;index:number;matrix:T.Matrix4};
  type Cluster={centre:T.Vector3;radius:number;hidden:boolean;parts:Part[]};
  const clusters:Cluster[]=[];
  let cluster:Cluster|undefined;
  function group(x:number,y:number,z:number,radius:number){
    cluster={centre:new T.Vector3(x,y,z),radius,hidden:false,parts:[]};
    clusters.push(cluster);
  }
  const batches = new Map<T.BufferGeometry,{matrix:T.Matrix4;paint:T.Color;cluster?:Cluster}[]>();
  const box=new T.BoxGeometry(), wheel=new T.CylinderGeometry(.5,.5,1,9),
    rock=new T.DodecahedronGeometry(.5), crown=new T.IcosahedronGeometry(.5,0),pine=pineWhorl();
  const part = (shape:T.BufferGeometry, paint:string, x:number,y:number,z:number,
                w:number,h:number,d:number, rx=0,ry=0,rz=0) => {
    const matrix = new T.Matrix4().compose(new T.Vector3(x,y,z),
      new T.Quaternion().setFromEuler(new T.Euler(rx,ry,rz)),new T.Vector3(w,h,d));
    if (!batches.has(shape)) batches.set(shape,[]);
    batches.get(shape)!.push({matrix,paint:new T.Color(paint),cluster});
  };
  function finish() {
    const material = new T.MeshStandardMaterial({roughness:.91});
    batches.forEach((parts,shape)=>{
      const paint=shape===pine?new T.MeshStandardMaterial({roughness:1,vertexColors:true}):material;
      const mesh = new T.InstancedMesh(shape,paint,parts.length);
      parts.forEach(({matrix,paint,cluster},i)=>{
        mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,paint);
        cluster?.parts.push({mesh,index:i,matrix});
      });
      mesh.castShadow=mesh.receiveShadow=true;
      mesh.computeBoundingSphere();
      parent.add(mesh);
    });
    const buried=new T.Matrix4().makeTranslation(0,-600,0);
    return (eye:T.Vector3,vehicles:T.Group[])=>{
      const blocked=sightlines(eye,vehicles.map(vehicle=>vehicle.position));
      const changed=new Set<T.InstancedMesh>();
      for(const item of clusters){
        const hidden=blocked(item.centre,item.radius);
        if(hidden===item.hidden)continue;
        item.hidden=hidden;
        for(const {mesh,index,matrix} of item.parts){
          mesh.setMatrixAt(index,hidden?buried:matrix);
          changed.add(mesh);
        }
      }
      changed.forEach(mesh=>mesh.instanceMatrix.needsUpdate=true);
    };
  }
  return {box,wheel,rock,crown,pine,part,finish,group,ungroup:()=>{cluster=undefined;}};
}

// Reuse the detailed library mesh. These six vehicles share two immutable
// geometries and materials while each vehicle has its own transform.
function vehicles(){
  const models=new Map<string,T.Group>();
  return units.map((unit,id)=>{
    const original=models.get(unit.side);
    if(original)return original.clone();
    const {group}=craft({id,name:unit.name,side:unit.side,slot:id%3,kind:'tank',lane:unit.lane,hull:100,lost:Infinity});
    models.set(unit.side,group);
    return group;
  });
}

function landscape(world:T.Scene, elevation:ReturnType<typeof heightField>, aerial:T.Texture,
                   light:boolean,actors:readonly T.Group[],redraw:()=>void) {
  let seed=80371;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const resolution=light?160:320;
  const plane=new T.PlaneGeometry(460,460,resolution,resolution).rotateX(-Math.PI/2);
  const points=plane.getAttribute('position');
  for(let i=0;i<points.count;i++) {
    const x=points.getX(i),z=points.getZ(i),h=elevation(x,z);
    points.setY(i,h);
  }
  plane.computeVertexNormals();
  const ground=new T.Mesh(plane,valleySurface(aerial,actors,redraw));
  ground.receiveShadow=true;
  world.add(ground);
  // Fade into the same colour as distant terrain at the horizon.
  const sky=new T.SphereGeometry(262,32,20),vertices=sky.getAttribute('position');
  const tint=new T.Color(),haze=new T.Color('#c4d7e2'),zenith=new T.Color('#4887c6');
  const skyColours:number[]=[];
  for(let i=0;i<vertices.count;i++){
    tint.copy(haze).lerp(zenith,Math.sqrt(Math.max(0,vertices.getY(i)/262))).toArray(skyColours,3*i);
  }
  sky.setAttribute('color',new T.Float32BufferAttribute(skyColours,3));
  const dome=new T.Mesh(sky,new T.MeshBasicMaterial({vertexColors:true,side:T.BackSide,fog:false,depthWrite:false}));
  dome.name='valley-sky';
  world.add(dome);
  const {box,wheel,crown,pine,rock,part,finish,group,ungroup}=shapes(world);
  for(let i=0;i<(light?420:1650);i++) {
    const x=(random()-.5)*260,z=(random()-.5)*230;
    if((Math.abs(x)<62 && Math.abs(z)<39)||Math.abs(x-4*Math.sin(z*.07))<6||Math.abs(z)<6) continue;
    const y=elevation(x,z),size=2.2+random()*6;
    if(random()<.21) {
      group(x,y,z,size*.56);
      part(rock,'#706c5a',x,y,z,size*.84,size*.57,size,0,random()*3);
    } else {
      group(x,y+size*.56,z,size*.72);
      part(wheel,'#503f32',x,y+size*.26,z,.31,size*.63,.31);
      const leaf=random()<.5?'#38523a':'#536539';
      for(let j=0;j<4;j++){
        const width=size*(.73-j*.12),a=i*.77+j*2.4;
        part(pine,j===0?'#273f31':j===3?'#627740':leaf,
          x,y+size*(.39+j*.164),z,width,size*.44,width*.91,.03,a,.035);
      }
    }
  }
  for(const [x,z] of [[-21,-29],[15,-33],[26,-31],[-36,30],[39,30],[-9,-25]] as const) {
    const y=elevation(x,z);
    const roof=x%2===0?'#46494b':x<0?'#84422e':'#654438';
    group(x,y+3,z,6.6);
    part(box,x%2===0?'#a3957c':'#c5af8a',x,y+2.05,z,7.4,4.7,5.7);
    part(box,'#605a4e',x,y+.03,z,7.55,1.08,5.85);
    part(box,'#4b3931',x,y+5.99,z,8.44,.26,.36);
    for(const side of [-1,1]) {
      part(box,roof,x,y+5.2,z+side*1.55,8.3,.26,3.82,side*.48);
      // Narrow raised roof seams catch the low sun in the valley view.
      for(let rib=-7;rib<=7;rib++){
        part(box,roof,x+rib*.54,y+5.33,z+side*1.62,.054,.065,3.78,side*.48);
      }
      for(const dx of [-2.35,0,2.35]){
        part(box,'#1e2e37',x+dx,y+2.5,z+side*2.86,1.12,1.6,.1);
        for(const offset of [-.78,.78])
          part(box,'#434b40',x+dx+offset,y+2.5,z+side*2.89,.37,1.66,.1);
      }
    }
    for(const side of [-1,1]){
      part(box,'#685848',x+side*3.71,y+1.34,z,.12,2.72,1.58);
      part(box,'#d6bf93',x+side*3.79,y+2.84,z,.42,.15,1.95);
      for(const dx of [-2.35,0,2.35]){
        part(box,'#c2ad8e',x+dx,y+1.64,z+side*2.93,1.44,.12,.28);
        part(box,'#b2a68c',x+dx,y+2.5,z+side*2.927,.066,1.56,.045);
        part(box,'#b2a68c',x+dx,y+2.7,z+side*2.927,1.12,.075,.045);
      }
      part(box,'#695a48',x,y+4.28,z+side*3.12,8.12,.2,.15);
    }
    part(box,'#645849',x-2.6,y+5.4,z,.9,3,.9);
    part(box,'#443e37',x-2.6,y+6.88,z,1.11,.21,1.11);
  }
  ungroup();
  for(let i=0;i<(light?170:680);i++) {
    const x=(random()-.5)*125,z=(random()-.5)*86;
    if(Math.abs(x)<5||Math.abs(z)<4||units.some(u=>Math.abs(u.lane-z)<2.6)) continue;
    const size=random()*.85+.09;
    part(rock,random()<.5?'#726b4d':'#867c57',x,elevation(x,z),z,size,size*.58,size*.73,random(),random());
  }
  // Low brush in uneven clusters, batched with the existing foliage. Leave
  // the crossing and the six moving lanes clear, including both road bends.
  for(let i=0;i<(light?190:640);i++){
    const x=(random()-.5)*123,z=(random()-.5)*78;
    if(Math.abs(z-1.8*Math.sin(x*.08))<4.4||Math.abs(x-4*Math.sin(z*.07))<4.4||
       units.some(u=>Math.abs(u.lane-z)<2.65))continue;
    const h=.12+random()*.36;
    for(let j=-1;j<=1;j++){
      const px=x+j*h*.7,pz=z+(random()-.5)*h;
      part(crown,j===0?'#697448':'#8a884e',px,elevation(px,pz)+h*.18,pz,
        h*.73,h*(j===0?1.4:.9),h*.67,.13,i*.23,j*-.38);
    }
  }
  return finish();
}

export class CombatScene {
  private readonly world=new T.Scene();
  private readonly camera=new T.PerspectiveCamera(43,1,.2,460);
  private readonly renderer:T.WebGLRenderer;
  readonly light:boolean;
  private readonly controls:OrbitControls;
  private readonly vehicles=vehicles();
  private readonly clearView:ReturnType<typeof landscape>;
  private focused?:number;
  private lastTime=-1;
  private lastTurn?:Exchange;
  private readonly effects=new T.Group();
  private readonly trail = new T.Mesh(new T.SphereGeometry(1,10,6),new T.MeshBasicMaterial({color:'#ffde79'}));
  private readonly flash=new T.PointLight('#ff8c32',0,18);
  private readonly smoke:T.Sprite[]=[];
  private readonly texture:T.CanvasTexture;
  private readonly observer:ResizeObserver;
  private readonly listeners=new AbortController();
  private mode:Viewpoint='Valley';
  private manual=false;
  private dirty=true;
  private readonly elevation:ReturnType<typeof heightField>;
  private readonly aerial:T.Texture;
  private environment?:T.Texture;

  constructor(private readonly canvas:HTMLCanvasElement, lost:()=>void, grid:Uint8Array, photo:HTMLImageElement) {
    this.elevation=heightField(grid);
    const context=renderContext(canvas);
    if(!context)throw new Error('WebGL 2 unavailable');
    this.light=context.light;
    this.renderer=new T.WebGLRenderer({canvas,context:context.gl,alpha:false});
    this.renderer.shadowMap.enabled=!this.light;
    this.renderer.shadowMap.type=T.PCFShadowMap;
    this.world.background=new T.Color('#adcfdf');
    this.renderer.toneMapping=T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=.96;
    // Keep contrast on the near models, with haze beyond the clearing.
    this.world.fog=new T.Fog('#c4d7e2',85,245);
    const key=new T.DirectionalLight('#ffe5c2',3.14);
    key.position.set(-65,58,38);
    key.castShadow=true;
    Object.assign(key.shadow.camera,{left:-70,right:70,top:70,bottom:-70,near:.1,far:200});
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(1536,1536);
    key.shadow.normalBias=.045;
    key.shadow.bias=-.00025;
    this.world.add(new T.HemisphereLight('#dceaff','#92785e',this.light?1.25:.99),key,this.effects,...this.vehicles);
    this.aerial=new T.Texture(photo);
    this.aerial.colorSpace=T.SRGBColorSpace;
    this.aerial.anisotropy=this.light?1:Math.min(4,this.renderer.capabilities.getMaxAnisotropy());
    this.aerial.needsUpdate=true;
    this.clearView=landscape(this.world,this.elevation,this.aerial,this.light,this.vehicles,()=>this.dirty=true);
    // Use the existing local daylight panorama for sky and indirect light.
    // Keep the lightweight sky for software WebGL and missing assets.
    if(!this.light){
      void new HDRLoader().loadAsync('/battles/kloofendal_48d_partly_cloudy_puresky_1k.hdr').then(sky=>{
        if(this.listeners.signal.aborted){sky.dispose();return;}
        sky.mapping=T.EquirectangularReflectionMapping;
        this.environment=sky;
        this.world.background=this.world.environment=sky;
        this.world.backgroundIntensity=.55;
        this.world.environmentIntensity=.28;
        this.world.getObjectByName('valley-sky')!.visible=false;
        this.dirty=true;
      }).catch(()=>{ /* A local sky gradient remains available offline. */ });
    }
    const sprite=document.createElement('canvas');
    sprite.width=sprite.height=96;
    const ctx=sprite.getContext('2d')!;
    const gradient=ctx.createRadialGradient(48,48,0,48,48,47);
    gradient.addColorStop(0,'#fff');gradient.addColorStop(.42,'#ffffffac');gradient.addColorStop(1,'#ffffff00');
    ctx.fillStyle=gradient;ctx.fillRect(0,0,96,96);
    this.texture=new T.CanvasTexture(sprite);
    this.effects.add(this.flash,this.trail);
    for(let i=0;i<88;i++){
      const puff=new T.Sprite(new T.SpriteMaterial({map:this.texture,transparent:true,depthWrite:false}));
      this.smoke.push(puff);this.effects.add(puff);
    }
    this.controls=new OrbitControls(this.camera,canvas);
    this.controls.minDistance=12;
    this.controls.maxDistance=185;
    this.controls.maxPolarAngle=Math.PI*.455;
    this.controls.enablePan=false;
    this.controls.addEventListener('change',()=>this.dirty=true);
    this.controls.addEventListener('start',()=>this.manual=true);
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost();},{signal:this.listeners.signal});
    this.observer=new ResizeObserver(()=>this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  private resize() {
    const w=Math.max(this.canvas.clientWidth,1),h=Math.max(this.canvas.clientHeight,1);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5,(this.light?720:2048)/Math.max(w,h)));
    this.renderer.setSize(w,h,false);
    canvasViewport(this.renderer);
    this.camera.aspect=w/h;
    this.camera.updateProjectionMatrix();
    if(!this.manual) this.view(this.mode);
    this.dirty=true;
  }
  view(mode:Viewpoint) {
    this.mode=mode;
    this.focused=undefined;
    this.manual=false;
    const scale=Math.min(2.28,Math.max(1,1.48/this.camera.aspect));
    this.controls.target.set(0,1,0);
    if(mode==='Valley'){
      // Looking down a little more on a phone leaves room between rows
      // for the labels without pushing the two teams out to the edges.
      const narrow=T.MathUtils.clamp((500-this.canvas.clientWidth)/160,0,1);
      this.camera.position.set(8-5*narrow,44+19*narrow,65-27*narrow).multiplyScalar(scale);
    }
    else if(mode==='Overhead')this.camera.position.set(0,83,1).multiplyScalar(scale);
    else {
      const sign=mode==='Blue'?-1:1;
      // Frame the three named vehicles on the chosen side, keeping the
      // crossing in view. Adjust for a portrait stage and browser zoom.
      this.controls.target.set(sign*16,1.8,sign<0?2:-3);
      this.camera.position.copy(this.controls.target).addScaledVector(
        new T.Vector3(sign*43,17,9),Math.max(1,1.6/this.camera.aspect));
    }
    this.controls.update();
    this.dirty=true;
  }
  centre(name:string) {
    const index=units.findIndex(row=>row.name===name);
    const subject=this.vehicles[index];
    if(!subject)return;
    this.focused=index;
    this.manual=true;
    this.controls.target.copy(subject.position).y+=1;
    this.camera.position.copy(this.controls.target).addScaledVector(
      new T.Vector3(subject.position.x<0?-10:10,7.4,11),Math.max(1,1.05/this.camera.aspect));
    this.controls.update();
    this.dirty=true;
  }
  adjust(angle:number,zoom:number) {
    this.manual=true;
    this.camera.position.sub(this.controls.target).applyAxisAngle(new T.Vector3(0,1,0),angle)
      .multiplyScalar(zoom).add(this.controls.target);
    this.controls.update();
    this.dirty=true;
  }
  get needsDraw(){return this.dirty;}
  render(turn:Exchange|undefined,time:number,reduced:boolean,ambient:number) {
    const elevation=this.elevation;
    this.vehicles.forEach((vehicle,i)=>{
      const {x,z}=position(i,time,turn);
      const side=i<3?1:-1;
      const centre=elevation(x,z),front=elevation(x+2.8,z),back=elevation(x-2.8,z);
      vehicle.position.set(x,(front+back+2*centre)*.25,z);
      vehicle.rotation.set(-side*Math.atan2(elevation(x,z+1.4)-elevation(x,z-1.4),2.8),
        i<3?0:Math.PI,side*Math.atan2(front-back,5.6),'YZX');
    });
    if(this.focused!==undefined){
      const target=this.vehicles[this.focused]!.position.clone();
      target.y+=1;
      this.camera.position.add(target.clone().sub(this.controls.target));
      this.controls.target.copy(target);
      this.controls.update();
    }
    if(this.dirty||this.lastTurn!==turn||this.lastTime!==time){
      this.clearView(this.camera.position,this.vehicles);
      this.lastTurn=turn;this.lastTime=time;
    }
    const effects=reduced?[]:cues(turn,time);
    const point=(at:{x:number;z:number},y:number)=>new T.Vector3(at.x,elevation(at.x,at.z)+y,at.z);
    // The short travel and light windows never overlap. The two smoke windows do.
    this.trail.visible=false;
    this.flash.intensity=0;
    for(const cue of effects) {
      if(cue.phase<.55) {
        const end=point(cue.to,.4);
        this.trail.visible=true;
        this.trail.position.lerpVectors(point(cue.from,2.2),end,cue.phase/.55);
        this.trail.scale.set(.16,.16,2.3);
        this.trail.lookAt(end);
      } else if(cue.phase<1.3) {
        this.flash.position.copy(point(cue.to,1.4));
        this.flash.intensity=165*(1.3-cue.phase);
      }
    }
    this.smoke.forEach((puff,i)=>{
      const impact=i>=44;
      const cue=impact?effects.find(row=>row.red===(i>=66)):undefined;
      const age=impact?(cue?.phase??0)-.55:ambient;
      puff.visible=!impact || (age>=0 && age<2.45);
      if(!puff.visible)return;
      const base=cue?point(cue.to,.4):i<22?point({x:-17,z:-40},0):point({x:28,z:-43},0);
      const n=i%22;
      const p=impact?Math.min(1,age*.28+n*.017):((reduced?0:age*.12)+n/22)%1;
      const glow=p<.21;
      puff.position.set(base.x+p*6+Math.sin(i*9)*(.42+p*2),base.y+p*(impact?10:16)+.6,
        base.z+Math.sin(i*7)*(.6+p*2));
      puff.scale.setScalar((glow?2.3:3.8)+p*(impact?7:4));
      puff.material.color.set(glow?(n%2?'#ff9a2d':'#ffe68e'):'#373937');
      puff.material.opacity=(glow?.95:.72)*(1-p)*(impact?Math.min(1,(2.45-age)*2):.34);
    });
    this.renderer.render(this.world,this.camera);
    this.dirty=false;
    const {clientWidth,clientHeight}=this.canvas;
    const anchors=this.vehicles.map((unit,index)=>({
      name:units[index]!.name,blue:index<3,...vehicleLabel(unit.matrixWorld,this.camera,clientHeight),
    }));
    return separateLabels(anchors,clientWidth,clientHeight,
      this.focused===undefined?undefined:units[this.focused]?.name);
  }
  dispose() {
    this.listeners.abort();
    this.observer.disconnect();
    this.controls.dispose();
    const materials=new Set<T.Material>(),geometries=new Set<T.BufferGeometry>();
    this.world.traverse(object=>{
      if(object instanceof T.DirectionalLight)object.shadow.dispose();
      if(object instanceof T.InstancedMesh)object.dispose();
      if(object instanceof T.Mesh || object instanceof T.Sprite) {
        if(object instanceof T.Mesh)geometries.add(object.geometry);
        for(const m of Array.isArray(object.material)?object.material:[object.material])materials.add(m);
      }
    });
    geometries.forEach(g=>g.dispose());
    materials.forEach(m=>m.dispose());
    this.texture.dispose();
    this.aerial.dispose();
    this.environment?.dispose();
    this.renderer.dispose();
  }
}
