import * as T from 'three';
import { rippleField } from '../encounters/sea-surface';
import type { Materials } from './kit';
import type { Landscape } from './locations';

// Shared by the interactive map and the saved activity player. The coast
// attribute is sampled from the very same signed field used for placement.
export function detailSurfaces(area:Landscape,palette:Materials,low:boolean,redraw:()=>void){
  const inland=area==='FLOOD'||area==='BRIDGE';
  const coast=inland||area==='REEF'||area==='ISLAND'||area==='DOCK';
  const time={value:0},waves=coast?rippleField():null;
  let retired=false;
  const maps:T.Texture[]=[];
  if(waves)maps.push(waves);
  const {ground,paint}=palette;
  const varying='varying vec3 groundPoint; varying float edgeDistance;\n';
  ground.onBeforeCompile=shader=>{
    shader.uniforms['surfaceTime']=time;
    shader.uniforms['waves']={value:waves};
    shader.vertexShader='attribute float inland;\n'+varying+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\ngroundPoint=position;edgeDistance=inland;');
    shader.fragmentShader=varying+'uniform sampler2D waves;uniform float surfaceTime;\n'+
      shader.fragmentShader.replace('#include <map_fragment>','').replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 p=groundPoint.xz;
        vec3 grain=vec3(.43,.44,.35);
        #ifdef USE_MAP
          vec3 small=texture2D(map,p*.064).rgb;
          vec3 broad=texture2D(map,mat2(.016,.021,-.021,.016)*p).rgb;
          float patchiness=.4+.18*sin(.23*p.x+.13*p.y+3.*broad.r)+.11*cos(.55*p.y);
          grain=mix(small,broad,patchiness);
          vec3 tint=clamp((grain-.14)*2.42,vec3(.18),vec3(1.68));
          diffuseColor.rgb*=mix(tint,vec3(dot(tint,vec3(.26,.56,.18))),.36);
        #endif
        ${coast?`
          // Keep the shoreline crisp at any zoom. Two moving bands of
          // normal detail catch the sky at different angles to the current.
          float bank=edgeDistance+.61*(grain.r-.38);
          vec3 drift=texture2D(waves,p*vec2(.069,.13)-surfaceTime*vec2(.009,.031)).rgb-.5;
          vec3 ripple=texture2D(waves,mat2(.23,.14,-.18,.3)*p+drift.xy*.024+surfaceTime*.023).rgb-.5;
          vec2 slope=drift.xy*.78+ripple.xy*.53;
          vec3 n=normalize(vec3(slope.x,1.,slope.y));
          vec3 viewRay=normalize(cameraPosition-groundPoint);
          float glint=pow(max(dot(reflect(-viewRay,n),normalize(vec3(-.32,.82,-.49))),0.),54.);
          float reflection=pow(1.-max(dot(viewRay,n),0.),3.);
          float depth=smoothstep(.0,${inland?'6.8':'13.'},-bank+.36*drift.z);
          vec3 shallows=${inland?'vec3(.13,.26,.22)':'vec3(.084,.46,.42)'};
          vec3 deep=${inland?'vec3(.024,.115,.15)':'vec3(.012,.074,.147)'};
          vec3 water=mix(shallows,deep,depth)*(1.+drift.z*.73+ripple.z*.48);
          water+=vec3(.48,.69,.86)*(.53*reflection+.53*glint);
          float froth=1.-smoothstep(.04,.44,abs(bank+.16+.45*drift.z));
          water+=vec3(.34,.42,.39)*froth*smoothstep(.26,.8,.52+drift.z+ripple.x);
          vec3 shingle=vec3(.51,.416,.279)*grain*(1.35+drift.z);
          vec3 land=mix(shingle,diffuseColor.rgb,smoothstep(.52,2.6,bank));
          diffuseColor.rgb=mix(water,land,smoothstep(-.075,.12,bank));
        `:''}
      `);
  };
  ground.customProgramCacheKey=()=>coast?(inland?'river':'coast'):'inland';

  // Planar weathering runs in model coordinates, so moving equipment carries
  // its surface texture along. The same stone tile supplies tarmac grain.
  paint.onBeforeCompile=shader=>{
    const local='varying vec3 partPoint;\n';
    shader.vertexShader=local+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\npartPoint=(instanceMatrix*vec4(position,1.)).xyz;');
    shader.fragmentShader=local+shader.fragmentShader.replace('#include <map_fragment>',`
      #ifdef USE_MAP
        vec2 coords=partPoint.xz+partPoint.y*vec2(.66,-.82);
        float detail=texture2D(map,coords*.16).g;
        float wear=texture2D(map,coords*.038).g;
        float strength=partPoint.y<.06?.93:.56;
        diffuseColor.rgb*=1.+strength*clamp(1.5*(detail-.5)+.77*(wear-.5),-.56,.52);
      #endif
    `);
  };
  const load=(material:T.MeshLambertMaterial|T.MeshStandardMaterial,name:string)=>{
    void new T.TextureLoader().loadAsync('/battles/'+name+'_diff_1k.jpg').then(tile=>{
      if(retired){tile.dispose();return;}
      maps.push(tile);
      tile.wrapS=tile.wrapT=T.RepeatWrapping;
      tile.colorSpace=T.NoColorSpace;
      tile.anisotropy=low?1:4;
      material.map=tile;material.needsUpdate=true;redraw();
    }).catch(()=>{ /* Vertex colours and the local ripple field work offline. */ });
  };
  // The two valleys use their original meadow, rock and snow vertex colours.
  // A grass tint over the whole mesh turns the high slopes dark olive.
  if(area!=='TRAIL'&&area!=='LIFT')load(ground,'aerial_grass_rock');
  if(!low)load(paint,'aerial_rocks_02');
  return {time,dispose(){retired=true;for(const map of maps)map.dispose();}};
}
