import * as T from 'three';

// A small, repeatable, mipmapped grain layer. The broad ground colour and
// elevation always come from the installed photo and height tile.
export function soilGrain(){
  const size=128;
  const pixels=new Uint8Array(size*size);
  let seed=1427;
  for(let i=0;i<pixels.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    pixels[i]=seed>>>24;
  }
  const texture=new T.DataTexture(pixels,size,size,T.RedFormat);
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  texture.magFilter=T.LinearFilter;
  texture.minFilter=T.LinearMipmapLinearFilter;
  texture.generateMipmaps=true;
  texture.needsUpdate=true;
  return texture;
}

export function valleySurface(aerial:T.Texture,vehicles:readonly T.Group[]){
  const grain=soilGrain();
  const centres=vehicles.map(vehicle=>vehicle.position);
  const surface=new T.MeshStandardMaterial({map:aerial,roughness:1});
  surface.customProgramCacheKey=()=>'valley-soil-v1-'+centres.length;
  surface.onBeforeCompile=shader=>{
    shader.uniforms['soilGrain']={value:grain};
    // Positions are updated in place by the same cursor as the vehicle mesh.
    // Applying shade to the terrain avoids a floating quad on uneven slopes.
    shader.uniforms['valleyCentres']={value:centres};
    shader.fragmentShader=`
      uniform sampler2D soilGrain;
      uniform vec3 valleyCentres[${centres.length}];
    `+shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      // Ground is a 460 m square. Derive both curves at the fragment, not
      // the 1.44–2.88 m terrain vertices. Scenery uses these same centre lines.
      vec2 fieldPos=vec2(vMapUv.x-.5,.5-vMapUv.y)*460.;
      float gravel=texture2D(soilGrain,fieldPos*.17).r-.5;
      float soil=texture2D(soilGrain,fieldPos*.029).r-.5;
      float moss=texture2D(soilGrain,fieldPos*.0039).r-.5;
      vec2 lane=abs(vec2(fieldPos.y-1.8*sin(fieldPos.x*.08),
                         fieldPos.x-4.*sin(fieldPos.y*.07)));
      float edge=min(lane.x,lane.y)+.37*soil+.12*gravel+.53*moss;
      float road=1.-smoothstep(2.72,3.96,edge);
      vec2 rut=abs(lane-vec2(1.34)+.08*soil);
      float worn=1.-smoothstep(.24,.56,min(rut.x,rut.y));
      vec3 pasture=diffuseColor.rgb*mix(vec3(.58,.78,.46),vec3(1.04,.96,.69),moss+.5);
      vec3 track=mix(diffuseColor.rgb,vec3(.34,.246,.148),.76);
      track*=1.-.24*worn-.15*smoothstep(2.4,3.5,edge);
      vec3 turf=mix(pasture,track,road)*(1.+.29*soil+.38*gravel);
      float shade=0.;
      for(int i=0;i<${centres.length};i++){
        vec2 q=fieldPos-valleyCentres[i].xz;
        vec2 under=abs(q)/vec2(3.48,1.77);
        float contact=1.-smoothstep(.76,1.16,max(under.x,under.y));
        vec2 spread=(q-vec2(.49,-.30))/vec2(5.25,3.16);
        float penumbra=1.-smoothstep(.30,1.,dot(spread,spread));
        shade=max(shade,.39*contact+.24*penumbra);
      }
      diffuseColor.rgb=turf*(1.-shade);
    `);
  };
  surface.addEventListener('dispose',()=>grain.dispose());
  return surface;
}
