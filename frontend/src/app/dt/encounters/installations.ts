import * as T from 'three';
import { Parts } from './models';
import type { Scenery } from './scenery';
import { bakeSkyOcclusion } from './sky-occlusion';

export type Facility='checkpoint'|'tower'|'workshop'|'stores';
export interface Installation {x:number;z:number;facing:number;facility:Facility}

const steel='#404c4b',frame='#293734',olive='#74795d',concrete='#938f80';
const safety='#efa93d',glass='#203d4c',lamp='#ffdf9d';

// Each installation fits a 6.6 by 6.6 footprint in the fictional scene.
// The front faces local +Z. The foundation extends below uneven ground.
function facilityModel(kind:Facility,night:boolean,snow:boolean){
  const p=new Parts();
  const roof=snow?'#e2e6e5':'#56635d';
  p.box('#68695f',0,-1.45,0,6.5,3,6.5);
  p.box(concrete,0,.08,0,6.6,.14,6.6);
  const barrier=(x:number,z:number)=>{
    p.box('#6b716a',x,.29,z,2.7,.28,.64);
    p.box('#aaac9b',x,.65,z,2.66,.53,.42);
    p.box(frame,x,.73,z+.22,2.58,.34,.04);
    for(let j=-2;j<=2;j++)p.box(safety,x+j*.48,.73,z+.25,.24,.33,.04,0,0,-.34);
  };
  if(kind==='tower'){
    // Cross-braced legs, ladder, glazed lookout and a small roof beacon.
    for(const side of [-1,1]){
      for(const end of [-1,1]){
        p.box(steel,side*1.42,2.22,end*1.42,.23,4.22,.23);
        p.box(concrete,side*1.42,.44,end*1.42,.56,.62,.56);
        p.box(steel,0,2.28,side*1.42,.13,4.65,.13,0,0,end*.64);
        p.box(steel,side*1.42,2.28,0,.13,4.65,.13,end*.64);
      }
      p.box(frame,side*.34,2.26,-1.68,.07,4.2,.07);
      for(const y of [4.82,5.31]){
        p.box(steel,0,y,side*2.36,4.8,.07,.07);
        p.box(steel,side*2.36,y,0,.07,.07,4.8);
      }
      for(const offset of [-2.36,0,2.36]){
        p.box(steel,offset,4.86,side*2.36,.07,.93,.07);
        p.box(steel,side*2.36,4.86,offset,.07,.93,.07);
      }
    }
    for(let j=0;j<12;j++)p.box(steel,0,.4+j*.33,-1.68,.74,.055,.08);
    p.box(frame,0,4.29,0,4.96,.29,4.96);
    p.box(olive,0,4.94,0,3.58,1.03,3.58);
    p.box(glass,0,5.91,0,3.63,.94,3.63);
    for(const side of [-1,1])for(const x of [-1.79,0,1.79]){
      p.box(frame,x,5.93,side*1.79,.13,1.1,.13);
      p.box(frame,side*1.79,5.93,x,.13,1.1,.13);
    }
    p.box(roof,0,6.48,0,4.31,.24,4.31);
    p.box(lamp,0,6.32,2,.94,.1,.19);
    p.tube(frame,-1.4,7.1,-1,.055,1.17);
    p.tube(lamp,-1.4,7.73,-1,.11,.2);
    barrier(0,2.7);
  }else if(kind==='checkpoint'){
    p.box(olive,-1.74,.87,-.7,2.57,1.46,3.17);
    p.box(glass,-1.74,2.09,-.7,2.59,1.01,3.18);
    for(const x of [-2.99,-1.74,-.49])for(const z of [-2.25,.85]){
      p.box(frame,x,2.1,z,.12,1.2,.12);
    }
    p.box(roof,-1.74,2.73,-.7,3,.3,3.69);
    p.box(lamp,-1.74,2.53,1,.88,.12,.18);
    p.box(frame,-.15,.85,1.95,.38,1.4,.46);
    p.box(safety,-.15,1.56,1.95,.46,.36,.51);
    // A raised striped arm leaves the entrance clear.
    for(let j=0;j<9;j++){
      const length=.33*(j+.5);
      p.box(j%2?'#c44d32':'#e9e7d6',-.15+Math.sin(.48)*length,1.56+Math.cos(.48)*length,
        2.22,.15,.335,.1,0,0,-.48);
    }
    for(const x of [.37,2.7])p.box(safety,x,.165,0,.095,.018,6.24);
    p.tube(steel,2.98,2.78,-1.96,.08,5.3);
    p.box(steel,2.98,5.44,-1.96,.56,.33,.36,.31);
    p.box(lamp,2.98,5.37,-1.77,.44,.23,.035,.31);
    barrier(-1.75,2.62);
  }else if(kind==='workshop'){
    p.box(olive,0,2.35,-.24,6.15,4.4,5.72);
    p.box(roof,0,4.62,-.13,6.55,.24,6.25);
    p.box(frame,0,2.14,2.64,4.8,4,.12);
    for(let i=0;i<12;i++)p.box('#626f6a',0,.33+i*.312,2.739,4.43,.286,.08);
    for(let i=-4;i<=4;i++){
      p.box(steel,i*.72,4.755,-.13,.066,.065,6.21);
      for(const side of [-1,1])p.box(steel,side*3.09,2.34,i*.65-.18,.095,4.37,.095);
    }
    p.box(lamp,0,4.25,2.73,1.7,.13,.08);
    p.box(steel,1.7,4.97,-1.44,1.56,.49,1.36);
    for(let i=-2;i<=2;i++)p.box(frame,1.7,5.23,-1.44+i*.22,1.24,.05,.1);
    for(const side of [-1,1]){
      p.tube(safety,side*2.58,.72,3,.13,1.15);
      p.tube(frame,side*2.58,1,3,.137,.19);
    }
  }else{
    // Corrugated transport containers with corner castings and lock bars.
    for(const [z,paint] of [[-1.61,'#985e40'],[1.42,'#51645f']] as const){
      p.box(paint,0,1.42,z,5.99,2.54,2.51);
      for(let j=-8;j<=8;j++){
        p.box(paint,j*.334,2.71,z,.112,.062,2.45);
        for(const side of [-1,1])p.box(paint,j*.334,1.42,z+side*1.26,.12,2.26,.1);
      }
      for(const side of [-1,1]){
        for(const y of [.23,2.63])p.box(steel,0,y,z+side*1.26,6.03,.13,.15);
        for(const dz of [-.93,-.32,.32,.93])p.box(concrete,side*3.02,1.42,z+dz,.08,2.29,.072);
        p.box(steel,side*3,1.42,z,.042,2.49,.055);
      }
    }
  }
  const model=p.mesh();
  bakeSkyOcclusion(model.geometry,new T.Color(glass));
  model.material.roughness=.83;
  model.material.metalness=.12;
  // Only the lamp faces emit light. Avoid a dynamic light per checkpoint.
  if(night){
    model.material.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\nif(vColor.r>.99)totalEmissiveRadiance+=vColor.rgb*2.8;');
    };
  }
  return model;
}

export function addInstallations(world:T.Scene,scenery:Scenery,sites:readonly Installation[],
                                 ground:(x:number,z:number)=>number,night=false,snow=false){
  for(const kind of new Set(sites.map(site=>site.facility))){
    const places=sites.filter(site=>site.facility===kind);
    const {geometry,material}=facilityModel(kind,night,snow);
    const mesh=new T.InstancedMesh(geometry,material,places.length);
    mesh.castShadow=mesh.receiveShadow=true;
    const height=kind==='tower'?7.84:kind==='stores'?2.76:5.65;
    places.forEach(({x,z,facing},i)=>{
      const y=ground(x,z);
      const matrix=new T.Matrix4().makeRotationY(facing).setPosition(x,y,z);
      mesh.setMatrixAt(i,matrix);
      scenery.cluster(x,y+height*.5,z,4.7,height*.66,4.7)(mesh,i,matrix);
    });
    mesh.computeBoundingSphere();
    world.add(mesh);
  }
}
