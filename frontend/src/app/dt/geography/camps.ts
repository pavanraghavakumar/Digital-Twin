import type { Centre } from './india-globe';

// Fictional defence training sites in public map extracts. The names and
// positions are illustrative. Exercise records retain their own local grid.
export interface Camp extends Centre {key:string; city:string; name:string}
export const camps:readonly Camp[]=[
  {key:'bengaluru',city:'Bengaluru',name:'Garrison headquarters',latitude:12.9736867,longitude:77.5941502},
  {key:'chennai',city:'Chennai',name:'Army motor pool',latitude:13.0415999,longitude:80.2331485},
  {key:'hyderabad',city:'Hyderabad',name:'Army field logistics',latitude:17.4094568,longitude:78.4728617},
  {key:'kolkata',city:'Kolkata',name:'Air Force staging camp',latitude:22.5438376,longitude:88.3699792},
  {key:'mumbai',city:'Mumbai',name:'Naval workshop',latitude:18.9272061,longitude:72.8288835},
  {key:'delhi',city:'New Delhi',name:'Defence supply depot',latitude:28.6326452,longitude:77.213852},
  {key:'shimla',city:'Shimla',name:'Mountain training camp',latitude:31.1072208,longitude:77.1763172},
];

// Offer a deliberate zoom handoff inside the city, never jump across the
// country just because an unrelated user location has no street data.
export function nearbyCamp(centre:Centre){
  return camps.find(site=>Math.hypot(site.latitude-centre.latitude,
    (site.longitude-centre.longitude)*Math.cos(site.latitude*Math.PI/180))<.20);
}

export interface District {
  origin:[number,number];
  updated:string;
  buildings:[number,number[],number[][]][];
  roads:[number,string,number[]][];
  land:[number,number[]][];
}
export const streetLevels=[495,353,245,166,112,80,56,37] as const;
export const openingOrbit=()=>({level:1,yaw:-.42,pitch:.78,east:0,south:0});
export type Orbit=ReturnType<typeof openingOrbit>;

function path(points:unknown,min:number){
  return Array.isArray(points)&&points.length>=min&&points.length%2===0&&points.length<9000&&
    points.every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=6200);
}
export function readDistrict(data:unknown,site:Camp){
  const district=(data as {sites?:Record<string,District>}|null)?.sites?.[site.key];
  if(!district||district.origin?.[0]!==site.latitude||district.origin?.[1]!==site.longitude)
    throw Error('Wrong district origin');
  const {roads,buildings,land}=district;
  if(!Array.isArray(roads)||!roads.length||roads.length>3000||
     !Array.isArray(buildings)||!buildings.length||buildings.length>5000||
     !Array.isArray(land)||land.length>1000||
     !roads.every(([size,name,points])=>Number.isFinite(size)&&size>0&&size<=16&&typeof name==='string'&&name.length<100&&path(points,4))||
     !buildings.every(([height,points,holes])=>Number.isFinite(height)&&height>=-100&&height<450&&path(points,6)&&
       Array.isArray(holes)&&holes.every(hole=>path(hole,6)))||
     !land.every(([type,points])=>(type===0||type===1)&&path(points,6)))throw Error('Invalid district geometry');
  return district;
}
