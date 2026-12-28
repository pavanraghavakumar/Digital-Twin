import { town, type Battle } from './battles';

// Match the five streets reserved by markFor. A shot or a camera sightline
// can cross every median, so the whole central rectangle must stay open.
export const streetCentres=[-32,-16,0,16,32] as const;
export const streetHalfWidth=5.5;
export const riverHalfWidth=10;
export const streetEnd=82;
export const buildingHalfWidth=3.38; // includes the roof overhang

export function settlementLots(b:Battle){
  const lots:{x:number;z:number;depth:number}[]=[];
  for(const side of [-1,1]){
    if(town(b)){
      // End blocks sit beyond the cross streets and the follow cameras.
      for(const z of [-37,-27,-17,-7,7,17,27,37]){
        lots.push({x:side*89,z,depth:3.2},{x:side*99,z,depth:3.4});
      }
      // Leave room for the helicopter's full turn and swept rotor, even
      // when viewed from above. Keep the riverbanks clear in Iron bridge.
      for(const bank of [-1,1])for(let i=0;i<8;i++){
        lots.push({x:bank*(17+i*9),z:side*(72+i%3),depth:3.3});
      }
    }else if(b.id==='outpost'||b.id==='runway'){
      for(let i=0;i<5;i++)lots.push({x:side*(13+i*10),z:side*(60+i%2*2),depth:3.3});
    }
  }
  return lots;
}
