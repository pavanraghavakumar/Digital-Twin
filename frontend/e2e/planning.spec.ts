import { expect, test, type Page, type Locator, type Browser } from '@playwright/test';
import { openAssignedExercises, exerciseLink, openExercisePage } from './landing';
import { button, dialog, field, link, openVersions } from './planning-driver';
import { AxeBuilder } from '@axe-core/playwright';
import { captureScreen } from './screen-capture';
import type { Run } from '../src/app/core/openapi';

test.skip(!!process.env['AIMI_BASE_URL'],'Needs the disposable North Hall exercise, worker and scoped identities.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:12_000});

type Role='planner'|'viewer'|'owner'|'reviewer';
const clock=(page:Page)=>page.locator('.status-strip .clock');
const time=(page:Page,hhmm:string)=>expect(clock(page)).toHaveText(hhmm+':00',{timeout:42_000});
const assumption='Limitation affects the car park only';
const errors:string[]=[];

async function inspect(page:Page,role:Role){
  page.on('pageerror',error=>{errors.push(error.message);console.log('Unexpected browser error',error.name,error.message.slice(0,240));});
  page.on('response',response=>{
    if(response.status()>=400 && response.url().includes('/dt/exercises/'))
      console.log('Exercise response',response.status(),new URL(response.url()).pathname.split('/').slice(-2).join('/'));
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill('planning-'+role);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  await link(page,'Open picture').click();
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
}
async function reset(page:Page){
  if(!await page.locator('app-picture').count()) await openExercisePage(page,'Site picture');
  const requested:string[]=[];
  const generation=new URL(page.url()).searchParams.get('generation');
  const observe=(req:import('@playwright/test').Request)=>{
    if(req.method()==='POST' && new URL(req.url()).pathname.endsWith('/feed/reset')){
      requested.push(req.headers()['x-generation']??'');
    }
  };
  await button(page,'Reset this exercise').click();
  page.on('request',observe);
  try{
    await button(dialog(page),'Reset this exercise').click();
    await expect(page).toHaveURL(/\/dt\/exercises$/);
    expect(requested).toEqual([generation]);
  }finally{
    page.off('request',observe);
  }
  await link(page,'Open picture').click();
  await time(page,'09:00');
}
async function prepare(page:Page){
  if(await clock(page).textContent()!=='09:00:00')await reset(page);
  await expect(page.locator('.metric strong')).toHaveText(['7','0','2','1']);
  await button(page,'4×').click();
  await expect(button(page,'4×')).toHaveAttribute('aria-pressed','true');
  await button(page,'Start').click();
  await time(page,'09:24');
  await expect(page.locator('.metric strong')).toHaveText(['6','1','2','1']);
  const tf=page.locator('.picture-table tbody tr').filter({hasText:'TF-02'});
  await expect(tf).toContainText('Conflict');
  await tf.getByRole('button').press('Enter');
  await button(page,'Record Availability assumption').click();
  await dialog(page).getByLabel('Assumed value').selectOption('known_available');
  await dialog(page).getByLabel('Reason').fill(assumption);
  await button(page,'Record assumption').click();
  await expect(page.locator('.assumption')).toContainText(assumption);
  // Saving updates the evidence before Material finishes restoring focus and
  // the status stream refreshes. Wait for both before resuming the feed.
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page,'Revise Availability assumption')).toBeFocused();
  await expect(button(page,'Start')).toHaveCount(0);
  const start=button(page,'Resume');
  await expect(start).toBeEnabled();
  // The save and its stream notification can each refresh the status strip.
  // If Resume becomes disabled during focus transfer, Enter would otherwise
  // reopen the assumption dialog. Retry focus only, never the write.
  await expect.poll(async()=>{
    if (!await start.isEnabled()) return false;
    await start.focus();
    return start.evaluate(async el=>{
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      return el.matches(':enabled:focus');
    });
  },{message:'Resume has keyboard focus after the status refresh'}).toBe(true);
  await expect(start).toBeFocused();
  const resumed=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/feed/start'));
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  expect((await resumed).status()).toBe(200);
  await time(page,'09:30');
}
async function capture(page:Page,include:boolean){
  const baselines=await exerciseLink(page,'Baselines');
  const destination=new URL((await baselines.getAttribute('href'))!,page.url());
  await baselines.click();
  // Returning from the first saved baseline clears its query selection. Wait
  // for navigation and focus restoration before the next keyboard activation.
  await expect(page).toHaveURL(destination.href);
  const create=button(page,'Capture baseline');
  await expect(create).toBeEnabled();
  await create.focus();
  await expect(create).toBeFocused();
  await create.press('Enter');
  await expect(dialog(page)).toBeVisible();
  const name=(include?'Readiness':'Restricted')+' 09:30';
  const box=dialog(page);
  await box.getByLabel('Baseline name').fill(name);
  await expect(box).toContainText(assumption);
  await box.getByRole('checkbox',{name:/TF-02/}).setChecked(include);
  await button(box,'Review baseline').click();
  await expect(box).toContainText(include?'1 included':'0 included');
  if(include) await captureScreen(page,'baseline-confirmation');
  const result=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/baselines'));
  await button(box,'Save baseline').click();
  const saved=await result;
  expect(saved.status()).toBe(200);
  const data=await saved.json();
  console.log('Frozen baseline',data.name,include?'assumption included':'recorded evidence only');
  expect(data.name).toBe(name);
  await expect(page).toHaveURL(new RegExp('baseline='+data.id));
  await expect(box).toHaveCount(0);
  return data.id as string;
}
async function generate(page:Page,baseline:string){
  await openExercisePage(page,'Plan options');
  await field(page,'baseline_id').selectOption(baseline);
  await expect(field(page,'horizon')).toHaveValue('60');
  await expect(field(page,'effort')).toHaveValue('2.5');
  await field(page,'effort').fill('1');
  await button(page,'Generate options').click();
  await expect(page.getByRole('heading',{name:'Infeasible'})).toBeVisible();
  await field(page,'effort').fill('2.5');
  await button(page,'Generate options').click();
  await expect(link(page,'Inspect Fast')).toBeVisible();
  await expect(link(page,'Inspect Lean')).toBeVisible();
  const chart=page.locator('app-option-card').filter({has:link(page,'Inspect Fast')}).locator('.sequence');
  await expect(chart.locator('.estimate')).toContainText('09:30');
  await expect(chart.locator('.summary')).toContainText('before waits');
  await expect(chart.locator('.step').first()).toBeVisible();
  await captureScreen(page,'generated-options');
}
async function project(page:Page,baseline:string,name:string,end:string,effort:number|null){
  await openExercisePage(page,'Simulation runs');
  // Both the generator and the run setup have a baseline selector. Wait for the lazy route.
  const setup=page.locator('app-run-setup');
  await field(setup,'baseline_id').selectOption(baseline);
  await setup.locator('select').first().selectOption({label:name});
  await expect(field(setup,'baseline_id')).toHaveValue(baseline);
  // Version history loads separately. Check the selected plan and actionability
  // before starting the response timer. Send exactly one real click.
  await expect(setup.locator('select').first().locator('option:checked')).toHaveText(name);
  const submit=button(setup,'Run projection');
  await expect(submit).toBeEnabled();
  await submit.click({trial:true});
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/runs')),
    submit.click(),
  ]);
  expect(response.status()).toBe(202);
  const run=await response.json() as Run;
  console.log('Projection',run.option_name,run.baseline_name,run.baseline_id,run.assumptions.length);
  expect(run.baseline_id).toBe(baseline);
  expect(run.option_name).toBe(name);
  await expect(page).toHaveURL(new RegExp('/runs/'+run.id));
  const result=page.locator('app-run-result');
  await expect(result).toContainText('Succeeded',{timeout:90_000});
  await expect(result.locator('.measure').first()).toContainText(end);
  if(name==='Fast') await captureScreen(page,'run-detail');
  if(effort!==null)await expect(result.locator('.measure').nth(1)).toContainText(effort+' staff-minutes');
  const saved=await (await page.request.get(response.url()+'/'+run.id)).json() as Run;
  console.log('Measured projection',saved.option_name,saved.completion_xt,saved.staff_min,saved.objective_met,saved.speed_ratio);
  expect(saved.speed_ratio).toBeGreaterThanOrEqual(30);
  expect(saved.baseline_id).toBe(baseline);
  expect(saved.option_name).toBe(name);
  return saved;
}
async function compare(page:Page,runs:Run[],name:string,fromTwin=false){
  const picker=page.getByRole('button',{name:/^Include runs/});
  const choices=page.getByRole('region',{name:'Available projections'});
  if(!fromTwin)await openExercisePage(page,'Compare results');
  else {
    await expect(choices.locator('input[type=checkbox]:checked')).toHaveCount(runs.length);
    for(const run of runs)await expect(page.getByRole('checkbox',{name:new RegExp(run.id)})).toBeChecked();
    await expect(field(page,'reference_run_id')).toHaveValue(runs[0]!.id);
    await button(page,'Done').click();
    await expect(picker).toBeFocused();
  }
  // An eligible pair enables the form. An incomplete selection must still
  // focus the field to correct and must never send an invalid request.
  const save=button(page,'Save comparison');
  const submissions:string[]=[];
  const observe=(request:import('@playwright/test').Request)=>{
    if(request.method()==='POST' && request.url().endsWith('/comparisons'))submissions.push(request.url());
  };
  page.on('request',observe);
  await expect(save).toBeEnabled();
  await field(page,'name').fill('   ');
  await save.click();
  await expect(field(page,'name')).toBeFocused();
  await expect(page.getByText('Name this comparison.',{exact:true})).toBeVisible();
  await field(page,'name').fill(name);
  if(!fromTwin){
    await save.click();
    await expect(page.getByRole('searchbox',{name:'Find a run'})).toBeFocused();
  }else await picker.click();
  for(const run of runs)await page.getByRole('checkbox',{name:new RegExp(run.id)}).check();
  const search=page.getByRole('searchbox',{name:'Find a run'});
  await search.fill(runs[0]!.id);
  await expect(choices.getByRole('checkbox')).toHaveCount(1);
  await expect(choices.getByRole('checkbox')).toBeChecked();
  await button(page,'Clear search').click();
  await button(page,'Selected only').click();
  await expect(choices.getByRole('checkbox')).toHaveCount(runs.length);
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  await expect(picker).toContainText(runs.length+' runs selected');
  await expect(choices).toBeHidden();
  await field(page,'reference_run_id').selectOption('');
  await save.click();
  await expect(field(page,'reference_run_id')).toBeFocused();
  await expect(page.getByText('Select a successful run as the reference.',{exact:true})).toBeVisible();
  expect(submissions).toHaveLength(0);
  await field(page,'reference_run_id').selectOption(runs[0]!.id);
  await expect(save).toBeEnabled();
  const saved=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/comparisons'));
  await button(page,'Save comparison').click();
  const result=await saved;
  page.off('request',observe);
  expect(submissions).toHaveLength(1);
  expect(result.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp('/comparisons/'+(await result.json()).id));
  return page.url();
}

for (const rehearsal of ['Fast 1','Fast 2','Lean'] as const) test('DR-05.T1 · North Hall planning and decision review · '+rehearsal,async({page,browser})=>{
  test.setTimeout(300_000);
  errors.length=0;
  await inspect(page,'planner');
  await prepare(page);
  const restricted=await capture(page,false);
  const readiness=await capture(page,true);
  await generate(page,readiness);
  const blocked=await project(page,restricted,'Current plan','No finish',null);
  expect(blocked.activities.find(a=>a.activity_code==='INSPECT')?.status).toBe('not_started');
  const current=await project(page,readiness,'Current plan','10:15',75);
  const fast=await project(page,readiness,'Fast','09:50',120);
  if (rehearsal==='Fast 1')await projectionReplay(page,'Fast');
  const lean=await project(page,readiness,'Lean','09:55',75);
  expect(current.objective_met).toBe(false);
  expect(fast.objective_met).toBe(true);
  expect(lean.objective_met).toBe(true);
  if(rehearsal==='Fast 2'){
    await compare(page,[fast,blocked],'Changed evidence');
    await expect(page.locator('.run-row').filter({hasText:'Restricted 09:30'})).toContainText('Different conditions · Unranked');
  }
  if(rehearsal==='Lean'){
    await link(page,'View in digital twin').click();
    const twin=page.locator('app-digital-twin');
    const selection=twin.getByRole('combobox',{name:'Simulation result'});
    await expect(selection).toHaveValue(lean.id);
    await expect(twin.locator('.outcomes dd')).toHaveText(['09:55','75 staff-minutes','Met','3']);
    await captureScreen(page,'twin-simulation');
    await narrow(page);
    await selection.selectOption(fast.id);
    await expect(page).toHaveURL(new RegExp('run='+fast.id));
    await page.reload();
    await expect(selection).toHaveValue(fast.id);
    await twin.getByRole('link',{name:'Open full result',exact:true}).click();
    await expect(page.locator('app-run-result h1')).toContainText('Fast');
    expect(new URL(page.url()).pathname.endsWith('/runs/'+fast.id)).toBe(true);
    await page.goBack();
    await expect(selection).toHaveValue(fast.id);
    await expect(twin.locator('.simulation .outcomes dd')).toHaveText(['09:50','120 staff-minutes','Met','3']);
    await expect(twin.locator('.approval .decision-status')).toContainText('No decision has been recorded');
    await projectionReplay(page,'Fast',lean.id,'Play in 3D');
    await link(page,'Assess alternatives with local AI').click();
    const study=page.locator('app-analysis');
    const versions=await openVersions(page);
    await expect(versions.locator('input:checked')).toHaveCount(3);
    await expect(versions.getByRole('checkbox',{name:/Fast.*Reference/})).toBeChecked();
    await button(versions,'Done').click();
    await expect(study.locator('.version-summary .reference-tag')).toHaveText('Reference');
    await expect(study.locator('.version-summary strong')).toContainText('Fast · v1');
    await expect(field(study,'baseline_id')).toHaveValue(readiness);
    await expect(study.getByLabel('Shared case set')).not.toHaveValue('');
    await button(study,'Get local AI recommendation').click();
    await expect(study).toContainText('Independent approval required',{timeout:30000});
    await expect(study.getByRole('heading',{name:'Service schedule'})).toHaveCount(3);
    await link(page,'Return to the selected simulation').click();
    await expect(selection).toHaveValue(fast.id);
    await expect(twin).toContainText('No decision has been recorded');
    await selection.selectOption(current.id);
    await expect(twin.locator('.outcomes')).toContainText('Missed');
    await link(page,'Compare matching plans').click();
    const picker=page.getByRole('button',{name:/^Include runs/});
    await expect(picker).toContainText('3 runs selected');
    await picker.press('Enter');
    await expect(page.getByRole('searchbox',{name:'Find a run'})).toBeFocused();
    const original=page.viewportSize()!;
    await page.setViewportSize({width:390,height:844});
    const dropdown=page.getByRole('dialog',{name:'Choose comparison runs'});
    await expect.poll(async()=>dropdown.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return box.left>=0 && box.right<=innerWidth+1 && box.top>=0 && box.bottom<=innerHeight+1;
    })).toBe(true);
    const report=await new AxeBuilder({page}).include('#run-picker-panel')
      .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
    await page.setViewportSize(original);
    await expect(page.getByRole('checkbox',{name:new RegExp(blocked.id)})).not.toBeChecked();
  }
  const url=await compare(page,[current,fast,lean],'Readiness options',rehearsal==='Lean');
  await expect(page.locator('app-comparison')).toContainText('Fast saves 5 minutes for 45 extra staff-minutes');
  await captureScreen(page,'comparison-detail');
  await expect(button(page,'Review decision')).toHaveCount(0);
  if(rehearsal==='Fast 1')await projectionReplay(page,'Fast',lean.id);
  await approveAndExecute(browser,page,url,rehearsal==='Lean'?lean:fast,rehearsal==='Fast 1');
  if(rehearsal==='Fast 2')await checkReadOnly(browser,url);
  if(rehearsal==='Lean')await editOption(page,readiness);
  const prior=new URL(page.url()).searchParams.get('generation');
  await reset(page);
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  expect(new URL(page.url()).searchParams.get('generation')).not.toBe(prior);
  // Check the empty-state contract on a guaranteed fresh generation, even
  // when later tests leave completed runs for the workspace layout checks.
  await openExercisePage(page,'Compare results');
  await expect(page.getByText('Submit at least two runs before saving a comparison.')).toBeVisible();
  await expect(button(page,'Save comparison')).toBeDisabled();
  await expect(link(page,'Review simulation runs')).toBeVisible();
  await expect(link(page,'Review simulation runs')).toHaveAttribute('href',/\/runs\?generation=/);
  await openExercisePage(page,'Decisions');
  await expect(page.locator('app-decision-list')).toContainText('No decision recorded');
  if(rehearsal==='Lean'){
    const staleRun=new URL(page.url());
    staleRun.pathname=staleRun.pathname.replace(/decisions$/,'twin');
    staleRun.searchParams.set('run',lean.id);
    await page.goto(staleRun.href);
    await expect(page.locator('app-digital-twin')).toContainText('The requested run is unavailable');
    await expect(page.locator('app-playback-launcher')).toHaveCount(0);
    await link(page,'Follow latest run').click();
    await expect(page.locator('app-digital-twin')).toContainText('No saved baseline yet');
    await openExercisePage(page,'Decisions');
    await verifyPreparedUpdate(page);
  }
  expect(errors).toEqual([]);
});


async function projectionReplay(page:Page,name:string,caseId?:string,action='Plan timeline'){
  const launch=button(page,action+' · '+name);
  await expect(launch).toBeEnabled();
  await launch.press('Enter');
  const box=dialog(page);
  await expect(box).toContainText('Projected replay');
  await expect(box.locator('.phase')).toHaveCount(3);
  await expect(box).toContainText('SYNTHETIC DATA');
  const speed=box.getByLabel('Replay speed');
  await speed.selectOption('4');
  await expect(speed).toHaveValue('4');
  await button(box,'Next event').click();
  await button(box,'Reset replay').click();
  await expect(speed).toHaveValue('1');
  await box.getByLabel('Replay time').evaluate((slider:HTMLInputElement)=>{
    slider.value='20';slider.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await expect(box.locator('.count')).toContainText('09:50');
  const report=box.locator('.phase').filter({hasText:'REPORT'});
  await expect(report).toContainText('Complete');
  await captureScreen(page,'projected-replay');
  if(caseId){
    await box.getByLabel('Compare at this time').selectOption(caseId);
    await expect(box.locator('.count')).toContainText('09:50');
    await expect(report).toContainText('5 min remaining');
    await expect(box).toContainText('75 staff-minutes');
  }
  await button(box,'Return to results').click();
  await expect(launch).toBeFocused();
}

async function decide(page:Page,url:string,primary:Run,revision=false){
  await page.goto(url);
  const form=page.locator('app-decision-form');
  await field(form,'primary_run_id').selectOption(primary.id);
  const why=revision?'Updated approval after reviewing projected effort.':'Retain enough time for reinspection within the staff budget.';
  await field(form,'rationale').fill(why);
  await field(form,'assumptions').fill('TF-02 · '+assumption);
  await field(form,'reconsider_condition').fill('TF-02 becomes unavailable');
  if(revision)await field(form,'revision_reason').fill('Confirm evidence against the new report.');
  await button(page,'Review decision').click();
  const box=dialog(page);
  await expect(box).toContainText(primary.id);
  await expect(box).toContainText(why);
  await captureScreen(page,'approval');
  const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/decisions'));
  await button(box,revision?'Record revised decision':'Record decision').click();
  const response=await result;
  expect(response.status()).toBe(200);
  const approval=await response.json();
  expect(approval.run_ids).toHaveLength(3);
  expect(approval.primary_run_id).toBe(primary.id);
  await expect(page).toHaveURL(new RegExp('/decisions/'+approval.id));
  await expect(page.locator('app-decision-detail')).toContainText(why);
  await captureScreen(page,'decision-history');
  return approval;
}
async function narrow(page:Page){
  await page.setViewportSize({width:360,height:800});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  await page.setViewportSize({width:1440,height:900});
}
async function reviewNotes(page:Page){
  const box=dialog(page);
  await button(page,'Add review note').click();
  await field(box,'body').fill('Inspect the access report before committing staff.');
  await button(box,'Save note').click();
  await expect(page.getByText('Inspect the access report before committing staff.',{exact:true}).first()).toBeVisible();
  await button(page,'Correct note').first().click();
  await field(box,'body').fill('Verify the access report and arrival time.');
  await button(box,'Save correction').click();
  await expect(page.getByText('Verify the access report and arrival time.',{exact:true}).first()).toBeVisible();
  await button(page,'Add review note').click();
  await field(box,'kind').selectOption('follow_up');
  await field(box,'body').fill('Report the next gate inspection.');
  await button(box,'Save note').click();
  await expect(box).toContainText('Choose an owner and a due date');
  await field(box,'owner').selectOption({label:'planning-planner'});
  await field(box,'due').fill('2027-01-14');
  await button(box,'Save note').click();
  await expect(box).toHaveCount(0);
  await page.reload();
  await expect(page.locator('app-review-page')).toContainText('Report the next gate inspection.');
  await expect(page.locator('app-review-page')).toContainText('Verify the access report and arrival time.');
  await expect(page.locator('app-review-page')).toContainText('Superseded');
  await captureScreen(page,'review-notes');
}
async function approveAndExecute(browser:Browser,planner:Page,url:string,primary:Run,checkAll:boolean){
  const fast=primary.option_name==='Fast';
  const ownerContext=await browser.newContext();
  const owner=await ownerContext.newPage();
  const reviewContext=await browser.newContext();
  const reviewer=await reviewContext.newPage();
  try {
    await inspect(owner,'owner');
    const concurrent=checkAll?await owner.context().newPage():null;
    if(concurrent){
      await concurrent.goto(url);
      await field(concurrent,'primary_run_id').selectOption(primary.id);
      await field(concurrent,'rationale').fill('Preserve this proposal while another tab approves.');
      await field(concurrent,'reconsider_condition').fill('TF-02 becomes unavailable');
    }
    const approval=await decide(owner,url,primary);
    if(concurrent){
      await expect(button(concurrent,'Use reviewed revision')).toBeVisible({timeout:30_000});
      await expect(field(concurrent,'rationale')).toHaveValue('Preserve this proposal while another tab approves.');
      await expect(button(concurrent,'Review decision')).toBeDisabled();
      await concurrent.close();
    }
    expect(approval.decided_xt).toContain('09:30:00');
    await ownerContext.close();
    await inspect(reviewer,'reviewer');
    if(!fast){
      await openExercisePage(reviewer,'Digital twin');
      const twin=reviewer.locator('app-digital-twin');
      await expect(twin).toContainText('Current exercise decision · Lean');
      await expect(twin.getByRole('link',{name:'Set up a simulation'})).toHaveCount(0);
      await expect(twin.getByRole('link',{name:'Compare matching plans'})).toHaveCount(0);
      await link(reviewer,'Review projected and recorded results').click();
      await expect(reviewer).toHaveURL(new RegExp('decision='+approval.id));
    } else await openExercisePage(reviewer,'Decision review');
    const review=reviewer.locator('app-review-page');
    await expect(review).toContainText('No outcome observed');
    await expect(review).toContainText('Showing what was known at 09:30');
    const tf=review.getByRole('region',{name:'Known picture'}).locator('article').filter({hasText:'TF-02'});
    await expect(tf).toContainText('Known Limited');
    await expect(tf).not.toContainText('09:26');
    if(!fast){
      await openExercisePage(planner,'Digital twin');
      await link(planner,'Open exercise controls').click();
      await expect(planner.locator('.control-toggle')).toHaveAttribute('aria-expanded','true');
    } else await openExercisePage(planner,'Site picture');
    await button(planner,'Resume').click();
    const end=fast?'09:54':'09:59';
    await expect(review).toContainText(fast?'136 staff-minutes':'83 staff-minutes',{timeout:55_000});
    await expect(review).toContainText(end);
    await expect(review).toContainText(fast?'6 min remaining':'1 min remaining');
    if(!fast){
      await openExercisePage(planner,'Digital twin');
      await expect(planner.locator('.outcomes.review dd')).toHaveText(['09:55 · 75 staff-minutes','09:59 · 83 staff-minutes']);
      await openExercisePage(planner,'Site picture');
    }
    await expect(review).toContainText('Showing what was known at 09:30');
    const slider=reviewer.getByLabel('Evidence time');
    await expect(slider).toHaveValue(String(Date.parse('2026-12-25T09:30:00Z')));
    const seek=async(hhmm:string)=>{
      await slider.evaluate((el:HTMLInputElement,t:string)=>{
        el.value=String(Date.parse('2026-12-25T'+t+':00Z'));
        el.dispatchEvent(new Event('input',{bubbles:true}));
      },hhmm);
      await expect(review).toContainText('Showing what was known at '+hhmm);
    };
    await seek('09:40');
    await expect(tf).toContainText('observed 09:26');
    await expect(tf).toContainText('received 09:40');
    await captureScreen(reviewer,'execution-review');
    await seek('09:45');
    await expect(tf).not.toContainText('Conflict');
    await button(reviewer,'Show evidence at approval').click();
    await expect(slider).toHaveValue(String(Date.parse('2026-12-25T09:30:00Z')));
    await expect(tf).toContainText('Known Limited');
    await expect(tf).not.toContainText('09:26');
    await expect(review).toContainText(approval.rationale);
    if(checkAll){
      await reviewNotes(reviewer);
      await button(reviewer,'Generate report').click();
      const generated=reviewer.getByRole('article',{name:'Generated after-action report'});
      await expect(generated).toContainText(approval.rationale);
      await expect(generated).toContainText(primary.id);
      await expect(button(reviewer,'Print report')).toBeEnabled();
      await captureScreen(reviewer,'completed-review',generated);
      await button(reviewer,'Close report').click();
      await expect(generated).toHaveCount(0);
      await narrow(reviewer);
      const savedReview=reviewer.url();
      await button(reviewer,'Sign out').click();
      await expect(reviewer.getByRole('heading',{name:'Sign in',exact:true})).toBeVisible();
      await reviewer.goto(savedReview);
      await expect(reviewer.getByRole('heading',{name:'Sign in',exact:true})).toBeVisible();
      await expect(review).toHaveCount(0);
      await expect(reviewer.getByText(approval.rationale,{exact:true})).toHaveCount(0);
      await reviewer.getByLabel('Username').fill('planning-reviewer');
      await reviewer.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
      await button(reviewer,'Sign in').click();
      await openAssignedExercises(reviewer);
      await expect(link(reviewer,'Open picture')).toBeVisible();
      await reviewer.goto(savedReview);
      await expect(review).toContainText(approval.rationale);
      await expect(review).toContainText('Report the next gate inspection.');
      await expect(review).toContainText('Verify the access report and arrival time.');
      await expect(review).toContainText('136 staff-minutes');
      await button(reviewer,'Sign out').click();
      await expect(reviewer.getByRole('heading',{name:'Sign in',exact:true})).toBeVisible();
      await expect(review).toHaveCount(0);
    }
    const info=await (await planner.request.get('/api/v1/dt/exercises/'+new URL(planner.url()).pathname.split('/')[3]+'/decisions/'+approval.id+'/review')).json();
    expect(info.execution.run_id).toBe(primary.id);
    expect(info.activities.every((row:{source_report_id:string})=>!!row.source_report_id)).toBe(true);
    expect(info.actual_staff_min).toBe(fast?136:83);
    expect(info.projected_staff_min).toBe(fast?120:75);
    expect(info.delta_min).toBe(4);
    expect(info.remaining_min).toBe(fast?6:1);
    console.log('Approved execution',primary.option_name,info.actual_finish_xt,info.actual_staff_min,info.remaining_min);
  }finally{
    if(!owner.isClosed())await ownerContext.close();
    await reviewContext.close();
  }
}


async function checkReadOnly(browser:Browser,url:string){
  const viewerContext=await browser.newContext();
  const viewer=await viewerContext.newPage();
  try{
    await inspect(viewer,'viewer');
    await viewer.goto(url);
    await expect(viewer.locator('app-comparison')).toContainText('Fast saves');
    await expect(viewer.locator('app-decision-form')).toHaveCount(0);
    await openExercisePage(viewer,'Plan options');
    await expect(link(viewer,'Inspect Fast')).toBeVisible();
    await expect(button(viewer,'Generate options')).toHaveCount(0);
    await openExercisePage(viewer,'Simulation runs');
    await expect(viewer.locator('app-runs')).toContainText('Readiness 09:30');
    await expect(button(viewer,'Run projection')).toHaveCount(0);
    await openExercisePage(viewer,'Decision review');
    await expect(viewer.locator('app-review-page')).toContainText('Recorded');
    await expect(button(viewer,'Add review note')).toHaveCount(0);
  }finally{await viewerContext.close();}
}

async function editOption(page:Page,baseline:string){
  await openExercisePage(page,'Plan options');
  await link(page,'Inspect Fast').click();
  const editor=page.locator('app-plan-editor');
  const inspectStep=editor.locator('fieldset').filter({has:page.locator('select[formcontrolname="code"] option[value="INSPECT"]:checked')});
  const prior=field(inspectStep,'predecessors');
  const reason=field(editor,'reason');
  await reason.fill('Review the staffing after the second inspection.');
  await captureScreen(page,'option-editor');
  await prior.fill('MISSING');
  await button(editor,'Save new version').click();
  await expect(editor).toContainText('Missing predecessor MISSING');
  await prior.fill('REPORT');
  await button(editor,'Save new version').click();
  await expect(editor).toContainText('Dependency cycle');
  await expect(reason).toHaveValue('Review the staffing after the second inspection.');
  await prior.fill('');
  await field(inspectStep,'mode').selectOption('2/20');
  await button(editor,'Save new version').click();
  await expect(link(page,'Evaluate Fast v2')).toBeVisible();
  const version=new URL(page.url()).searchParams.get('version');
  await link(page,'Version 1').click();
  await expect(link(page,'Evaluate Fast v1')).toHaveCount(0);
  await expect(link(page,'View results for Fast v1')).toBeVisible();
  await expect(link(page,'Run again for Fast v1')).toBeVisible();
  await link(page,'Version 2').click();
  await link(page,'Evaluate Fast v2').click();
  await field(page.locator('app-run-setup'),'baseline_id').selectOption(baseline);
  const request=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/runs'));
  await button(page,'Run projection').click();
  const run=await (await request).json() as Run;
  expect(run.option_version_id).toBe(version);
  expect(run.version_no).toBe(2);
  await expect(page.locator('app-run-result')).toContainText('Succeeded',{timeout:90_000});
}


async function verifyPreparedUpdate(page:Page){
  await openExercisePage(page,'Site picture');
  const queue=page.locator('app-update-queue');
  await queue.locator('summary').click();
  await expect(queue).toContainText('Equipment register check');
  const apply=queue.getByRole('button',{name:/^Apply update \d+$/});
  await apply.click();
  const box=dialog(page);
  await expect(box).toContainText('EX-NORTH-01');
  await expect(box).toContainText('Equipment register check');
  await button(box,'Cancel').click();
  await expect(apply).toBeFocused();
  await apply.click();
  await box.getByRole('button',{name:/^Apply update \d+$/}).click();
  await expect(queue).toContainText('reports imported');
  await expect(apply).toHaveCount(0);
  await page.reload();
  await queue.locator('summary').click();
  await expect(queue).toContainText('Applied');
  await expect(apply).toHaveCount(0);
}

test('Analysis · shared cases, Monte Carlo, fitted advice and matched rehearsal',async({page})=>{
  test.setTimeout(240_000);
  await inspect(page,'planner');
  await prepare(page);
  const baseline=await capture(page,true);
  await generate(page,baseline);
  const area=page.locator('app-analysis');
  const choose=async()=>{
    await field(page,'baseline_id').selectOption(baseline);
    const versions=await openVersions(page);
    const find=versions.getByRole('searchbox');
    await find.fill('Fast');
    await find.press('ArrowDown');
    await expect(versions.getByRole('checkbox',{name:/Fast/})).toBeFocused();
    await page.keyboard.press('Space');
    await expect(versions.getByRole('checkbox',{name:/Fast.*Reference/})).toBeChecked();
    await find.fill('no such version');
    await expect(versions).toContainText('No versions match');
    await find.fill('lean');
    await versions.getByRole('checkbox',{name:/Lean/}).check();
    await button(versions,'Clear search').click();
    await button(versions,'Selected only').click();
    await expect(versions.locator('input:checked')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(area.getByRole('button',{name:/^Option versions/})).toBeFocused();
    await expect(area.locator('.version-summary strong')).toContainText('Fast');
    await area.getByLabel('Shared case set').selectOption({index:1});
  };
  await openExercisePage(page,'Scenario analysis');
  await choose();
  await button(area,'Run paired cases').click();
  await expect(area).toContainText('Met in 5 of 5 tested cases',{timeout:45000});
  await expect(area).toContainText('Met in 3 of 5 tested cases');
  await captureScreen(page,'batch-results');
  await area.getByLabel('Find case').fill('C4');
  for(const item of ['09:56','10:01','144 staff-min','87 staff-min'])await expect(area).toContainText(item);
  await page.reload();
  await expect(area).toContainText('Met in 3 of 5 tested cases');
  await link(area,'New study').click();
  await choose();
  await button(area,'Get local AI recommendation').click();
  await expect(area).toContainText('Independent approval required',{timeout:30000});
  const recommendation=area.getByRole('region',{name:'Saved AI recommendation'});
  await expect(recommendation.getByRole('heading',{name:'Suggested plan · Fast'})).toBeVisible();
  await expect(recommendation).toContainText('5 min earlier and uses 45 more staff-minutes');
  await expect(recommendation).toContainText('The score ranges overlap');
  await expect(recommendation).toContainText('Unvalidated');
  await captureScreen(page,'suggestion-summary');
  await page.setViewportSize({width:390,height:844});
  await expect(recommendation).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await captureScreen(page,'suggestion-mobile');
  await page.setViewportSize({width:1440,height:900});
  await area.locator('summary').filter({hasText:'Model, evaluation and evidence'}).click();
  await expect(area).toContainText('held-out examples');
  await expect(area).toContainText('95% interval for held-out loss');
  const breakdown=area.getByRole('group',{name:'Held-out results by task'});
  await expect(breakdown.getByText(/Model loss/)).toHaveCount(3);
  await expect(area.getByText(/Range across .* shared cases/)).toHaveCount(2);
  await area.locator('summary').filter({hasText:'Feature contributions'}).first().click();
  await expect(area.locator('.factor-row:visible').first()).toContainText(/Mean .* × weight .*Contribution /);
  await expect(area.getByRole('heading',{name:'Service schedule'})).toHaveCount(2);
  await captureScreen(page,'ai-recommendations');
  await link(area,'New study').click();
  await choose();
  await area.locator('summary').filter({hasText:'Create a fixed'}).click();
  await area.getByLabel('Set name').fill('Study '+Date.now());
  await area.getByRole('combobox',{name:'Method',exact:true}).selectOption('sample');
  await area.getByRole('combobox',{name:'Activity',exact:true}).selectOption('INSPECT');
  await area.getByLabel('Number of cases').fill('12');
  await button(area,'Save case set').click();
  await expect(area).toContainText('Case set saved');
  await button(area,'Run paired cases').click();
  await expect(area).toContainText('12 sampled readiness cases',{timeout:45000});
  await expect(area).toContainText('95% interval');
  await captureScreen(page,'monte-carlo');
  await link(area,'New study').click();
  await field(page,'baseline_id').selectOption(baseline);
  const versions=await openVersions(page);
  await versions.getByRole('checkbox',{name:/Fast/}).check();
  await versions.getByRole('checkbox',{name:/Lean/}).check();
  await button(versions,'Selected only').click();
  await versions.getByRole('checkbox',{name:/Fast/}).press('Space');
  await expect(versions.getByRole('searchbox')).toBeFocused();
  await expect(versions.getByRole('checkbox',{name:/Lean.*Reference/})).toBeChecked();
  const scan=await new AxeBuilder({page}).include('#version-picker-panel')
    .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(scan.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  await button(versions,'Done').click();
  await area.getByRole('combobox',{name:'Prepared event'}).selectOption({label:'Seven-minute handover'});
  await button(area,'Rehearse one option').click();
  await expect(area).toContainText('10:02',{timeout:35000});
  await area.getByRole('combobox',{name:'Revised version'}).selectOption({label:'Fast v1'});
  await button(area,'Rehearse revision').click();
  await expect(area).toContainText('09:57',{timeout:35000});
  await expect(area).toContainText('148 staff-min');
  await captureScreen(page,'rehearsal');
  await page.setViewportSize({width:360,height:820});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
