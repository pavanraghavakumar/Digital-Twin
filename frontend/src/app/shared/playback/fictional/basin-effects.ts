import * as T from 'three';
import {randomFor} from '../../../dt/exercise-scene/kit';

// The camera is in Three.js world space. Planting strips and the cast use
// east/north metres. Ignore trees behind the subject or below a high shot.
export function obscuresView(eye:T.Vector3,east:number,north:number,height:number,
                             targetEast:number,targetNorth:number){
  const dx=targetEast-eye.x,dy=targetNorth+eye.z;
  const length2=dx*dx+dy*dy;
  if(length2<.001)return false;
  const u=((east-eye.x)*dx+(north+eye.z)*dy)/length2;
  if(u<0||u>=1||eye.y*(1-u)+1.3*u>height+1)return false;
  const x=east-eye.x-u*dx,y=north+eye.z-u*dy;
  const clearance=height*.41+1.55*u;
  return x*x+y*y<clearance*clearance;
}

// A continuous ridgeline beyond the roads, with a low, broken foreground
// slope and a second, hazier range. Stay outside the authored play area.
export function basinRim(){
  const columns=224,rows=26;
  const geometry=new T.PlaneGeometry(1,1,columns,rows);
  const vertices=geometry.getAttribute('position'),colour=new T.Color();
  const shades=new T.Float32BufferAttribute(new Float32Array(vertices.count*3),3);
  for(let j=0;j<=rows;j++)for(let i=0;i<=columns;i++){
    const a=i*2*Math.PI/columns,u=j/rows,radius=100+u*152;
    const crest=Math.sin(a*5+u*3)+.52*Math.cos(a*11-u*8)+.2*Math.sin(a*27+u*4);
    const rock=Math.sin(a*63-u*7)+.8*Math.cos(a*41+u*10);
    const hill=13+crest*6+rock*1.6+Math.sin(u*16)*5;
    // Keep a valley along each outward road instead of ending the
    // asphalt at the foot of a circular wall.
    const gap=Math.min(Math.abs(Math.cos(a)),Math.abs(Math.sin(a)));
    const valley=T.MathUtils.smoothstep(gap,.045,.34);
    const y=-2+T.MathUtils.smoothstep(u,0,.44)*hill*(.19+.81*valley)+u*u*27;
    const n=j*(columns+1)+i;
    vertices.setXYZ(n,44+radius*Math.cos(a),y,-30+radius*Math.sin(a));
    colour.set('#4f6447').lerp(rock>.45?stone:pine,T.MathUtils.smoothstep(y,4,31))
      .multiplyScalar(.84+.16*Math.cos(a*18+u*6)+.08*rock);
    shades.setXYZ(n,colour.r,colour.g,colour.b);
  }
  geometry.setAttribute('color',shades);
  geometry.computeVertexNormals();
  return new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));
}
const pine=new T.Color('#334c43'),stone=new T.Color('#897d68');

// Rounded shoulders and grooves on a wheel that spins about its local X axis.
export function truckTyre(){
  const profile=[[.23,-.49],[.4,-.49],[.47,-.42],[.5,-.32],[.5,-.18],[.473,-.15],
    [.5,-.12],[.5,.12],[.473,.15],[.5,.18],[.5,.32],[.47,.42],[.4,.49],[.23,.49],
    [.23,-.49]].map(([r,x])=>new T.Vector2(r,x));
  return new T.LatheGeometry(profile,20).rotateZ(-Math.PI/2);
}

// Reusable, soft-edged particles. The cursor sets every position, scale
// and opacity again, so jumping back leaves no history from a later shot.
export class BasinHaze {
  readonly group=new T.Group();
  private readonly map:T.DataTexture;
  private readonly clouds:T.Sprite[]=[];
  private count=0;
  constructor(){
    const pixels=new Uint8Array(64*64*4).fill(255),noise=randomFor('Basin dust');
    for(let j=0;j<64;j++)for(let i=0;i<64;i++){
      const x=(i-31.5)/32,y=(j-31.5)/32;
      const ripple=.09*Math.sin(x*12+2*Math.cos(9*y))+.07*Math.sin(y*17-x*7);
      const alpha=1-T.MathUtils.smoothstep(Math.hypot(x,y)+ripple,.07,.94);
      pixels[(j*64+i)*4+3]=alpha*(.8+.2*noise())*255;
    }
    this.map=new T.DataTexture(pixels,64,64);
    this.map.minFilter=T.LinearMipmapLinearFilter;this.map.magFilter=T.LinearFilter;
    this.map.generateMipmaps=true;this.map.needsUpdate=true;
  }
  reset(){
    for(const sprite of this.clouds)sprite.visible=false;
    this.count=0;
  }
  puff(base:T.Matrix4,centre:T.Vector3,size:number,opacity:number,shade:string,angle:number){
    if(size<=0||opacity<=0)return;
    if(this.count===this.clouds.length){
      const sprite=new T.Sprite(new T.SpriteMaterial({map:this.map,depthWrite:false,transparent:true}));
      this.group.add(sprite);this.clouds.push(sprite);
    }
    const s=this.clouds[this.count++]!;
    s.position.copy(centre).applyMatrix4(base);s.scale.setScalar(size);
    s.material.color.set(shade);s.material.opacity=opacity;s.material.rotation=angle;s.visible=true;
  }
  dispose(){
    for(const s of this.clouds)s.material.dispose();
    this.map.dispose();this.group.clear();this.clouds.length=0;
  }
}
