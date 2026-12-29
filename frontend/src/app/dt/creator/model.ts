import type { Draft, GetCreatorResponse, ValidateExerciseDraftResponse } from '../../core/openapi';
import { practiceIssue, type Practice } from '../encounters/custom';

export type Team = GetCreatorResponse['scopes'][number];
export type Section = keyof Draft;
export const combatSection={key:'combat',label:'3D combat'} as const;
export type Regeneration = Field | typeof combatSection;
export type Checked = ValidateExerciseDraftResponse & {draft:Draft; team:Team; saveKey:string};
export interface Field {
  key:Exclude<Section,'combat'>;
  label:string;
  kind:'text'|'long'|'number'|'choice'|'list';
  limit?:number;
  min?:number;
  max?:number;
  item?:string;
  choices?:ReadonlyArray<readonly [string,string]>;
  hint?:string;
}
export const groups:{title:string;fields:Field[]}[]=[
  {title:'Exercise brief',fields:[
    {key:'title',label:'Exercise title',kind:'text',limit:120},
    {key:'objective',label:'Objective',kind:'long',limit:150},
    {key:'description',label:'Scenario description',kind:'long',limit:1200},
    {key:'domain',label:'Environment',kind:'choice',choices:[
      ['land','Land'],['air','Air'],['maritime','Maritime'],['logistics','Logistics'],
      ['equipment','Equipment readiness'],['multi','Multi-domain coordination'],
    ]},
    {key:'weather',label:'Weather',kind:'text',limit:100},
    {key:'places',label:'Places',kind:'list',min:1,max:8,item:'Place',limit:60,
      hint:'Use distinct fictional names. The exercise uses a synthetic map.'},
  ]},
  {title:'Resources',fields:[
    {key:'teams',label:'Teams',kind:'number',min:1,max:15},
    {key:'vehicles',label:'Vehicles',kind:'number',min:0,max:40},
    {key:'supplies',label:'Supplies',kind:'choice',choices:[
      ['limited','Limited'],['normal','Normal'],['ample','Ample'],
    ]},
    {key:'staff_limit',label:'Staff limit',kind:'number',min:2,max:20},
  ]},
  {title:'Schedule',fields:[
    {key:'activities',label:'Activities',kind:'list',min:3,max:3,item:'Activity',limit:72,
      hint:'Give each of the three activities a short, distinct name.'},
    {key:'deadline_minutes',label:'Deadline (min)',kind:'number',min:20,max:180},
    {key:'delay_minutes',label:'Delay (min)',kind:'number',min:1,max:60},
  ]},
  {title:'Events and guidance',fields:[
    {key:'events',label:'Events',kind:'list',min:2,max:5,item:'Event',limit:140,
      hint:'Include two to five changes that participants should respond to.'},
    {key:'instructions',label:'Participant instructions',kind:'long',limit:1600},
  ]},
];
export const fields=groups.flatMap(group=>group.fields);

const clean=(s:string)=>s.normalize('NFC').trim().replace(/\s+/g,' ');

/** Describe and generate use the same intent check as the server's authoring boundary. */
export function suggestsCombat(prompt:string){
  const text=clean(prompt);
  return /\b(?:combat|battles?|war[ -]?games?|skirmish(?:es)?|dog[ -]?fights?)\b/i.test(text)
    && !/\b(?:non[- ]?|(?:no|not|without|exclude|excluding|omit|avoid|skip|don['’]t)\s+(?:[\w-]+\s+){0,4})(?:combat|battles?|war[ -]?games?|skirmish(?:es)?|dog[ -]?fights?)\b/i.test(text);
}

export function trainingIssue(value:string,context=true):string {
  const excluded=/\b(civilian\w*|non[- ]?(military|defen[cs]e)|commercial|municipal|public[- ](?:health|transit|transport|hospitals?|schools?)|supermarkets?|shopping (?:centres?|centers?|malls?)|residential (?:areas?|blocks?|districts?)|hotels?|theme parks?|airlines?|cruise ships?|bus stations?|school bus(?:es)?|private (?:clinics?|hospitals?)|city (?:clinics?|hospitals?)|refugees?|concerts?|touris\w*|commuters?|villag\w*|community|retail|passenger\w*|festival\w*|real[- ]world operations?|live fire|target selection|strike plans?|weapon targeting)\b/i;
  const service=/\b(defen[cs]e|military|armed forces|army|navy|naval|air force|airbase|garrison|battalion|squadron|regiment|barracks|quartermaster|joint services?|service personnel)\b/i;
  const text=clean(value);
  if(excluded.test(text))return 'Use only fictional military readiness and support tasks.';
  return context && !service.test(text)?'Name a defence service or training unit, such as the Army, Navy or Air Force.':'';
}

/** Keep the preview and confirmation consistent with the server's normalized plain text. */
export function normalizeDraft(draft:Draft):Draft {
  const result={...draft};
  if(draft.combat){
    const game=draft.combat;
    const [a,b,c,d]=game.chapters;
    result.combat={...game,name:clean(game.name),chapters:[clean(a),clean(b),clean(c),clean(d)]};
  }
  for(const {key} of fields){
    const value=draft[key];
    if(typeof value==='string')Object.assign(result,{[key]:clean(value)});
    else if(Array.isArray(value))Object.assign(result,{[key]:value.map(clean)});
  }
  return result;
}

export function combatIssue(game:Practice){
  const problem=practiceIssue(game);
  if(problem)return problem;
  for(const label of [game.name,...game.chapters]){
    const scope=trainingIssue(label,false);
    if(scope)return scope;
  }
  return '';
}

export function issue(draft:Draft,field:Field):string {
  const {key,kind,limit,min,max,choices}=field;
  const value=draft?.[key];
  if(kind==='number')return typeof value==='number' && Number.isInteger(value) && value>=min! && value<=max!
    ? '' : 'Enter a whole number from '+min+' to '+max+'.';
  if(kind==='choice')return choices!.some(([code])=>value===code) ? '' : 'Select an option.';
  if(kind==='list' && (!Array.isArray(value) || value.length<min! || value.length>max!))
    return min===max ? 'Provide '+min+' entries.' : 'Provide '+min+' to '+max+' entries.';
  const parts:unknown[]=kind==='list' ? value as string[] : [value];
  const labels=new Set<string>();
  for(const text of parts){
    if(typeof text!=='string' || !clean(text))return 'Complete this field.';
    const normalized=clean(text);
    const scope=trainingIssue(normalized,key==='description');
    if(scope)return scope;
    if([...normalized].length>limit!)return 'Use up to '+limit+' characters.';
    const label=normalized.toLowerCase();
    if(labels.has(label))return 'Use a different value for each entry.';
    labels.add(label);
  }
  return '';
}

export function validDraft(draft:Draft):boolean {
  return fields.every(field=>!issue(draft,field)) && (draft.combat==null || !combatIssue(draft.combat));
}

export function replaceSection(current:Draft,generated:Draft,section:Section):Draft {
  return {...current,[section]:generated[section]};
}

export function displayValue(draft:Draft,field:Field):string {
  const value=draft[field.key];
  return field.choices?.find(([code])=>value===code)?.[1] ??
    (Array.isArray(value) ? value.join(' · ') : String(value));
}

const roles:Record<string,string>={
  DT_PLANNER:'Planner',DT_DECISION_OWNER:'Decision owner',DT_REVIEWER:'Reviewer',
  DT_VIEWER:'Viewer',INGEST_SERVICE:'Exercise feed service',
};
export function roleName(role:string){return Object.hasOwn(roles,role) ? roles[role] : role;}
