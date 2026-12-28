import * as T from 'three';

// A single interpolated alpha channel softens the edge of each instanced
// footprint. Packed RGBA replaces unused UVs, without a texture or render pass.
export function footprintGeometry() {
  const geometry=new T.CircleGeometry(.5,16).rotateX(-Math.PI/2);
  const count=geometry.getAttribute('position').count;
  const rgba=new Uint8Array(count*4).fill(255);
  // CircleGeometry is a fan with a shared centre followed by rim vertices.
  for(let i=1;i<count;i++)rgba[i*4+3]=0;
  geometry.deleteAttribute('uv');
  geometry.setAttribute('color',new T.Uint8BufferAttribute(rgba,4,true));
  return geometry;
}

export function footprintMaterial() {
  return new T.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.42,depthWrite:false});
}
