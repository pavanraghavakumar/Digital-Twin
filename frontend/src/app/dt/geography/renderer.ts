/** Local-only procedural geometry. One canvas, one shared geometry pool and a second minimap viewport. */
import { drop, environment, groundShadow, normal, rotorTime, type Appearance } from './environment';
import { footprintGeometry, footprintMaterial } from './contact-shadow';
import { siteTrim } from './site-trim';
import * as T from 'three';
import {canvasViewport} from '../../shared/webgl-viewport';
import type {Detail, Part, Point, Pose, Preset, Visual} from './playback';
import { CameraGesture, focusFrame, mapInset, modelCentre, overview, sceneLens } from './viewport';
import { AdaptiveDetail, assignDetails, limits, type Metrics } from './quality';

export function enu(p:Point|Pose) { return new T.Vector3(p[0],p[2],-p[1]); }
const color=new T.Color(), up=new T.Vector3(0,1,0);
const order:Detail[]=['near','medium','far','proxy'];
type Shape=Part['shape']|'shadow'|'ring'|'bracket'|'marker'|'canopy'|'cutaway';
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
  private readonly sun=new T.DirectionalLight('#fff2ce',2.25);
  private readonly sky=new T.HemisphereLight('#f0ffff','#b4bf9a',1.75);
  private readonly haze=new T.Fog('#bdd3cf',157,320);
  private readonly surface=new T.MeshStandardMaterial({roughness:.84,metalness:.04,flatShading:true});
  private readonly shadow=footprintMaterial();
  private air=environment(normal,0);
  private still=false;
  private waterCutaway=false;
  private readonly inset=new T.Scene();
  private readonly camera=new T.PerspectiveCamera(42,1,.1,600);
  private readonly map=new T.OrthographicCamera(-75,75,50,-50,.1,400);
  private readonly batches=new Map<Shape,Batch>();
  private readonly cast=new T.Raycaster();
  private readonly listeners=new AbortController();
  private readonly resize:ResizeObserver;
  private target=new T.Vector3(75,0,-50);
  private radius:number=overview.distance;
  private pitch:number=overview.pitch;
  private yaw:number=overview.yaw;

  private readonly gesture=new CameraGesture();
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
    this.world.fog=this.haze;
    this.sun.position.set(-48,90,60);
    this.world.add(this.sky,this.sun);
    this.map.position.set(75,160,-50); this.map.up.set(0,0,-1); this.map.lookAt(75,0,-50);
    const material = this.surface;
    const plain=new T.MeshBasicMaterial({side:T.DoubleSide});
    const shadow=this.shadow;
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
    batch('canopy',new T.SphereGeometry(.5,12,8),32,
      new T.MeshStandardMaterial({transparent:true,opacity:.38,depthWrite:false,roughness:.26}));
    batch('cutaway',new T.BoxGeometry(),1,
      new T.MeshBasicMaterial({transparent:true,opacity:.38,depthWrite:false}));
    batch('shadow',footprintGeometry(),180,shadow);
    // The small white ring denotes the reported fix during interpolation.
    // Only the selected object's own frame uses the amber corner marks.
    batch('ring',new T.RingGeometry(.478,.5,64).rotateX(-Math.PI/2),1,plain);
    batch('bracket',new T.PlaneGeometry().rotateX(-Math.PI/2),8,plain);
    batch('marker',new T.CircleGeometry(.5,8).rotateX(-Math.PI/2),350,plain);
    this.geometryBytes=bytes;
    const signal=this.listeners.signal;
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();onLoss();},{signal});
    canvas.addEventListener('pointerdown',e=>{
      if(this.gesture.begin(e))canvas.setPointerCapture(e.pointerId);
    },{signal});
    canvas.addEventListener('pointermove',e=>{
      const drag=this.gesture.move(e);
      if(!drag)return;
      const {dx,dy,pan}=drag;
      if(pan) { this.following=false;this.target.x-=dx*this.radius*.0015;this.target.z-=dy*this.radius*.0015; }
      else { this.yaw-=dx*.009; this.pitch=Math.max(.09,Math.min(1.54,this.pitch+dy*.008)); }
      this.dirty=true;
    },{signal});
    canvas.addEventListener('pointerup',e=>{if(this.gesture.end(e))this.hit(e);},{signal});
    for(const name of ['pointercancel','lostpointercapture'] as const){
      canvas.addEventListener(name,e=>this.gesture.cancel(e.pointerId),{signal});
    }
    canvas.addEventListener('wheel',e=>{
      if(document.activeElement!==canvas || e.ctrlKey || e.metaKey || e.altKey || !e.deltaY)return;
      e.preventDefault(); this.command(e.deltaY>0?'farther':'closer');
    },{signal,passive:false});
    this.resize=new ResizeObserver(()=>{this.dirty=true;});
    this.resize.observe(canvas);
  }
  get interior(){return this.room;}
  private hit(e:PointerEvent) {
    const r=this.canvas.getBoundingClientRect(),x=e.clientX-r.left,y=r.bottom-e.clientY,p=this.panel;
    const mini=x>=p.x&&x<=p.x+p.w&&y>=p.y&&y<=p.y+p.h;
    const uv=mini?new T.Vector2(2*(x-p.x)/p.w-1,2*(y-p.y)/p.h-1):new T.Vector2(2*x/r.width-1,2*y/r.height-1);
    this.cast.setFromCamera(uv,mini?this.map:this.camera);
    const batches=[...this.batches.entries()].filter(([key])=>mini?key==='marker':!['marker','ring','bracket','shadow','cutaway'].includes(key));
    for(const hit of this.cast.intersectObjects(batches.map(([,b])=>b.mesh),false)) {
      const entry=batches.find(([,b])=>b.mesh===hit.object)?.[1].keys[hit.instanceId??-1];
      if(entry){this.pick(entry,this.room&&entry===this.selected);return;}
    }
  }
  command(action:CameraAction) {
    const selected=this.current.find(v=>v.actor.actor_key===this.selected);
    if(action==='fit'){this.target.set(75,0,-50);this.radius=overview.distance;this.yaw=overview.yaw;this.pitch=overview.pitch;this.following=this.room=false;}
    if(action==='focus'&&selected?.pose){
      const frame=focusFrame(selected.model.bounds,selected.pose,selected.actor.height,this.width,this.height);
      this.room=false; this.target.copy(enu(frame.centre));
      this.radius=frame.distance;this.pitch=frame.pitch;this.yaw=frame.yaw;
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
      if(clip==='signal'){hand.y=1.78+(v.animate?.18*Math.sin(clock*3):0);hand.x=sign*.52;hand.z=-.12;}
      if(clip==='inspect'&&v.animate)hand.y+=.08*Math.sin(clock*4);
      const elbow=shoulder.clone().lerp(hand,.53).add(new T.Vector3(sign*.065,-.064,.07));
      this.bone(shoulder,elbow,.151,paint);this.bone(elbow,hand,.118,paint);
      this.put('ball',hand,new T.Vector3(.11,.13,.122),'#905b42');
    }
  }


  private corners(v:Visual,world:T.Vector3){
    const [lo,hi]=v.model.bounds;
    const pixel=2*Math.tan(this.camera.fov*rad/2)*world.distanceTo(this.camera.position)/this.height;
    const stroke=T.MathUtils.clamp(pixel*1.85,.026,.43);
    const span=(i:0|1)=>Math.max(.78,Math.min(1.85,pixel*6),(hi[i]-lo[i])/2+.19+stroke);
    const w=span(0),d=span(1),x=(hi[0]+lo[0])/2,z=-(hi[1]+lo[1])/2;
    const arm=Math.min(w*.62,d*.62,Math.max(stroke*5,.21));
    // The package's quay and shore stand above the sea-level origin.
    const y=['pier','dry-dock','base','office','warehouse','observation'].includes(v.model.model_key)?.97:.13;
    for(const u of [-1,1])for(const t of [-1,1]){
      this.put('bracket',new T.Vector3(x+u*(w-arm/2),y,z+t*d),scale(arm+stroke,stroke,1),'#ffe253');
      this.put('bracket',new T.Vector3(x+u*w,y,z+t*(d-arm/2)),scale(stroke,arm+stroke,1),'#ffe253');
    }
  }

  private draw(v:Visual,level:Detail,t:number) {
    if(!v.pose)return;
    const {actor,model,state,pose}=v;
    const world=enu(pose), yaw=head(pose[3]),selected=this.selected===actor.actor_key;
    this.active=actor.actor_key;
    const wave=this.air.phase;
    const vessel=model.anchors['mooring']!==undefined;
    if(vessel&&['sail','turn','slow'].includes(state.clip)&&pose[2]===0){
      // Keep the deck frame stable. The wave crest follows the bow independently.
      this.put('ball',world.clone().add(enu([0,1,.02]).applyQuaternion(yaw)),scale(1,1,.22),'#83b9c0',undefined,true);
    }
    this.base.compose(world,yaw,new T.Vector3(1,actor.height,1));
    const [lo,hi]=model.bounds,w=hi[0]-lo[0],d=hi[1]-lo[1],h=hi[2]-lo[2];
    const progress=mix(v.phase/state.duration);
    const clip=state.clip;
    const wind=v.animate?wave*this.air.wind:0;
    const aircraft=model.anchors['cockpit']!==undefined&&actor.actor_key!=='DECK-PLANE';
    const inAir=pose[2]>.7&&aircraft;
    const flying=state.clip!=='parked'&&state.clip!=='idle';
    const rotor=model.anchors['rotor']&&!this.still?rotorTime(actor.states,Math.min(wave,state.at+v.phase)):0;
    const sailing=vessel&&['sail','turn','slow','dive','surface'].includes(clip)&&pose[2]>-1.3;
    if((model.model_key==='rescue'||model.model_key==='utility')&&flying&&pose[2]<3&&this.quality.reduction<3){
      for(let i=0;i<9;i++){
        const a=i*2.4+wave,r=2.4+(wave+i)%2;
        const size=(1-pose[2]/3)*(1-(wave+i*.3)%1)*.7;
        this.put('ball',new T.Vector3(Math.cos(a)*r,.12-pose[2],Math.sin(a)*r),scale(size,size,.07),'#c7b89e');
      }
    }
    if(vessel&&pose[2]===0&&this.quality.reduction<1&&this.quality.preset!=='Low'){
      // Translucent ripples overlap without writing competing coplanar depths.
      for(let i=0;i<6;i++){
        const width=.24+w*(.24-.028*i),y=wave*1.8+i;
        this.put('shadow',new T.Vector3(w*.5+i*.29+Math.sin(y)*.13,.031,Math.cos(y)*.38),
          scale(width,d*(.79-.09*i),.025),i%2?this.air.water:actor.tint);
      }
    }
    if(sailing){
      const intensity=clip==='slow'?.55:1;
      for(let i=0;i<(this.quality.reduction>=3?4:12);i++){
        const depth=(i+wave*3)%12,slip=(1-depth/12)*intensity;
        for(const sign of [-1,1])this.put('ball',new T.Vector3(sign*(w*.28+depth*.26),.08-pose[2],d*.39+depth*.77),
          scale(slip*1.67,slip*1.88,.11),depth>6?'#67a4ab':'#c0e0d4');
      }
      this.put('ball',new T.Vector3(0,.085-pose[2],-d*.43),scale(w*.92,1.8,.24+.14*Math.sin(wave*2)),'#95c8c6');
    }
    const move=v.animate&&['moving','reverse','braking'].includes(clip);
    const dist=Math.hypot(pose[0]-state.start[0],pose[1]-state.start[1])*(clip==='reverse'?-1:1);
    if(!vessel&&model.category!=='scenery'&&(aircraft||pose[2]<.1)&&(!this.quality.reduction||model.category!=='person'||selected)){
      const footprint=new T.Vector3(...groundShadow(pose,this.air.sunPosition));
      this.put('shadow',footprint,scale(w*1.16,d*1.16,1),'#142638',yaw,true);
    }
    if(selected&&!this.room&&(model.category!=='scenery'||model.model_key==='bridge'))this.corners(v,world);
    if(level==='proxy'){
      this.put('box',new T.Vector3(0,lo[2]+h/2,0),scale(Math.max(.55,w*.8),Math.max(.48,d*.8),h),actor.tint);
      this.put('ball',new T.Vector3(0,h+.12,0),scale(.45,.45,.45),ink);return;
    }
    for(const part of model.parts) {
      if(order.indexOf(part.detail)<order.indexOf(level))continue;
      if(part.joint==='arm'||part.joint==='leg'){this.limb(part,v,t);continue;}
      const p=enu(part.at),s=scale(...part.size);
      let q=new T.Quaternion(),paint=part.color==='#ff00ff'?actor.tint:part.color;
      switch(part.joint) {
        case 'canopy':{
          const seat=model.anchors['cockpit'];
          if(!seat || seat[2]<=0)break;
          // Preserve the sill and give seated crew clearance under the glass.
          const sill=p.y-s.y/2;
          s.y=Math.max(s.y,seat[2]+2.05-sill);
          p.y=sill+s.y/2;
          this.put('canopy',p,s,paint,q);
          continue;
        }
        case 'water':
          if(this.waterCutaway){this.put('cutaway',p,s,this.air.water,q);continue;}
          paint=this.air.water;break;
        case 'beacon':paint=clip==='interrupted'?'#7c574d':Math.sin(wave*2.4)>.1?'#fff2a2':part.color;break;
        case 'display':paint=clip==='interrupted'?'#8f4132':clip==='operate'?'#76d7c5':part.color;break;
        case 'antenna':q=rot(0,wind*.76);break;
        case 'dish':q=rot(-.52,.52*Math.sin(wind*.32));break;
        case 'rotor':case 'prop':q=rot(0,-rotor*(part.joint==='prop'?18:12));break;
        case 'tailrotor':q=rot(rotor*15);break;
        case 'noseprop':q=rot(0,0,rotor*16);break;
        case 'gear':if(inAir)continue;q=part.shape==='wheel'?rot(-Math.hypot(pose[0]-state.start[0],pose[1]-state.start[1])/.31):q;break;
        case 'flap':q=rot(clip==='land'?.34:clip==='bank'?Math.sign(p.x)*.25:0);break;
        case 'ramp':{
          const open=clip==='opening'?progress:clip==='load'?1:clip==='close'?1-progress:0;
          const a=-1.18+1.59*open;
          p.z=4.93+1.6*Math.cos(a);p.y=1.3-1.6*Math.sin(a);q=rot(a);break;
        }
        case 'float':p.y+=.14*Math.sin(wave*1.5+pose[0]);break;
        case 'mooring':if(clip!=='moored')continue;break;
        case 'cable':s.y=Math.max(.04,11.63-pose[2]);p.y=s.y/2;break;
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
    // These details use the package actor's own transform, visibility and
    // category. No independent objects are added to the list or minimap.
    const trim=siteTrim.get(model.model_key);
    if(trim&&!this.room&&this.quality.reduction<4){
      if(model.category==='scenery')this.active='';
      for(const part of trim){
        if(part.fine&&(level==='far'||this.quality.reduction>=3))continue;
        this.put('box',part.at,part.size,part.color);
      }
      this.active=actor.actor_key;
    }
    if(model.model_key==='coast'){
      const glints=this.quality.reduction<1?96:24;
      for(let i=0;i<glints;i++){
        const offset=Math.sin(wave*1.4+i);
        this.put('box',new T.Vector3(i*37%144-72,.016+offset*.055,22-i*31%69),scale(1.47+offset,.15,.025),
          this.air.wet?'#6f98a6':'#81b4b7');
      }
      for(let i=0;i<21;i++)this.put('ball',new T.Vector3(i*7-70,.028,23.7+.2*Math.sin(wave*2+i)),scale(5.6,.61,.17),'#d9e3cc');
    }
    if(model.model_key==='terrain'&&this.quality.reduction<1) {
      for(let i=0;i<12;i++)this.put('box',new T.Vector3(-8,-.43,32-i*6+Math.sin(wind+i)),scale(8,.11,.02),'#a9d6d6');
    }
    if(model.category==='vehicle'&&move&&this.quality.reduction<3) {
      for(let i=0;i<4;i++)this.put('ball',new T.Vector3(Math.sin(i*2)*.44,.25+.12*i,d*.6+((wind*2+i*.2)%1.3)),
        scale(.54,.55,.31),'#bdae8d');
    }
  }
  render(items:Visual[],selected:string|null,t:number,force=false,appearance:Appearance=normal,cutaway=false) {
    if(this.disposed)return;
    const now=performance.now();
    if(!force&&!this.dirty&&now-this.lastRender<28)return;
    const previous=this.lastRender; this.lastRender=now;
    this.dirty=false;
    if(this.selected!==selected&&this.room)this.command('fit');
    this.selected=selected;this.current=items;
    const focus=items.find(v=>v.actor.actor_key===selected);
    this.waterCutaway=!!(cutaway&&focus?.visible&&focus.model.model_key==='submarine'&&focus.pose&&focus.pose[2]<0);
    if(this.following&&focus?.pose){
      this.target.copy(enu(modelCentre(focus.model.bounds,focus.pose,focus.actor.height)));
    }
    const gl=this.gl;
    const width=Math.max(1,this.canvas.clientWidth),height=Math.max(1,this.canvas.clientHeight);
    const ratio=Math.min(devicePixelRatio||1,limits[this.quality.preset].ratio)*(this.quality.reduction>=5?.68:1);
    if(this.width!==width || this.height!==height || gl.getPixelRatio()!==ratio) {
      this.width=width;
      this.height=height;
      if(gl.getPixelRatio()!==ratio)gl.setPixelRatio(ratio);
      gl.setSize(width,height,false);
      const lens=sceneLens(width,height);
      this.camera.aspect=lens.aspect;
      this.camera.fov=lens.fov;
      this.camera.updateProjectionMatrix();
    }
    const radius=this.radius;
    this.camera.position.set(Math.sin(this.yaw)*radius*Math.cos(this.pitch),Math.sin(this.pitch)*radius,
      Math.cos(this.yaw)*radius*Math.cos(this.pitch)).add(this.target);
    this.camera.lookAt(this.target);this.camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));
    for(const {mesh,keys} of this.batches.values()){mesh.count=0;keys.length=0;}
    this.still=appearance.reduced;
    const env=this.air=environment(appearance,t);
    (this.world.background as T.Color).set(this.waterCutaway?env.water:env.sky);
    this.sky.color.set(env.skyLight);this.sky.groundColor.set(env.groundLight);this.sky.intensity=env.ambient;
    this.sun.color.set(env.sun);this.sun.intensity=env.intensity;
    this.sun.position.set(...env.sunPosition);
    this.haze.color.set(this.waterCutaway?env.water:env.sky);this.haze.near=env.fogNear;this.haze.far=env.fogFar;
    this.surface.roughness=env.roughness;this.shadow.opacity=env.shadow;
    if(env.wet){
      this.active='';
      for(let i=0;i<(this.quality.reduction>=3?35:140);i++)this.put('box',new T.Vector3(...drop(i,env.phase)),scale(.048,.048,.88),'#bad9df',rot(0,0,-.13),true);
    }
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
    gl.setScissorTest(false);canvasViewport(gl);
    gl.clear();gl.render(this.world,this.camera);
    const {w,h,x,y}=mapInset(this.width);
    Object.assign(this.panel,{x,y,w,h});
    gl.setScissorTest(true);canvasViewport(gl,{x,y,w,h});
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
