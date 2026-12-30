import * as T from 'three';
import { randomSource, type Battle } from './battles';

// Repeat a seeded volume in world space. Only the visible neighbourhood
// travels with the camera, so nearby flakes have parallax when orbiting.
const radius=30;
function wrap(value:number,centre:number){
  return value-2*radius*Math.round((value-centre)/(2*radius));
}

export function atmosphere(b:Battle,seed:number,light:boolean){
  const rain=b.id==='storm', glacier=b.id==='glacier';
  if(!rain&&!glacier&&b.id!=='snow')return undefined;
  const random=randomSource(seed^0x3fe951), centre=new T.Vector3();
  const count=(rain?1500:2100)/(light?2:1), vertices=count*(rain?2:1);
  const drops=Array.from({length:count},()=>({
    x:random()*2*radius,y:random()*2*radius,z:random()*2*radius,
    speed:rain?14+random()*5:1+random()*1.15,phase:random()*Math.PI*2,
  }));
  const positions=new T.BufferAttribute(new Float32Array(vertices*3),3).setUsage(T.DynamicDrawUsage);
  const colors=new T.BufferAttribute(new Float32Array(vertices*4).fill(1),4).setUsage(T.DynamicDrawUsage);
  const geometry=new T.BufferGeometry().setAttribute('position',positions).setAttribute('color',colors);
  const common={transparent:true,vertexColors:true,depthWrite:false,fog:false};
  const object=rain
    ?new T.LineSegments(geometry,new T.LineBasicMaterial({...common,color:0xbbdaf8,opacity:.34}))
    :new T.Points(geometry,new T.PointsMaterial({...common,color:0xf1faff,opacity:.8,size:2,sizeAttenuation:false}));
  object.frustumCulled=false;

  function update(time:number,eye:T.Vector3,target:T.Vector3){
    centre.subVectors(target,eye).setLength(10).add(eye);
    // Absolute replay time, including on backward seeks. Ease off during
    // the final "Clear skies" and "Break in the clouds" chapters.
    const easing=T.MathUtils.smoothstep(time/b.seconds,.74,.97);
    const strength=rain||glacier?1-.84*easing:.75+.25*Math.sin(time*.54);
    const wind=(rain?5:glacier?3:1.3)*time+Math.sin(time*.8);
    for(let i=0;i<count;i++){
      const d=drops[i]!,phase=d.phase+time*d.speed*.68;
      const x=wrap(d.x+wind+(rain?0:Math.sin(phase)*.7),centre.x);
      const y=wrap(d.y-d.speed*time,centre.y);
      const z=wrap(d.z+time*.46+(rain?0:Math.cos(phase)*.39),centre.z);
      // Fade out before wrapping and keep the immediate lens area clear.
      const edge=Math.max(Math.abs(x-centre.x),Math.abs(y-centre.y),Math.abs(z-centre.z));
      const dist2=(x-eye.x)**2+(y-eye.y)**2+(z-eye.z)**2;
      const alpha=strength*T.MathUtils.smoothstep(dist2,16,100)*(1-T.MathUtils.smoothstep(edge,20,radius));
      if(rain){
        positions.setXYZ(i*2,x,y,z).setXYZ(i*2+1,x-.14,y+.027*d.speed,z-.013);
        colors.setW(i*2,alpha).setW(i*2+1,0);
      }else{
        positions.setXYZ(i,x,y,z);
        colors.setW(i,alpha*(.8+.2*Math.sin(phase)));
      }
    }
    positions.needsUpdate=colors.needsUpdate=true;
  }
  return {object,update,dispose:()=>{geometry.dispose();object.material.dispose();}};
}
