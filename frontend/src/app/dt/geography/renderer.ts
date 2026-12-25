/** Local-only procedural geometry. One canvas, one shared geometry pool and a second minimap viewport. */
import * as T from 'three';
import type {Detail, Part, Point, Pose, Preset, Visual} from './playback';
import { AdaptiveDetail, assignDetails, limits, type Metrics } from './quality';

export function enu(p:Point|Pose) { return new T.Vector3(p[0],p[2],-p[1]); }
const color=new T.Color(), up=new T.Vector3(0,1,0);
const order:Detail[]=['near','medium','far','proxy'];
type Shape=Part['shape']|'shadow'|'ring'|'marker';
const rad=Math.PI/180;

const scale=(x:number,y:number,z:number)=>new T.Vector3(x,z,y);
const rot=(x=0,y=0,z=0)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z));
const head=(degrees:number)=>rot(0,-degrees*rad,0);
const mix=(n:number)=>Math.min(1,Math.max(0,n));
const ink='#20333d';
interface Batch {mesh:T.InstancedMesh;keys:string[];capacity:number}
export type CameraAction='fit'|'focus'|'closer'|'farther'|'left'|'right'|'north'|'south'|'east'|'west'|'above'|'interior';

export class YardRenderer {
  readonly quality=new AdaptiveDetail();
  private readonly gl:T.WebGLRenderer;
  private readonly world=new T.Scene();
  private readonly inset=new T.Scene();
  private readonly camera=new T.PerspectiveCamera(42,1,.1,600);
  private readonly map=new T.OrthographicCamera(-75,75,50,-50,.1,400);
  private readonly batches=new Map<Shape,Batch>();
  private readonly cast=new T.Raycaster();
  private readonly listeners=new AbortController();
  private readonly resize:ResizeObserver;
  private target=new T.Vector3(75,0,-50);
  private radius=151;
  private pitch=.88;
  private yaw=.14;

  private pointer?:{x:number;y:number;shift:boolean;moved:boolean};
  private width=1;
  private height=1;
  private dirty=true;
  private lastRender=0;
  private room=false;
  private disposed=false;

  private readonly base=new T.Matrix4();
  private readonly local=new T.Matrix4();
  private readonly frustum=new T.Frustum();
  private readonly sphere=new T.Sphere();

  following=false;
  selected:string|null=null;
  private current:Visual[]=[];
  private active='';
  private readonly geometryBytes:number;
  private readonly panel={x:0,y:0,w:0,h:0};

  constructor(private readonly canvas:HTMLCanvasElement,private readonly pick:(key:string,display:boolean)=>void,
              onLoss:()=>void) {
    const gl=this.gl=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'low-power'});
    gl.info.autoReset=false;
    gl.autoClear=false;
    this.world.background=new T.Color('#c0d7d8');
    this.inset.background=new T.Color('#153441');
    this.world.fog=new T.Fog('#bdd3cf',157,320);
    const light=new T.DirectionalLight('#fff2ce',2.25);
    light.position.set(-48,90,60);
    this.world.add(new T.HemisphereLight('#f0ffff','#b4bf9a',1.75),light);
    this.map.position.set(75,160,-50); this.map.up.set(0,0,-1); this.map.lookAt(75,0,-50);
    const material = new T.MeshStandardMaterial({roughness:.84,metalness:.04,flatShading:true});
    const plain=new T.MeshBasicMaterial({side:T.DoubleSide});
    const shadow=new T.MeshBasicMaterial({transparent:true,opacity:.22,depthWrite:false});
    let bytes=0;
    const batch=(key:Shape,g:T.BufferGeometry,size:number,m:T.Material=material)=>{
      const mesh=new T.InstancedMesh(g,m,size);
      mesh.frustumCulled=false; mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.setColorAt(0,color); mesh.count=0;
      bytes+=Object.values(g.attributes).reduce((sum,a)=>sum+a.array.byteLength,0)+(g.index?.array.byteLength??0)
        +mesh.instanceMatrix.array.byteLength+(mesh.instanceColor?.array.byteLength??0);
      (key==='marker'?this.inset:this.world).add(mesh);
      this.batches.set(key,{mesh,keys:[],capacity:size});
    };
    batch('box',new T.BoxGeometry(),3400);
    batch('wheel',new T.CylinderGeometry(.5,.5,1,8).rotateZ(Math.PI/2),650);
    batch('tube',new T.CylinderGeometry(.5,.5,1,8),550);
    batch('cone',new T.ConeGeometry(.5,1,8),180);
    batch('ball',new T.SphereGeometry(.5,8,4),500);
    batch('shadow',new T.CircleGeometry(.5,16).rotateX(-Math.PI/2),180,shadow);
    batch('ring',new T.RingGeometry(.44,.5,40).rotateX(-Math.PI/2),20,plain);
    batch('marker',new T.CircleGeometry(.5,8).rotateX(-Math.PI/2),350,plain);
    this.geometryBytes=bytes;
    const signal=this.listeners.signal;
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();onLoss();},{signal});
    canvas.addEventListener('pointerdown',e=>{
      canvas.setPointerCapture(e.pointerId);
      this.pointer={x:e.clientX,y:e.clientY,moved:false,shift:e.shiftKey};
    },{signal});
    canvas.addEventListener('pointermove',e=>{
      const p=this.pointer;
      if(!p)return;
      const dx=e.clientX-p.x,dy=e.clientY-p.y;
      if(!p.moved&&Math.hypot(dx,dy)<4)return;
      p.x=e.clientX;p.y=e.clientY;p.moved=true;
      if(p.shift) { this.following=false;this.target.x-=dx*this.radius*.0015;this.target.z-=dy*this.radius*.0015; }
      else { this.yaw-=dx*.009; this.pitch=Math.max(.09,Math.min(1.54,this.pitch+dy*.008)); }
      this.dirty=true;
    },{signal});
    canvas.addEventListener('pointerup',e=>{
      if(this.pointer&&!this.pointer.moved)this.hit(e);
      this.pointer=undefined;
    },{signal});
    canvas.addEventListener('pointercancel',()=>{this.pointer=undefined;},{signal});
    canvas.addEventListener('wheel',e=>{e.preventDefault();this.command(e.deltaY>0?'farther':'closer');},{signal,passive:false});
    this.resize=new ResizeObserver(()=>{this.dirty=true;});
    this.resize.observe(canvas);
  }
  get interior(){return this.room;}
  private hit(e:PointerEvent) {
    const r=this.canvas.getBoundingClientRect(),x=e.clientX-r.left,y=r.bottom-e.clientY,p=this.panel;
    const mini=x>=p.x&&x<=p.x+p.w&&y>=p.y&&y<=p.y+p.h;
    const uv=mini?new T.Vector2(2*(x-p.x)/p.w-1,2*(y-p.y)/p.h-1):new T.Vector2(2*x/r.width-1,2*y/r.height-1);
    this.cast.setFromCamera(uv,mini?this.map:this.camera);
    const batches=[...this.batches.entries()].filter(([key])=>mini?key==='marker':!['marker','ring','shadow'].includes(key));
    for(const hit of this.cast.intersectObjects(batches.map(([,b])=>b.mesh),false)) {
      const entry=batches.find(([,b])=>b.mesh===hit.object)?.[1].keys[hit.instanceId??-1];
      if(entry){this.pick(entry,this.room&&entry===this.selected);return;}
    }
  }
  command(action:CameraAction) {
    const selected=this.current.find(v=>v.actor.actor_key===this.selected);
    if(action==='fit'){this.target.set(75,0,-50);this.radius=151;this.yaw=.14;this.pitch=.88;this.following=this.room=false;}
    if(action==='focus'&&selected?.pose){
      this.room=false; this.target.copy(enu(selected.pose));
      this.target.y+=selected.model.category==='building'?2:1;
      this.radius=selected.model.category==='building'?28:selected.model.category==='person'?4.2:11;
      this.pitch=.46; this.yaw=.52;
    }
    if(action==='interior'&&selected?.pose&&selected.model.model_key==='headquarters'){
      this.following=false;this.room=true; this.target.copy(enu(selected.pose)).add(new T.Vector3(0,1.85,-1));
      this.yaw=0;this.pitch=.03;this.radius=5.5;
    }
    if(action==='closer')this.radius=Math.max(1.5,this.radius*.76);
    if(action==='farther')this.radius=Math.min(270,this.radius*1.3);
    if(action==='left'||action==='right')this.yaw+=action==='left'?-.27:.27;
    if(action==='above')this.pitch=1.54;
    if(['north','south','east','west'].includes(action)) {
      this.following=false;
      const delta=this.radius*.12;
      if(action==='north'||action==='south')this.target.z+=action==='north'?-delta:delta;
      else this.target.x+=action==='west'?-delta:delta;
    }
    this.dirty=true;
  }
  preset(level:Preset){this.dirty=true;return this.quality.set(level);}
  private put(shape:Shape,p:T.Vector3,s:T.Vector3,paint:string,q=new T.Quaternion(),absolute=false) {
    const batch=this.batches.get(shape)!;
    const i=batch.mesh.count++;
    if(i>=batch.capacity)throw new Error('Visual resource limit reached');
    this.local.compose(p,q,s);
    if(!absolute)this.local.premultiply(this.base);
    batch.mesh.setMatrixAt(i,this.local);
    batch.mesh.setColorAt(i,color.set(paint));
    batch.keys[i]=this.active;
  }
  private bone(a:T.Vector3,b:T.Vector3,diameter:number,paint:string) {
    const delta=b.clone().sub(a);
    this.put('tube',a.clone().lerp(b,.5),new T.Vector3(diameter,delta.length(),diameter),paint,
      new T.Quaternion().setFromUnitVectors(up,delta.normalize()));
  }
  private limb(part:Part,v:Visual,clock:number) {
    const sign=Math.sign(part.at[0]),clip=v.state.clip,paint=v.actor.tint;
    const sitting=clip==='seated'||(clip==='board'&&v.phase>=v.state.duration*.5)||(clip==='exit'&&v.phase<v.state.duration*.5);
    const walking=!sitting&&['jog','walk','carry','exit','board'].includes(clip)&&v.animate;
    const distance=v.pose?Math.hypot(v.pose[0]-v.state.start[0],v.pose[1]-v.state.start[1]):0;
    const stride=clip==='jog'?.85:.57;
    const step=(distance/(2*stride)+(sign>0?.5:0))%1;
    const swing=walking?(step<.5?step*2-.5:.5-(step-.5)*2)*stride:0;
    const lift=walking&&step>.5?Math.sin((step-.5)*Math.PI*2)*.16:0;
    if(part.joint==='leg'){
      const hip=new T.Vector3(sign*.115,.91,0);
      const foot=new T.Vector3(sign*.115,sitting?.48:.09+lift,sitting?-.46:swing);
      const knee=hip.clone().lerp(foot,.5);
      knee.z-=sitting?.2:Math.sqrt(Math.max(.001,.43**2-hip.distanceToSquared(foot)/4));
      this.bone(hip,knee,.163,ink);this.bone(knee,foot,.139,ink);
      this.put('box',foot.clone().add(new T.Vector3(0,-.027,-.056)),new T.Vector3(.156,.125,.28),'#1e2932');
    } else {
      const shoulder=new T.Vector3(sign*.24,1.42,0);
      const working=['carry','load','inspect','operate','service','complete'].includes(clip)||v.model.model_key==='medic'&&clip==='idle';
      const hand=new T.Vector3(sign*(working?.25:.31),working?1.06:sitting?1.18:.93,working?-.39:sitting?-.28:-swing);
      if(clip==='inspect'&&v.animate)hand.y+=.08*Math.sin(clock*4);
      const elbow=shoulder.clone().lerp(hand,.53).add(new T.Vector3(sign*.065,-.064,.07));
      this.bone(shoulder,elbow,.151,paint);this.bone(elbow,hand,.118,paint);
      this.put('ball',hand,new T.Vector3(.11,.13,.122),'#905b42');
    }
  }


  private draw(v:Visual,level:Detail,t:number) {
    if(!v.pose)return;
    const {actor,model,state,pose}=v;
    const world=enu(pose), yaw=head(pose[3]),selected=this.selected===actor.actor_key;
    this.active=actor.actor_key;
    this.base.compose(world,yaw,new T.Vector3(1,actor.height,1));
    const [lo,hi]=model.bounds,w=hi[0]-lo[0],d=hi[1]-lo[1],h=hi[2]-lo[2];
    const progress=mix(v.phase/state.duration);
    const clip=state.clip;
    const wind=v.animate?t:0;
    const move=v.animate&&['moving','reverse','braking'].includes(clip);
    const dist=Math.hypot(pose[0]-state.start[0],pose[1]-state.start[1])*(clip==='reverse'?-1:1);
    if(model.category!=='scenery'&&pose[2]<.1&&(!this.quality.reduction||model.category!=='person'||selected))
      this.put('shadow',new T.Vector3(.18,.042,.09),scale(w*1.12,d*1.12,.1),'#243733');
    if(selected&&!this.room&&model.model_key!=='terrain') {
      const diameter=Math.max(w,d,1.5)*1.36;
      this.put('ring',new T.Vector3(0,.084,0),scale(diameter,diameter,1),'#ffe253');
    }
    if(level==='proxy'){
      this.put('box',new T.Vector3(0,h/2,0),scale(Math.max(.55,w*.8),Math.max(.48,d*.8),h),actor.tint);
      this.put('ball',new T.Vector3(0,h+.12,0),scale(.45,.45,.45),ink);return;
    }
    for(const part of model.parts) {
      if(order.indexOf(part.detail)<order.indexOf(level))continue;
      if(part.joint==='arm'||part.joint==='leg'){this.limb(part,v,t);continue;}
      const p=enu(part.at),s=scale(...part.size);
      let q=new T.Quaternion(),paint=part.color==='#ff00ff'?actor.tint:part.color;
      switch(part.joint) {
        case 'roll': case 'steer':
          if(move)q=rot(-dist/.46,part.joint==='steer'?Math.sin(progress*Math.PI)*.11:0);
          break;
        case 'track': if(move)p.z+=dist%.49;break;
        case 'door': p.x+=Math.sign(p.x)*1.12*(clip==='opening'?progress:clip==='close'?1-progress:['load','deliver'].includes(clip)?1:0);break;
        case 'shutter': {
          const raised=clip==='opening'?progress:['open','service'].includes(clip)?1:0;
          p.y+=raised*3.8; if(p.y>4.97)continue; break;
        }
        case 'gate': {
          const angle=(clip==='opening'?progress:clip==='open'?1:0)*1.49;
          p.y+=(p.z-4)*Math.sin(angle); p.z=4+(p.z-4)*Math.cos(angle);
          q=rot(-angle);break;
        }
        case 'lift': p.y+=clip==='lift'?1.2*progress:clip==='out'?1.2*(1-progress):clip==='moving'&&state.at>=35?1.2:0;break;
        case 'lamp': case 'light':
          paint=clip==='braking'?'#f14431':['power','operate','complete','occupied','moving','reverse','open'].includes(clip)?'#ffe585':'#54625f';
          break;
        case 'fan': if(clip==='power'&&v.animate)q=rot(0,0,wind*6);break;
        case 'panel': if(['service','operate'].includes(clip)){p.x+=.35*mix(progress*5);q=rot(0,.56,0);}break;
        case 'wind': case 'flag': p.x+=.09*Math.sin(wind*1.8+p.z);break;
        case 'head': q=rot(0,v.animate?.22*Math.sin(t*1.8):0,0);break;
        case 'stretcher':
          if(actor.actor_key!=='GY-MED-01'||!['carry','load','idle'].includes(clip))continue;
          if(clip==='load')p.z-=progress*3.6;
          break;
      }
      if(model.category==='vehicle'&&move&&!['roll','steer','track'].includes(part.joint))p.y+=.025*Math.sin(dist*3);
      if(this.quality.reduction>=4&&model.category==='scenery'&&part.detail==='near')continue;
      this.put(part.shape,p,s,paint,q);
    }
    if(model.model_key==='terrain'&&this.quality.reduction<1) {
      for(let i=0;i<12;i++)this.put('box',new T.Vector3(-8,-.43,32-i*6+Math.sin(wind+i)),scale(8,.11,.02),'#a9d6d6');
    }
    if(model.category==='vehicle'&&move&&this.quality.reduction<3) {
      for(let i=0;i<4;i++)this.put('ball',new T.Vector3(Math.sin(i*2)*.44,.25+.12*i,d*.6+((wind*2+i*.2)%1.3)),
        scale(.54,.55,.31),'#bdae8d');
    }
  }
  render(items:Visual[],selected:string|null,t:number,force=false) {
    if(this.disposed)return;
    const now=performance.now();
    if(!force&&!this.dirty&&now-this.lastRender<28)return;
    const previous=this.lastRender; this.lastRender=now;
    const needsResize=this.dirty;
    this.dirty=false;
    if(this.selected!==selected&&this.room)this.command('fit');
    this.selected=selected;this.current=items;
    const focus=items.find(v=>v.actor.actor_key===selected);
    if(this.following&&focus?.pose){this.target.copy(enu(focus.pose));this.target.y+=1;}
    const gl=this.gl,aspect=this.canvas.clientWidth/Math.max(1,this.canvas.clientHeight);
    if(needsResize||this.width!==this.canvas.clientWidth||this.height!==this.canvas.clientHeight) {
      this.width=Math.max(1,this.canvas.clientWidth);this.height=Math.max(1,this.canvas.clientHeight);
      gl.setPixelRatio(Math.min(devicePixelRatio||1,limits[this.quality.preset].ratio)*(this.quality.reduction>=5?.68:1));
      gl.setSize(this.width,this.height,false);
      this.camera.aspect=Math.max(.1,aspect);this.camera.updateProjectionMatrix();
    }
    const radius=this.radius*(aspect<1.1&&!this.room?1.1/Math.max(.5,aspect):1);
    this.camera.position.set(Math.sin(this.yaw)*radius*Math.cos(this.pitch),Math.sin(this.pitch)*radius,
      Math.cos(this.yaw)*radius*Math.cos(this.pitch)).add(this.target);
    this.camera.lookAt(this.target);this.camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));
    for(const {mesh,keys} of this.batches.values()){mesh.count=0;keys.length=0;}
    const visible:{item:Visual;distance:number}[]=[];
    for(const item of items) {
      if(!item.visible||!item.pose)continue;
      const point=enu(item.pose),k=item.actor.actor_key;
      if(item.model.category!=='scenery') {
        this.active=k;
        const measured=item.field?.reported;
        if(measured&&item.field?.illustrative) {
          const fix=enu(measured);
          this.put('marker',new T.Vector3(fix.x,0,fix.z),scale(3.5,3.5,1),'#f5f8ff',undefined,true);
          if(selected===k)this.put('ring',fix.setY(fix.y+.075),scale(1.65,1.65,1),'#f5f8ff',undefined,true);
        }
        const size=selected===k?8:4;
        this.put('marker',new T.Vector3(point.x,selected===k?1:0,point.z),scale(size,size,1),
          k===selected?'#ffe363':item.model.category==='person'?'#f0c9a3':'#83dbcb',undefined,true);
      }
      const r=Math.max(...item.model.bounds.flat().map(Math.abs))*1.65;
      if(this.frustum.intersectsSphere(this.sphere.set(point,r)))visible.push({item,distance:point.distanceTo(this.camera.position)});
    }
    const details=assignDetails(visible,this.quality.preset,selected);
    let people=0,vehicles=0,proxy=0;
    for(const {item} of visible) {
      const detail=details.get(item.actor.actor_key)!;
      if(detail==='proxy')proxy++;
      else if(item.model.category==='person')people++;
      else if(item.model.category==='vehicle')vehicles++;
      this.draw(item,detail,t);
    }
    for(const {mesh} of this.batches.values()) {
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
      mesh.visible=mesh.count>0;
      mesh.boundingSphere=null;
    }
    gl.info.reset();
    gl.setScissorTest(false);gl.setViewport(0,0,this.width,this.height);
    gl.clear();gl.render(this.world,this.camera);
    const w=Math.min(156,Math.round(this.width*.28)),h=Math.round(w*2/3),x=this.width-w-12,y=12;
    Object.assign(this.panel,{x,y,w,h});
    gl.setScissorTest(true);gl.setScissor(x,y,w,h);gl.setViewport(x,y,w,h);
    gl.clear();gl.render(this.inset,this.map);gl.setScissorTest(false);
    const renderBytes=this.canvas.width*this.canvas.height*8*4;
    const metrics:Metrics={preset:this.quality.preset,calls:gl.info.render.calls,triangles:gl.info.render.triangles,
      resourceBytes:this.geometryBytes+renderBytes,textureBytes:0,renderBytes,people,vehicles,proxy,objects:visible.length,
      reduction:this.quality.reduction};

    if(previous && now-previous<160 && this.quality.observe(now-previous,metrics))this.dirty=true;
    return metrics;
  }
  get needsDraw(){return this.dirty;}
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.listeners.abort();this.resize.disconnect();
    const materials=new Set<T.Material>();
    for(const {mesh} of this.batches.values()){
      mesh.geometry.dispose(); mesh.dispose();
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m);
    }
    materials.forEach(m=>m.dispose());
    this.batches.clear();this.world.clear();this.inset.clear();this.current=[];
    this.gl.dispose();
  }
}
