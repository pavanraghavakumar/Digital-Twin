import * as T from 'three';
import { randomSource } from './battles';

// A stalled image must not keep the player on its loading screen. Keep the
// request alive so a late photo can replace the temporary surface, even paused.
export async function prepareTexture(
  read:()=>Promise<T.Texture>, install:(map:T.Texture)=>void,
  disposed:()=>boolean, fallback?:()=>T.Texture,
){
  let installed=false;
  const load=async()=>{
    for(const delay of [0,250,2000]){
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      if(disposed())return;
      let texture:T.Texture;
      try{texture=await read();}
      catch{continue;}
      if(disposed())texture.dispose();
      else {install(texture);installed=true;}
      return;
    }
  };
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    await Promise.race([load(),new Promise<void>(resolve=>{timer=setTimeout(resolve,1250);})]);
    if(!installed && !disposed() && fallback)install(fallback());
  }finally{clearTimeout(timer);}
}

// Periodic value noise, with the same slopes on opposite edges of the tile.
export function tiledRelief(size:number,seed:number,falloff:number){
  const sample=randomSource(seed), heights=new Float32Array(size*size);
  for(let count=4;count<size;count*=2){
    const cells=Float32Array.from({length:count*count},()=>sample()-.5);
    const at=(x:number,z:number)=>cells[(z%count)*count+x%count]!;
    const smooth=(x:number)=>x*x*(3-2*x);
    const amplitude=Math.pow(8/count,falloff);
    for(let i=0;i<heights.length;i++){
      const u=i%size*count/size,v=Math.floor(i/size)*count/size;
      const x=Math.floor(u),z=Math.floor(v),a=smooth(u-x),b=smooth(v-z);
      const lo=at(x,z)*(1-a)+at(x+1,z)*a,hi=at(x,z+1)*(1-a)+at(x+1,z+1)*a;
      heights[i]=heights[i]!+((1-b)*lo+b*hi)*amplitude;
    }
  }
  return heights;
}

// Only baked on a slow or missing colour tile. Match the two local photos'
// palette and add fine stone edges so the same material works at both scales.
export function fallbackSurface(rock:boolean){
  const size=256,relief=tiledRelief(size,2419,.38),grain=randomSource(8531);
  const pixels=new Uint8ClampedArray(size*size*4);
  for(let i=0;i<relief.length;i++){
    const h=relief[i]!,edge=relief[(i+size)%relief.length]!-h;
    const shade=42*h+95*edge+38*(grain()-.5);
    pixels[4*i]=(rock?110:114)+shade;
    pixels[4*i+1]=(rock?93:97)+shade*.91;
    pixels[4*i+2]=(rock?53:37)+shade*.84;
    pixels[4*i+3]=255;
  }
  const map=new T.DataTexture(new Uint8Array(pixels.buffer),size,size);
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
}
