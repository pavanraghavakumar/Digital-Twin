import { expect, test, type Page } from '@playwright/test';
import type { Run } from '../src/app/core/openapi';

import { assumption, button, dialog, field, fits, link, login, prepare, press, reset } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'], 'Mutates only the disposable North Hall database.');
test.use({ trace:'off', screenshot:'off', video:'off', actionTimeout:15_000 });

const draft='Keep the equipment team free for subsequent work.';
const condition='TF-02 becomes unavailable';

async function replay(page:Page,run:Run){
  const launch=button(page,'Plan timeline · '+run.option_name);
  await press(launch);
  const box=dialog(page);
  await expect(box.locator('.phase')).toHaveCount(run.activities.length);
  await expect(box).toContainText('SYNTHETIC DATA · FICTIONAL SCENARIO');
  await box.getByLabel('Replay speed').selectOption('4');
  await press(button(box,'Next event'));
  await press(button(box,'Reset replay'));
  await expect(box.getByLabel('Replay speed')).toHaveValue('1');
  const slider=box.getByLabel('Replay time');
  for (const minute of [0,20,60]){
    if(minute===60)await slider.press('End');
    else await slider.evaluate((input:HTMLInputElement,minute:number)=>{
      input.value=String(minute);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    },minute);
    const at=Date.parse(run.baseline_xt)+minute*60_000;
    await expect(box.locator('.count')).toContainText(new Date(at).toISOString().slice(11,19));
    for(const activity of run.activities){
      const row=box.locator('.phase').filter({hasText:activity.activity_code});
      const complete=activity.status==='completed' && activity.end_xt && Date.parse(activity.end_xt)<=at;
      const ongoing=activity.start_xt && Date.parse(activity.start_xt)<=at;
      if(complete)await expect(row).toContainText('Complete');
      else if(ongoing)await expect(row).toContainText(minute===60?'Incomplete at horizon':'In progress');
      else await expect(row).toContainText(/Waiting|Delayed|Never started/);
      await expect(row).toContainText(activity.staff+' staff · '+activity.staff_min+' staff-minutes');
      if(minute===20 && run.option_name==='Lean' && run.completion_xt?.includes('09:55:00') && activity.activity_code==='REPORT')
        await expect(row).toContainText('5 min remaining');
    }
  }
  await expect(box).toContainText('Horizon reached');
  await slider.press('ArrowLeft');
  await expect(box.locator('.count')).toContainText('10:29:59');
  await slider.press('ArrowRight');
  await expect(box.locator('.count')).toContainText('10:30:00');
  await fits(page);
  await press(button(box,'Return to results'));
  await expect(launch).toBeFocused();
}

async function proposal(page:Page,run:Run,text:string){
  await field(page,'primary_run_id').selectOption(run.id);
  await field(page,'rationale').fill(text);
  await field(page,'assumptions').fill(assumption);
  await field(page,'reconsider_condition').fill(condition);
}

async function confirmDecision(page:Page,run:Run,revision=false){
  await press(button(page,'Review decision'));
  const box=dialog(page);
  await expect(button(box,'Cancel')).toBeFocused();
  await expect(box).toContainText(run.id);
  await expect(box).toContainText('Supporting runs · 2');
  const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/decisions'));
  await press(button(box,revision?'Record revised decision':'Record decision'));
  const response=await result;
  expect(response.status()).toBe(200);
  const saved=await response.json();
  expect(saved.primary_run_id).toBe(run.id);
  expect(saved.run_ids).toHaveLength(3);
  await expect(page).toHaveURL(new RegExp('/decisions/'+saved.id));
  await expect(page.locator('app-decision-detail')).toContainText(saved.rationale);
  return saved;
}

test('Owner keeps a draft across live results and replay, reconciles and reopens the original evidence',async({page,browser})=>{
  test.setTimeout(240_000);
  const data=await prepare(page);
  const {plans,fast,lean,comparison}=data;
  await page.goto(comparison);
  await expect(page.locator('app-comparison')).toContainText('Fast saves 5 minutes for 45 extra staff-minutes');
  await expect(page.locator('app-decision-form')).toHaveCount(0);
  const admin=await browser.newPage();
  try {
    await login(admin,'manager');
    await admin.goto(comparison);
    await expect(admin).toHaveURL(/\/denied$/);
    await expect(admin.locator('app-decision-form')).toHaveCount(0);
    // Exercise membership is concealed from unassigned platform administrators.
    expect((await admin.request.get(data.api+'/decisions')).status()).toBe(404);
  }finally{await admin.close();}

  const context=await browser.newContext({viewport:{width:360,height:800},reducedMotion:'reduce'});
  const owner=await context.newPage();
  try{
    await login(owner,'planning-owner');
    await owner.route('**/api/v1/dt/exercises/*/comparisons/*',route=>route.abort('failed'));
    await owner.goto(comparison);
    await expect(button(owner,'Retry comparison')).toBeVisible();
    await expect(owner.locator('app-decision-form')).toHaveCount(0);
    await owner.unroute('**/api/v1/dt/exercises/*/comparisons/*');
    await press(button(owner,'Retry comparison'));
    await proposal(owner,lean,draft);
    await expect(owner.getByRole('button',{name:/^Play 3D battle/})).toHaveCount(0);
    await fits(owner);
    const refresh=owner.waitForResponse(r=>new URL(r.url()).pathname===data.api+'/runs' && r.status()===200);
    await data.project(fast.option_version_id);
    await refresh;
    const rows=owner.locator('app-comparison .run-row');
    for(const [name,finish,margin,effort] of [
      ['Current plan','10:15','15 min late','75'],['Fast','09:50','10 min early','120'],['Lean','09:55','5 min early','75'],
    ] as const){
      const row=rows.filter({hasText:name});
      for(const value of [finish,margin,effort+' staff-minutes'])await expect(row).toContainText(value);
    }
    for(const run of plans){
      await replay(owner,run);
      await expect(field(owner,'rationale')).toHaveValue(draft);
      await expect(field(owner,'primary_run_id')).toHaveValue(lean.id);
      await expect(button(owner,'Review decision')).toBeEnabled();
    }
    const concurrent=await owner.context().newPage();
    await concurrent.goto(comparison);
    await proposal(concurrent,fast,'Preserve the original margin for inspection.');
    const original=await confirmDecision(concurrent,fast);
    expect(original.decided_xt).toContain('09:30:00');
    await concurrent.close();
    await expect(button(owner,'Review decision')).toBeDisabled();
    await expect(field(owner,'rationale')).toHaveValue(draft);
    await press(button(owner,'Use reviewed revision'));
    await expect(field(owner,'revision_reason')).toBeFocused();
    await field(owner,'revision_reason').fill('Protect limited staff availability.');
    const revised=await confirmDecision(owner,lean,true);
    expect(revised.supersedes_decision_id).toBe(original.id);
    await press(link(owner,'Previous decision'));
    const detail=owner.locator('app-decision-detail');
    for(const value of ['Superseded decision',assumption,condition,original.rationale,...plans.map(r=>r.id)])
      await expect(detail).toContainText(value);
    await expect(detail.locator('.linked-run')).toHaveCount(3);
    await press(detail.getByRole('link',{name:/Primary projection · Fast/}));
    await expect(owner.locator('app-run-result')).toContainText('09:50');
    await press(link(owner,'Readiness 09:30'));
    const tf=owner.locator('app-baselines .run-row').filter({hasText:'TF-02'});
    await press(tf.locator('summary').filter({hasText:'Working assumption'}));
    await expect(tf.getByText(new RegExp('Included.*parking area'))).toBeVisible();
    await press(button(tf,'Open source report'));
    await expect(dialog(owner)).toContainText('TF-02');
    await press(button(dialog(owner),'Close'));
    await expect(button(tf,'Open source report')).toBeFocused();
    await fits(owner);
  }finally{await context.close();}
  await reset(page);
});

test('Planner corrects invalid input, reconciles competing edits and inspects interrupted projections',async({page})=>{
  test.setTimeout(240_000);
  const data=await prepare(page);
  const {fast,plans,url,ready,restricted}=data;
  await page.setViewportSize({width:360,height:800});
  await page.goto(url('/baselines'));
  await press(button(page,'Capture baseline'));
  const box=dialog(page);
  await field(box,'name').fill('readiness 09:30');
  await press(button(box,'Review baseline'));
  await expect(box).toContainText('That name is already in use');
  await expect(field(box,'name')).toBeFocused();
  await press(button(box,'Cancel'));
  await expect(button(page,'Capture baseline')).toBeFocused();
  await fits(page);

  await page.goto(url('/options'));
  await field(page,'baseline_id').selectOption(ready.id);
  await field(page,'effort').fill('1');
  await press(button(page,'Generate options'));
  const shortfall=page.locator('app-infeasible-result');
  await expect(shortfall).toContainText('Required 75 · Available 60 · Shortfall 15');
  await expect(shortfall).toContainText('Verified minimum');
  await press(button(page,'Revise limits'));
  await expect(field(page,'effort')).toBeFocused();
  await field(page,'effort').fill('2.5');
  await press(link(page,'Inspect Fast'));
  const editor=page.locator('app-plan-editor');
  const inspect=editor.locator('fieldset').filter({has:page.locator('option[value="INSPECT"]:checked')});
  const predecessor=field(inspect,'predecessors');
  const reason=field(editor,'reason');
  await reason.fill(draft);
  await predecessor.fill('UNKNOWN');
  await press(button(editor,'Save new version'));
  await expect(predecessor).toBeFocused();
  await expect(inspect).toContainText('Missing predecessor UNKNOWN');
  await predecessor.fill('REPORT');
  await press(button(editor,'Save new version'));
  await expect(inspect).toContainText('Dependency cycle');
  await predecessor.fill('');
  await field(inspect,'mode').selectOption('2/20');
  const other=await page.context().newPage();
  await other.goto(page.url());
  await field(other,'reason').fill('Review the latest staffing allocation.');
  await press(button(other,'Save new version'));
  await expect(link(other,'Evaluate Fast v2')).toBeVisible();
  await other.close();
  await expect(button(editor,'Save new version')).toBeDisabled();
  await expect(reason).toHaveValue(draft);
  await expect(field(inspect,'mode')).toHaveValue('2/20');
  await press(button(editor,'Keep edits on latest version'));
  await expect(reason).toBeFocused();
  await press(button(editor,'Save new version'));
  await expect(link(page,'Evaluate Fast v3')).toBeVisible();
  await press(link(page,'Version 1'));
  // RouterLink updates the query before the history panel renders. The previous
  // version has a rehearsal link with the same name, so verify the selection first.
  await expect(page).toHaveURL(url=>url.searchParams.get('version')===fast.option_version_id);
  await expect(link(page,'Version 1')).toHaveAttribute('aria-current','page');
  await expect(page.getByRole('heading',{name:'Fast v1',exact:true})).toBeVisible();
  await expect(link(page,'Evaluate Fast v3')).toHaveCount(0);
  const optionTarget=new URL((await link(page,'Rehearse this version').getAttribute('href'))!,page.url());
  expect(optionTarget.searchParams.get('version')).toBe(fast.option_version_id);
  expect(optionTarget.searchParams.get('baseline')).toBe(ready.id);
  await expect(link(page,'Evaluate Fast v1')).toHaveCount(0);
  await expect(link(page,'View results for Fast v1')).toBeVisible();
  await press(link(page,'Change run settings'));
  const setup=page.locator('app-run-setup');
  await field(setup,'baseline_id').selectOption(ready.id);
  await field(setup,'horizon').fill('0');
  await expect(field(setup,'horizon')).toHaveAttribute('aria-invalid','true');
  await expect(setup).toContainText('The horizon must be after the baseline');
  await press(button(setup,'Run projection'));
  await expect(field(setup,'horizon')).toBeFocused();
  await expect(setup).toContainText('The horizon must be after the baseline');
  await field(setup,'horizon').fill('10');
  await expect(field(setup,'horizon')).not.toHaveAttribute('aria-invalid','true');
  await expect(setup).not.toContainText('The horizon must be after the baseline');
  const queued=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/runs'));
  await press(button(setup,'Run projection'));
  const submitted=await (await queued).json();
  expect(submitted.option_version_id).toBe(fast.option_version_id);
  const result=page.locator('app-run-result');
  await expect(result).toContainText('Succeeded',{timeout:45_000});
  await expect(result).toContainText('Incomplete');
  await expect(result).toContainText('Never started');
  await expect(result).toContainText('No finish');
  const runTarget=new URL((await link(result,'Rehearse this version').getAttribute('href'))!,page.url());
  expect(runTarget.searchParams.get('version')).toBe(fast.option_version_id);
  expect(runTarget.searchParams.get('run')).toBe(submitted.id);
  expect(runTarget.searchParams.get('baseline')).toBe(ready.id);
  await press(button(result,'Plan timeline · Fast'));
  await dialog(page).getByLabel('Replay time').press('End');
  await expect(box).toContainText('Incomplete at horizon');
  await expect(box).toContainText('Never started');
  await press(button(box,'Return to results'));
  await expect(button(result,'Plan timeline · Fast')).toBeFocused();
  const blocked=await data.project(plans[0]!.option_version_id,{baseline_id:restricted.id});
  const mismatch=await data.compare('Incompatible evidence',[fast,blocked]);
  await page.goto(url('/comparisons/'+mismatch.id));
  const unlike=page.locator('.run-row').filter({hasText:restricted.name});
  await expect(unlike).toContainText('Different conditions · Unranked');
  await expect(unlike).toContainText('No finish');
  await expect(unlike).not.toContainText(/min earlier|min later|Same finish|Rank \d/);
  for(const run of plans){
    await page.goto(url('/runs/'+run.id));
    await replay(page,run);
  }
  await fits(page);
  // A reference can be explicitly dismissed. Its immutable historical runs remain linked.
  await page.goto(url('/options/'+plans[0]!.option_id));
  await press(button(page,'Dismiss option'));
  await expect(box).toContainText('This removes the current reference');
  await expect(button(box,'Cancel')).toBeFocused();
  const dismissed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/dismiss'));
  await press(button(box,'Dismiss option'));
  expect((await dismissed).status()).toBe(200);
  await expect(page.locator('app-option-editor')).toContainText('Dismissed');
  await press(link(page,'All options'));
  await expect(page.locator('app-option-list')).toContainText('No current reference');
  await press(link(page,'Inspect Lean'));
  await press(button(page,'Set as reference'));
  await expect(button(box,'Cancel')).toBeFocused();
  const assigned=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/set-reference'));
  await press(button(box,'Set as reference'));
  expect((await assigned).status()).toBe(200);
  await expect(page.locator('app-option-editor')).toContainText('Reference · Candidate');
  await page.goto(url('/runs/'+plans[0]!.id));
  await expect(result).toContainText('10:15');
  await reset(page);
});

test('The real client suppresses stale numbers during worker and catalogue fault injection',async({page})=>{
  test.setTimeout(150_000);
  const {api,url,fast,lean,ready}=await prepare(page);
  await page.setViewportSize({width:360,height:800});
  // Scope fault injection to the browser response. Worker exhaustion and missing
  // engines are exercised separately by test_retry_exhaustion_and_missing_engine.
  const resource=api+'/runs/'+fast.id;
  let state:'queued'|'failed'|'missing'='queued';
  await page.route('**'+resource,async route=>{
    const response=await route.fetch();
    expect(response.ok()).toBe(true);
    const run=await response.json() as Run;
    await route.fulfill({response,json:{...run,status:state==='queued'?'queued':'failed',
      progress:state==='queued'?'Waiting for a worker':'Worker failed',error_code:state==='queued'?null:'COMPUTATION_FAILED',
      can_repeat:state==='failed',result_sha256:null,activities:[],completion_xt:null,staff_min:null,
      objective_met:null,elapsed_us:null,speed_ratio:null,finished_at:null,failure_reasons:[]}});
  });
  await page.goto(url('/runs/'+fast.id));
  const result=page.locator('app-run-result');
  await expect(result).toContainText('No final projection yet');
  await expect(result.locator('.measure')).toHaveCount(0);
  state='failed';
  await expect(result).toContainText('Retry with the same frozen inputs.');
  await expect(button(page,'Repeat frozen inputs')).toBeEnabled();
  await expect(result.getByRole('button',{name:/Play in 3D|Plan timeline|Play 3D battle/})).toHaveCount(0);
  state='missing';
  await press(button(page,'Refresh result'));
  await expect(result).toContainText('Ask the operator to restore the pinned package and engine.');
  await expect(button(page,'Repeat frozen inputs')).toHaveCount(0);
  await expect(result.locator('.measure')).toHaveCount(0);
  await page.unroute('**'+resource);
  await press(button(page,'Refresh result'));
  await expect(result).toContainText('09:50');
  await fits(page);
  // Drop artwork and one binding without changing any saved activity or result.
  await page.route('**'+resource+'/playback',async route=>{
    const response=await route.fetch();
    const run=await response.json() as Run;
    await route.fulfill({response,json:{...run,artwork_available:false,
      activities:run.activities.map((a,index)=>index===0?{...a,binding:null}:a)}});
  });
  await press(button(page,'Plan timeline · Fast'));
  await expect(dialog(page)).toContainText('No pinned artwork');
  await expect(dialog(page)).toContainText('Unmapped activity · list only');
  await dialog(page).getByLabel('Replay time').press('End');
  await expect(dialog(page).locator('.phase.done')).toHaveCount(3);
  await press(button(dialog(page),'Return to results'));
  await expect(button(page,'Plan timeline · Fast')).toBeFocused();

  await page.route('**'+api+'/runs',async route=>{
    const response=await route.fetch();
    const payload=await response.json();
    const items=payload.items.map((run:Run)=>{
      if(run.id!==fast.id && run.id!==lean.id)return run;
      return {...run,status:run.id===fast.id?'queued':'failed',completion_xt:null,objective_met:null,
        staff_min:null,result_sha256:null,activities:[],can_repeat:run.id===lean.id};
    });
    await route.fulfill({response,json:{...payload,items}});
  });
  await page.goto(url('/comparisons'));
  const trigger=page.getByRole('button',{name:/^Include runs/});
  await press(trigger);
  const choices=page.getByRole('dialog',{name:'Choose comparison runs'});
  await expect(choices.getByRole('searchbox',{name:'Find a run'})).toBeFocused();
  const queued=choices.getByRole('checkbox',{name:/Fast v1.*Queued/});
  const failed=choices.getByRole('checkbox',{name:/Lean v1.*Failed/});
  await expect(queued).toBeDisabled();
  await expect(failed).toBeEnabled();
  await failed.press('Space');
  await expect(failed).toBeChecked();
  await expect(field(page,'reference_run_id').locator('option')).toHaveCount(1);
  await choices.getByRole('checkbox',{name:/Current plan v1.*Succeeded/}).press('Space');
  await press(button(choices,'Done'));
  await expect(choices).toBeHidden();
  await expect(trigger).toContainText('2 runs selected');
  await expect(field(page,'reference_run_id').locator('option')).toHaveCount(2);
  await expect(field(page,'reference_run_id')).not.toContainText('Lean');
  await page.unroute('**'+api+'/runs');

  // This small seeded catalogue has only 12 combinations. Exercise the larger
  // catalogue response boundary without inserting a false generation into it.
  await page.goto(url('/options'));
  await field(page,'baseline_id').selectOption(ready.id);
  await field(page,'horizon').fill('59');
  await page.route('**'+api+'/option-generations',route=>route.fulfill({json:{
    data_origin:'synthetic',generation:fast.generation,result:'inconclusive',tested_count:2000,
    options:[],search_exhaustive:false,shortfall:null,
  }}),{times:1});
  await press(button(page,'Generate options'));
  const generator=page.locator('app-option-generator');
  await expect(generator).toContainText('Inconclusive');
  await expect(generator).toContainText('Tested 2000 combinations · Bounded search');
  await expect(generator).not.toContainText('Infeasible');
  await press(button(page,'Revise limits'));
  await expect(field(page,'effort')).toBeFocused();
  await reset(page);
});

test('Review keeps two attempts separate through a live update and restores keyboard drafts by decision',async({page,browser})=>{
  test.setTimeout(240_000);
  const {fast,comparison,get,post,url,feed}=await prepare(page);
  const owner=await browser.newPage();
  const decision=await (async()=>{
    try{
      await login(owner,'planning-owner');
      await owner.goto(comparison);
      await proposal(owner,fast,'Allow time to investigate the conflict.');
      return await confirmDecision(owner,fast);
    }finally{await owner.close();}
  })();
  const review=await browser.newPage({viewport:{width:360,height:800}});
  try{
    await login(review,'planning-reviewer');
    await review.goto(url('/review')+'&decision='+decision.id);
    const area=review.locator('app-review-page');
    const box=dialog(review);
    const add=button(review,'Add review note');
    const recorded=area.locator('.compare-times .measure').nth(1);
    const tf=area.getByRole('region',{name:'Known picture'}).locator('article').filter({hasText:'TF-02'});
    await expect(recorded).toContainText('No outcome observed');
    await expect(area.locator('.cursor')).toContainText('09:30');
    await expect(tf).toContainText('Known Limited');
    const known=area.getByRole('region',{name:'Known picture'});
    const notes=area.locator('details').filter({has:review.locator('summary').filter({hasText:'Assumptions, decisions, outcomes and notes'})});
    await expect(notes).toBeVisible();
    const [listBox,notesBox]=await Promise.all([known.boundingBox(),notes.boundingBox()]);
    expect(notesBox!.y-(listBox!.y+listBox!.height)).toBeGreaterThanOrEqual(12);
    await expect(tf).not.toContainText('09:26');
    await press(add);
    await field(box,'kind').selectOption('follow_up');
    await field(box,'body').fill('Review the original evidence trail.');
    await press(button(box,'Save note'));
    await expect(field(box,'owner')).toBeFocused();
    await expect(box).toContainText('Choose an owner and a due date');
    await field(box,'owner').selectOption({label:'planning-planner'});
    await press(button(box,'Save note'));
    await expect(field(box,'due')).toBeFocused();
    await field(box,'due').fill('2027-01-15');
    await feed('start');
    await expect(recorded).toContainText('136 staff-minutes',{timeout:60_000});
    await expect(area).toContainText('projected 15 min → recorded 19 min');
    await expect(area.locator('.cursor')).toContainText('09:30');
    await expect(field(box,'body')).toHaveValue('Review the original evidence trail.');
    await review.keyboard.press('Escape');
    await expect(add).toBeFocused();
    await press(add);
    await expect(field(box,'due')).toHaveValue('2027-01-15');
    await expect(field(box,'owner')).toHaveValue('planning-planner');
    await expect(field(box,'kind')).toBeFocused();
    const savedNote=review.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/review-notes'));
    await press(button(box,'Save note'));
    expect((await savedNote).status()).toBe(200);
    await expect(box).toHaveCount(0);
    await expect(area.locator('.note')).toContainText('Review the original evidence trail.');
    await expect(area.locator('.note')).toContainText('2027-01-15');
    const attempts='/decisions/'+decision.id+'/executions';
    const first=(await get(attempts)).items[0];
    const picker=review.getByLabel('Execution attempt');
    await picker.selectOption(first.id);
    await expect(review).toHaveURL(new RegExp('execution='+first.id));
    await expect(recorded).toContainText('09:54');
    const second=await post('/executions',{decision_id:decision.id,reason:'Confirm the repeated schedule.'});
    expect(second.id).not.toBe(first.id);
    await picker.selectOption(second.id);
    await expect(recorded).toContainText('No outcome observed');
    await expect(area.locator('.comparison tbody tr td[data-label="Recorded"]')).toHaveText(
      ['No outcome observed','No outcome observed','No outcome observed']);
    await feed('start');
    await expect(recorded).toContainText('10:18',{timeout:60_000});
    await picker.selectOption(first.id);
    await expect(recorded).toContainText('09:54');
    await review.reload();
    await expect(picker).toHaveValue(first.id);
    await expect(recorded).toContainText('09:54');
    await expect(area.locator('.note')).toContainText('Review the original evidence trail.');
    await fits(review);
  }finally{await review.close();}
  await reset(page);
});

test('Replay uses the frozen intervals for revised, delayed and sampled runs from both origins',async({page})=>{
  test.setTimeout(210_000);
  const {get,post,project,ready,fast,lean,conditions,plans,compare,url}=await prepare(page);
  const original=await get('/options/'+fast.option_id);
  const amended=await post('/options/'+fast.option_id+'/versions',{
    reason:'Use the two-person inspection team.',
    plan:original.head.plan.map((step:{code:string})=>step.code==='INSPECT'?
      {...step,staff:2,duration_min:20}:step),
  },original.version);
  const revised=await project(amended.head.id);
  expect(revised.version_no).toBe(2);
  expect(revised.completion_xt).toContain('09:55:00');
  const template=(await get('/event-templates')).items.find((e:{code:string})=>e.code==='HANDOVER');
  const event=await post('/injections',{event_template_id:template.id,baseline_id:ready.id,
    horizon_xt:conditions.horizon_xt,at_xt:new Date(Date.parse(ready.baseline_xt)+5*60_000).toISOString()});
  const delayed=await project(lean.option_version_id,{injection_id:event.id});
  expect(delayed.completion_xt).toContain('10:02:00');
  const set=await post('/case-sets/sample',{name:'Projected alternatives',seed:45,count:5,
    ranges:[{kind:'duration',unit:'min',distribution:'uniform',code:'INSPECT',low:1,high:6}]});
  const sample=set.cases[0];
  const sampled=await project(plans[0]!.option_version_id,{case_id:sample.id});
  const delta=sample.changes[0].minutes;
  expect(Date.parse(sampled.completion_xt!)-Date.parse(plans[0]!.completion_xt!)).toBe(delta*60_000);
  const variants=[revised,delayed,sampled];
  const saved=await compare('Conditions changed',variants);
  await page.setViewportSize({width:360,height:800});
  for(const run of variants){
    await page.goto(url('/runs/'+run.id));
    await replay(page,run);
  }
  await page.goto(url('/comparisons/'+saved.id));
  await expect(page.getByText('Different conditions · Unranked',{exact:true})).toHaveCount(2);
  for(const run of variants)await replay(page,run);
  await press(button(page,'Plan timeline · Fast'));
  const selector=dialog(page).getByLabel('Compare at this time');
  await expect(selector).toContainText('Event 09:35');
  await expect(selector).toContainText('INSPECT +'+delta+' min');
  await selector.selectOption(delayed.id);
  await expect(dialog(page).locator('header p')).toContainText('Event 09:35');
  await selector.selectOption(sampled.id);
  await expect(dialog(page).locator('header p')).toContainText('INSPECT +'+delta+' min');
  await press(button(dialog(page),'Return to results'));
  for(const run of [fast,lean,...variants]){
    expect((await get('/runs/'+run.id)).result_sha256).toEqual(run.result_sha256);
  }
  await reset(page);
});
