import { AmbientLight, BoxGeometry, Color, CylinderGeometry, DirectionalLight, Group, Mesh,
  MeshStandardMaterial, OrthographicCamera, Scene, SphereGeometry, WebGLRenderer } from 'three';
import type { Projection } from './projection';
import {canvasViewport} from '../../shared/webgl-viewport';

type WorkerFigure={root:Group;limbs:Mesh[]};

/** Generic station diagrams only. No coordinates or movement here represent ground observations. */
export class ProjectedStage {
  private readonly scene=new Scene();
  private readonly renderer:WebGLRenderer;
  private readonly camera=new OrthographicCamera(-9,9,6,-6,.1,100);
  private readonly slab=new BoxGeometry(1,1,1);
  private readonly tube=new CylinderGeometry(.16,.20,.5,8);
  private readonly head=new SphereGeometry(.15,10,6);
  private readonly paints=new Map<number,MeshStandardMaterial>();
  private readonly teams:{figures:WorkerFigure[];bar:Mesh;start:number;end:number}[]=[];
  private readonly resize:ResizeObserver;
  constructor(private canvas:HTMLCanvasElement,rows:Projection[],low:boolean,failed:()=>void) {
    const context=canvas.getContext('webgl2',{antialias:!low,powerPreference:'low-power'});
    if(!context || context.isContextLost())throw new Error('WebGL 2 unavailable');
    this.renderer=new WebGLRenderer({canvas,context,antialias:!low,powerPreference:'low-power'});
    this.renderer.setPixelRatio(low?1:Math.min(1.5,devicePixelRatio));
    this.scene.background=new Color(0x091828);
    const key=new DirectionalLight(0xe1f6ff,2.2);
    key.position.set(-3,10,7);
    this.scene.add(new AmbientLight(0xcce6ff,1.6),key);
    this.camera.position.set(5,10,16);
    this.camera.lookAt(0,0,0);
    const n=rows.length;
    const detailed=!low && rows.reduce((sum,r)=>sum+Math.min(12,r.activity.staff),0)<=48;
    this.box(0,-.25,0,n*4.7,.45,7,0x1b3850);
    rows.forEach(({activity},i)=>{
      const x=4.5*(i-(n-1)/2);
      this.box(x,0,-.1,4,.1,6.4,0x2b5265);
      for(const side of [-1,1]){
        this.box(x+side*1.85,.067,0,.04,.026,5.8,0x70a6b7);
        this.box(x+side*1.85,.073,-2.6,.18,.034,.52,0xf2c069);
      }
      this.box(x,.25,-1.65,3.2,.4,2.25,0x5b8298);
      const halls=activity.binding==='HALL';
      if(halls){
        for(const dx of [-1.4,1.4])for(const dz of [-2.55,-.75])this.box(x+dx,1.1,dz,.13,1.6,.13,0x93b7c7);
        this.box(x,1.98,-1.65,3.24,.16,2.3,0xb9d4de);
      }else if(activity.binding==='EQUIPMENT'){
        for(let j=0;j<3;j++)this.box(x-.95+j*.94,.88,-1.6,.8,.8,1.68,0x9a875b);
      }else{
        this.box(x,.98,-1.82,2.7,1.1,.22,0xa5cfec);
        this.box(x,1,-1.68,2.42,.84,.04,0x1c516c);
      }
      const count=Math.min(12,Math.max(0,activity.staff));
      const figures=Array.from({length:count},(_,person)=>{
        // Centre the last row, including a crew of one. Keep each worker
        // in the same lane when the operator rewinds the projection.
        const rowSize=Math.min(4,count-Math.floor(person/4)*4);
        return this.worker(x+((person%4)-(rowSize-1)/2)*.72,detailed);
      });
      for(let j=0;j<7;j++)this.box(x,.08,2.4-j*.38,.08,.03,.21,0xabccda);
      this.box(x,.14,3.05,3.5,.15,.16,0x172738);
      this.teams.push({figures,bar:this.box(x,.16,3.05,1,.16,.18,0x86bdff),start:x-1.75,end:x+1.75});
    });
    this.resize=new ResizeObserver(()=>{
      try{
        this.fit();
        this.renderer.render(this.scene,this.camera);
      }catch{failed();}
    });
    try{
      this.fit();
      this.render(rows);
      this.resize.observe(canvas);
    }catch(error){this.dispose();throw error;}
  }
  private paint(color:number){
    let existing=this.paints.get(color);
    if(!existing){existing=new MeshStandardMaterial({color});this.paints.set(color,existing);}
    return existing;
  }
  private worker(x:number,detailed:boolean):WorkerFigure{
    const root=new Group(),limbs:Mesh[]=[];
    const jacket=new Mesh(this.tube,this.paint(0x4daaea)),head=new Mesh(this.head,this.paint(0xdeab86));
    jacket.position.y=detailed ? .51 : .40;
    jacket.scale.set(.92,detailed ? .72 : 1.16,.74);
    head.position.y=.81;
    head.scale.setScalar(.81);
    const cap=new Mesh(this.tube,this.paint(0xffbf3e));
    cap.scale.set(.78,.14,.83);cap.position.y=.91;
    root.add(jacket,head,cap);
    if(detailed){
      for(const side of [-1,1]){
        const leg=new Mesh(this.slab,this.paint(0x102937));
        const arm=new Mesh(this.slab,this.paint(0x91dcff));
        leg.scale.set(.106,.35,.13);leg.position.set(side*.082,.185,0);
        arm.scale.set(.08,.30,.10);arm.position.set(side*.20,.5,0);
        limbs.push(leg,arm);root.add(leg,arm);
      }
      const stripe=new Mesh(this.tube,this.paint(0xbaf3db));
      stripe.position.y=.48;stripe.scale.set(.96,.076,.8);
      root.add(stripe);
    }
    root.position.x=x;
    this.scene.add(root);
    return {root,limbs};
  }
  private box(x:number,y:number,z:number,w:number,h:number,d:number,color:number){
    const mesh=new Mesh(this.slab,this.paint(color));
    mesh.position.set(x,y,z);mesh.scale.set(w,h,d);this.scene.add(mesh);
    return mesh;
  }
  private fit(){
    const width=Math.max(1,this.canvas.clientWidth),height=Math.max(1,this.canvas.clientHeight),aspect=width/height;
    const half=Math.max(4.6,(this.teams.length*2.35+1.3)/aspect);
    this.camera.left=-half*aspect;this.camera.right=half*aspect;this.camera.top=half;this.camera.bottom=-half;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width,height,false);
    canvasViewport(this.renderer);
  }
  render(rows:Projection[]){
    this.teams.forEach((team,i)=>{
      const row=rows[i];
      if(!row)return;
      const ratio=row.progress;
      team.bar.scale.x=(team.end-team.start)*ratio;
      team.bar.position.x=team.start+team.bar.scale.x/2;
      team.bar.material=this.paint(row.finished?0x66e3cc:0x86bdff);
      team.figures.forEach(({root,limbs},n)=>{
        const walk=Math.min(1,ratio*3);
        const stride=walk>=1 || walk<=0?0:Math.sin(walk*Math.PI*6)*.42;
        root.position.z=1.55-walk*1.73+Math.floor(n/4)*.53;
        root.position.y=.062+.03*Math.abs(stride);
        limbs.forEach((part,j)=>{
          const swing=(j===0 || j===3)?stride:-stride;
          part.rotation.x=swing;
          part.position.z=-Math.sin(swing)*part.scale.y/2;
        });
      });
    });
    this.renderer.render(this.scene,this.camera);
  }
  dispose(){
    this.resize.disconnect();this.scene.clear();
    for(const shape of [this.slab,this.head,this.tube])shape.dispose();
    for(const material of this.paints.values())material.dispose();
    this.renderer.dispose();
  }
}
