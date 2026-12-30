import type { Spot } from '../exercise-scene/kit';
import type { Camp } from './camps';

// Dimensions are local metres, with +z to the south, as in the district
// extract. Only the surrounding street network comes from OpenStreetMap.
export type Feature = 'hq'|'hall'|'barracks'|'terminal'|'ridge'|'depot'|'barrier'|
  'tents'|'booth'|'crates'|'cases'|'tanks'|'silo'|'garage'|'helipad'|'hangar'|
  'boat'|'crane'|'parade'|'canopy'|'tower'|'pines'|'palm'|'shade'|'lamp'|
  'tanker'|'shuttle'|'truck'|'van'|'rescue';
export type Placement = [kind:Feature,east:number,south:number,yaw?:number];
export type Lane = [metres:number, ...points:Spot[]];
export type Lot = [east:number,south:number,width:number,depth:number];
export interface Layout {
  description:string;
  tree:'pines'|'palm'|'shade';
  lawn:string;
  apron:string;
  lanes:Lane[];
  lots:Lot[];
  plots:Placement[];
}

function circle(x:number,z:number,r:number):Spot[]{
  return Array.from({length:33},(_,i)=>[x+r*Math.cos(i*Math.PI/16),z+r*Math.sin(i*Math.PI/16)]);
}

// The drives end at existing road centrelines. Branches terminate at the
// loading aprons or return to a loop. Yaw is in degrees relative to the grid.
const layouts:Record<string,Layout>={
  bengaluru:{
    description:'Parade ground',tree:'shade',lawn:'#759055',apron:'#c2b298',
    lanes:[[5,[-56.6,12.3],[-34,12],[-25,10],[-16,4],[-11,4]],[4.8,...circle(0,4,11)],
      [4,[11,4],[23,4],[25,1],[25,-12]]],
    lots:[[0,-16,26,14],[0,4,12,11],[-21,-9,11,16],[18,-9,9,15],[24,-13,7,8]],
    plots:[
      ['hq',0,-16],['barracks',-21,-11,90],['barracks',18,-10,-90],
      ['parade',0,4],['truck',-20,7,124],['van',24.7,-10,180],['shuttle',7.8,11.8,135],
      ['booth',-29,6],['canopy',-20,-2,90],['rescue',17.8,-3,-90],['tower',-16,16],['barrier',-6,19],['barrier',5,19],
      ['lamp',-9,-6],['lamp',9,-6],['lamp',-12,12],['lamp',12,12],
      ['shade',-7,4],['shade',6,2],['shade',-14,-17],['shade',12,-14],
      ['shade',-28,-4],['shade',-26,17],['shade',19,14],['shade',30,0],
    ],
  },
  chennai:{
    description:'Maintenance sheds',tree:'palm',lawn:'#91a05e',apron:'#bab6ad',
    lanes:[[6,[10.6,-49],[12,-32],[12,3],[10,8],[5,10],[-18,10],[-23,6],[-23,-14]],
      [4,[-23,-14],[-21,-19],[-17,-21],[12,-21]]],
    lots:[[-6,-5,26,21],[21,-9,10,21],[-7,16,25,5],[-6,4,25,6],[-5,-30,17.5,14]],
    plots:[
      ['hangar',-13,-9],['hangar',1,-9],['tower',21,-20],['truck',-15,1,180],['truck',-11,1,180],
      ['van',-1,1,180],['truck',3,1,180],['tanker',20,-12,180],['van',24,-12,180],['tanks',21,-3],
      ['depot',-5,-30],['booth',6,-26],['shuttle',12,-10],['rescue',-23,-4,180],
      ['palm',-19,-14],['palm',-18,5],['palm',6,5],['palm',-17,16],
      ['palm',-9,16],['palm',0,16],['palm',8,16],['palm',28,6],['palm',-7,-17],['tents',21,12],['barrier',-12,14],['barrier',-1,14],
      ['lamp',-19,-2],['lamp',7,-11],['lamp',15,9],
    ],
  },
  hyderabad:{
    description:'Tanker filling yard',tree:'shade',lawn:'#918858',apron:'#a29e90',
    lanes:[[6,[-80.9,39.4],[-43,16],[-36,12],[-30,7],[-12,0],[26,0],[39,3],[62,12],[91.2,16.5]],
      [5,[12,0],[12,-19],[8,-23],[-24,-23],[-28,-19],[-28,6]]],
    lots:[[-10,-12,33,16],[23,-11,13,18],[7,11,33,14],[-20,13,13,11]],
    plots:[
      ['silo',-19,-13],['silo',-10,-13],['tanks',1,-13,90],['depot',23,-12,90],
      ['garage',15,11,180],['canopy',0,14],['tanker',-6,8,90],['tanker',4,8,90],
      ['tanker',-20,3.1,68],['van',12,-9,180],['truck',26,0,90],['cases',-21,13],
      ['booth',-34,3],['tower',-31,17],['tents',-38,-8],['barrier',4,19],['lamp',6,-6],['lamp',-24,-6],['lamp',20,5],
      ['shade',30,9],['shade',-32,-9],['shade',-23,22],['shade',25,18],
    ],
  },
  kolkata:{
    description:'Airlift apron',tree:'shade',lawn:'#7c934d',apron:'#a4a59d',
    lanes:[[5,[82.9,-12.6],[48,-11],[34,-8],[28,-4],[28,10],[24,15],[-28,15]],
      [4.6,[-28,15],[-32,12],[-32,-25],[-33.9,-82.9]]],
    lots:[[-10,-3,32,31],[15,-12,17,14],[16,4,16,15],[-22,-17,13,11]],
    plots:[
      ['helipad',-9,0],['hangar',-8,-16],['tower',-23,-17],
      ['tents',16,-12],['tents',16,3,90],['truck',1,-11,180],['rescue',-22,2,180],
      ['van',-22,-6,180],['truck',11,15,90],['booth',34,0],['shuttle',28,3],['barrier',-14,20],['barrier',-3,20],
      ['lamp',23,10],['lamp',-27,10],['shade',34,9],['shade',25,-21],
      ['shade',5,-22],['shade',-36,1],['shade',-26,22],
    ],
  },
  mumbai:{
    description:'Rescue boat trailers',tree:'palm',lawn:'#879567',apron:'#acaaa1',
    lanes:[[6.6,[-78.5,-1],[-43,-1],[-8,-1],[3,5],[26,5],[32,1],[32,-17]],
      [5,[-9,-1],[-11,2],[-11,19],[-8,23],[21,23],[26,18],[26,5]]],
    lots:[[-21,-12,24,14],[11,-9,35,17],[9,14,25,11],[-23,10,16,14]],
    plots:[
      ['hall',-21,-13],['hangar',0,-11],['crane',11,-8],['boat',18,-8],['boat',24,-8],
      ['boat',3,14,90],['shuttle',-4,14,90],['rescue',14,14,180],['rescue',18,14,180],
      ['truck',-20,-1,90],['cases',-22,8],['van',-22,14,-90],['booth',-37,4],['tower',-34,-9],['barrier',-27,19],['barrier',-16,19],
      ['palm',-7,-18],['palm',-28,-6],['palm',-28,16],['palm',31,13],
      ['palm',-34,-10],['lamp',-15,5],['lamp',6,0],['lamp',22,10],
    ],
  },
  delhi:{
    description:'Convoy loading bays',tree:'shade',lawn:'#a49c68',apron:'#b6ab96',
    lanes:[[7,[-4.9,57.8],[-4,29],[-4,19],[0,15],[20,15],[26,9],[26,-18],[21,-23],[5,-23],[4.8,-59.5]],
      [6,[26,3],[-23,3],[-27,7],[-27,14],[-22,19],[-4,19]]],
    lots:[[-1,-11,40,18],[-16,11,16,8],[11,9,18,5],[-29,-10,12,23]],
    plots:[
      ['terminal',-1,-14],['truck',-14,3,90],['truck',-9,-5],['truck',-4,-5],['van',2,-5],
      ['truck',12,-5],['shuttle',26,-10,180],['rescue',-4,24],['tower',20,-13],['barrier',10,20],['booth',3,24,90],
      ['crates',-15,11],['crates',10,9],['depot',-29,-12,90],['shuttle',-29,-2,90],
      ['shade',-21,-18],['shade',33,-12],['shade',-12,25],['shade',14,23],
      ['lamp',-22,-4],['lamp',19,-4],['lamp',-25,0],['lamp',20,9],
    ],
  },
  shimla:{
    description:'Ridge barracks',tree:'pines',lawn:'#79805a',apron:'#b8ab94',
    lanes:[[4.8,[41,98.5],[0,110],[0,43],[-6,32],[-18,23],[-22,17],[-21,12],[-15,9],[9,7],[19,2],[21,-5],[18,-12],[9,-16],[-16,-16]],
      [3.4,[-15,9],[-22,4],[-25,-7],[-22,-13],[-16,-16]]],
    lots:[[-3,-4,21,13],[13,14,15,7],[-15,-4,7,12],[-5,15,12,6]],
    plots:[
      ['ridge',-3,-4],['barracks',-13,-25,180],['barracks',2,-25,180],['tower',-14,15],['barrier',-4,21],
      ['tents',15,15,180],['canopy',-6,15],['truck',3,7.6,85],['van',-16,-4,180],
      ['rescue',11,-15,-110],['shuttle',-22,1,22],['lamp',8,1],['lamp',-15,4],
      ['pines',-24,-19],['pines',-20,-7],['pines',-10,4],['pines',11,-6],['pines',16,-3],
      ['pines',27,1],['pines',18,-22],['pines',-28,10],['pines',5,14],
    ],
  },
};

export function layoutFor(site:Camp){
  const layout=layouts[site.key];
  if(!layout)throw Error('Unknown training camp');
  return layout;
}
