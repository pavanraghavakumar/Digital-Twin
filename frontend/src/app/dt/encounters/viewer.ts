import * as T from 'three';
import {canvasViewport} from '../../shared/webgl-viewport';
import { renderContext } from '../render-context';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { airImpact, airborne, mountPose, naval, pose, sea, seedOf, terrain, town, trajectory, water, type Simulation, type Unit } from './battles';
import { craft, wingTip } from './models';
import type { SoldierKits } from './soldier';
import { coverLayout, coverMesh, patrolCinema, patrolSize, type PatrolBurst } from './patrol';
import { animatePatrolMember } from './patrol-movement';
import { directorDistance, directorFrame, trackingFrame } from './action-view';
import { eyeHeight } from './scenery';
import { riverHalfWidth, streetCentres, streetEnd, streetHalfWidth } from './street-layout';
import { horizon } from './world';
import { atmosphere } from './atmosphere';
import { snowTracks } from './snow-tracks';
import { impactCloud } from './impact-cloud';
import { deckCamera, deckCrew } from './deck-crew';
import { Materials } from '../exercise-scene/kit';
import { workPad } from '../run-playback/work-pad';
import type { WorkPad } from '../run-playback/scene';

export type Camera = 'Director'|'Overview'|'Follow'|'Overhead'|'Deck';
export interface Tag {
  id:number;x:number;y:number;
  bounds?:{left:number;right:number;top:number;bottom:number};
}
const vec=(p:{x:number;y:number;z:number})=>new T.Vector3(p.x,p.y,p.z);
const patrolScale=(pixelSize:number)=>T.MathUtils.clamp(pixelSize*18,1,6);

// A warm centre at each outlet falls off to a translucent blue tip.
// Both nozzles stay in aircraft space through turns, rolls and camera cuts.
function exhaustPlumes(){
  const group=new T.Group();
  const shape=new T.CylinderGeometry(.028,.193,1,16,6,true).translate(0,.5,0).rotateZ(Math.PI/2);
  const uv=shape.getAttribute('uv'),colours:number[]=[];
  for(let i=0;i<uv.count;i++){
    const t=uv.getY(i),blue=T.MathUtils.smoothstep(t,0,.48);
    colours.push(1-.82*blue,.46-.18*blue,.12+.88*blue,.74*(1-t)**1.65);
  }
  shape.setAttribute('color',new T.Float32BufferAttribute(colours,4));
  const glow=new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,
    blending:T.AdditiveBlending});
  // Attenuate the rim for soft edges against a bright sky or snowfield.
  glow.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <color_vertex>',`
      #include <color_vertex>
      vec3 eyeDir=normalize(-(modelViewMatrix*vec4(position,1.)).xyz);
      float facing=abs(dot(eyeDir,normalize(normalMatrix*normal)));
      vColor.a*=smoothstep(.01,.72,facing);
    `);
  };
  group.position.set(-4.98,-.22,0);
  for(const side of [-1,1]){
    const plume=new T.Mesh(shape,glow);
    plume.position.z=side*.59;
    group.add(plume);
  }
  return group;
}

export class Viewer {
  private readonly impacts?:ReturnType<typeof impactCloud>;
  private readonly world=new T.Scene();
  private readonly lens=new T.PerspectiveCamera(46,1,.25,660);
  private readonly controls:OrbitControls;
  private readonly objects:ReturnType<typeof craft>[];
  private readonly work=new Map<number,ReturnType<typeof workPad>['work']>();
  private readonly taskPalette?:Materials;
  private readonly cover?:ReturnType<typeof coverMesh>;
  private readonly modelBoxes:T.Box3[];
  private readonly renderer?:T.WebGLRenderer;
  private readonly lightProfile:boolean;
  private readonly context?:CanvasRenderingContext2D;
  private readonly landscape?:ReturnType<typeof horizon>;
  private readonly weather?:ReturnType<typeof atmosphere>;
  private readonly glow:T.Sprite[]=[];
  private readonly lines:T.Mesh[]=[];
  private readonly wakes=new Map<number,T.Mesh>();
  private readonly plumes=new Map<number,T.Group>();
  private readonly crews=new Map<number,ReturnType<typeof deckCrew>>();
  private readonly contacts=new Map<number,T.PlaneGeometry>();
  private tracks?:ReturnType<typeof snowTracks>;
  private readonly starts:number[];
  private readonly light=new T.PointLight('#ff8d33',0,24);
  private readonly observer:ResizeObserver;
  private readonly abort=new AbortController();
  private count=0;
  private streaks=0;
  private manual=false;
  private zoomFactor=1;
  private requestedZoom=1;
  private zoomTick=0;
  private mode:Camera='Director';
  private tracking=0;
  private readonly relative=new T.Vector3();
  dirty=true;
  private sizeChanged=true;
  private width=0;
  private height=0;
  get software(){ return !!this.context; }
  get adjusted(){return this.manual||this.requestedZoom!==1;}
  private get trackingLens(){
    return !this.manual&&(this.mode==='Director'||this.mode==='Follow'||this.mode==='Deck');
  }
  private get magnifiedDirector(){
    return this.manual&&this.mode==='Director'&&this.zoomFactor>1;
  }
  get manualView(){return this.manual;}
  get loaded(){return this.landscape?.loaded??Promise.resolve();}

  private readonly frameProjection=new T.Matrix4();
  private readonly unitProjection=new T.Matrix4();
  private readonly frameVolume=new T.Frustum();

  // Count active units whose model bounds intersect the last rendered camera
  // frame. A partially obscured unit still counts, a disabled wreck does not.
  activeInFrame(sim:Simulation,hp:readonly number[]){
    const counts={Blue:0,Red:0};
    const view=this.frameProjection.multiplyMatrices(this.lens.projectionMatrix,this.lens.matrixWorldInverse);
    for(const {id,side} of sim.units){
      const {group}=this.objects[id]!;
      if(!group.visible||hp[id]!<=0)continue;
      this.frameVolume.setFromProjectionMatrix(this.unitProjection.multiplyMatrices(view,group.matrixWorld));
      if(this.frameVolume.intersectsBox(this.modelBoxes[id]!))counts[side]++;
    }
    return counts;
  }

  constructor(private readonly canvas:HTMLCanvasElement,sim:Simulation,lost:()=>void,forceCPU=false,
              private readonly wake?:()=>void,pads?:readonly (WorkPad|null)[]){
    const context=forceCPU?null:renderContext(canvas);
    this.lightProfile=!!context?.light;
    if(context) {
      this.renderer=new T.WebGLRenderer({canvas,context:context.gl,alpha:false});
      this.renderer.shadowMap.enabled=!context.light && sim.battle.domain==='Land';
      this.renderer.shadowMap.type=T.PCFShadowMap;
      this.renderer.toneMapping=T.ACESFilmicToneMapping;
      this.landscape=horizon(sim.battle,this.world,seedOf(sim.battle,sim.run),this.invalidate,context.light);
      this.weather=atmosphere(sim.battle,seedOf(sim.battle,sim.run),context.light);
      if(this.weather)this.world.add(this.weather.object);
      this.world.add(this.light);
      if(sim.events.length){
        this.impacts=impactCloud(context.light);
        this.world.add(this.impacts.mesh);
      }
      for(let i=0;i<170;i++){
        const sprite=new T.Sprite(new T.SpriteMaterial({map:this.landscape.mist,transparent:true,depthWrite:false}));
        this.glow.push(sprite);this.world.add(sprite);
      }
      const beam=new T.BoxGeometry(1,1,1);
      for(let i=0;i<82;i++){
        const part=new T.Mesh(beam,new T.MeshBasicMaterial({transparent:true,depthWrite:false}));
        this.lines.push(part);this.world.add(part);
      }
      canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost();},{signal:this.abort.signal});
    }else{
      const context=canvas.getContext('2d');
      if(!context)throw new Error('No supported drawing surface');
      this.context=context;
    }
    const kits:SoldierKits|undefined=this.renderer?new Map():undefined;
    if(pads?.some(Boolean))this.taskPalette=new Materials();
    this.objects=sim.units.map(u=>{
      const model=craft(u,patrolSize(sim,u,!!this.renderer),kits);
      const pad=pads?.[u.id];
      if(pad && this.taskPalette){
        const setup=workPad(this.taskPalette,pad,sim.battle,u,model.group);
        this.work.set(u.id,setup.work);
        model.group=setup.group;
      }
      return model;
    });
    this.starts=sim.units.map(u=>pose(sim,u,0).x);
    const pieces=coverLayout(sim);
    if(pieces.length){
      const height=town(sim.battle)?()=>.40:this.landscape?.groundHeight??((x:number,z:number)=>terrain(sim.battle,x,z));
      this.cover=coverMesh(pieces,sim.battle.id==='snow',height);
      this.world.add(this.cover);
    }
    // Capture the model before contact shadows and wakes are added. Reproject
    // its eight corners instead of traversing every mesh while the camera moves.
    this.modelBoxes=this.objects.map(({group})=>{
      group.updateMatrixWorld();
      return new T.Box3().setFromObject(group).applyMatrix4(group.matrixWorld.clone().invert());
    });
    let wakeGeometry:T.PlaneGeometry|undefined;
    this.objects.forEach((model,i)=>{
      this.world.add(model.group);
      if(this.work.has(i))return;
      const {kind}=sim.units[i]!;
      if(this.renderer&&airborne(kind)&&kind!=='helicopter'){
        const jets=exhaustPlumes();
        model.group.add(jets);
        this.plumes.set(i,jets);
      }
      if(sim.battle.elimination&&naval(kind))this.crews.set(i,deckCrew(sim.units[i]!,model.group,this.landscape?.mist,kits));
      if(naval(kind) && this.landscape?.wake){
        wakeGeometry??=new T.PlaneGeometry(35,17,40,14).rotateX(-Math.PI/2).translate(-9,0,0);
        const wake=new T.Mesh(wakeGeometry,this.landscape.wake);
        wake.scale.copy(model.group.scale);
        this.wakes.set(i,wake);
        this.world.add(wake);
      }
      if(!this.landscape||airborne(kind)||naval(kind))return;
      // Contact shading remains available on systems with shadow maps disabled.
      const foot=kind==='patrol';
      const deck=town(sim.battle);
      const footprint=new T.PlaneGeometry(foot?5.8:10.3,foot?6.2:5.9,deck?1:8,deck?1:5)
        .rotateX(-Math.PI/2).translate(foot?-.83:-.18,.03,0);
      const shade=new T.Mesh(footprint,
        new T.MeshBasicMaterial({map:this.landscape.mist,color:0x160f08,transparent:true,
          depthWrite:false,opacity:foot?.41:.66,polygonOffset:true,polygonOffsetFactor:-1}));
      if(!deck)this.contacts.set(i,footprint);
      model.group.add(shade);
      if(foot)for(const member of model.walkers.slice(5)){
        const contact=new T.Mesh(new T.PlaneGeometry(1.64,1.1).rotateX(-Math.PI/2),shade.material);
        contact.position.y=-.036;
        member.boots[0]?.add(contact);
      }
    });
    this.controls=new OrbitControls(this.lens,canvas);
    this.controls.enablePan=false;
    this.controls.zoomToCursor=true;
    this.controls.minDistance=7;
    this.controls.maxDistance=220;
    this.controls.maxPolarAngle=Math.PI*.486;
    // Keep the moving subject in frame during wheel zoom. In a free view,
    // OrbitControls zooms into the part of the scene under the mouse.
    canvas.addEventListener('wheel',event=>{
      if(!event.deltaY||event.ctrlKey||event.metaKey||event.altKey)return;
      if(!this.trackingLens&&!(event.deltaY>0&&this.magnifiedDirector))return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const pixels=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?canvas.clientHeight:1);
      this.adjust(0,Math.exp(T.MathUtils.clamp(pixels*.0018,-.36,.36)));
    },{capture:true,passive:false,signal:this.abort.signal});
    // Clicking the canvas for keyboard focus must not suspend tracking.
    let gesture=false;
    this.controls.addEventListener('start',()=>{gesture=true;});
    this.controls.addEventListener('end',()=>{gesture=false;});
    this.controls.addEventListener('change',()=>{
      if(gesture&&!this.framing)this.manual=true;
      this.invalidate();
    });
    // Resizing a canvas clears both its WebGL and 2D backing surfaces. Apply
    // the new size and paint in the same frame, even for paused playback.
    this.observer=new ResizeObserver(()=>{this.sizeChanged=true;this.invalidate();});
    this.observer.observe(canvas);
  }
  readonly invalidate=()=>{
    if(this.dirty || this.abort.signal.aborted)return;
    this.dirty=true;
    this.wake?.();
  };
  private resize(){
    const w=Math.max(1,this.canvas.clientWidth),h=Math.max(1,this.canvas.clientHeight);
    const ratio=Math.min(1.4,devicePixelRatio||1,(this.lightProfile?720:2080)/Math.max(w,h));
    if(this.width===w && this.height===h && (!this.renderer || this.renderer.getPixelRatio()===ratio))return;
    this.width=w;this.height=h;
    this.lens.aspect=w/h;this.lens.updateProjectionMatrix();
    this.controls.maxDistance=Math.min(340,Math.max(220,220/this.lens.aspect));
    if(this.renderer){
      this.renderer.setDrawingBufferSize(w,h,ratio);
      canvasViewport(this.renderer);
    }else{this.canvas.width=w;this.canvas.height=h;}
    this.dirty=true;
  }
  camera(mode:Camera,id=0){
    this.tracking=id;this.mode=mode;this.manual=false;
    this.zoomFactor=this.requestedZoom=1;
    this.invalidate();
  }
  holdDirector(){
    // Hand the current frame to OrbitControls, including any zoom in progress.
    this.manual=true;
    this.requestedZoom=this.zoomFactor;
    this.invalidate();
  }
  adjust(angle:number,zoom:number) {
    if(this.trackingLens&&angle===0){
      if(this.zoomFactor===this.requestedZoom)this.zoomTick=performance.now();
      this.requestedZoom=T.MathUtils.clamp(this.requestedZoom/zoom,.55,3.8);
      if(Math.abs(this.requestedZoom-1)<.0001)this.requestedZoom=1;
      this.invalidate();return;
    }
    // A close-up can use lens magnification as well as camera distance.
    // Unwind that magnification first so manual zoom can reach the full scene.
    if(this.magnifiedDirector&&zoom>1){
      const factor=Math.min(this.zoomFactor,zoom);
      this.zoomFactor/=factor;
      this.requestedZoom=this.zoomFactor;
      zoom/=factor;
    }
    this.manual=true;
    this.lens.position.sub(this.controls.target).applyAxisAngle(new T.Vector3(0,1,0),angle)
      .multiplyScalar(zoom).add(this.controls.target);
    this.controls.update();this.invalidate();
  }
  private framing=false;
  private compose(sim:Simulation,t:number,reduced:boolean,practice:boolean,cinema:boolean) {
    const air=sim.battle.domain==='Air',seaFight=sim.battle.domain==='Sea';
    const high=air?(sim.battle.id==='escort'?41:sim.battle.id==='coast'?22:27):seaFight?6:3;
    const chapter=Math.floor(t/8);
    const cue=sim.events.find(e=>e.at>=chapter*8 && e.end<chapter*8+8);
    const deck=this.mode==='Deck';
    const pick=this.mode==='Follow'||deck?this.tracking:chapter===0?0:cue?.source??0;
    const id=this.mode==='Director'&&!this.objects[pick]!.group.visible?
      Math.max(0,this.objects.findIndex(o=>o.group.visible)):pick;
    const subject=sim.units[id]!;
    const target=this.controls.target;
    const ratio=Math.min(1.85,Math.max(1,1.46/this.lens.aspect));
    const object=this.objects[id]!.group;
    const original=object.position.clone();
    const close=cinema&&practice&&!reduced&&this.mode==='Follow'&&subject.kind==='patrol'?
      patrolCinema(sim,subject,t,this.lens.aspect):undefined;
    // Lens movement uses elapsed wall time, even when playback is paused.
    if(this.zoomFactor!==this.requestedZoom){
      const now=performance.now();
      this.zoomFactor=reduced?this.requestedZoom:
        T.MathUtils.damp(this.zoomFactor,this.requestedZoom,23,Math.max(0,now-this.zoomTick)/1000);
      this.zoomTick=now;
      if(Math.abs(this.zoomFactor-this.requestedZoom)<.002)this.zoomFactor=this.requestedZoom;
    }
    const tight=practice&&sim.battle.elimination;
    const base=close?.zoom??(tight&&this.mode==='Director'?1.17:tight&&(this.mode==='Follow'||deck)?1.10:1);
    const zoom=base*this.zoomFactor;
    if(this.lens.zoom!==zoom){
      this.lens.zoom=zoom;
      this.lens.updateProjectionMatrix();
    }
    const trackBattle=practice&&sim.battle.elimination&&(this.mode==='Director'||this.mode==='Follow');
    const free=this.manual&&this.mode==='Director';
    this.controls.enablePan=free;
    this.controls.screenSpacePanning=!free;
    if(!free)this.controls.minDistance=deck?1.1:close||trackBattle?3.5:7;
    const afloat=naval(subject.kind),flying=airborne(subject.kind);
    const aim=this.work.has(id)?1.08:subject.kind==='carrier'?2.75:afloat?1.65:flying?.15:subject.kind==='patrol'?.96:1.24;
    original.y=Math.max(original.y,0)+aim;
    if(close){
      // Retain the same local pivot when the user takes control.
      original.add(this.relative.set(-.48,.11,.23*Math.sign(close.z))
        .applyAxisAngle(new T.Vector3(0,1,0),object.rotation.y));
    }
    const auto=cinema&&!trackBattle&&this.mode==='Director'&&air?sim.units.find(u=>{
      if(t<u.lost||!airborne(u.kind))return false;
      const landing=airImpact(sim,u);
      return landing&&t<landing.at+1.1;
    }):undefined;
    const falling=auto??(this.mode==='Follow'&&t>=subject.lost?subject:undefined);
    const landing=falling&&practice&&!reduced&&!this.manual?airImpact(sim,falling):undefined;
    const automatic=!landing&&practice&&this.mode==='Director'&&!this.manual&&!reduced;
    // A brief moving deck shot at selected exchanges. Stay with the actual
    // firing ship, then return to the action camera.
    const insert=automatic&&seaFight&&sim.battle.elimination?
      sim.events.find((e,i)=>i%9===0&&this.crews.has(e.source)&&t>=e.at-.94&&t<e.end+.53&&t<sim.units[e.source]!.lost):undefined;
    const onDeck=deck&&afloat?subject:insert?sim.units[insert.source]:undefined;
    const frame=onDeck?deckCamera(this.objects[onDeck.id]!.group,onDeck.kind==='carrier',reduced?0:t,ratio):undefined;
    if(frame){
      this.controls.minDistance=1.1;
      original.copy(frame.target);
    }
    let scene=this.manual?undefined:frame??(automatic?directorFrame(sim,t,this.lens.aspect,this.lens.fov):undefined);
    if(trackBattle&&!scene&&!this.manual&&!close&&!landing){
      const street=town(sim.battle)&&!flying;
      scene=trackingFrame(subject.kind,object.position,object.rotation.y,this.lens.aspect,
        street||subject.kind==='patrol'?.31:.68,street?.39:flying?.21:afloat?.31:.36,
        this.mode==='Director'?directorDistance(subject.kind):1);
    }
    if(falling&&landing){
      const progress=T.MathUtils.smoothstep(t,falling.lost,landing.at);
      const d=falling.kind==='bomber'?19.5:13.5;
      target.copy(this.objects[falling.id]!.group.position);
      target.y+=.15+progress*2.1;
      // Start on the normal Follow axis then ease to the side, keeping
      // the point of contact in frame even after the model disappears.
      this.relative.set(-.79+.54*progress,.32+.23*progress,.62+.8*progress)
        .applyAxisAngle(new T.Vector3(0,1,0),landing.start.yaw);
      this.lens.position.copy(target).addScaledVector(this.relative,d*ratio);
    }else if(scene){
      target.copy(scene.target);
      this.lens.position.copy(scene.position);
    }else if(this.manual){
      if(this.mode==='Follow'||deck){
        this.lens.position.add(original.clone().sub(target));target.copy(original);
      }
    }else if(close){
      target.copy(original);
      this.relative.set(close.x,close.y,close.z).applyAxisAngle(new T.Vector3(0,1,0),object.rotation.y);
      this.lens.position.copy(original).add(this.relative);
    }else if(this.mode==='Follow'&&this.work.has(id)){
      target.copy(original);
      this.relative.set(1.34,2.24,6.78);
      this.lens.position.copy(target).addScaledVector(this.relative,Math.max(1,1.07/this.lens.aspect));
    }else if(this.mode==='Follow' || (this.mode==='Director'&&!reduced&&chapter%3!==1)){
      const side=subject.side==='Blue'?1:-1;
      const dist=subject.kind==='carrier'?39:subject.kind==='frigate'?23:subject.kind==='bomber'?24:
        subject.kind==='patrol'?7.3:subject.kind==='rover'?11.2:afloat?15:flying?16.5:14.6;
      if(this.mode==='Follow'||chapter===0){
        // Look along the paved training lanes. Elsewhere, keep the foreground clear
        // by looking across a lane from above the height of the adjacent model.
        const street=town(sim.battle)&&!flying;
        const lift=street?.38:flying?.32:afloat?.49:.61;
        this.relative.set(-dist*(street?.93:.79),dist*lift,dist*(street?.28:flying?.62:.71))
          .applyAxisAngle(new T.Vector3(0,1,0),object.rotation.y);
        if(practice&&subject.kind==='patrol'){
          // Look past the shoulders across the full width of the bag line.
          this.relative.set(-6.3,2.85,1.7).applyAxisAngle(new T.Vector3(0,1,0),object.rotation.y);
        }
        this.lens.position.copy(original).addScaledVector(this.relative,ratio);target.copy(original);
      }else{
        const other=cue?this.objects[cue.target]!.group.position:new T.Vector3(0,high,0);
        const wide=chapter%3===0;
        target.copy(original).lerp(other,wide?.49:.14);target.y=Math.max(target.y,1);
        const distance=wide?Math.max(43,original.distanceTo(other)*1.17):Math.max(dist*1.34,original.distanceTo(other)*.45);
        this.relative.set(-side*.6,town(sim.battle)?1.04:.38+.06*Math.sin(t*.34),.89).multiplyScalar(distance*ratio);
        this.lens.position.copy(target).add(this.relative);
      }
    }else{
      target.set(0,this.work.size===sim.units.length?1:high,0);
      if(this.mode==='Overhead'){
        // Fit the occupied floor and the highest flying model. Projected
        // positions can wait indefinitely or use different local clocks.
        let west=Infinity,east=-Infinity,north=Infinity,south=-Infinity;
        for(const u of sim.units){
          const object=this.objects[u.id]!.group;
          if(!object.visible)continue;
          const {x,z}=object.position;
          const r=u.kind==='carrier'?16:u.kind==='bomber'?11:naval(u.kind)?8:6;
          west=Math.min(west,x-r);east=Math.max(east,x+r);
          north=Math.min(north,z-r);south=Math.max(south,z+r);
        }
        if(Number.isFinite(west))target.set((west+east)/2,0,(north+south)/2);
        const slope=Math.tan(T.MathUtils.degToRad(this.lens.fov*.5));
        let height=53;
        for(const u of sim.units){
          const object=this.objects[u.id]!.group;
          if(!object.visible)continue;
          const {x,y,z}=object.position;
          const r=u.kind==='carrier'?16:u.kind==='bomber'?11:naval(u.kind)?8:6;
          const size=Math.max((Math.abs(x-target.x)+r)/this.lens.aspect,Math.abs(z-target.z)+r);
          height=Math.max(height,y+size*1.19/slope);
        }
        this.relative.set(0,Math.min(this.controls.maxDistance-2,height)/ratio,.4);
      }
      else if(this.mode==='Director'&&!reduced){
        const angle=.28*Math.cos(t*.113)+(seaFight?.34:0);
        this.relative.set(Math.sin(angle)*91,air?34:seaFight?37:48,Math.cos(angle)*84);
      }else this.relative.set(6,air?65:81,air?108:104);
      this.lens.position.copy(target).addScaledVector(this.relative,ratio);
    }
    const eye=this.lens.position;
    // A small lens kick only while directing a close tank shot. Manual
    // orbits, reduced motion and saved task projections stay steady.
    if(automatic&&sim.battle.domain==='Land'){
      const fire=sim.events.find(e=>t>=e.at&&t<e.at+.36&&sim.units[e.source]!.kind==='tank');
      if(fire){
        const age=t-fire.at,range=eye.distanceTo(this.objects[fire.source]!.group.position);
        eye.y+=.125*(1-T.MathUtils.smoothstep(range,8,27))*Math.sin(age*47)*Math.exp(-age*10);
      }
    }
    eye.y=eyeHeight(eye,target,(x,z)=>{
      if(sim.battle.id==='harbour'&&Math.abs(x)<76&&Math.abs(Math.abs(z)-55)<10)return 15.5;
      return this.landscape?.groundHeight(x,z)??terrain(sim.battle,x,z);
    });
    this.framing=true;
    this.controls.update();
    this.framing=false;
    this.lens.updateMatrixWorld();
    if(this.landscape){
      const subjects=this.objects.filter(o=>o.group.visible).map(o=>o.group.position);
      this.landscape.scenery.clear(eye,subjects,.9,this.mode==='Follow'?4.4:3);
    }
    if(this.world.fog instanceof T.FogExp2){
      const b=sim.battle;
      const strength=b.id==='fog'?.014:b.id==='storm'?.009:b.light==='Night'?.0064:.0042;
      // Distance changes with the aspect ratio. Preserve visibility across
      // camera cuts without losing the scene's relative weather conditions.
      const reach=this.mode==='Overhead'?32:55;
      const scale=Math.min(this.mode==='Overhead'?.35:scene?.85:1,reach/eye.distanceTo(target));
      this.world.fog.density=strength*scale;
    }
  }
  private puff(p:T.Vector3,size:number,c:string,opacity:number,width=1){
    const sprite=this.glow[this.count];
    if(!sprite)return;
    this.count++;sprite.visible=true;sprite.position.copy(p);sprite.scale.set(size*width,size,1);
    sprite.material.color.set(c);sprite.material.opacity=Math.max(0,Math.min(1,opacity));
  }
  private beam(a:T.Vector3,b:T.Vector3,width:number,c:string,opacity:number) {
    const beam=this.lines[this.streaks];
    if(!beam)return;
    this.streaks++;beam.visible=true;beam.position.copy(a).lerp(b,.5);
    beam.scale.set(width,width,Math.max(.01,a.distanceTo(b)));beam.lookAt(b);
    const m=beam.material as T.MeshBasicMaterial;m.color.set(c);m.opacity=opacity;
  }
  private pixelSize(p:T.Vector3){
    const depth=-p.clone().applyMatrix4(this.lens.matrixWorldInverse).z;
    return 2*depth/(this.canvas.height*this.lens.projectionMatrix.elements[5]!);
  }
  private patrolFlash({tip,direction,age,smoke,light,origin,axis,size=1}:PatrolBurst){
    // Keep a small bright core visible in a wide Director shot without
    // enlarging it over the hands and shoulders in Follow.
    const pixel=this.pixelSize(tip);
    if(pixel<=0)return;
    const scale=patrolScale(pixel)*size;
    // The prop can point away from Follow. Keep the hot core beyond
    // the helmet in projection without drawing it through the model.
    const along=Math.abs(tip.clone().sub(this.lens.position).normalize().dot(direction));
    const length=(.31+.21*light)*(1+T.MathUtils.smoothstep(along,.78,.98)*.8);
    const end=tip.clone().addScaledVector(direction,scale*length);
    const centre=tip.clone().lerp(end,.72);
    const haze=(.21+age*1.04)*size,fade=.43*(1-age/.6);
    const ctx=this.context;
    if(ctx){
      const glow=(at:T.Vector3,size:number,opacity:number,core:string,edge:string)=>{
        const p=at.clone().project(this.lens);
        if(Math.abs(p.z)>1)return;
        const x=(1+p.x)*this.width/2,y=(1-p.y)*this.height/2,r=size/(2*pixel);
        const g=ctx.createRadialGradient(x,y,0,x,y,r);
        g.addColorStop(0,core);g.addColorStop(.44,edge);g.addColorStop(1,edge+'00');
        ctx.globalAlpha=opacity;ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);
      };
      ctx.save();
      glow(smoke,haze,fade,'#dadbd6','#9b9996');
      if(light>0){
        glow(centre,.84*scale,light,'#fffcd0','#ff8625');
        const a=tip.clone().project(this.lens),b=end.project(this.lens);
        if(Math.abs(a.z)<=1&&Math.abs(b.z)<=1){
          ctx.beginPath();ctx.moveTo((1+a.x)*this.width/2,(1-a.y)*this.height/2);
          ctx.lineTo((1+b.x)*this.width/2,(1-b.y)*this.height/2);
          ctx.strokeStyle='#fff5b5';ctx.lineWidth=.038*scale/pixel;ctx.stroke();
        }
      }
      ctx.restore();
      return;
    }
    // A brief streak leaves the release point along the barrel's axis.
    // It fades near the squad. Only the scored event travels to impact.
    if(age<.21){
      const head=origin.clone().addScaledVector(axis,.42+age*54);
      const tail=head.clone().addScaledVector(axis,-Math.min(2.65,.27+age*35));
      const alpha=1-T.MathUtils.smoothstep(age,.075,.21);
      this.beam(tail,head,.026*scale,'#ffc263',alpha);
      this.beam(tail,head,.011*scale,'#fff7d6',alpha);
    }
    this.puff(smoke,haze,'#bdbeb9',fade);
    if(light<=0)return;
    this.beam(tip,end,.036*scale,'#ffce66',.8*light);
    this.puff(centre,.84*scale,'#ff801d',.92*light);
    this.puff(centre,.36*scale,'#fffcc6',light);
    this.puff(end,.14*scale,'#ffe197',.86*light);
    this.light.position.copy(centre);this.light.intensity=2.8*light;
  }
  private smoke(base:T.Vector3,t:number,water:boolean,scale=1) {
    for(let i=0;i<12;i++){
      const p=(i/12+t*.28)%1;
      const at=base.clone().add(new T.Vector3(p*(water?1:5)+Math.sin(i*6.9)*p*2,p*(water?6:10),Math.cos(5*i)*p*2));
      this.puff(at,(2+p*7)*scale,water?'#e1f7ff':p<.17?'#ff912c':'#393d42',(1-p)*.91);
    }
  }
  private descent(sim:Simulation,u:Unit,t:number){
    const landing=airImpact(sim,u);
    if(!landing)return;
    const age=t-landing.at,wet=landing.water;
    if(age>3.2)return;
    // Reconstruct each plume from the replay clock. A seek can never
    // leave particles from the previous moment or score a second hit.
    for(let i=0;i<13;i++){
      const at=Math.min(t,landing.at)-i*.066;
      if(at<u.lost)break;
      const elapsed=t-at;
      if(elapsed>1.1)break;
      const trail=vec(pose(sim,u,at));
      trail.y+=elapsed*1.6;
      trail.x+=elapsed*Math.sin(i*2.3);
      this.puff(trail,1+elapsed*4.3,elapsed<.12?'#ff942a':'#292d34',.84*(1-elapsed/1.1));
    }
    if(age<0)return;
    const centre=vec(landing);
    if(!wet&&this.landscape)centre.y=this.landscape.groundHeight(landing.x,landing.z);
    const plume=centre.clone();plume.y+=.45;
    this.impacts?.hit(plume,age,u.id,1.62,wet?'spray':'fire');
    const flash=Math.max(0,1-age/1.12);
    if(flash){
      const radius=5+13*Math.min(1,age*3.7);
      this.puff(plume,radius,wet?'#e8faff':'#ff5813',flash);
      this.puff(plume,radius*.62,'#fff6c1',flash);
      this.light.position.copy(plume);this.light.position.y+=2;this.light.intensity=flash*flash*525;
      for(let i=0;i<12;i++){
        const theta=i*2.4+u.id;
        const spread=(wet?3.4:6.8)*(1+i%3*.27);
        const point=(s:number)=>plume.clone().add(new T.Vector3(
          Math.cos(theta)*spread*s,Math.max(0,s*((wet?15:8)+i%5-12*s)),Math.sin(theta)*spread*s));
        this.beam(point(Math.max(0,age-.095)),point(age),wet?.34:.14,wet?'#d3f5ff':'#ffb65d',flash);
      }
    }
    for(let i=0;i<10;i++){
      const theta=2.4*i+u.id;
      const distance=Math.min(1,age*1.6)*(1.4+i%3);
      const top=plume.clone().add(new T.Vector3(Math.cos(theta)*distance,
        wet?Math.max(0,age*(16-i%4-8*age)):age*(2+i%4),Math.sin(theta)*distance));
      const fade=Math.max(0,1-age/(wet?2.1:3.2));
      this.puff(top,2.1+Math.min(1,age*1.65)*(4+i%3),
        wet?'#c1e4ee':age<.45?'#ff892b':'#37383b',fade*.86);
    }
  }
  render(sim:Simulation,t:number,reduced:boolean,motion?:readonly {time:number;moving:boolean;finished?:boolean}[],includeLabels=true,cinema=false):Tag[]{
    if(this.sizeChanged){this.resize();this.sizeChanged=false;}
    const b=sim.battle;
    if(this.landscape)this.landscape.clock.value=reduced?0:t;
    if(this.landscape&&!motion&&b.domain==='Land'&&!town(b)){
      if(this.tracks?.sim!==sim){
        if(this.tracks){this.world.remove(this.tracks.mesh);this.tracks.dispose();}
        this.tracks=snowTracks(sim,this.landscape.groundHeight);
        this.world.add(this.tracks.mesh);
      }
      this.tracks.mesh.visible=true;
      this.tracks.seek(t);
    }else if(this.tracks)this.tracks.mesh.visible=false;
    this.count=this.streaks=0;this.light.intensity=0;
    this.impacts?.begin();
    const bursts:PatrolBurst[]=[];
    for(const u of sim.units) {
      // Practice uses the game clock. A projection uses a separate saved
      // interval for each actor, including waits, overlaps and incomplete work.
      const track=motion?.[u.id],local=track?.time??t;
      const work=this.work.get(u.id);
      if(work){
        work.seek(track?track.time/b.seconds:0,!!track?.moving,!!track?.finished,reduced);
        continue;
      }
      const model=this.objects[u.id]!,p=pose(sim,u,local);
      const down=u.lost<=t;
      const pace=track?(track.moving?1:0):p.pace;
      const jets=this.plumes.get(u.id);
      if(jets){
        jets.visible=!reduced&&!down&&track?.moving!==false;
        jets.scale.x=1.07+.14*Math.sin(22*local+u.id);
      }
      const wake=this.wakes.get(u.id);
      if(wake){
        // All hulls ride the same water, even when their individual saved
        // activity clocks differ. A waiting or stopped hull leaves no wake.
        if(motion || reduced)p.y+=water(p.x,p.z,reduced?0:t,b.id==='storm')-water(p.x,p.z,Math.min(local,u.lost),b.id==='storm');
        wake.position.set(p.x,0,p.z);wake.rotation.y=p.yaw;
        wake.visible=!down && pace>0 && !reduced;
        wake.scale.x=model.group.scale.x*(.45+.55*pace);
        wake.scale.z=model.group.scale.z*Math.sqrt(pace);
      }
      model.group.position.set(p.x,p.y,p.z);
      model.group.rotation.set(p.bank,p.yaw,p.pitch,'YZX');
      const contact=this.contacts.get(u.id);
      if(contact&&this.landscape){
        // Bend the shadow over the rendered soil without altering the pose,
        // the activity clock or the projected bounds of the model.
        model.group.updateMatrix();
        const matrix=model.group.matrix,point=new T.Vector3();
        const vertices=contact.getAttribute('position');
        for(let i=0;i<vertices.count;i++){
          point.set(vertices.getX(i),0,vertices.getZ(i)).applyMatrix4(matrix);
          vertices.setY(i,(this.landscape.groundHeight(point.x,point.z)+.024-point.y)/matrix.elements[5]);
        }
        vertices.needsUpdate=true;
      }
      if(model.mount&&!motion){
        const mount=mountPose(sim,u,local);
        model.mount(mount.angle,reduced?0:mount.recoil);
      }
      if(model.drive&&!reduced)model.drive(Math.abs(p.x-this.starts[u.id]!)/model.group.scale.x);
      const drop=down&&!track?airImpact(sim,u):undefined;
      model.group.visible=!(down && (u.kind==='patrol'||(drop&&t>=drop.at)||(naval(u.kind)&&t-u.lost>13)));
      model.walkers.forEach((walker,i)=>{
        if(walker.knees.length){
          const burst=animatePatrolMember(walker,sim,u,i,local,pace,reduced,model.walkers.length>5,
            this.landscape?.groundHeight);
          if(burst&&!down&&!motion)bursts.push(burst);
          return;
        }
        const {root,legs,arms}=walker;
        const angle=reduced?0:Math.sin(local*4.6+i*1.75)*.23*pace;
        root.position.y=Math.abs(angle)*.089;
        root.rotation.z=-.046;
        legs.forEach((leg,j)=>leg.rotation.z=angle*(j?1:-1));
        arms.forEach((arm,j)=>arm.rotation.z=angle*(j?-1:1)*.67);
      });
      if(model.rotor){
        const rotation=motion?local*27:local*(26+1.7*Math.sin(u.id+sim.run))+u.id*.73;
        model.rotor.rotation.y=reduced?0:rotation;
      }
      model.hull.material.color.set(down?'#393535':'#ffffff');
      this.crews.get(u.id)?.update(sim,t,reduced,bursts);
      if(drop&&!reduced&&!this.context)this.descent(sim,u,t);
      if(this.context || drop || !model.group.visible || track?.moving===false)continue;
      const centre=model.group.position;
      if(down){
        if(reduced||!this.impacts)this.smoke(centre,reduced?0:t,false);
        else this.impacts.wreck(centre,t-u.lost,u.id,model.group.scale.x);
        continue;
      }
      if(wake?.visible)this.impacts?.bow(centre,p.yaw,model.group.scale.x,pace,t);
      if(u.kind==='patrol')continue;
      if(jets?.visible) {
        // Trace each outlet along its own recent path. Reconstructing from
        // the cursor makes backwards seeks match forward playback.
        for(const side of [-1,1]){
          const exhaust=(at:number)=>{
            const q=pose(sim,u,at);
            return new T.Vector3(-4.98,-.22,side*.59).multiplyScalar(model.group.scale.x)
              .applyEuler(new T.Euler(q.bank,q.yaw,q.pitch,'YZX')).add(vec(q));
          };
          let from=exhaust(local);
          const scale=model.group.scale.x;
          this.puff(from,.86*scale,'#ffae63',.72);
          for(let i=0;i<4 && local>i*.38;i++){
            const to=exhaust(Math.max(0,local-(i+1)*.38));
            this.beam(from,to,(.085+i*.043)*scale,'#dfeefa',.15-i*.045);
            from=to;
          }
        }
      }else if(pace>0&&!airborne(u.kind)&&!naval(u.kind)&&!reduced){
        if(u.kind==='tank'&&this.impacts&&!town(b)){
          this.impacts.treads(centre,p.yaw,pace,local,u.id,b.id==='snow');
        }else for(let j=0;j<4;j++){
          const s=(t*.61+j*.25)%1;
          const trail=new T.Vector3(-2.82-s*4,.35+s*.74,j%2?.92:-.92)
            .applyAxisAngle(new T.Vector3(0,1,0),p.yaw).add(centre);
          this.puff(trail,1.25+s*3,b.id==='snow'?'#e2eef9':'#d6b58b',.42*(1-s)*pace);
        }
      }
      if(b.light==='Night'){
        if(airborne(u.kind)){
          const tip=wingTip(u.kind);
          for(const s of [-1,1]){
            const lamp=new T.Vector3(tip.x,.08,s*tip.z).multiplyScalar(model.group.scale.x)
              .applyEuler(model.group.rotation).add(centre);
            this.puff(lamp,.58,s===1?'#75ffc3':'#ff7358',.84);
          }
        }else this.puff(centre.clone().add(new T.Vector3(0,2.5,0)),1.8,u.side==='Blue'?'#61dbff':'#ff6351',.92);
      }
    }
    this.compose(sim,t,reduced,!motion,cinema);
    if(this.weather){
      this.weather.object.visible=!motion&&!reduced;
      if(this.weather.object.visible)this.weather.update(t,this.lens.position,this.controls.target);
    }
    if(this.context)this.softwareFrame(sim,t,reduced,!motion);
    for(const burst of bursts)this.patrolFlash(burst);
    if(!this.context){
      if(!motion)for(const e of sim.events) {
        if(t<e.at||t>e.end+3)continue;
        const flight=(p:number)=>vec(trajectory(sim,e,p));
        const a=flight(0),end=flight(1);
        const f=(t-e.at)/(e.end-e.at);
        const kind=sim.units[e.source]!.kind;
        const patrol=kind==='patrol';
        if(reduced){
          // A steady route instead of flashes, particles and camera cuts.
          if(f<1)for(let i=0;i<8;i++)this.beam(flight(i/8),flight((i+1)/8),patrol?.066:.22,'#ffdc8c',.96);
          continue;
        }
        const cannon=kind==='tank';
        if(cannon&&t-e.at<1.34){
          const elapsed=t-e.at;
          const source=sim.units[e.source]!,base=pose(sim,source,e.at);
          const yaw=base.yaw+mountPose(sim,source,e.at).angle;
          const axis=new T.Vector3(Math.cos(yaw),0,-Math.sin(yaw));
          this.impacts?.cannon(a,axis,elapsed,e.at,b.id==='snow');
          const intensity=1-T.MathUtils.smoothstep(elapsed,.045,.29);
          if(intensity>0){
            const flame=a.clone().addScaledVector(axis,1.45);
            this.puff(flame,6.25,'#ff8424',intensity);
            this.puff(flame,3.21,'#fff6bc',intensity);
            this.beam(a,flame,.36,'#fff7d5',intensity);
            this.light.position.copy(flame);this.light.intensity=365*intensity;
          }
        }
        if(f<1) {
          const head=flight(f);
          // The two local gestures still share one flight and one impact.
          const scale=patrol?patrolScale(this.pixelSize(head)):1;
          this.beam(flight(Math.max(0,f-(patrol?.095:cannon?.082:.17))),head,patrol?.065*scale:cannon?.19:.30,'#ff9b40',.97);
          this.beam(flight(Math.max(0,f-(patrol?.05:cannon?.038:.09))),head,patrol?.033*scale:cannon?.117:.19,'#fff5bd',1);
          if(cannon)for(let i=1;i<9;i++){
            const s=f-.026*i;
            if(s<0)break;
            this.puff(flight(s),.33+.087*i,'#fee1b2',.56-i*.06);
          }
          const deckShot=naval(kind)&&sim.battle.elimination;
          this.puff(head,patrol?.56*scale:deckShot?1.55:3.4,'#ffba4c',1);
          if(e.effect==='trail')for(let i=0;i<9;i++){
            const k=f-i*.064;if(k<.064)break;
            this.beam(flight(k-.064),flight(k),.16+.046*i,'#e5e2d8',.62-.06*i);
          }
          if(!patrol&&!cannon&&f<.24)this.puff(a,deckShot?2.4:5.2,'#fff2aa',1-f*4);
          if(!cannon&&!patrol&&!airborne(kind)){
            const plume=a.clone();plume.y+=f*1.6;plume.x+=f;
            this.puff(plume,2.2+f*4,'#dad2c1',.6*(1-f));
          }
        }else{
          const age=t-e.end, splash=!e.hit&&sea(b)&&end.y<2;
          const flying=airborne(sim.units[e.target]!.kind);
          const near=Math.min(1,this.lens.position.distanceTo(end)*.057);
          if((!patrol||e.lost)&&(!flying||e.hit)){
            const size=(flying&&e.lost?.54:e.lost?1.42:e.hit?.94:.63)*near;
            this.impacts?.hit(end,age,e.at,size,splash?'spray':!e.hit?'earth':flying?'air':sea(b)?'ship':'fire');
          }
          if(age<.72){
            const size=(e.lost&&flying?5:patrol&&!e.lost?2.3:e.lost?18:10)*(1-age/.72)*near;
            this.puff(end,size,splash?'#d4f4ff':e.hit?'#ff7219':'#d2b693',1.0);
            this.puff(end,size*.5,splash?'#f2fdff':'#fff2b7',1);
            // Each trial leaves the same short-lived spray or falling embers
            // at a given time, including when the user seeks backwards.
            if(splash||e.hit)for(let i=0;i<(patrol?6:19);i++){
              const angle=e.at+i*2.4,spread=(splash?3:patrol?2:7)*(1+i%3*.35);
              const particle=(s:number)=>end.clone().add(new T.Vector3(
                Math.cos(angle)*s*spread,(splash?16:8+i%4)*s-13*s*s,Math.sin(angle)*s*spread));
              const tip=particle(age);
              if(tip.distanceToSquared(this.lens.position)<7)continue;
              this.beam(particle(Math.max(0,age-.062)),tip,splash?.17:.046,
                splash?'#dcf8ff':i%3?'#ffb343':'#fff9be',1-age/.72);
            }
            if(e.hit){
              this.light.position.copy(end);this.light.position.y+=2;this.light.intensity=390*(1-age/.72);
            }
          }
          if(!e.lost)this.smoke(end,age,splash,(1-age/3)*(e.hit?1:.6)*near);
        }
      }
      for(let i=this.count;i<this.glow.length;i++)this.glow[i]!.visible=false;
      for(let i=this.streaks;i<this.lines.length;i++)this.lines[i]!.visible=false;
      this.impacts?.finish();
      this.renderer!.render(this.world,this.lens);
    }
    this.dirty=false;
    if(this.zoomFactor!==this.requestedZoom)this.invalidate();
    const labels:Tag[]=[];
    if(!motion||!includeLabels)return labels;
    // Saved activities have their own layout pass. Include all visible models
    // as obstacles, even those too near another model to display their name.
    const pv=new T.Matrix4().multiplyMatrices(this.lens.projectionMatrix,this.lens.matrixWorldInverse);
    const clip=new T.Matrix4(),box=new T.Box3();
    for(const {id} of sim.units){
      const group=this.objects[id]!.group;
      if(!group.visible)continue;
      box.copy(this.modelBoxes[id]!).applyMatrix4(clip.multiplyMatrices(pv,group.matrixWorld));
      const {min,max}=box;
      if(min.z<=-1 || min.z>=1 || max.x<-1 || min.x>1 || max.y<-1 || min.y>1)continue;
      const left=50+50*min.x,right=50+50*max.x,top=50-50*max.y,bottom=50-50*min.y;
      labels.push({id,x:(left+right)/2,y:top,bounds:{left,right,top,bottom}});
    }
    return labels;
  }

  // WebGL-free path projects the same 3D models through the same camera.
  private softwareFrame(sim:Simulation,t:number,reduced:boolean,practice:boolean) {
    const ctx=this.context!,w=this.canvas.width,h=this.canvas.height;
    const night=sim.battle.light==='Night',water=sea(sim.battle);
    const winter=sim.battle.id==='snow'||sim.battle.id==='glacier',dusk=sim.battle.light==='Dusk';
    const sky=ctx.createLinearGradient(0,0,0,h);
    sky.addColorStop(0,night?'#152744':dusk?'#5c76a7':'#8fbcd6');
    sky.addColorStop(.48,night?'#455168':dusk?'#f3beaa':'#e0dbba');
    ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
    const project=(p:T.Vector3)=>{
      p.project(this.lens);p.x=(p.x+1)*w/2;p.y=(1-p.y)*h/2;return p;
    };
    type Face={pts:T.Vector3[];colour:string;z:number};
    const faces:Face[]=[];
    const polygon=(pts:T.Vector3[],colour:string)=>{
      if(pts.some(p=>Math.abs(p.z)>1))return;
      if(pts.every(p=>p.x< -1)||pts.every(p=>p.x>w+1)||pts.every(p=>p.y< -1)||pts.every(p=>p.y>h+1))return;
      faces.push({pts,colour,z:pts.reduce((sum,p)=>sum+p.z,0)/pts.length});
    };
    const paint=()=>{
      faces.sort((a,b)=>b.z-a.z);
      for(const face of faces){
        ctx.beginPath();for(const p of face.pts)ctx.lineTo(p.x,p.y);
        ctx.closePath();ctx.fillStyle=ctx.strokeStyle=face.colour;ctx.lineWidth=.6;ctx.fill();ctx.stroke();
      }
      faces.length=0;
    };
    const point=(x:number,z:number)=>project(new T.Vector3(x,terrain(sim.battle,x,z),z));
    for(let x=-180;x<180;x+=12)for(let z=-180;z<180;z+=12){
      const shade=Math.round((winter?78:36)+5*Math.cos(.24*x+.16*z)+(night?-16:0));
      polygon([point(x,z),point(x+12,z),point(x+12,z+12),point(x,z+12)],'hsl('+(winter?'215 26% ':water?'199 55% ':sim.battle.id==='canyon'?'26 40% ':'73 24% ')+shade+'%)');
    }
    paint();
    if(town(sim.battle)){
      // Draw a clipped strip at a time so a low camera can look along the
      // deck even when part of the road lies behind the near plane.
      const strip=(left:number,right:number,z:number,half:number,y:number,tint:string)=>{
        for(let x=left;x<right;x+=5){
          const end=Math.min(right,x+5);
          polygon([new T.Vector3(x,y,z-half),new T.Vector3(end,y,z-half),
            new T.Vector3(end,y,z+half),new T.Vector3(x,y,z+half)].map(project),tint);
        }
      };
      if(sim.battle.id==='town'){
        for(let z=-180;z<180;z+=10)strip(-riverHalfWidth,riverHalfWidth,z+5,5,.15,'#3a7687');
      }else strip(-streetEnd,streetEnd,0,40,.3,'#666669');
      paint();
      for(const z of streetCentres)strip(-streetEnd,streetEnd,z,streetHalfWidth,.4,night?'#2e3948':'#545d66');
      paint();
      for(const z of streetCentres)for(let x=-65;x<=65;x+=5)strip(x-1.3,x+1.3,z,.08,.42,'#e1ca92');
      paint();
      if(sim.battle.id==='station'){
        for(let z=-40;z<40;z+=10)strip(-riverHalfWidth,riverHalfWidth,z+5,5,.4,'#635d59');
        paint();
      }
    }
    const groups:T.Object3D[]=this.objects.map(actor=>actor.group);
    if(this.cover)groups.push(this.cover);
    // Skip off-screen meshes before allocating and sorting their faces
    // in software. Use the current pose, including the moving limbs.
    const frustum=new T.Frustum().setFromProjectionMatrix(
      new T.Matrix4().multiplyMatrices(this.lens.projectionMatrix,this.lens.matrixWorldInverse));
    for(const group of groups){
      if(!group.visible)continue;
      group.updateMatrixWorld();
      const meshes:T.Object3D[]=[];
      group.traverseVisible(child=>{if(child instanceof T.Mesh)meshes.push(child);});
      for(const mesh of meshes){
        if(!(mesh instanceof T.Mesh)||!frustum.intersectsObject(mesh))continue;
        if(mesh instanceof T.InstancedMesh){
          // The work kit stores one colour and transform per instance, with
          // indexed geometry. Project each through the same software camera.
          const vertices=mesh.geometry.getAttribute('position'),indices=mesh.geometry.index;
          const matrix=new T.Matrix4(),tint=new T.Color();
          for(let j=0;j<mesh.count;j++){
            mesh.getMatrixAt(j,matrix);matrix.premultiply(mesh.matrixWorld);
            mesh.getColorAt(j,tint);
            const pts=Array.from({length:vertices.count},(_,n)=>
              project(new T.Vector3().fromBufferAttribute(vertices,n).applyMatrix4(matrix)));
            const at=(i:number)=>pts[indices?indices.getX(i):i]!;
            const colour=tint.getStyle();
            for(let i=0;i<(indices?.count??vertices.count);i+=3)polygon([at(i),at(i+1),at(i+2)],colour);
          }
          continue;
        }
        const pos=mesh.geometry.getAttribute('position'),colour=mesh.geometry.getAttribute('color');
        const at=(i:number)=>project(new T.Vector3().fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld));
        for(let i=0;i<pos.count;i+=3){
          const tint=new T.Color().fromBufferAttribute(colour,i).multiply(mesh.material.color);
          polygon([at(i),at(i+1),at(i+2)],tint.getStyle());
        }
      }
    }
    paint();
    if(practice&&!reduced)for(const u of sim.units){
      if(t<u.lost)continue;
      const hit=airImpact(sim,u);
      if(!hit||t-hit.at>1.3)continue;
      const p=project(vec(pose(sim,u,t)));
      if(Math.abs(p.z)>1)continue;
      const age=t-hit.at,splash=hit.water&&age>=0;
      const size=age<0?9:Math.max(1,46*(1-age/1.3));
      const glow=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,size);
      glow.addColorStop(0,splash?'#fff':'#fff9bf');
      glow.addColorStop(.5,splash?'#b9ecff':'#f2692d');
      glow.addColorStop(1,splash?'#b9ecff00':'#f2692d00');
      ctx.fillStyle=glow;ctx.fillRect(p.x-size,p.y-size,size*2,size*2);
    }
    if(practice)for(const e of sim.events){
      if(t<e.at||t>=e.end+1)continue;
      const f=(t-e.at)/(e.end-e.at);
      const p=vec(trajectory(sim,e,f));project(p);
      if(Math.abs(p.z)>1)continue;
      if(f<1){
        const end=reduced?1:f,start=reduced?0:Math.max(0,f-.36);
        ctx.beginPath();
        for(let i=0;i<=10;i++){
          const v=project(vec(trajectory(sim,e,start+(end-start)*i/10)));
          if(Math.abs(v.z)>1)continue;
          ctx.lineTo(v.x,v.y);
        }
        ctx.lineWidth=3;ctx.strokeStyle='#b95015';ctx.stroke();
        ctx.lineWidth=1.6;ctx.strokeStyle='#fff1aa';ctx.stroke();
      }
      if(reduced)continue;
      const size=t<e.end?5:26*(1-(t-e.end));
      const bloom=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,size);
      const splash=water&&!e.hit&&f>=1&&trajectory(sim,e,1).y<2;
      bloom.addColorStop(0,splash?'#ffffff':'#fff9bf');
      bloom.addColorStop(.43,splash?'#adeaff':'#f98032');
      bloom.addColorStop(1,splash?'#adeaff00':'#ff762700');
      ctx.fillStyle=bloom;ctx.fillRect(p.x-size,p.y-size,size*2,size*2);
    }
  }
  dispose(afterPlayback=false){
    if(this.abort.signal.aborted)return;
    this.abort.abort();this.observer.disconnect();this.controls.dispose();
    // Returning to a saved result must not wait for queued GPU work to drain.
    // Stop input and drawing immediately, then release the retired canvas
    // outside the keyboard event. Bound the delay even in a background tab.
    if(afterPlayback && this.renderer){
      if(typeof window.requestIdleCallback==='function'){
        window.requestIdleCallback(()=>this.release(),{timeout:250});
      }else window.setTimeout(()=>this.release(),32);
    }else this.release();
  }
  private release(){
    this.impacts?.dispose();
    if(this.weather){this.world.remove(this.weather.object);this.weather.dispose();}
    const materials=new Set<T.Material>(),geometries=new Set<T.BufferGeometry>();
    this.world.traverse(o=>{
      if(o instanceof T.InstancedMesh)o.dispose();
      if(o instanceof T.InstancedMesh && this.taskPalette && o.material===this.taskPalette.paint)return;
      if(o instanceof T.DirectionalLight)o.shadow.dispose();
      if(o instanceof T.Mesh)geometries.add(o.geometry);
      if((o instanceof T.Mesh||o instanceof T.Sprite)&&o.material!==this.landscape?.wake)materials.add(o.material);
    });
    materials.forEach(m=>m.dispose());geometries.forEach(g=>g.dispose());
    this.taskPalette?.dispose();
    this.landscape?.dispose();this.renderer?.dispose();
    // Each player owns its canvas. Release the GPU context when changing scenarios.
    this.renderer?.forceContextLoss();
  }
}
