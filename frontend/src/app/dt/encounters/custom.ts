import { battles, names, type Battle, type Domain, type Kind, type Setting } from './battles';

/** The only editable game fields. Never accept model paths, coordinates, scores or event streams. */
export interface Practice {
  name:string;
  setting:Setting;
  light:Battle['light'];
  seconds:number;
  blue:Kind[];
  red:Kind[];
  key:Kind;
  bonus:number;
  chapters:string[];
}

export const teams:Record<Domain,readonly Kind[]>={
  Land:['tank','rover','patrol','transport','helicopter'],
  Sea:['frigate','cutter','carrier','helicopter'],
  Air:['fighter','interceptor','bomber','helicopter'],
};
const support:readonly Kind[]=['transport','bomber','carrier'];
export function invalidTeam(side:readonly Kind[],domain:Domain):string{
  if(!Array.isArray(side)||side.length<2||side.length>5)return 'Choose 2 to 5 units.';
  if([...side].some(kind=>!teams[domain]?.includes(kind)))return 'Use units from this environment.';
  if(side.filter(kind=>kind==='helicopter').length>1)return 'Use at most one helicopter.';
  if(side.filter(kind=>support.includes(kind)).length>1)return 'Use at most one support unit.';
  if(!side.some(kind=>kind!=='helicopter'&&!support.includes(kind)))
    return 'Include a '+names[teams[domain][0]!].toLowerCase()+' or another regular unit.';
  return '';
}

const label=(value:unknown,min:number,max:number)=>typeof value==='string'&&
  [...value.trim()].length>=min&&[...value].length<=max&&!/[<>\\\p{Cc}\p{Cf}]/u.test(value);
const within=(value:number,min:number,max:number)=>Number.isInteger(value)&&value>=min&&value<=max;

export function practiceIssue(spec:Practice):string{
  const env=battles.find(b=>b.id===spec?.setting);
  if(!env)return 'Select a training environment.';
  if(!label(spec.name,3,60))return 'Enter a battle name of 3 to 60 characters.';
  if(!['Day','Dusk','Night'].includes(spec.light))return 'Choose day, dusk or night.';
  if(!within(spec.seconds,60,96))return 'Enter a whole duration from 60 to 96 seconds.';
  if(!Array.isArray(spec.chapters)||spec.chapters.length!==4||[...spec.chapters].some(c=>!label(c,2,42)))
    return 'Name all four phases using 2 to 42 characters each.';
  const phases=spec.chapters.map(c=>c.trim().replace(/\s+/g,' ').toLowerCase());
  if(new Set(phases).size!==4)return 'Give each phase a different name.';
  for(const side of ['blue','red'] as const){
    const error=invalidTeam(spec[side],env.domain);
    if(error)return (side==='blue'?'Blue team · ':'Red team · ')+error;
  }
  if(!spec.blue.includes(spec.key))return 'Select a bonus unit from the Blue team.';
  if(!within(spec.bonus,1,6))return 'Choose 1 to 6 bonus points.';
  return '';
}

/** Fixed field order also defines the replay identity across the worker and the main thread. */
export function copyPractice(spec:Practice):Practice{
  const {name,setting,light,seconds,chapters,blue,red,key,bonus}=spec;
  return {name,setting,light,seconds,chapters:[...chapters],blue:[...blue],red:[...red],key,bonus};
}

/** Disperse authored games over the existing 32-bit PRNG. This is a game seed,
 * independent of package authentication, and never selected by the author. */
function variation(spec:Practice){
  let value=2166136261;
  for(const c of JSON.stringify(spec))value=Math.imul(value^c.codePointAt(0)!,16777619);
  return value>>>0||1;
}

export function practiceBattle(input:Practice):Battle{
  const error=practiceIssue(input);
  if(error)throw new RangeError(error);
  const spec=copyPractice(input);
  const {setting:id,...fields}=spec;
  const {domain}=battles.find(b=>b.id===id)!;
  const points=spec.bonus===1?'point':'points';
  const objective='Each active Blue '+names[spec.key].toLowerCase()+' adds '+spec.bonus+' '+points+' at the finish.';
  return {...fields,id,domain,objective,practiceSeed:variation(spec)};
}

export function scenario(battle:Battle):Practice|undefined{
  if(battle.practiceSeed===undefined)return undefined;
  return copyPractice({...battle,setting:battle.id});
}
