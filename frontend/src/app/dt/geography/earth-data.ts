import * as T from 'three';
import type { Centre } from './india-globe';

const cols=1441,rows=721;
export interface Place extends Centre { name:string }

/** Gridline-registered 15 arc minute SRTM15+ relief. Rows run south to
 * north. Negative values are bathymetry, not an exposed land surface. */
export class EarthRelief {
  private readonly grid:DataView;
  constructor(data:ArrayBuffer){
    if(data.byteLength!==cols*rows*2)throw Error('Invalid relief grid size');
    this.grid=new DataView(data);
  }
  metres({latitude,longitude}:Centre){
    const x=Math.max(0,Math.min(cols-1,(longitude+180)*4));
    const y=Math.max(0,Math.min(rows-1,(latitude+90)*4));
    const i=Math.min(cols-2,Math.floor(x)),j=Math.min(rows-2,Math.floor(y));
    const row=(v:number)=>{
      const p=2*(v*cols+i);
      return T.MathUtils.lerp(this.grid.getInt16(p,true),this.grid.getInt16(p+2,true),x-i)*.5;
    };
    return T.MathUtils.lerp(row(j),row(j+1),y-j);
  }

  // A separate depth channel lets the shader colour oceans without tinting
  // dark forests or replacing the coastline in the satellite composite.
  bathymetry(){
    const depth=new Uint8Array(cols*rows);
    for(let i=0;i<depth.length;i++)
      depth[i]=Math.round(Math.max(0,Math.min(1,-this.grid.getInt16(i*2,true)/13000))*255);
    const texture=new T.DataTexture(depth,cols,rows,T.RedFormat);
    texture.minFilter=texture.magFilter=T.LinearFilter;
    texture.needsUpdate=true;
    return texture;
  }

  geometry(){
    // One continuous spherical mesh. Subdivide to the native grid in and
    // around India. Coarser intervals elsewhere bound the mobile draw cost.
    const axis=(start:number,end:number,west:number,east:number)=>{
      const result:number[]=[];
      for(let i=start*4;i<=end*4;i++)if(i%6===0||(i>=west*4&&i<=east*4))result.push(i/4);
      return result;
    };
    const lon=axis(-180,180,60,102),lat=axis(-90,90,3,42).reverse();
    const mesh=new T.PlaneGeometry(1,1,lon.length-1,lat.length-1);
    const vertices=mesh.getAttribute('position'),uv=mesh.getAttribute('uv');
    let i=0;
    for(const latitude of lat)for(const longitude of lon){
      const a=latitude*Math.PI/180,b=longitude*Math.PI/180;
      // Eightfold vertical exaggeration for visible relief. Measurements
      // always use the source values, including at the poles and the seam.
      const r=1+8*Math.max(0,this.metres({latitude,longitude}))/6371000;
      vertices.setXYZ(i,r*Math.cos(a)*Math.cos(b),r*Math.sin(a),-r*Math.cos(a)*Math.sin(b));
      uv.setXY(i++,(longitude+180)/360,(latitude+90)/180);
    }
    mesh.computeVertexNormals();
    return mesh;
  }
}

export function readPlaces(data:unknown):Place[]{
  if(!Array.isArray(data)||!data.length)throw Error('No places');
  return data.map(row=>{
    if(!Array.isArray(row)||row.length!==3||typeof row[0]!=='string'||!row[0]||
      !Number.isFinite(row[1])||!Number.isFinite(row[2])||Math.abs(row[1])>90||Math.abs(row[2])>180){
      throw Error('Invalid geographic reference');
    }
    return {name:row[0],latitude:row[1],longitude:row[2]};
  });
}

// NASA GIBS EPSG:4326 matrix level 6, rows 11–18, columns 54–61. Decode
// the original JPEG tiles directly into an offline WebGL texture atlas.
export async function indiaTexture(data:ArrayBuffer,signal:AbortSignal){
  const view=new DataView(data);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=4096;
  const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx)throw Error('Tile surface unavailable');
  let offset=0;
  for(let i=0;i<64;i++){
    signal.throwIfAborted();
    const size=view.getUint32(offset,true);offset+=4;
    if(!size||offset+size>data.byteLength)throw Error('Invalid tile size');
    const tile=await createImageBitmap(new Blob([new Uint8Array(data,offset,size)],{type:'image/jpeg'}));
    try{
      if(tile.width!==512||tile.height!==512)throw Error('Invalid tile dimensions');
      ctx.drawImage(tile,(i%8)*512,Math.floor(i/8)*512);
    }finally{tile.close();}
    offset+=size;
  }
  if(offset!==data.byteLength)throw Error('Unexpected tile data');
  return new T.CanvasTexture(canvas);
}
