import * as THREE from 'three';
import {GLTFLoader} from '/loaders/GLTFLoader.js';

const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
renderer.setSize(310,195);
renderer.setClearColor(0xe2edf1,1);
const camera=new THREE.PerspectiveCamera(36,310/195,.01,200);
const world=new THREE.Scene();
const sun=new THREE.DirectionalLight(0xfff7ec,2.6);
sun.position.set(4,7,5);
world.add(sun,new THREE.HemisphereLight(0xfff9ed,0xe4effb,2));
const load=new GLTFLoader();
const rows=[];
const main=document.querySelector("main");
const v=([e,n,u])=>new THREE.Vector3(e,u,-n);
const point=(root,name)=>root.getObjectByName(name).getWorldPosition(new THREE.Vector3());
const check=(flag,message)=>{if(!flag)throw new Error(message)};
const close=(a,b)=>a.distanceTo(b)<.00002;

async function review(catalogue) {
  const models=new Map();
  for (const model of catalogue) {
    for (const [level,meta] of Object.entries(model.levels)) {
      const key=model.model_key;
      const asset=await load.loadAsync('/'+model.domain+'/'+meta.path);
      const root=asset.scene;
      models.set(model.domain+'-'+key+'-'+level,root);
      world.add(root);
      root.traverse(node=>node.frustumCulled=false);
      world.updateMatrixWorld(true);
      for(const [name,enu] of Object.entries(model.anchors))
        check(close(point(root,name),v(enu)),key+' '+name+' anchor drift');
      const measured=new THREE.Box3().setFromObject(root,true);
      const expected=new THREE.Box3().setFromPoints(meta.bounds.map(v));
      check(close(measured.min,expected.min)&&close(measured.max,expected.max),key+' bounds mismatch');
      const materials=new Set();
      root.traverse(node=>{
        if(!node.isMesh) return;
        const map=node.material.map;
        check(map?.image?.width===meta.texture_edge&&map.image.height===meta.texture_edge,key+' missing local texture');
        materials.add(node.material.name);
      });
      check(materials.size===meta.materials.length&&meta.materials.every(name=>materials.has(name)),key+' material mismatch');
      const clips=asset.animations.map(c=>c.name);
      check(level==='proxy' ? !clips.length : clips.length===Object.keys(model.clips).length,key+' clip count');
      for (const clip of asset.animations) {
        check(Math.abs(clip.duration-model.clips[clip.name])<.0001,key+' clip mismatch');
        const mixer=new THREE.AnimationMixer(root);
        mixer.clipAction(clip).play();
        const nodes=clip.tracks.map(track=>root.getObjectByName(THREE.PropertyBinding.parseTrackName(track.name).nodeName));
        const moved=new Set();
        for(const t of new Set(clip.tracks.flatMap(track=>[...track.times]))) {
          mixer.setTime(t);
          const pose=nodes.map(n=>n.quaternion.clone());
          nodes.forEach(n=>{if(n.quaternion.angleTo(new THREE.Quaternion())>.001)moved.add(n)});
          mixer.setTime(t);
          check(nodes.every((n,i)=>n.quaternion.angleTo(pose[i])<.001),key+' seek drift');
        }
        check(nodes.every(n=>moved.has(n)),key+' stationary rig');
        mixer.setTime(clip.duration);
        check(nodes.every(n=>n.quaternion.angleTo(new THREE.Quaternion())<.001),key+' loop seam');
        mixer.stopAllAction();
      }
      const target=v(model.poster.target);
      camera.position.copy(v(model.poster.camera));
      if(level==='proxy') camera.position.sub(target).multiplyScalar(1.18).add(target);
      if(level==='far') camera.position.sub(target).multiplyScalar(1.95).add(target);
      camera.lookAt(target);
      renderer.render(world,camera);
      const {triangles,calls}=renderer.info.render;
      check(calls===meta.draw_calls&&triangles===meta.triangles,key+' render budget mismatch');
      const img=document.createElement('img');
      img.src=renderer.domElement.toDataURL();
      img.alt=key+' · '+level+' · '+model.poster.caption;
      const figure=document.createElement('figure');
      const legend=document.createElement('figcaption');
      legend.textContent=key+' · '+level+' · '+triangles+' tris';
      figure.append(img,legend);
      main.append(figure);
      rows.push({domain:model.domain,key,level,triangles,calls,clips,materials:[...materials].sort(),
        texture_edge:meta.texture_edge,anchors:Object.keys(model.anchors)});
      world.remove(root);
    }
  }
  for(const [domain,parent,child] of [['land','yard-generator','yard-mechanic'],['harbour','quay-tug','quay-deckhand']]) {
    for(const level of ['near','medium','far']) {
      const station=models.get(domain+'-'+parent+'-'+level);
      const person=models.get(domain+'-'+child+'-'+level);
      person.position.copy(point(station,'seat'));
      station.add(person);
      station.position.set(2,0,4);
      station.rotation.y=.3;
      station.updateMatrixWorld(true);
      const grip=point(station,'handle');
      const mid=point(person,'hand-left').lerp(point(person,'hand-right'),.5);
      check(close(grip,mid)&&close(point(station,'seat'),point(person,'seat')),parent+' contact loss');
      const base=parent==='quay-tug'?point(station,'deck'):point(station,'base');
      for(const side of ['left','right'])check(Math.abs(point(person,'sole-'+side).y-base.y)<.00002,person+' floating boots');
    }
  }
  const gl=renderer.getContext();
  const ext=gl.getExtension('WEBGL_debug_renderer_info');
  const gpu=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown';
  await Promise.all([...document.images].map(i=>i.decode()));
  renderer.dispose();
  return {gpu,rows};
}
window.review=review;
