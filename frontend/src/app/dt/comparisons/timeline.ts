/** The same exercise-time scale drives both the bars and their labels. */
export function axisEnd(...times:(string | null | undefined)[]) {
  const stamps=times.flatMap(time=>time?[Date.parse(time)]:[]).filter(Number.isFinite);
  return stamps.length?Math.max(...stamps):NaN;
}

export function axisOffset(start:number,end:number,time?:string|null) {
  if(!time || !(end>start))return 0;
  const t=Date.parse(time);
  return Number.isFinite(t)?Math.max(0,Math.min(100,(t-start)*100/(end-start))):0;
}

export function clockLabel(time:number,start:number) {
  if(!Number.isFinite(time)||!Number.isFinite(start))return 'Unknown';
  const day=Math.floor(time/86_400_000)-Math.floor(start/86_400_000);
  const clock=new Date(time).toISOString().slice(11,time%60_000===0?16:19);
  return clock+(day>0?' +'+day+'d':'');
}
