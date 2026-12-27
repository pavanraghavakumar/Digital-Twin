import { AmbientLight, BoxGeometry, Color, CylinderGeometry, DirectionalLight, Group, Mesh,
  MeshStandardMaterial, OrthographicCamera, Scene, SphereGeometry, WebGLRenderer } from 'three';
import type { Projection } from './projection';
import {canvasViewport} from '../../shared/webgl-viewport';

/** Generic station diagrams only. No coordinates or movement here represent ground observations. */
export class ProjectedStage {
  private readonly scene=new Scene();
  private readonly renderer:WebGLRenderer;
  private readonly camera=new OrthographicCamera(-9,9,6,-6,.1,100);
  private readonly slab=new BoxGeometry(1,1,1);
  private readonly tube=new CylinderGeometry(.16,.20,.5,8);
  private readonly head=new SphereGeometry(.15,10,6);
  private readonly paints=new Map<number,MeshStandardMaterial>();
  private readonly teams:{figures:Group[];bar:Mesh;start:number;end:number}[]=[];
  private readonly resize:ResizeObserver;
  constructor(private canvas:HTMLCanvasElement,rows:Projection[],low:boolean) {
    this.renderer=new WebGLRenderer({canvas,antialias:!low,powerPreference:'low-power'});
    this.renderer.setPixelRatio(low?1:Math.min(1.5,devicePixelRatio));
    this.scene.background=new Color(0x091828);
    const key=new DirectionalLight(0xe1f6ff,2.2);
    key.position.set(-3,10,7);
    this.scene.add(new AmbientLight(0xcce6ff,1.6),key);
    this.camera.position.set(5,10,16);
    this.camera.lookAt(0,0,0);
    const n=rows.length;
    this.box(0,-.25,0,n*4.7,.45,7,0x1b3850);
    rows.forEach(({activity},i)=>{
      const x=4.5*(i-(n-1)/2);
      this.box(x,0,-.1,4,.1,6.4,0x2b5265);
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
      const figures=Array.from({length:Math.min(12,Math.max(0,activity.staff))},(_,person)=>{
        const figure=new Group();
        const body=new Mesh(this.tube,this.paint(0x92c6ff)),head=new Mesh(this.head,this.paint(0xf1c36c));
        body.position.y=.36;head.position.y=.74;
        figure.add(body,head);
        figure.position.x=x+((person%4)-1.5)*.67;
        this.scene.add(figure);
        return figure;
      });
      for(let j=0;j<7;j++)this.box(x,.08,2.4-j*.38,.08,.03,.21,0xabccda);
      this.box(x,.14,3.05,3.5,.15,.16,0x172738);
      this.teams.push({figures,bar:this.box(x,.16,3.05,1,.16,.18,0x86bdff),start:x-1.75,end:x+1.75});
    });
    this.resize=new ResizeObserver(()=>this.fit());
    this.resize.observe(canvas);
    this.fit();
  }
  private paint(color:number){
    let existing=this.paints.get(color);
    if(!existing){existing=new MeshStandardMaterial({color});this.paints.set(color,existing);}
    return existing;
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
    this.renderer.render(this.scene,this.camera);
  }
  render(rows:Projection[]){
    this.teams.forEach((team,i)=>{
      const row=rows[i];
      if(!row)return;
      const ratio=row.percent/100;
      team.bar.scale.x=(team.end-team.start)*ratio;
      team.bar.position.x=team.start+team.bar.scale.x/2;
      team.bar.material=this.paint(row.finished?0x66e3cc:0x86bdff);
      team.figures.forEach((figure,n)=>{
        figure.position.z=2.15-Math.min(1,ratio*3)*2.15+Math.floor(n/4)*.42;
        figure.position.y=.08+(row.started && !row.finished ? .05*Math.abs(Math.sin(ratio*24+n)):0);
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
