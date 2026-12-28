/** Pick the largest uniform scale that fits the work pads and their roof clearance. */
export function stationLayout(count:number,aspect:number){
  let columns=1,span=Infinity;
  for(let candidate=1;candidate<=count;candidate++){
    const size=Math.max(candidate*4.8/aspect,Math.ceil(count/candidate)*7.5);
    if(size<span){columns=candidate;span=size;}
  }
  const lines=Math.ceil(count/columns);
  return Array.from({length:count},(_,i)=>{
    const line=Math.floor(i/columns),length=Math.min(columns,count-line*columns);
    return {x:(i%columns-(length-1)/2)*4.8,z:(line-(lines-1)/2)*8.6};
  });
}
