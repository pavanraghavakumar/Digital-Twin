import * as T from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import {canvasViewport} from '../../shared/webgl-viewport';
import { craft } from '../encounters/models';
import { addInstallations, type Installation } from '../encounters/installations';
import { Scenery, eyeHeight } from '../encounters/scenery';
import { pineCrown, pineMaterial } from '../encounters/conifers';
import { broadleafCrown, broadleafMaterial } from '../encounters/broadleaf';
import { impactCloud } from '../encounters/impact-cloud';
import { canopyShade, grassTuft, ridgeLine, woodland } from './woodland';
import { separateLabels, vehicleLabel } from './framing';
import { valleySurface } from './ground-detail';
import { renderContext } from '../render-context';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { cues, flightTime, heightField, muzzleReach, units, type Exchange } from './scenario';
import { forestCamera, tankMotion, valleyCamera } from './valley-motion';

export type Viewpoint = 'Valley' | 'Cinema' | 'Aerial' | 'Overhead' | 'Blue' | 'Red';

// Leave the six driving lanes and the bends of both tracks open.
const range:Installation[]=[
  {x:-29,z:-32,facing:0,facility:'workshop'},
  {x:-20,z:-32,facing:0,facility:'stores'},
  {x:-11,z:-32,facing:0,facility:'checkpoint'},
  {x:13,z:-32,facing:0,facility:'tower'},
  {x:23,z:-32,facing:0,facility:'workshop'},
  {x:35,z:-32,facing:0,facility:'stores'},
  {x:-34,z:31,facing:Math.PI,facility:'tower'},
  {x:31,z:31,facing:Math.PI,facility:'checkpoint'},
];
const shoulders=[-9,8];
const reserved=(x:number,z:number)=>
  Math.abs(z-1.8*Math.sin(x*.08))<4.4||
  Math.abs(x-4*Math.sin(z*.07))<(shoulders.some(centre=>Math.abs(z-centre)<2.4)?5.8:4.4)||
  units.some(u=>Math.abs(u.lane-z)<2.65)||
  range.some(site=>Math.abs(site.x-x)<4&&Math.abs(site.z-z)<4);

// Group repeated shapes into a single draw per material and shape. The terrain,
// buildings and vehicles are original geometry with no network assets.
function shapes(parent:T.Object3D,scenery:Scenery,light:boolean) {
  type Cluster=ReturnType<Scenery['cluster']>;
  let cluster:Cluster|undefined;
  function group(x:number,y:number,z:number,radius:number,height=radius){
    cluster=scenery.cluster(x,y,z,radius,height,radius);
  }
  const batches = new Map<T.BufferGeometry,{matrix:T.Matrix4;paint:T.Color;cluster?:Cluster}[]>();
  const box=new T.BoxGeometry(),trunk=new T.CylinderGeometry(.15,.5,1,7),leaf=broadleafCrown(light),
    rock=new T.DodecahedronGeometry(.5),pine=pineCrown(light?31:56),distant=pineCrown(23),tuft=grassTuft();
  const part = (shape:T.BufferGeometry, paint:string, x:number,y:number,z:number,
                w:number,h:number,d:number, rx=0,ry=0,rz=0) => {
    const matrix = new T.Matrix4().compose(new T.Vector3(x,y,z),
      new T.Quaternion().setFromEuler(new T.Euler(rx,ry,rz)),new T.Vector3(w,h,d));
    if (!batches.has(shape)) batches.set(shape,[]);
    batches.get(shape)!.push({matrix,paint:new T.Color(paint),cluster});
  };
  function finish() {
    const material = new T.MeshStandardMaterial({roughness:.91});
    const needles=pineMaterial(),leaves=broadleafMaterial();
    const grass=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
    batches.forEach((parts,shape)=>{
      const paint=shape===pine||shape===distant?needles:shape===leaf?leaves:shape===tuft?grass:material;
      const mesh = new T.InstancedMesh(shape,paint,parts.length);
      parts.forEach(({matrix,paint,cluster},i)=>{
        mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,paint);
        cluster?.(mesh,i,matrix);
      });
      mesh.castShadow=mesh.receiveShadow=shape!==tuft;
      mesh.computeBoundingSphere();
      parent.add(mesh);
    });
    return (eye:T.Vector3,vehicles:T.Group[])=>scenery.clear(eye,vehicles.map(vehicle=>vehicle.position));
  }
  return {box,trunk,rock,pine,distant,leaf,tuft,part,finish,group,ungroup:()=>{cluster=undefined;}};
}

// Track links and gun mounts write to their own vertex ranges, so each
// vehicle needs independent buffers even when it shares a team livery.
function vehicles(){
  return units.map((unit,id)=>craft({id,name:unit.name,side:unit.side,slot:id%3,kind:'tank',
    lane:unit.lane,hull:100,lost:Infinity}));
}

function landscape(world:T.Scene, elevation:ReturnType<typeof heightField>, aerial:T.Texture,
                   light:boolean,actors:readonly T.Group[],paths:T.Vector2[],redraw:()=>void) {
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
  const trees=woodland(light);
  const ground=new T.Mesh(plane,valleySurface(aerial,actors,redraw,canopyShade(trees),paths));
  ground.receiveShadow=true;
  world.add(ground,ridgeLine());
  // Fade into the same colour as distant terrain at the horizon.
  const sky=new T.SphereGeometry(670,32,20),vertices=sky.getAttribute('position');
  const tint=new T.Color(),haze=new T.Color('#b5ccd9'),zenith=new T.Color('#4779a6');
  const skyColours:number[]=[];
  for(let i=0;i<vertices.count;i++){
    tint.copy(haze).lerp(zenith,Math.sqrt(Math.max(0,vertices.getY(i)/670))).toArray(skyColours,3*i);
  }
  sky.setAttribute('color',new T.Float32BufferAttribute(skyColours,3));
  const dome=new T.Mesh(sky,new T.MeshBasicMaterial({vertexColors:true,side:T.BackSide,fog:false,depthWrite:false}));
  dome.name='valley-sky';
  world.add(dome);
  const scenery=new Scenery();
  const {box,trunk,pine,distant,leaf,tuft,rock,part,finish,group,ungroup}=shapes(world,scenery,light);
  for(const {x,z,height:h,radius:r,tint,yaw,deciduous} of trees){
    const y=elevation(x,z);
    group(x,y+.5*h,z,r,h*.54);
    const width=h*(deciduous?.047:.034);
    part(trunk,'#554434',x,y+h*.38,z,width,h*.87,width);
    part(deciduous?leaf:x*x+z*z>118**2?distant:pine,tint,x,y,z,r,h,r,0,yaw);
    if(random()<.08)part(rock,'#706958',x+1,y,z,r*1.2,r*.68,r,0,yaw);
  }
  // Mark the checkpoint on the shoulders of the curved track, between the
  // vehicle lanes. Sample both ends so the feet sit on the local grade.
  for(const z of shoulders)for(const side of [-1,1]){
    const x=4*Math.sin(z*.07)+side*4.65;
    const yaw=Math.atan(.28*Math.cos(z*.07));
    const dx=Math.sin(yaw),dz=Math.cos(yaw);
    const near=elevation(x-dx*1.7,z-dz*1.7),far=elevation(x+dx*1.7,z+dz*1.7);
    const y=(near+far)*.5,pitch=Math.atan2(near-far,3.4);
    group(x,y+.4,z,1.9);
    part(box,'#77786c',x,y+.09,z,.8,.36,3.6,pitch,yaw);
    part(box,'#b1ac99',x,y+.46,z,.46,.5,3.56,pitch,yaw);
    for(let i=-3;i<=3;i++){
      const offset=i*.5;
      part(box,i%2?'#30393a':'#f0b44e',x+dx*offset,y+.76-Math.sin(pitch)*offset,z+dz*offset,
        .48,.19,.495,pitch,yaw);
    }
  }
  ungroup();
  addInstallations(world,scenery,range,(x,z)=>{
    let top=elevation(x,z);
    for(const dx of [-3,0,3])for(const dz of [-3,0,3])top=Math.max(top,elevation(x+dx,z+dz));
    return top;
  });
  for(let i=0;i<(light?170:680);i++) {
    const x=(random()-.5)*125,z=(random()-.5)*86;
    if(reserved(x,z))continue;
    const size=random()*.73+.08;
    part(rock,random()<.5?'#655e4d':'#716b54',x,elevation(x,z),z,size,size*.47,size*.72,random()*.3,random());
  }
  // Low brush in uneven clusters, batched with the existing foliage. Leave
  // the crossing and the six moving lanes clear, including both road bends.
  for(let i=0;i<(light?850:2950);i++){
    const x=(random()-.5)*123,z=(random()-.5)*78;
    if(reserved(x,z))continue;
    const h=.14+random()*.47;
    for(let j=-1;j<=1;j++){
      const px=x+j*h*.7,pz=z+(random()-.5)*h;
      part(tuft,i%3===0?'#90905b':j===0?'#707642':'#939357',px,elevation(px,pz)-.055,pz,
        h*1.25,h*(j===0?1.5:1),h*1.15,.09,i*.23,j*-.12);
    }
  }
  return finish();
}

export class CombatScene {
  private readonly world=new T.Scene();
  private readonly camera=new T.PerspectiveCamera(43,1,.2,890);
  private readonly renderer:T.WebGLRenderer;
  readonly light:boolean;
  private readonly controls:OrbitControls;
  private readonly models=vehicles();
  private readonly vehicles=this.models.map(model=>model.group);
  private readonly paths=units.map(()=>new T.Vector2());
  private readonly clouds:ReturnType<typeof impactCloud>;
  private readonly clearView:ReturnType<typeof landscape>;
  private focused?:number;
  private lastTime=-1;
  private lastTurn?:Exchange;
  private readonly effects=new T.Group();
  private readonly trail = new T.Mesh(new T.SphereGeometry(1,10,6),new T.MeshBasicMaterial({color:'#ffde79'}));
  private readonly flash=new T.PointLight('#ff8c32',0,18);
  private readonly observer:ResizeObserver;
  private readonly listeners=new AbortController();
  private mode:Viewpoint='Valley';
  private manual=false;
  private dirty=true;
  private readonly elevation:ReturnType<typeof heightField>;
  private readonly aerial:T.Texture;
  private environment?:T.Texture;

  constructor(private readonly canvas:HTMLCanvasElement, lost:()=>void, grid:Uint8Array, photo:HTMLImageElement,
              private readonly onManual:()=>void) {
    this.elevation=heightField(grid);
    const context=renderContext(canvas);
    if(!context)throw new Error('WebGL 2 unavailable');
    this.light=context.light;
    this.renderer=new T.WebGLRenderer({canvas,context:context.gl,alpha:false});
    this.renderer.shadowMap.enabled=!this.light;
    this.renderer.shadowMap.type=T.PCFShadowMap;
    this.world.background=new T.Color('#adcfdf');
    this.renderer.toneMapping=T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1;
    // Keep contrast on the near models, with haze beyond the clearing.
    this.world.fog=new T.Fog('#a4b8bd',62,255);
    const key=new T.DirectionalLight('#ffeacb',3.05);
    key.position.set(-65,58,38);
    key.castShadow=true;
    Object.assign(key.shadow.camera,{left:-70,right:70,top:70,bottom:-70,near:.1,far:200});
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(1536,1536);
    key.shadow.normalBias=.045;
    key.shadow.bias=-.00025;
    const fill=new T.DirectionalLight('#b5d8ff',this.light?.72:.46);
    fill.position.set(55,28,-68);
    this.world.add(new T.HemisphereLight('#dceaff','#92785e',this.light?1.1:.9),key,fill,this.effects,...this.vehicles);
    this.aerial=new T.Texture(photo);
    this.aerial.colorSpace=T.SRGBColorSpace;
    this.aerial.anisotropy=this.light?1:Math.min(4,this.renderer.capabilities.getMaxAnisotropy());
    this.aerial.needsUpdate=true;
    this.clearView=landscape(this.world,this.elevation,this.aerial,this.light,this.vehicles,this.paths,()=>this.dirty=true);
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
    this.clouds=impactCloud(this.light);
    this.effects.add(this.flash,this.trail,this.clouds.mesh);
    this.controls=new OrbitControls(this.camera,canvas);
    this.controls.minDistance=7.5;
    this.controls.zoomToCursor=true;
    this.controls.maxDistance=185;
    this.controls.maxPolarAngle=Math.PI*.455;
    this.controls.enablePan=false;
    this.controls.addEventListener('change',()=>this.dirty=true);
    this.controls.addEventListener('start',()=>this.takeControl());
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost();},{signal:this.listeners.signal});
    this.observer=new ResizeObserver(()=>this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  private resize() {
    const w=Math.max(this.canvas.clientWidth,1),h=Math.max(this.canvas.clientHeight,1);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5,(this.light?960:2048)/Math.max(w,h)));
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
    if(mode==='Valley'||mode==='Cinema'||mode==='Aerial'){
      // Looking down a little more on a phone leaves room between rows
      // for the labels without pushing the two teams out to the edges.
      const narrow=T.MathUtils.clamp((500-this.canvas.clientWidth)/160,0,1);
      this.camera.position.set(6-3*narrow,36+27*narrow,61-23*narrow).multiplyScalar(scale);
    }
    else if(mode==='Overhead')this.camera.position.set(0,83,1).multiplyScalar(scale);
    else {
      const sign=mode==='Blue'?-1:1;
      // Frame the three named vehicles on the chosen side, keeping the
      // crossing in view. Adjust for a portrait stage and browser zoom.
      this.controls.target.set(sign*17,1.8,sign<0?2:-3);
      this.camera.position.copy(this.controls.target).addScaledVector(
        new T.Vector3(sign*39,10,1.5),Math.max(1,1.86/this.camera.aspect));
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
      new T.Vector3(subject.position.x<0?-8.4:8.4,4.7,8),Math.max(1,1.05/this.camera.aspect));
    this.controls.update();
    this.dirty=true;
  }
  adjust(angle:number,zoom:number) {
    this.takeControl();
    this.camera.position.sub(this.controls.target).applyAxisAngle(new T.Vector3(0,1,0),angle)
      .multiplyScalar(zoom).add(this.controls.target);
    this.controls.update();
    this.dirty=true;
  }
  private takeControl(){
    this.manual=true;
    this.onManual();
    this.dirty=true;
  }
  get needsDraw(){return this.dirty;}
  private place(object:T.Object3D,pose:ReturnType<typeof tankMotion>){
    const {x,z,sign,pitch}=pose,h=this.elevation;
    const front=h(x+2.8,z),back=h(x-2.8,z);
    object.position.set(x,(front+back+2*h(x,z))*.25,z);
    object.rotation.set(-sign*Math.atan2(h(x,z+1.4)-h(x,z-1.4),2.8),
      sign===1?0:Math.PI,sign*Math.atan2(front-back,5.6)+pitch,'YZX');
  }
  render(turn:Exchange|undefined,time:number,reduced:boolean) {
    const elevation=this.elevation;
    this.clouds.begin();
    this.models.forEach((model,i)=>{
      const pose=tankMotion(i,time,turn,reduced);
      this.place(model.group,pose);
      model.mount?.(pose.aim,pose.recoil);
      model.drive?.(pose.distance);
      this.paths[i]!.set(pose.west,pose.east);
      if(pose.pace>0)this.clouds.treads(model.group.position,model.group.rotation.y,
        Math.sign(pose.velocity)*pose.pace,time,i,false);
    });
    const cinema=(this.mode==='Cinema'||this.mode==='Aerial')&&!this.manual&&!reduced;
    if(cinema){
      const shot=this.mode==='Aerial'?forestCamera(turn,time,this.camera.aspect):
        valleyCamera(turn,turn?time:0,this.camera.aspect,elevation);
      this.controls.target.copy(shot.target);
      this.camera.position.copy(shot.eye);
      this.controls.update();
    }else if(this.focused!==undefined){
      const target=this.vehicles[this.focused]!.position.clone();
      target.y+=1;
      this.camera.position.add(target.clone().sub(this.controls.target));
      this.controls.target.copy(target);
      this.controls.update();
    }
    if(this.dirty||this.lastTurn!==turn||this.lastTime!==time){
      const eye=this.camera.position;
      const height=eyeHeight(eye,this.controls.target,elevation);
      if(height>eye.y){eye.y=height;this.controls.update();}
      // Keep the focus plane clear when orbiting. Bring in aerial haze
      // gradually on the far tree line, even in a low tracking shot.
      if(this.world.fog instanceof T.Fog){
        const distance=eye.distanceTo(this.controls.target);
        this.world.fog.near=Math.max(22,distance*.92);
        this.world.fog.far=distance+172;
      }
      this.clearView(this.camera.position,this.vehicles);
      this.lastTurn=turn;this.lastTime=time;
    }
    // Reconstruct the muzzle on the slope at launch. A moving tank must
    // never pull a projectile or its plume along after it has fired.
    this.trail.visible=false;
    this.flash.intensity=0;
    if(!reduced)for(const cue of cues(turn,time)){
      const {phase,index,to}=cue;
      const pose=tankMotion(index,time-phase,turn,false);
      const base=new T.Object3D();
      this.place(base,pose);
      const axis=new T.Vector3(Math.cos(pose.aim),0,-Math.sin(pose.aim));
      const start=base.localToWorld(axis.clone().multiplyScalar(muzzleReach).setY(2.16));
      axis.applyQuaternion(base.quaternion);
      const end=new T.Vector3(to.x,elevation(to.x,to.z)+.23,to.z);
      this.clouds.cannon(start,axis,phase,index,false);
      if(phase<flightTime){
        const f=phase/flightTime;
        this.trail.visible=true;
        this.trail.position.lerpVectors(start,end,f);
        this.trail.position.y+=2.6*f*(1-f);
        this.trail.scale.set(.052,.052,Math.min(.83,f*24+.13));
        this.trail.lookAt(end);
        this.flash.position.copy(start).addScaledVector(axis,.84);
        this.flash.intensity=380*Math.exp(-phase*18);
      }else{
        const age=phase-flightTime;
        this.clouds.hit(end,age,index,.83,'fire');
        if(age<.82){
          this.flash.position.copy(end).y+=1.2;
          this.flash.intensity=450*Math.exp(-age*5);
        }
      }
    }
    this.clouds.finish();
    this.renderer.render(this.world,this.camera);
    this.dirty=false;
    if(cinema)return [];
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
    this.clouds.dispose();
    this.aerial.dispose();
    this.environment?.dispose();
    this.renderer.dispose();
  }
}
