import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  BaselineHeader, BaselinePreview, Comparison, Decision, DecisionReview, Execution,
  ExerciseStatus, FeedStatus, Option, Run,
} from '../src/app/core/openapi';
import { openAssignedExercises } from './landing';
import { button, dialog, field, link } from './planning-driver';
import { captureScreen } from './screen-capture';

// Only the disposable collection environment supplies these three scoped users.
test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_E2E_COLLECTION']!=='1',
  'Requires the disposable collection database, its feed and its real local worker.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:15_000});

async function inspectPanel(page:Page,name:string,target:Locator){
  const size=page.viewportSize()!;
  try{
    await page.setViewportSize({width:390,height:844});
    await expect.poll(()=>target.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize(size);
    if(!process.env['AIMI_LAYOUT_CAPTURE'])return;
    // Include the complete form without placing a sticky header over the top
    // field when Playwright captures an element taller than the viewport.
    const height=await target.evaluate(el=>Math.ceil(el.getBoundingClientRect().height));
    await page.setViewportSize({...size,height:Math.max(size.height,height+240)});
    await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await captureScreen(page,name,target);
  }finally{await page.setViewportSize(size);}
}

type Items<T> = {items:T[]};
type Scenario = {
  slug:'YARD'|'LANTERN'|'AIR'|'PORT';
  start:string;
  horizon:number;
  stop:number|null;
  alternatives:[string,string];
  projected:[number,number];
  // Exercise minutes from the approved baseline, actual staff-minutes and the original report summary.
  observations:[string,number,number,string][];
  met:boolean;
};

const exercises:Scenario[]=[
  {
    slug:'YARD',start:'2026-01-01T09:00:00.000Z',horizon:60,stop:45,
    alternatives:['Single depot section','Parallel depot sections'],projected:[22,62],
    observations:[
      ['INSPECT',13,26,'Depot hall inspection completed by the training pair.'],
      ['SERVICE',17,34,'Service log countersigned at the depot bay.'],
      ['HANDOVER',24,7,'Exercise register handed over to the duty office.'],
    ],met:true,
  },
  {
    slug:'LANTERN',start:'2026-01-01T09:00:00.000Z',horizon:60,stop:null,
    alternatives:['Changed A','Story A'],projected:[39,46],
    observations:[
      ['INTRO',30,30,'Joint muster briefing finished.'],
      ['LUMA',38,8,'Luma checked in at the exercise hall.'],
      ['VALE',41,11,'Vale checked in after the muster deadline.'],
    ],met:false,
  },
  {
    slug:'AIR',start:'2026-12-25T14:08:00.000Z',horizon:22,stop:37,
    alternatives:['Reporting check','Rapid duty check'],projected:[1,1],
    observations:[['CHECK',2,2,'Airbase duty officer confirmed the revised register at the deadline.']],met:true,
  },
  {
    slug:'PORT',start:'2026-12-25T11:00:00.000Z',horizon:45,stop:22,
    alternatives:['Service crew of 3','Service crew of 4'],projected:[20,80],
    observations:[['SERVICE',22,88,'Service crew of four · SERVICE completed']],met:true,
  },
];

for (const scenario of exercises) {
  const {slug,start,horizon,stop,alternatives,observations,projected,met}=scenario;
  const code='EX-'+slug+'-01';
  const sourceCode=slug==='PORT'?'STF-1':'EX-CONTROL';
  const instant=(minutes:number)=>new Date(Date.parse(start)+minutes*60_000).toISOString();
  const actualFinish=instant(Math.max(...observations.map(row=>row[1])));
  const effort=observations.reduce((total,row)=>total+row[2],0);

  test(code+' · approve, observe, retain evidence and independently review',async({page,browser,baseURL})=>{
    test.setTimeout(210_000);
    const errors:string[]=[];
    const signIn=async(actor:Page,user:string)=>{
      actor.on('pageerror',error=>errors.push(error.message));
      actor.on('request',req=>{
        const url=new URL(req.url());
        if(url.protocol.startsWith('http')&&url.hostname!=='127.0.0.1')errors.push(url.hostname);
      });
      actor.on('response',res=>{
        if(res.status()>=400)errors.push(res.status()+' '+new URL(res.url()).pathname);
      });
      await actor.goto(new URL('/login',baseURL).href);
      await actor.getByLabel('Username').fill(user);
      await actor.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
      await button(actor,'Sign in').click();
      await openAssignedExercises(actor);
      const rows=actor.locator('.exercise-row');
      await expect(rows).toHaveCount(exercises.length);
      const row=actor.locator('[data-exercise="'+code+'"].exercise-row');
      await expect(row).toBeVisible();
      return row;
    };

    const assigned=await signIn(page,'review-planner');
    await link(assigned,'Open picture').click();
    await expect(page).toHaveURL(/\/picture\?generation=/);
    const current=new URL(page.url());
    const root=current.pathname.replace(/\/picture$/,'');
    const generation=current.searchParams.get('generation')!;
    expect(generation).toBeTruthy();
    const route=(path:string)=>new URL(root+path+'?generation='+generation,current).href;
    const session=await (await page.request.get('/api/v1/auth/me')).json();
    const api=async<T>(path:string,data?:object,version?:number):Promise<T>=>{
      const result=await page.request.fetch('/api/v1'+root+path,{
        method:data?(path==='/feed/speed'?'PUT':'POST'):'GET',data,timeout:15_000,
        headers:{'X-Generation':generation,...(data?{'X-CSRF-Token':session.csrf_token,
          'Idempotency-Key':randomUUID()}:{}),...(version===undefined?{}:{'If-Match':'"'+version+'"'})},
      });
      expect(result.ok(),path+' returned '+result.status()).toBe(true);
      return result.json();
    };
    const feed=()=>api<FeedStatus>('/feed');
    const control=async(action:string,body:object={})=>
      api('/feed/'+action,body,(await feed()).version);
    const waitPaused=async()=>{
      await expect.poll(async()=>(await feed()).state,{timeout:60_000}).toBe('paused');
      return (await feed()).clock_xt;
    };
    expect(await api<ExerciseStatus>('/status')).toMatchObject({code,package_version:'1.1.0',generation,clock_state:'paused'});
    await control('speed',{speed:4});
    if(slug==='AIR'){
      // Advance over every scheduled stop. Only the last receipt makes the post current again.
      for(const minutes of [-3,-2,-1,0]){
        await control('start');
        expect(await waitPaused()).toBe(instant(minutes));
      }
    }
    const preview=await api<BaselinePreview>('/baselines/preview');
    const baseline=await api<BaselineHeader>('/baselines',{
      name:code+' review checkpoint',assumption_ids:[],committed_seq:preview.committed_seq,
    });
    expect(baseline.baseline_xt).toBe(start);
    const options=await api<Items<Option>>('/options');
    const objectives=await api<Items<{id:string}>>('/objectives');
    expect(objectives.items).toHaveLength(1);
    const runs:Run[]=[];
    for(const name of alternatives){
      const plan=options.items.find(item=>item.name===name);
      expect(plan,code+' '+name).toBeDefined();
      const queued=await api<{id:string}>('/runs',{
        baseline_id:baseline.id,objective_id:objectives.items[0]!.id,option_version_id:plan!.head.id,
        horizon_xt:instant(horizon),
      });
      const path='/runs/'+queued.id;
      await expect.poll(async()=>(await api<Run>(path)).status,{timeout:45_000}).toBe('succeeded');
      const run=await api<Run>(path);
      expect(run).toMatchObject({baseline_id:baseline.id,option_version_id:plan!.head.id});
      runs.push(run);
    }
    const chosen=runs[1]!;
    if(slug==='PORT')expect(runs[0]).toMatchObject({objective_met:false,completion_xt:instant(28),staff_min:84});
    expect(chosen).toMatchObject({objective_met:true,completion_xt:instant(projected[0]),staff_min:projected[1]});
    const pair=await api<Comparison>('/comparisons',{
      name:code+' readiness handover',reference_run_id:runs[0]!.id,run_ids:runs.map(r=>r.id),
    });
    const decisions=async()=>(await api<Items<Decision>>('/decisions')).items;
    expect(await decisions()).toHaveLength(0);

    const owner=await browser.newPage();
    try{
      await signIn(owner,'review-owner');
      await owner.goto(route('/comparisons/'+pair.id));
      const form=owner.locator('app-decision-form');
      await field(form,'primary_run_id').selectOption(chosen.id);
      await field(form,'rationale').fill('Approve '+alternatives[1]+' within the exercise effort and time limits.');
      await field(form,'reconsider_condition').fill('Review again if the assigned staff change.');
      await button(owner,'Review decision').click();
      await expect(dialog(owner)).toContainText(chosen.id);
      await button(dialog(owner),'Record decision').click();
      await expect(owner.locator('app-decision-detail')).toContainText('Approve '+alternatives[1]);
    } finally { await owner.close(); }
    const choices=await decisions();
    expect(choices).toHaveLength(1);
    const decision=choices[0]!;
    expect(decision).toMatchObject({current:true,primary_run_id:chosen.id,comparison_id:pair.id,decided_by:'review-owner'});
    const decisionPath='/decisions/'+decision.id;
    const executions=async()=>(await api<Items<Execution>>(decisionPath+'/executions')).items;
    expect(await executions()).toHaveLength(0);
    await control('start');
    if(slug==='LANTERN'){
      // Lantern has no automatic stop. The 45-second illustrative scene supplies no receipts.
      await expect.poll(async()=>Date.parse((await feed()).clock_xt),{timeout:60_000,intervals:[500]})
        .toBeGreaterThanOrEqual(Date.parse(instant(42)));
      await control('pause');
    }
    const stopped=await waitPaused();
    if(stop!==null)expect(stopped).toBe(instant(stop));
    expect(Date.parse(stopped)).toBeGreaterThanOrEqual(Date.parse(actualFinish));
    const attempts=await executions();
    expect(attempts).toHaveLength(1);
    const attempt=attempts[0]!;
    expect(attempt).toMatchObject({
      decision_id:decision.id,run_id:chosen.id,option_version_id:chosen.option_version_id,started_xt:start,
      state:slug==='PORT'?'completed':'active',finished_xt:slug==='PORT'?actualFinish:null,
    });
    const reviewUrl=route('/review')+'&decision='+decision.id+'&execution='+attempt.id;
    const review=()=>api<DecisionReview>(decisionPath+'/review?execution_id='+attempt.id);
    if(slug!=='PORT'){
      expect(await review()).toMatchObject({actual_finish_xt:null,actual_staff_min:null,objective_met:null,sources:[]});
    }

    const reader=await browser.newPage();
    try{
      await signIn(reader,'review-reader');
      await reader.goto(reviewUrl);
      const begin='Record training observations';
      await expect(reader.locator('app-review-page .compare-times')).toContainText(
        slug==='PORT'?'11:22':'No outcome observed');
      await expect(button(reader,begin)).toHaveCount(0);
      await page.goto(reviewUrl);
      const view=page.locator('app-review-page');
      const editor=view.locator('app-training-observations');
      if(slug==='PORT'){
        // Blue Quay closes the attempt on the approved service receipt. Neither role can replace it.
        await expect(view.locator('.compare-times .good')).toHaveText('11:22');
        await expect(editor).toHaveCount(0);
        await expect(button(view,begin)).toHaveCount(0);
        await expect(reader.locator('app-training-observations')).toHaveCount(0);
      }else{
        await expect(view.locator('.compare-times')).toContainText('No outcome observed');
        await button(view,begin).click();
        const verify=button(editor,'Review observations');
        await expect(verify).toBeDisabled();
        await expect(editor.locator('[data-activity]')).toHaveCount(observations.length);
        const first=editor.locator('fieldset').first();
        await first.locator('input[type=datetime-local]').fill(instant(-1).slice(0,16));
        await first.locator('input[type=number]').fill('0');
        await expect(first.locator('input[aria-invalid=true]')).toHaveCount(2);
        await expect(verify).toBeDisabled();
        for(const [activity,minutes,staff,note] of observations){
          const entry=editor.locator('[data-activity="'+activity+'"]');
          await entry.locator('input[type=datetime-local]').fill(instant(minutes).slice(0,16));
          await entry.locator('input[type=number]').fill(String(staff));
          await entry.locator('textarea').fill(note);
        }
        await expect(verify).toBeEnabled();
        await inspectPanel(page,'observations-'+slug,editor);
        await verify.click();
        const save=button(editor,'Save observations');
        await expect(save).toBeDisabled();
        for(const row of observations)await expect(editor).toContainText(row[3]);
        await editor.getByRole('checkbox',{name:'I confirm these are observed training results'}).check();
        const receipt=page.waitForResponse(r=>r.request().method()==='POST'&&
          new URL(r.url()).pathname==='/api/v1'+root+'/executions/'+attempt.id+'/observations',{timeout:20_000});
        await save.click();
        const saved=await receipt;
        expect(saved.ok()).toBe(true);
        expect(saved.request().postDataJSON()).toMatchObject({
          decision_id:decision.id,run_id:chosen.id,
          observations:expect.arrayContaining(observations.map(([activity_code,minute,staff_min,summary])=>
            ({activity_code,completed_xt:instant(minute),staff_min,summary}))),
        });
        expect(await saved.json()).toMatchObject({execution_id:attempt.id,imported_count:observations.length});
        await expect(view.getByRole('status').filter({hasText:'Training observations saved.'})).toBeVisible();
      }
      const result=met?'Objective met':'Objective missed';
      await expect(view).toContainText(result);
      await page.reload();
      await expect(view.locator('.compare-times .good')).toHaveText(actualFinish.slice(11,16));
      await expect(view.locator('.compare-times .measure').last()).toContainText(effort+' staff-minutes');
      await expect(button(view,begin)).toHaveCount(0);
      await expect(view.getByLabel('Execution attempt')).toHaveValue(attempt.id);
      await inspectPanel(page,'review-'+slug,view.locator('section').filter({hasText:'Outcome against the approved projection'}).first());

      const recorded=await review();
      expect(recorded).toMatchObject({
        decision:{id:decision.id,primary_run_id:chosen.id},execution:{id:attempt.id,state:'completed'},
        projected_finish_xt:chosen.completion_xt,projected_staff_min:chosen.staff_min,
        actual_finish_xt:actualFinish,actual_staff_min:effort,objective_met:met,
        delta_min:(Date.parse(actualFinish)-Date.parse(chosen.completion_xt!))/60_000,delta_staff_min:effort-projected[1],
      });
      expect(recorded.activities).toHaveLength(observations.length);
      expect(recorded.sources).toHaveLength(observations.length);
      await reader.reload();
      const evidence=reader.locator('app-review-page');
      await expect(evidence).toContainText(result);
      await expect(button(evidence,begin)).toHaveCount(0);
      for(const [activity,minutes,staff,note] of observations){
        const row=recorded.activities.find(a=>a.activity_code===activity);
        expect(row).toMatchObject({actual_staff_min:staff,actual_finish_xt:instant(minutes),observation:'Recorded'});
        expect(row!.source_report_id).toBeTruthy();
        const source=recorded.sources.find(s=>s['source_report_id']===row!.source_report_id);
        expect(source).toMatchObject({
          activity_code:activity,source:sourceCode,summary:note,basis:'recorded',
          observed_xt:instant(minutes),received_xt:stopped,
        });
        const line=evidence.locator('table.comparison tr').filter({has:reader.getByRole('rowheader',{name:activity,exact:true})});
        await expect(line.locator('[data-label="Recorded"]')).toContainText(instant(minutes).slice(11,16));
        await line.getByRole('button',{name:/^Report/}).click();
        await expect(dialog(reader)).toContainText(sourceCode);
        await expect(dialog(reader)).toContainText(note);
        if(slug==='PORT')await expect(dialog(reader)).toContainText('BERTH-01');
        await button(dialog(reader),'Close').click();
      }
      if(slug==='PORT'){
        expect(recorded).toMatchObject({deadline_xt:instant(25),remaining_min:3,unlinked_count:0});
        await expect(evidence.locator('.compare-times .measure').first()).toContainText('11:20');
        await expect(evidence.locator('.compare-times .measure').first()).toContainText('80 staff-minutes');
        const lesson='Allow two extra minutes for the next four-person berth service.';
        await button(evidence,'Add review note').click();
        await field(dialog(reader),'body').fill(lesson);
        await button(dialog(reader),'Save note').click();
        await expect(evidence.locator('article.note')).toContainText(lesson);
        const reviewed=await review();
        expect(reviewed.notes).toMatchObject([{kind:'lesson',body:lesson,decision_id:decision.id,created_by:'review-reader'}]);
        expect(reviewed.sources).toEqual(recorded.sources);
        expect(reviewed.execution).toEqual(attempt);
      }
      expect((await api<Run>('/runs/'+chosen.id)).result_sha256).toBe(chosen.result_sha256);
      expect(await executions()).toHaveLength(1);
      expect(await decisions()).toEqual(choices);
    } finally { await reader.close(); }
    expect(errors).toEqual([]);
  });
}
