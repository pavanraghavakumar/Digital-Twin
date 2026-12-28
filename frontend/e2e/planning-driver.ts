import { randomUUID } from 'node:crypto';
import { openAssignedExercises, exerciseLink } from './landing';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Run } from '../src/app/core/openapi';

export const button=(page:Page|Locator,name:string)=>page.getByRole('button',{name,exact:true});
export const link=(page:Page|Locator,name:string)=>page.getByRole('link',{name,exact:true});
export const field=(page:Page|Locator,name:string)=>page.locator('[formcontrolname="'+name+'"]');
export const dialog=(page:Page)=>page.getByRole('dialog');
const clock=(page:Page)=>page.locator('.status-strip .clock');
export const assumption='TF-02 restriction applies only to the parking area.';

export async function press(control:Locator){
  await expect(control).toBeEnabled();
  await control.press('Enter');
}

export async function openVersions(page:Page){
  await press(page.getByRole('button',{name:/^Option versions/}));
  const picker=page.getByRole('dialog',{name:'Choose option versions'});
  await expect(picker.getByRole('searchbox',{name:'Find a version'})).toBeFocused();
  return picker;
}

export async function login(page:Page,username:string){
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await press(button(page,'Sign in'));
  await expect(page.getByRole('button',{name:/Profile menu for/})).toBeVisible();
  if(username==='manager')await expect(page.getByRole('heading',{name:'Users',exact:true})).toBeVisible();
  else {
    await openAssignedExercises(page);
    await press(link(page,'Open picture'));
    await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  }
}

export async function reset(page:Page){
  await page.setViewportSize({width:1440,height:900});
  if(!await page.locator('app-picture').count())await press(await exerciseLink(page,'Site picture'));
  await button(page,'Reset this exercise').click();
  await button(dialog(page),'Reset this exercise').click();
  await expect(page).toHaveURL(/\/dt\/exercises$/);
  await press(link(page,'Open picture'));
  await expect(clock(page)).toHaveText('09:00:00');
}

// Reach the real feed pause, then freeze and queue the same evidence through
// the planner's authenticated API. No test writes to SQLite or to the worker.
export async function prepare(page:Page){
  if(process.env['AIMI_BASE_URL'])throw new Error('Planning scenarios require the disposable test server.');
  await login(page,'planning-planner');
  await reset(page);
  const current=new URL(page.url());
  const root='/dt/exercises/'+current.pathname.split('/')[3];
  const generation=current.searchParams.get('generation')!;
  const url=(path:string)=>root+path+'?generation='+generation;
  const session=await (await page.request.get('/api/v1/auth/me')).json();
  const api='/api/v1'+root;
  const get=async(path:string)=>{
    const result=await page.request.get(api+path,{headers:{'X-Generation':generation}});
    expect(result.status(),path).toBe(200);
    return result.json();
  };
  const post=async(path:string,data:object,version?:number)=>{
    const result=await page.request.post(api+path,{data,headers:{
      'X-CSRF-Token':session.csrf_token,'X-Generation':generation,'Idempotency-Key':randomUUID(),
      ...(version===undefined?{}:{'If-Match':'"'+version+'"'}),
    }});
    expect(result.ok(),path+' returned '+result.status()).toBe(true);
    return result.json();
  };
  const feed=async(action:'speed'|'start')=>{
    const version=(await get('/feed')).version;
    const response=await page.request.fetch(api+'/feed/'+action,{
      method:action==='speed'?'PUT':'POST',data:action==='speed'?{speed:4}:{},
      headers:{'X-CSRF-Token':session.csrf_token,'X-Generation':generation,'Idempotency-Key':randomUUID(),
        'If-Match':'"'+version+'"'},
    });
    expect(response.status(),'feed '+action).toBe(200);
  };
  await feed('speed');
  await feed('start');
  await expect(clock(page)).toHaveText('09:24:00',{timeout:45_000});
  const conflict=(await get('/conflicts')).items[0];
  const choice=await post('/records/'+conflict.entity_id+'/assumptions',{
    field_code:'availability',value:'known_available',reason:assumption,conflict_id:conflict.id,
  });
  await feed('start');
  await expect(clock(page)).toHaveText('09:30:00',{timeout:35_000});
  const snapshot=async(name:string,assumption_ids:string[])=>post('/baselines',{
    name,assumption_ids,committed_seq:(await get('/baselines/preview')).committed_seq,
  });
  const restricted=await snapshot('Restricted 09:30',[]);
  const ready=await snapshot('Readiness 09:30',[choice.id]);
  const conditions={baseline_id:ready.id,objective_id:(await get('/objectives')).items[0].id,
    horizon_xt:new Date(Date.parse(ready.baseline_xt)+3_600_000).toISOString()};
  const reference=(await get('/options')).items[0];
  const generated=await post('/option-generations',conditions);
  const project=async(version:string,overrides:object={}):Promise<Run>=>{
    const queued=await post('/runs',{...conditions,option_version_id:version,...overrides});
    await expect.poll(async()=>(await get('/runs/'+queued.id)).status,{timeout:45_000}).toBe('succeeded');
    return get('/runs/'+queued.id);
  };
  const plans:Run[]=[];
  for(const option of [reference,...generated.options])plans.push(await project(option.head.id));
  expect(plans.map(r=>r.option_name).sort()).toEqual(['Current plan','Fast','Lean']);
  const fast=plans.find(r=>r.option_name==='Fast')!;
  const lean=plans.find(r=>r.option_name==='Lean')!;
  const compare=async(name:string,runs:Run[])=>post('/comparisons',{
    name,run_ids:runs.map(r=>r.id),reference_run_id:runs[0]!.id,
  });
  const comparison=await compare('Frozen choices',plans);
  return {api,get,post,feed,url,conditions,restricted,ready,project,plans,fast,lean,compare,
    comparison:url('/comparisons/'+comparison.id)};
}

export async function fits(page:Page){
  await page.evaluate(()=>document.fonts.ready.then(()=>true));
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
}
