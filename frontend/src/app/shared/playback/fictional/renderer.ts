/** Offline, instanced 3D stage. All animation is an absolute sample of the shared player cursor. */
import * as T from 'three';
import {canvasViewport} from '../../webgl-viewport';
import {randomFor} from '../../../dt/exercise-scene/kit';
import type { Frame, Instance, Piece } from './story';

export interface ScreenName {label:string;x:number;y:number;kind:string}
export interface BasinView {angle:number;pitch:number;zoom:number;focus?:[number,number]}
type Shape=Piece['shape']|'shadow';
const yaw=(h:number)=>-h*Math.PI/180;
const rotation=(x=0,y=0,z=0)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z));
const vector=(x:number,y:number,z:number)=>new T.Vector3(x,z,-y);
const scale=(x:number,y:number,z:number)=>new T.Vector3(x,z,y);
const tint=new T.Color();

// Fixture colours apply only to the set. Keep the four cast palettes intact.
const surfaces:Record<string,string>={
  '#9aae86':'#71805c','#c3af8f':'#606966','#b8a582':'#646b69',
  '#d6c9ac':'#929283','#c6b997':'#898c7e','#467758':'#365842','#699057':'#566c44',
};

// Both batches use the same seeded positions so trunks and crowns align.
function outskirts(place:(x:number,y:number,index:number)=>void){
  const random=randomFor('Lantern Basin outskirts');
  for(let i=0;i<230;i++){
    const x=random()*284-98,y=random()*244-92;
    if((x>-12&&x<101&&y>-15&&y<76)||(Math.abs(x-42)<12&&y>30)||(x<0&&Math.abs(y-26)<11))continue;
    place(x,y,i);
  }
  return random;
}

// A single static batch in the story's east, north, up coordinates. Keep
// the two Sunbird routes, the arch passage and both walking lanes clear.
function trainingBase(material:T.Material){
  const boxes:{matrix:T.Matrix4;color:string}[]=[];
  const box=(color:string,x:number,y:number,z:number,w:number,d:number,h:number,angle=0,slope=0)=>{
    boxes.push({color,matrix:new T.Matrix4().compose(vector(x,y,z),rotation(0,angle,slope),scale(w,d,h))});
  };
  const steel='#364744',roof='#586863',olive='#6b7354',paint='#dec079',lamp='#ffe096';
  box('#5e7051',44,30,-.7,1200,1200,.32);
  // Continue the west and north approaches beyond the authored yard.
  box('#656b68',42,159,-.49,15,190,.15);
  box('#626866',-82,26,-.49,164,11,.15);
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

  // Glass Yard service bay and Lantern Hall. Both hangars have ribbed
  // roofs, shutter slats, clerestory glass and painted protective posts.
  for(const [x,y,w,d] of [[9,46,13.4,21],[77,26,15,12]] as const){
    const front=y-d/2;
    box(olive,x,y,3,w,d,6);
    box(steel,x,y,.42,w+.16,d+.16,.84);
    box(steel,x,front-.11,2.4,9.6,.3,4.8);
    for(let j=0;j<8;j++)box('#6e7974',x,front-.29,.33+j*.55,9.1,.14,.5);
    for(let j=-3;j<=3;j++)box('#284750',x+j*1.77,front-.06,5.31,1.48,.17,.63);
    for(const side of [-1,1]){
      box(roof,x+side*w/4,y,6.48,w/2+.7,d+.63,.29,0,-side*.13);
      for(let j=1;j<=6;j++){
        const offset=w*j/12;
        box('#77847b',x+side*offset,y,6.66+(w/4-offset)*.13,.11,d+.62,.12);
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
  box('#83877b',71,46,.015,30,20,.09);
  for(const y of [37,55])box(paint,71,y,.096,28,.19,.03);
  for(let i=0;i<40;i++){
    const a=i*Math.PI/20;
    box(paint,65+6.5*Math.cos(a),46+6.5*Math.sin(a),.098,.29,1.06,.029,a);
  }
  for(const x of [63.4,66.6])box('#e3e4d1',x,46,.095,.87,6,.03);
  box('#e3e4d1',65,46,.095,2.4,.83,.03);
  // Fixed equipment lies beyond the cast's paths on the two service pads.
  for(const [x,y,color] of [[79,41,'#52655a'],[79,47,'#7d6447'],[23,53,olive],[23,48,steel]] as const){
    box(color,x,y,1.45,8.5,3.51,2.9);
    for(let j=-5;j<=5;j++){
      box(color,x+j*.71,y,2.93,.18,3.38,.12);
      box(color,x+j*.71,y-1.79,1.44,.18,.12,2.64);
    }
    for(const side of [-1,1])box(steel,x+side*4.17,y-1.78,1.46,.17,.22,2.92);
  }
  const mesh=new T.InstancedMesh(new T.BoxGeometry(),material,boxes.length);
  boxes.forEach(({matrix,color},i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,tint.set(color));});
  mesh.castShadow=mesh.receiveShadow=true;
  return mesh;
}

function treeLine(material:T.Material){
  const mesh=new T.InstancedMesh(new T.SphereGeometry(.5,8,6),material,520);
  let count=0;
  const add=(x:number,y:number,z:number,r:number,h:number,colour:string)=>{
    mesh.setMatrixAt(count,new T.Matrix4().makeScale(r,h,r).setPosition(vector(x,y,z)));
    mesh.setColorAt(count++,tint.set(colour));
  };
  const random=outskirts((x,y,i)=>{
    const h=4.6+2.9*Math.abs(Math.sin(i*22));
    add(x,y,h*.62,h*.76,h*.9,i%2?'#3e613e':'#455e34');
    add(x+.85,y,h*.8,h*.61,h*.67,i%3?'#617946':'#507550');
  });
  for(let i=0;i<32;i++){
    const a=i*Math.PI/16;
    add(44+Math.cos(a)*185,30+Math.sin(a)*185,-13,95+random()*83,54+random()*43,'#617961');
  }
  mesh.count=count;
  mesh.castShadow=mesh.receiveShadow=true;
  return mesh;
}

export class BasinRenderer {
  private readonly stage=new T.Scene();
  private readonly eye=new T.PerspectiveCamera(38,1,.25,580);
  private readonly ray=new T.Raycaster();
  private readonly floor=new T.Plane(new T.Vector3(0,1,0),0);
  private readonly gl:T.WebGLRenderer;
  private readonly meshes=new Map<Shape,T.InstancedMesh>();
  private readonly fixtures:T.InstancedMesh;
  private readonly trees:T.InstancedMesh;
  private readonly mist=new T.Fog('#c3d6d1',130,260);
  private readonly base=new T.Matrix4();
  private readonly matrix=new T.Matrix4();
  private readonly listeners=new AbortController();
  private disposed=false;
  private width=0;
  private height=0;
  constructor(private readonly surface:HTMLCanvasElement,onLoss:()=>void) {
    const gl=this.gl=new T.WebGLRenderer({canvas:surface,powerPreference:'low-power',antialias:true});
    gl.setPixelRatio(Math.min(1.5,devicePixelRatio||1));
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
    const standard=new T.MeshStandardMaterial({flatShading:true,roughness:.9});
    // Ground and wall detail in world space stays fixed while orbiting.
    standard.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 basinPoint;\n'+shader.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        basinPoint=(instanceMatrix * vec4(transformed,1.)).xyz;
      `);
      shader.fragmentShader='varying vec3 basinPoint;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec3 cell=floor(basinPoint*5.);
        float grain=fract(sin(dot(cell,vec3(4.56,14.21,53.2)))*352.4);
        diffuseColor.rgb*=.92+.16*grain;
      `);
    };
    this.fixtures=trainingBase(standard);
    this.trees=treeLine(standard);
    this.stage.add(this.fixtures,this.trees);
    const register=(key:Shape,geometry:T.BufferGeometry,count:number,material:T.Material=standard)=>{
      const batch=new T.InstancedMesh(geometry,material,count);
      batch.castShadow=batch.receiveShadow=key!=='shadow';
      batch.frustumCulled=false;batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
      batch.setColorAt(0,tint);batch.count=0;
      this.meshes.set(key,batch);this.stage.add(batch);
    };
    register('box',new T.BoxGeometry(),700);
    register('cone',new T.ConeGeometry(.5,1,8),100);
    register('ball',new T.SphereGeometry(.5,8,4),200);
    register('wheel',new T.CylinderGeometry(.5,.5,1,8).rotateZ(Math.PI/2),100);
    register('shadow',new T.CircleGeometry(.5,16).rotateX(-Math.PI/2),64,
      new T.MeshBasicMaterial({transparent:true,opacity:.24,depthWrite:false}));
    surface.addEventListener('webglcontextlost',event=>{event.preventDefault();onLoss();},{signal:this.listeners.signal});
  }

  private put(shape:Shape,point:T.Vector3,size:T.Vector3,color:string,q=new T.Quaternion()){
    const mesh=this.meshes.get(shape)!;
    const n=mesh.count++;
    if(n>=mesh.instanceMatrix.count)throw Error('Story budget exceeded');
    this.matrix.compose(point,q,size).premultiply(this.base);
    mesh.setMatrixAt(n,this.matrix);mesh.setColorAt(n,tint.set(color));
  }

  private draw(item:Instance,t:number,wide:boolean,reduced:boolean){
    const {actor,model,pose,clip,impact,flash,distance,smoke}=item;
    const person=['Luma','Vale','Crew'].includes(actor.model_key);
    const vehicle=actor.model_key==='Sunbird'||actor.model_key==='Dusk';
    this.base.compose(vector(pose[0],pose[1],pose[2]+(vehicle?.06:0)),rotation(0,yaw(pose[3])),new T.Vector3(1,1,1));
    if(!actor.parent&&(vehicle||person))this.put('shadow',vector(.32,-.15,.1),
      vehicle?scale(3.6,5.9,1):scale(1.45,1,1),'#273835');
    const set=actor.model_key==='Set';
    for(const p of model.parts){
      if(set){
        // Re-clad only the fixed structures at their scripted locations.
        const [x,y]=p.at;
        if((x<17&&y>34&&y<58)||(x>=69&&y>=19&&y<34)||
           (x>=32&&x<=50&&y>=50&&y<=53)||(x>=23.5&&x<=24&&y>=10&&y<=24))continue;
      }
      if(wide&&(p.level==='near'||this.width<650&&p.level==='medium'&&p.color!=='#795b43'))continue;
      if(p.joint==='whole'&&item.damaged||p.joint==='dent'&&!item.damaged)continue;
      const pos=vector(...p.at),size=scale(...p.size);
      let q=rotation();
      if(p.joint==='wheel') {
        // Freeze the final wheel angle, including on direct seeks after an impact.
        q=rotation(-distance/.53);
      }else if(vehicle){
        pos.y+=impact*.19;pos.z+=flash*.23; q=rotation(impact*.04,0,impact*.05);
      }else if(person){
        const side=Math.sign(p.at[0]);
        const walk=clip==='walk'&&!reduced;
        const stride=walk?Math.sin(distance*5.4)*side:0;
        const crouch=clip==='shelter'||clip==='ride';
        const response=clip==='respond';
        if(p.joint==='leg'||p.joint==='boot'){
          if(crouch){pos.y*=.55;pos.z-=p.joint==='boot'?.32:.17;size.y*=p.joint==='leg'?.65:1;q=rotation(.46);}
          else {pos.z+=stride*(p.joint==='leg'?.12:.26);pos.y+=walk?Math.max(0,Math.cos(distance*5.4)*side)*.14:0;
            q=rotation(p.joint==='leg'?stride*.45:0);}
        }else{
          if(crouch){pos.y-=.38;pos.z-=.15;q=rotation(-.21);}
          if(p.joint==='prop'&&response){
            pos.z=-.84+flash*.13;pos.y=1.39;q=rotation(-Math.PI/2);
          }
          if(p.joint==='arm'||p.joint==='hand'){
            const raised=response||clip==='shelter';
            if(raised){
              pos.z-=p.joint==='arm'?.24:.55;pos.y+=p.joint==='arm'?.05:.41;
              q=rotation(-1.38);pos.z+=flash*.12;
            }else {pos.z-=stride*.2;q=rotation(-stride*.45);}
          }
        }
      }
      this.put(p.shape,pos,size,set?surfaces[p.color]??p.color:p.color,q);
    }
    if(flash>0){
      const size=(vehicle?1.2:.67)*flash;
      const x=vehicle?-.52:.37,y=vehicle?3.41:1.24,z=vehicle?2.51:1.39;
      this.put('ball',vector(x,y,z),scale(size,size*1.65,size),'#ffe79a');
      this.put('box',vector(x,y+1.88,z),scale(.09*flash,2.4*flash,.09*flash),'#ffcb76');
    }
    if(impact>0){
      for(const side of [-1,1]){
        this.put('ball',vector(1.54,-1.4+side*impact,1.48+impact*.4),
          scale(.38*impact,.69*impact,.23*impact),'#ffba49');
        this.put('ball',vector(1.91*side,-1.5,.18+impact*.17),
          scale(.64*impact,1.41*impact,.53*impact),'#c59b6b');
      }
    }
    if(smoke>0){
      for(let j=0;j<4;j++){
        const r=(.6+j*.19)*(1-smoke);
        this.put('ball',vector(1.4+smoke*.92,-1+j*.24,1.78+smoke*2.6+j*.42),
          scale(r,r,r*1.2),j%2?'#756a67':'#8e8179');
      }
    }
    if(item.wheels&&t<12){
      for(let j=0;j<4;j++){
        const n=(distance*.25+j*.25)%1;
        const r=(1-n)*.68;
        this.put('ball',vector(j%2?-1.04:1.04,-2.8-n*1.7,.2+n*.23),scale(r,r,r*.75),'#cfb691');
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

  render(frame:Frame,view:BasinView) {
    if(this.disposed)return [];
    const width=Math.max(1,this.surface.clientWidth),height=Math.max(1,this.surface.clientHeight);
    if(this.width!==width||this.height!==height){
      this.width=width;this.height=height;this.gl.setSize(width,height,false);
      canvasViewport(this.gl);
    }
    const [x,y,span]=frame.camera,wide=span>50;
    const aspect=width/height;
    const [east,north]=view.focus??[x,y];
    const {angle,pitch,zoom}=view;
    const focus=vector(east,north,wide?2.2:1.5);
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
      const corner=new T.Vector3(dx*span*.463,dy*(wide?4:2.2),dz*span*.301);
      distance=Math.max(distance,corner.dot(depth)+Math.max(
        Math.abs(corner.dot(right))/aspect,Math.abs(corner.dot(up)))/slope);
    }
    eye.position.copy(focus).addScaledVector(depth,Math.max(13,distance/zoom));
    eye.lookAt(focus);
    this.mist.near=distance/zoom+45;this.mist.far=distance/zoom+184;
    this.eye.updateProjectionMatrix();this.eye.updateMatrixWorld();
    for(const mesh of this.meshes.values())mesh.count=0;
    for(const item of frame.actors)this.draw(item,frame.time,wide&&zoom<1.5,frame.reduced);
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
      add(name+(damaged?compact?' ×':' · hit':''),vector(e,pose[1],team?1.4:4.5),actor.model_key,
        team?(e<45?1:-1):0);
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
    for(const mesh of [this.fixtures,this.trees,...this.meshes.values()]){
      mesh.geometry.dispose();mesh.dispose();
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m);
    }
    for(const light of this.stage.children)if(light instanceof T.DirectionalLight)light.shadow.dispose();
    materials.forEach(m=>m.dispose());this.meshes.clear();this.stage.clear();this.gl.dispose();
  }
}
