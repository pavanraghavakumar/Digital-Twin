import * as T from 'three';
import {randomSource} from '../encounters/battles';

// Keep the middle of the training ground and the bends in both tracks
// open. Independent scenery seeds keep every tree fixed during a replay.
export function woodland(light:boolean){
  const random=randomSource(87913);
  const trees=[];
  const palette=['#4d674d','#455d42','#3c5849','#52684a','#65764d','#778251'];
  for(let i=0;i<(light?1850:5550);i++){
    const far=i%3===0;
    const x=(random()-.5)*(far?436:254),z=(random()-.5)*(far?436:214);
    const edge=6*Math.sin(.18*x+.06*z)+4*Math.cos(.17*z-.04*x);
    if(Math.abs(x)<60+edge&&Math.abs(z)<42+edge*.52)continue;
    if(Math.abs(x-4*Math.sin(z*.07))<6||Math.abs(z-1.8*Math.sin(x*.08))<6)continue;
    const grove=.48+.29*Math.sin(x*.083+z*.114)+.23*Math.cos(z*.162-x*.046);
    if(random()>.57+grove*.56)continue;
    const height=(3.5+grove*7.9+random()*6.6)*(random()<.23?.51:1);
    const radius=height*(.148+random()*.155);
    const tint=palette[Math.floor((.39*grove+.6*random())*palette.length)]!;
    const yaw=random()*Math.PI*2;
    // Mixed stands along the forest edge, with higher evergreens behind.
    const deciduous=x*x+z*z<116**2&&Math.sin(x*.127-z*.053)+Math.cos(z*.17)+.8*Math.sin(yaw)>.49;
    const leaf=yaw<2?'#788646':yaw<4?'#657c3c':'#526b39';
    trees.push({x,z,height:deciduous?height*.8:height,radius:deciduous?height*.32:radius,
      tint:deciduous?leaf:tint,yaw,deciduous});
  }
  return trees;
}

// Broad, soft contact shade below groups of trees also works on machines
// without dynamic shadows. Reuse the ground UVs (north is at v=1).
export function canopyShade(trees:ReturnType<typeof woodland>){
  const size=512,scale=size/460;
  const cover=new Uint8Array(size*size);
  function shade(x:number,y:number,r:number,density:number){
    for(let j=Math.floor(y-r);j<=y+r;j++)for(let i=Math.floor(x-r);i<=x+r;i++){
      if(j<0||i<0||j>=size||i>=size)continue;
      const d=((i-x)**2+(j-y)**2)/(r*r);
      if(d>=1)continue;
      const index=j*size+i;
      cover[index]=Math.max(cover[index]!,Math.round(density*(1-d)**2));
    }
  }
  for(const tree of trees){
    const x=(tree.x+230)*scale,y=(230-tree.z)*scale;
    const r=tree.radius*scale;
    shade(x,y,r*1.76,255);
    if(Math.abs(tree.x)<140&&Math.abs(tree.z)<140){
      // Project a softer crown shadow away from the valley's key light.
      const h=tree.height*scale;
      shade(x+.43*h,y+.25*h,r*1.74,185);
      shade(x+.77*h,y+.45*h,r*(tree.deciduous?1.36:1.06),145);
    }
  }
  const texture=new T.DataTexture(cover,size,size,T.RedFormat);
  texture.magFilter=T.LinearFilter;
  texture.minFilter=T.LinearMipmapLinearFilter;
  texture.generateMipmaps=true;
  texture.needsUpdate=true;
  return texture;
}

// The installed height tile ends at the tree line. Extend the *backdrop*
// beyond its boundary with receding silhouettes, preserving the entire tile.
export function ridgeLine(){
  const points:number[]=[],colour:number[]=[],index:number[]=[];
  const segments=640,rows=19;
  const jitter=randomSource(5031);
  const tint=new T.Color(),low=new T.Color('#94adba');
  for(let layer=0;layer<3;layer++){
    const crest=new T.Color(['#4a6056','#687e84','#8fa3ac'][layer]!);
    const start=points.length/3;
    for(let i=0;i<=segments;i++){
      const a=i*Math.PI*2/segments,dx=Math.sin(a),dz=Math.cos(a);
      const rim=230/Math.max(Math.abs(dx),Math.abs(dz));
      for(let j=0;j<=rows;j++){
        const t=j/rows;
        const p=a+layer*7.31+.055*Math.sin(7*a+t)+.018*Math.sin(a*29-t*4);
        const peaks=.5+.24*Math.cos(p*5)+.14*Math.sin(p*11)+.07*Math.sin(p*24)
          +.037*Math.cos(p*63)+.026*Math.sin(p*101)+.016*Math.sin(p*183);
        const outcrop=1-Math.abs(Math.sin(a*57+t*3+Math.cos(p*87)));
        const rough=i===0||i===segments?0:jitter()-.5;
        const r=rim+layer*95+t*(46+peaks*38+outcrop*8+rough*4);
        const h=-14+t*(22+layer*24+(41+layer*19)*peaks+outcrop*5+rough*2);
        const k=start+i*(rows+1)+j;
        points.push(dx*r,h,dz*r);
        tint.copy(low).lerp(crest,Math.min(1,t*1.28))
          .multiplyScalar(1+(.12*rough+.066*outcrop)*t);
        tint.toArray(colour,3*k);
        if(i<segments&&j<rows)index.push(k,k+1,k+rows+1,k+rows+1,k+1,k+rows+2);
      }
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(colour,3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // Bake afternoon light into the folds. Distant peaks lose contrast as
  // they recede, while the skyline stays clear from the low side cameras.
  const normal=geo.getAttribute('normal'),colours=geo.getAttribute('color');
  const sun=new T.Vector3(-65,58,38).normalize(),slope=new T.Vector3();
  const band=(segments+1)*(rows+1);
  for(let i=0;i<normal.count;i++){
    const light=slope.fromBufferAttribute(normal,i).dot(sun);
    const depth=(i%(rows+1))/rows;
    const strength=depth*(.54-.17*Math.floor(i/band));
    tint.fromBufferAttribute(colours,i).multiplyScalar(1+(light-.42)*strength);
    colours.setXYZ(i,tint.r,tint.g,tint.b);
  }
  return new T.Mesh(geo,new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true,fog:false}));
}

// Short curved blades grow in tussocks. Tint the bases darker to ground
// the clumps on the meadow even on the reduced graphics path.
export function grassTuft(){
  const random=randomSource(1394);
  const points:number[]=[],colours:number[]=[];
  for(let i=0;i<26;i++){
    const angle=i*2.4,dx=Math.cos(angle),dz=Math.sin(angle);
    const h=.42+random()*.65,w=.026+random()*.049;
    const root=.32*random(),lean=.14+random()*.61,light=.76+random()*.41;
    for(const [t,s] of [[0,-1],[0,1],[.6,1],[0,-1],[.6,1],[.6,-1],[.6,-1],[.6,1],[1,0]] as const){
      const r=root+t*t*lean,side=s*w*(1-.75*t);
      points.push(dx*r-side*dz,h*t,dz*r+side*dx);
      const value=light*(.16+t*.95);
      colours.push(value*(.7+t*.37),value,value*.79);
    }
  }
  const shape=new T.BufferGeometry();
  shape.setAttribute('position',new T.Float32BufferAttribute(points,3));
  shape.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  return shape;
}
