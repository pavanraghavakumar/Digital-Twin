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

export function valleySurface(aerial:T.Texture,vehicles:readonly T.Group[],redraw?:()=>void,canopy?:T.DataTexture,
                              paths=vehicles.map(()=>new T.Vector2())){
  const grain=soilGrain();
  const centres=vehicles.map(vehicle=>vehicle.position);
  const surface=new T.MeshStandardMaterial({map:aerial,roughness:1});
  // Keep the original aerial registration and add close-range detail from
  // the library's offline meadow tile. Missing detail never blocks play.
  const meadow={value:grain as T.Texture},detailWeight={value:0};
  let disposed=false;
  if(redraw)void new T.TextureLoader().loadAsync('/battles/aerial_grass_rock_diff_1k.jpg').then(tile=>{
    if(disposed){tile.dispose();return;}
    tile.colorSpace=T.SRGBColorSpace;
    tile.wrapS=tile.wrapT=T.RepeatWrapping;
    tile.anisotropy=aerial.anisotropy;
    meadow.value=tile;
    detailWeight.value=1;
    redraw();
  }).catch(()=>{ /* Keep the installed aerial and grain layer. */ });
  surface.customProgramCacheKey=()=>'valley-soil-v4-'+centres.length;
  surface.onBeforeCompile=shader=>{
    shader.uniforms['soilGrain']={value:grain};
    shader.uniforms['canopy']={value:canopy??null};
    shader.uniforms['meadow'] = meadow;
    shader.uniforms['detailWeight'] = detailWeight;
    // Positions are updated in place by the same cursor as the vehicle mesh.
    // Applying shade to the terrain avoids a floating quad on uneven slopes.
    shader.uniforms['valleyCentres']={value:centres};
    shader.uniforms['treadPaths']={value:paths};
    shader.fragmentShader=`
      uniform sampler2D soilGrain;
      uniform sampler2D canopy;
      uniform sampler2D meadow;
      uniform float detailWeight;
      uniform vec3 valleyCentres[${centres.length}];
      uniform vec2 treadPaths[${centres.length}];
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
      float edge=min(lane.x,lane.y)+.51*soil+.18*gravel+.72*moss;
      float road=1.-smoothstep(2.48,3.82,edge);
      vec2 rut=abs(lane-vec2(1.34)+.12*soil+.18*moss);
      float groove=min(rut.x,rut.y);
      float worn=1.-smoothstep(.13,.45,groove);
      // Rotate and blend a second scale to avoid a visible repeated grid.
      vec2 uvGrass=fieldPos*vec2(1.,-1.)/26.;
      vec3 cover=mix(texture2D(meadow,uvGrass).rgb,
        texture2D(meadow,mat2(.49,-.39,.39,.49)*uvGrass).rgb,
        .44+.24*sin(fieldPos.x*.19+fieldPos.y*.1));
      float textureLight=clamp(dot(cover,vec3(2.,5.,1.)),.23,2.3);
      float canopyCover=texture2D(canopy,vMapUv).r;
      float meadowTint=texture2D(soilGrain,fieldPos*.00064).r+.31*moss+.14*soil;
      vec3 pasture=diffuseColor.rgb*mix(vec3(.175,.31,.145),vec3(.43,.48,.255),smoothstep(.12,.91,meadowTint));
      pasture*=mix(1.,.23+.87*textureLight,detailWeight);
      pasture*=mix(vec3(1.),vec3(.19,.24,.25),canopyCover);
      vec3 track=mix(diffuseColor.rgb,vec3(.19,.123,.071),.85);
      track*=1.-.37*worn-.22*smoothstep(2.2,3.5,edge)+.29*detailWeight*(textureLight-1.);
      track*=1.+.44*soil+.18*moss;
      track=mix(track,pasture,.29*smoothstep(.24,.95,groove)*(.7+moss+.3*soil));
      vec3 turf=mix(pasture,track,road)*(1.+.38*soil+.47*gravel);
      float shade=0.,tread=0.;
      // Filter the crossbars at distance, leaving the pressed grass visible
      // from the overhead camera even when individual links are sub-pixel.
      float bar=fieldPos.x*4.37;
      float ridge=(1.-smoothstep(.14,.55,fwidth(bar)))*cos(6.283*bar);
      for(int i=0;i<${centres.length};i++){
        vec2 q=fieldPos-valleyCentres[i].xz;
        vec2 under=abs(q)/vec2(3.48,1.77);
        float contact=1.-smoothstep(.83,1.17,max(under.x,under.y));
        vec2 spread=(q-vec2(.49,-.30))/vec2(5.25,3.16);
        float penumbra=1.-smoothstep(.30,1.,dot(spread,spread));
        shade=max(shade,.61*contact+.22*penumbra);
        vec2 path=treadPaths[i];
        float offPath=max(path.x-fieldPos.x,fieldPos.x-path.y);
        float trackEdge=abs(abs(q.y)-1.39)+.094*gravel;
        tread=max(tread,(1.-smoothstep(.29,.46,trackEdge))*(1.-smoothstep(2.48,3.2,offPath))
          *smoothstep(.02,.65,path.y-path.x));
      }
      diffuseColor.rgb=mix(turf,turf*vec3(.72,.53,.42)*(.92+.28*ridge+.38*soil),tread)*(1.-shade);
    `);
  };
  surface.addEventListener('dispose',()=>{
    disposed=true;
    canopy?.dispose();
    if(meadow.value!==grain)meadow.value.dispose();
    grain.dispose();
  });
  return surface;
}
