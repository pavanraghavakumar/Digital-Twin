import * as T from 'three';
import { renderContext } from '../render-context';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { cues, heightField, position, units, type Exchange } from './scenario';

export type Viewpoint = 'Valley' | 'Overhead' | 'Blue' | 'Red';

// Group repeated shapes into a single draw per material and shape. The terrain,
// buildings and vehicles are original geometry with no network assets.
function shapes(parent:T.Object3D) {
  const batches = new Map<T.BufferGeometry,{matrix:T.Matrix4;paint:T.Color}[]>();
  const box = new T.BoxGeometry(), wheel = new T.CylinderGeometry(.5,.5,1,12),
    rock = new T.DodecahedronGeometry(.5), pine = new T.ConeGeometry(.5,1,8);
  const part = (shape:T.BufferGeometry, paint:string, x:number,y:number,z:number,
                w:number,h:number,d:number, rx=0,ry=0,rz=0) => {
    const matrix = new T.Matrix4().compose(new T.Vector3(x,y,z),
      new T.Quaternion().setFromEuler(new T.Euler(rx,ry,rz)),new T.Vector3(w,h,d));
    if (!batches.has(shape)) batches.set(shape,[]);
    batches.get(shape)!.push({matrix,paint:new T.Color(paint)});
  };
  function finish() {
    const material = new T.MeshStandardMaterial({roughness:.91,flatShading:true});
    batches.forEach((parts,shape)=>{
      const mesh = new T.InstancedMesh(shape,material,parts.length);
      parts.forEach(({matrix,paint},i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,paint);});
      mesh.castShadow=mesh.receiveShadow=true;
      parent.add(mesh);
    });
  }
  return {box,wheel,rock,pine,part,finish};
}

function vehicle(blue:boolean) {
  const group = new T.Group();
  const {box,wheel,part,finish} = shapes(group);
  const paint = blue?'#586951':'#927754', trim=blue?'#46d7fc':'#ff7250';
  const dark='#272c29', metal='#41473b';
  for(const side of [-1,1]) {
    const z=side*1.42;
    part(box,dark,0,.67,z,6.7,1.18,.68);
    for(let i=-3;i<=3;i++) {
      part(wheel,metal,i*.92,.62,z+side*.31,1.02,.18,1.02,Math.PI/2);
      part(wheel,dark,i*.92,.62,z+side*.42,.46,.08,.46,Math.PI/2);
    }
    for(let i=-3;i<=3;i++) part(box,paint,i*.95,1.35,z+side*.27,.91,.66,.22);
    for(let i=-1;i<=1;i++) part(box,paint,i*.85,2.16,side*1.09,.81,.65,.28,side*-.2);
    part(box,trim,-1.4,2.15,side*1.25,.42,.54,.065);
    part(box,'#d7b984',3.15,1.39,side*1.12,.22,.22,.34);
  }
  part(box,paint,0,1.29,0,6.2,1.03,2.95);
  part(box,paint,3,1.26,0,1.34,.68,2.86,0,0,-.43);
  part(wheel,metal,0,1.88,0,2.9,.4,2.36);
  part(box,paint,-.26,2.21,0,3.55,.76,2.28);
  part(box,paint,1.42,2.24,0,.78,.6,2,0,0,-.38);
  part(wheel,metal,.14,2.67,-.42,.9,.19,.9);
  part(box,dark,.45,2.82,-.42,.28,.22,.42);
  part(wheel,metal,3.78,2.24,0,.19,5,.19,0,0,Math.PI/2);
  part(wheel,dark,6.23,2.24,0,.28,.6,.28,0,0,Math.PI/2);
  part(wheel,dark,-1.76,3.38,.79,.04,2.26,.04);
  for(let i=0;i<5;i++) part(box,metal,-2.86+.17*i,1.83,0,.1,.04,1.8);
  part(box,trim,-.91,2.608,0,.42,.04,2);
  finish();
  return group;
}

function landscape(world:T.Scene, elevation:ReturnType<typeof heightField>, aerial:T.Texture,light:boolean) {
  let seed=80371;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const resolution=light?160:320;
  const plane=new T.PlaneGeometry(460,460,resolution,resolution).rotateX(-Math.PI/2);
  const points=plane.getAttribute('position'), colours:number[]=[];
  for(let i=0;i<points.count;i++) {
    const x=points.getX(i),z=points.getZ(i),h=elevation(x,z);
    points.setY(i,h);
    const track=Math.min(Math.abs(z-1.8*Math.sin(x*.08)),Math.abs(x-4*Math.sin(z*.07)));
    const shade = new T.Color('#cad495').lerp(new T.Color('#ffeeaf'),
      .48+.26*Math.sin(x*.21+z*.057)+.21*Math.cos(z*.42+x*.03));
    if(track<4.2) shade.lerp(new T.Color(track>1&&track<2.5?'#c1a888':'#ffdfba'),Math.min(1,4.2-track));
    shade.multiplyScalar(.8+.32*random()).toArray(colours,i*3);
  }
  plane.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  plane.computeVertexNormals();
  const ground=new T.Mesh(plane,new T.MeshStandardMaterial({map:aerial,vertexColors:true,roughness:1}));
  ground.receiveShadow=true;
  world.add(ground);
  const {box,wheel,pine,rock,part,finish}=shapes(world);
  for(let i=0;i<(light?420:1650);i++) {
    const x=(random()-.5)*260,z=(random()-.5)*230;
    if((Math.abs(x)<58 && Math.abs(z)<30)||Math.abs(x-4*Math.sin(z*.07))<6||Math.abs(z)<6) continue;
    const y=elevation(x,z),size=2.2+random()*6;
    if(random()<.21) {
      part(rock,'#706c5a',x,y,z,size*.84,size*.57,size,0,random()*3);
    } else {
      part(wheel,'#503f32',x,y+size*.24,z,.32,size*.58,.32);
      const leaf=random()<.5?'#374e32':'#475d39';
      part(pine,leaf,x,y+size*.53,z,size*.59,size*.83,size*.59);
      part(pine,leaf,x,y+size*.78,z,size*.42,size*.69,size*.42);
    }
  }
  for(const [x,z] of [[-21,-29],[15,-33],[26,-31],[-36,30],[39,30],[-9,-25]] as const) {
    const y=elevation(x,z);
    part(box,'#998a70',x,y+2.05,z,7.4,4.7,5.7);
    for(const side of [-1,1]) {
      part(box,'#734a39',x,y+5.2,z+side*1.55,8.3,.36,3.82,side*.48);
      for(const dx of [-2.35,0,2.35])part(box,'#363430',x+dx,y+2.5,z+side*2.86,1.12,1.6,.1);
    }
    part(box,'#645849',x-2.6,y+5.4,z,.9,3,.9);
  }
  for(let i=0;i<(light?170:680);i++) {
    const x=(random()-.5)*125,z=(random()-.5)*86;
    if(Math.abs(x)<5||Math.abs(z)<4) continue;
    const size=random()*.85+.09;
    part(rock,random()<.5?'#726b4d':'#867c57',x,elevation(x,z),z,size,size*.58,size*.73,random(),random());
  }
  finish();
}

export class CombatScene {
  private readonly world=new T.Scene();
  private readonly camera=new T.PerspectiveCamera(43,1,.2,460);
  private readonly renderer:T.WebGLRenderer;
  readonly light:boolean;
  private readonly controls:OrbitControls;
  private readonly vehicles=units.map(unit=>vehicle(unit.side==='Blue'));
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

  constructor(private readonly canvas:HTMLCanvasElement, lost:()=>void, grid:Uint8Array, photo:HTMLImageElement) {
    this.elevation=heightField(grid);
    const context=renderContext(canvas);
    if(!context)throw new Error('WebGL 2 unavailable');
    this.light=context.light;
    this.renderer=new T.WebGLRenderer({canvas,context:context.gl,alpha:false});
    this.renderer.shadowMap.enabled=!this.light;
    this.renderer.shadowMap.type=T.PCFShadowMap;
    this.world.background=new T.Color('#d9e3e3');
    this.world.fog=new T.FogExp2('#c7cabc',.0063);
    const key=new T.DirectionalLight('#ffe3b1',2.55);
    key.position.set(-54,65,34);
    key.castShadow=true;
    Object.assign(key.shadow.camera,{left:-70,right:70,top:70,bottom:-70,near:.1,far:200});
    key.shadow.mapSize.set(1536,1536);
    key.shadow.normalBias=.045;
    key.shadow.bias=-.00025;
    this.world.add(new T.HemisphereLight('#e6f3ff','#877562',1.78),key,this.effects,...this.vehicles);
    this.aerial=new T.Texture(photo);
    this.aerial.colorSpace=T.SRGBColorSpace;
    this.aerial.needsUpdate=true;
    landscape(this.world,this.elevation,this.aerial,this.light);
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
    this.controls.maxPolarAngle=Math.PI*.473;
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
    this.camera.aspect=w/h;
    this.camera.updateProjectionMatrix();
    if(!this.manual) this.view(this.mode);
    this.dirty=true;
  }
  view(mode:Viewpoint) {
    this.mode=mode;
    this.manual=false;
    const scale=Math.max(1,1.48/this.camera.aspect);
    this.controls.target.set(0,1,0);
    if(mode==='Valley')this.camera.position.set(9,42,68).multiplyScalar(scale);
    else if(mode==='Overhead')this.camera.position.set(0,83,1).multiplyScalar(scale);
    else {
      const sign=mode==='Blue'?-1:1;
      this.controls.target.set(sign*12,1,sign<0?9:5);
      this.camera.position.set(sign*41,8,sign<0?27:24);
    }
    this.controls.update();
    this.dirty=true;
  }
  centre(name:string) {
    const subject=this.vehicles[units.findIndex(row=>row.name===name)];
    if(!subject)return;
    this.manual=true;
    this.controls.target.copy(subject.position).y+=1;
    this.camera.position.copy(this.controls.target).add(new T.Vector3(subject.position.x<0?-12:12,9,15));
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
      vehicle.position.set(x,elevation(x,z),z);
      vehicle.rotation.set(0,i<3?0:Math.PI,(i<3?1:-1)*Math.atan2(elevation(x+3,z)-elevation(x-3,z),6),'YXZ');
    });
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
      const base=cue?point(cue.to,.4):i<22?new T.Vector3(-11,0,-24):new T.Vector3(13,0,25);
      const n=i%22;
      const p=impact?Math.min(1,age*.28+n*.017):((reduced?0:age*.12)+n/22)%1;
      const glow=p<.21;
      puff.position.set(base.x+p*6+Math.sin(i*9)*(.42+p*2),base.y+p*(impact?10:16)+.6,
        base.z+Math.sin(i*7)*(.6+p*2));
      puff.scale.setScalar((glow?2.3:3.8)+p*7);
      puff.material.color.set(glow?(n%2?'#ff9a2d':'#ffe68e'):'#373937');
      puff.material.opacity=(glow?.95:.72)*(1-p)*(impact?Math.min(1,(2.45-age)*2):1);
    });
    this.renderer.render(this.world,this.camera);
    this.dirty=false;
    return this.vehicles.map((unit,index)=>{
      const point=unit.position.clone().add(new T.Vector3(0,4,0)).project(this.camera);
      return {name:units[index]!.name, blue:index<3, left:50+point.x*50, top:50-point.y*50,
        visible:Math.abs(point.z)<1 && Math.abs(point.x)<.88 && Math.abs(point.y)<.89};
    });
  }
  dispose() {
    this.listeners.abort();
    this.observer.disconnect();
    this.controls.dispose();
    const materials=new Set<T.Material>();
    this.world.traverse(object=>{
      if(object instanceof T.DirectionalLight)object.shadow.dispose();
      if(object instanceof T.InstancedMesh)object.dispose();
      if(object instanceof T.Mesh || object instanceof T.Sprite) {
        if(object instanceof T.Mesh)object.geometry.dispose();
        for(const m of Array.isArray(object.material)?object.material:[object.material])materials.add(m);
      }
    });
    materials.forEach(m=>m.dispose());
    this.texture.dispose();
    this.aerial.dispose();
    this.renderer.dispose();
  }
}
