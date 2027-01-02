import type { Landscape } from '../exercise-scene/locations';
import type { Centre } from './india-globe';

// Illustrative navigation points for training environments, just like the
// fictional camps. No origin, latitude or longitude is inferred for a record.
// The same terrain always opens at the same point, including saved replays.
export const trainingLocations = {
  TRAIL:  { latitude: 30.7, longitude: 78.5 },
  LIFT:   { latitude: 29.6, longitude: 79.8 },
  BRIDGE: { latitude: 25.2, longitude: 82.1 },
  RUNWAY: { latitude: 20.4, longitude: 76.1 },
  REEF:   { latitude: 12.1, longitude: 72.1 },
  DOCK:   { latitude: 16.1, longitude: 82.8 },
  DEPOT:  { latitude: 23.5, longitude: 77.6 },
  FLOOD:  { latitude: 25.4, longitude: 86.2 },
  FIRE:   { latitude: 15.4, longitude: 76.2 },
  ISLAND: { latitude: 12.3, longitude: 92.5 },
} satisfies Record<Landscape,Centre>;

export interface ExerciseLocation {
  name: string;
  point: Centre;
}

// These earlier packages use the yard renderer or a record map rather
// than a generated landscape. Leave unfamiliar packages unplaced.
const legacy:Readonly<Partial<Record<string,Landscape>>> = {
  'EX-NORTH-01':'DEPOT', 'EX-YARD-01':'BRIDGE', 'EX-AIR-01':'RUNWAY',
  'EX-PORT-01':'DOCK', 'EX-LANTERN-01':'ISLAND',
};
export function legacyLocation(code:string,name:string):ExerciseLocation|null {
  const terrain=Object.hasOwn(legacy,code)?legacy[code]:undefined;
  return terrain?{name,point:trainingLocations[terrain]}:null;
}

export function nearExercise(centre:Centre,point:Centre){
  return Math.hypot(centre.latitude-point.latitude,
    (centre.longitude-point.longitude)*Math.cos(centre.latitude*Math.PI/180))<.2;
}

interface Pixel {x:number;y:number}

/** Keep the exercise label clear of the compass, controls and camp pins.
 * Only the label moves. The leader remains attached to the projected point. */
export function exerciseLabel(point:Pixel|undefined,width:number,height:number,
                             camps:readonly (Pixel&{site:unknown})[],placeSelected:boolean,
                             labels:readonly {a:number;b:number;y:number}[]=[]){
  if(!point||point.x<0||point.x>width||point.y<0||point.y>height)return;
  const wide=width>=430;
  const preferred=Math.min(176,Math.floor(wide?width/2-96:width*.44));
  if(preferred<70)return;
  const bottom=height-(placeSelected?76:52);
  // A phone can have less free space than a normal offset after the controls
  // wrap. Try the last safe row at either edge as well as the adjacent slots.
  const rows=[point.y+42,point.y-48,point.y,point.y+76,point.y-84,point.y+110,point.y-120,bottom-20,26];
  // When cities fill the middle, try a compact badge at the outer edge.
  for(const [w,edge] of [[preferred,false],[70,false],[70,true]] as const)for(const y of rows){
    for(const side of [-1,1]){
      // On desktop leave the middle of the globe free for picking and drag.
      const freeCentre=wide&&Math.abs(y-height/2)<74;
      const minimum=freeCentre&&side>0?width/2+88:7;
      const maximum=freeCentre&&side<0?width/2-w-88:width-w-7;
      const x=edge?(side<0?7:width-w-7):Math.max(minimum,Math.min(maximum,point.x+side*(w/2+22)-w/2));
      if(y<25||y>bottom-20||y<68&&x+w>width-108)continue;
      if(Math.abs(point.y-y)<26&&point.x>x-12&&point.x<x+w+12)continue;
      if(Math.abs(height/2-y)<30&&width/2>x-13&&width/2<x+w+13)continue;
      if(camps.some(p=>Math.abs(p.y-y)<41&&Math.abs(p.x-x-w/2)<w/2+(p.site?21:61)))continue;
      if(labels.some(box=>Math.abs(box.y-y)<38&&x<box.b+7&&x+w>box.a-7))continue;
      return {x,y,w,point};
    }
  }
  return undefined;
}

export function pinName(name:string,width:number){
  const title=name.split(' · ')[0]!.trim();
  if(title && title.length*7+40<=width)return title;
  return width>=105?'3D scene':'3D';
}
