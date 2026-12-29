import { town, type Battle } from './battles';
import type { Facility, Installation } from './installations';

// Match the five streets reserved by markFor. A shot or a camera sightline
// can cross every median, so the whole central rectangle must stay open.
export const streetCentres=[-32,-16,0,16,32] as const;
export const streetHalfWidth=5.5;
export const riverHalfWidth=10;
export const streetEnd=82;
export const buildingHalfWidth=3.38; // includes the roof overhang

export function settlementLots(b:Battle){
  const lots:(Installation&{depth:number})[]=[];
  const add=(x:number,z:number,facility:Facility,end=false)=>{
    const facing=end?-Math.sign(x)*Math.PI/2:z<0?0:Math.PI;
    lots.push({x,z,depth:3.3,facility,facing});
  };
  for(const side of [-1,1]){
    if(town(b)){
      // Base entrances face the service lanes. Keep the full rotor sweep
      // clear, including the outer bank of the river in Iron bridge.
      for(const bank of [-1,1]){
        add(side*89,bank*7,'checkpoint',true);
        add(side*89,bank*17,'workshop',true);
        add(side*89,bank*27,'stores',true);
        add(side*89,bank*37,'tower',true);
        add(bank*17,side*72,'tower');
        add(bank*26,side*73,'workshop');
        add(bank*35,side*74,'stores');
        add(bank*62,side*74,'checkpoint');
      }
    }else if(b.id==='outpost'||b.id==='runway'){
      const facilities:Facility[]=['tower','checkpoint','stores','workshop',b.id==='outpost'?'stores':'workshop'];
      facilities.forEach((facility,i)=>add(side*(13+i*10),side*(60+i%2*2),facility));
    }else if(b.domain==='Land'){
      // Stage the outer perimeter beyond the longest convoy and independent
      // saved activity lanes, even when all actors are waiting at the start.
      add(side*76,side*11,'checkpoint',true);
      add(side*76,side*21,b.id==='ridge'||b.id==='snow'?'stores':'workshop',true);
      add(side*76,side*31,'tower',true);
      if(b.id==='snow'){
        add(side*12,side*59,'tower');
        add(side*23,side*60,'workshop');
        add(side*32,side*60,'stores');
      }
    }
  }
  return lots;
}
