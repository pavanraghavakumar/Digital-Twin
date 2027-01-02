import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { button,dialog,field } from './planning-driver';
import { captureScreen } from './screen-capture';
import { expectPlatformDashboard } from './landing';
import type { Draft } from '../src/app/core/openapi';

// Real model only. Use a fresh test store so no user's assignments or sessions change.
test.skip(process.env['AIMI_CREATOR_E2E']!=='1'||!!process.env['AIMI_BASE_URL'],
  'Needs local weights and a disposable server, run as the dedicated creator suite.');
// Model generation has its own long response budget. A missing control should fail
// at the interaction that caused it instead of waiting for the whole model run.
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:30_000});

const cases=[
  {domain:'equipment',teams:2,vehicles:5,sites:3,
    description:'Create a fictional Army equipment readiness exercise at three workshops with two maintenance teams, five vehicles, limited supplies and changing weather. Inspect pump sets and confirm handover.'},
  {domain:'air',teams:4,vehicles:6,sites:2,
    description:'Plan an Air Force training exercise at two airfields with four ground teams and six vehicles. Snow delays the safety kit inspection and aircrew handover.'},
];

for(const example of cases){
  test('real offline generation and simulation · '+example.domain,async({page,browser})=>{
    test.setTimeout(1_130_000);
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    const login=async(target:typeof page,username:string)=>{
      await target.goto('/login');
      await target.getByLabel('Username').fill(username);
      await target.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
      await button(target,'Sign in').click();
      await expect(target.getByRole('button',{name:/Profile menu for/})).toBeVisible();
    };
    await login(page,'manager');
    await expectPlatformDashboard(page,'manager');
    const before=(await (await page.request.get('/api/v1/admin/exercises')).json()).items;
    await page.locator('nav.areas').getByRole('link',{name:'Scenario management',exact:true}).click();
    await button(page,'Create Exercise with AI').click();
    const panel=dialog(page);
    const provider=panel.locator('#creator-provider');
    if(await provider.count())await expect(provider).toHaveValue('local');
    await panel.locator('#brief').fill('Plan a commercial passenger festival for two villages.');
    await expect(button(panel,'Generate exercise')).toBeDisabled();
    await expect(panel.getByText('Use only fictional military readiness and support tasks.')).toBeVisible();
    await panel.locator('#brief').fill(example.description);
    await captureScreen(page,'creator-describe-'+example.domain);
    const generate=async(label:string)=>{
      const pending=page.waitForResponse(r=>r.url().endsWith('/dt/creator/generate'),{timeout:390_000});
      await button(panel,label).click();
      const response=await pending;
      expect(response.request().postDataJSON().external_consent).toBe(false);
      expect(response.status(),await response.text()).toBe(200);
      const result=await response.json();
      expect(result.provider).toMatch(/offline/);
      return result.draft as Draft;
    };
    const draft=await generate('Generate exercise');
    expect(draft.places).toHaveLength(example.sites);
    expect(draft.domain).toBe(example.domain);
    expect(draft.teams).toBe(example.teams);
    expect(draft.vehicles).toBe(example.vehicles);
    expect(new Set(draft.activities.map(x=>x.toLowerCase())).size).toBe(3);
    expect(new Set(draft.events.map(x=>x.toLowerCase())).size).toBe(draft.events.length);
    await expect(panel.locator('#draft-title')).toHaveValue(draft.title);
    const title='Reviewed '+draft.title.slice(0,90);
    await panel.locator('#draft-title').fill(title);
    if(example.domain==='equipment'){
      const changed=await generate('Regenerate events');
      expect(changed.title).toBe(title);
      expect(changed.activities).toEqual(draft.activities);
      expect(changed.places).toEqual(draft.places);
      await expect(panel.locator('#draft-events-0')).toHaveValue(changed.events[0]!);
    }
    await captureScreen(page,'creator-preview-'+example.domain);
    const choice=panel.locator('#team option').filter({hasText:'EX-NORTH-01'}).first();
    await panel.locator('#team').selectOption((await choice.getAttribute('value'))!);
    await button(panel,'Validate exercise').click();
    const approval=panel.getByRole('checkbox',{name:/I confirm this exercise/});
    await expect(approval).toBeVisible({timeout:40_000});
    await expect(button(panel,'Save exercise')).toBeDisabled();
    await captureScreen(page,'creator-confirm-'+example.domain);
    await approval.check();
    const saved=page.waitForResponse(r=>r.url().endsWith('/dt/creator/save'));
    await button(panel,'Save exercise').click();
    const receipt=await saved;
    expect(receipt.status()).toBe(200);
    const exercise=await receipt.json();
    expect(exercise.name).toBe(title);
    await expect(panel.getByText('Exercise saved',{exact:true})).toBeVisible();
    await captureScreen(page,'creator-saved-'+example.domain);
    const after=(await (await page.request.get('/api/v1/admin/exercises')).json()).items;
    expect(after).toHaveLength(before.length+1);
    for(const row of before)expect(after).toContainEqual(expect.objectContaining({id:row.id,generation:row.generation}));
    const planner=await browser.newPage();
    try{
      planner.on('pageerror',e=>errors.push(e.message));
      planner.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
      await login(planner,'planning-planner');
      const root='/dt/exercises/'+exercise.id;
      const route=(suffix:string)=>root+'/'+suffix+'?generation='+exercise.generation;
      await planner.goto(route('twin'));
      await expect(planner.locator('.brief')).toContainText(draft.objective);
      await expect(planner.locator('app-digital-twin app-exercise-arena')).toHaveCount(0);
      const battleButtons=planner.getByRole('button',{name:/^Play 3D battle/});
      await expect(battleButtons).toHaveCount(0);
      await expect(planner.getByRole('link',{name:'3D combat practice',exact:true})).toHaveCount(0);
      await expect(planner.locator('header.twin-heading + details.brief')).toBeVisible();
      const header=await planner.locator('header.twin-heading').boundingBox();
      const brief=await planner.locator('details.brief').boundingBox();
      const gap=brief!.y-header!.y-header!.height;
      expect(gap).toBeGreaterThanOrEqual(8);
      expect(gap).toBeLessThanOrEqual(32);
      await captureScreen(planner,'creator-workspace-'+example.domain);
      const guide=planner.locator('.brief .instructions');
      await guide.locator('summary').click();
      await expect(guide.locator('li').first()).toContainText('Records · On a fresh exercise');
      await expect(guide).toContainText('five exercise minutes');
      await expect(guide).toContainText('Approval leaves the exercise paused.');
      await expect(guide).toContainText('At the ten-minute pause');
      await expect(guide).toContainText('A 3D replay cannot confirm completion.');
      await captureScreen(planner,'creator-instructions-'+example.domain,guide);
      await guide.getByRole('link',{name:'Site picture',exact:true}).click();
      await expect(planner).toHaveURL(new URL(route('picture'),planner.url()).href);
      const session=await (await planner.request.get('/api/v1/auth/me')).json();
      const api=async(path:string,data?:object,version?:number)=>{
        const result=await planner.request.fetch('/api/v1'+root+path,{
          method:data?(path==='/feed/speed'?'PUT':'POST'):'GET',data,
          headers:{'X-Generation':exercise.generation,...(data?{'X-CSRF-Token':session.csrf_token,
            'Idempotency-Key':randomUUID()}:{}),...(version===undefined?{}:{'If-Match':'"'+version+'"'})}
        });
        expect(result.ok(),path+' returned '+result.status()).toBe(true);
        return result.json();
      };
      const controls=planner.locator('app-feed-control');
      const startFeed=async(action:'Start'|'Resume')=>{
        const accepted=planner.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/feed/start'));
        await button(controls,action).click();
        const response=await accepted;
        expect(response.status()).toBe(200);
        expect((await response.json()).state).toBe('running');
        await expect(button(controls,'Start')).toHaveCount(0);
      };
      await button(controls,'4×').click();
      await expect(button(controls,'4×')).toHaveAttribute('aria-pressed','true');
      const initialFeed=await api('/feed');
      expect(initialFeed.speed).toBe(4);
      const startAt=Date.now();
      await startFeed('Start');
      await expect.poll(async()=>(await api('/feed')).state,{timeout:95_000}).toBe('paused');
      const firstPause=await api('/feed');
      expect(firstPause.batch_no).toBeGreaterThan(initialFeed.batch_no);
      expect(Date.parse(firstPause.clock_xt)-Date.parse(initialFeed.clock_xt)).toBe(300_000);
      const anchor=Date.parse(initialFeed.clock_xt)+firstPause.calendar_offset_ms;
      expect(anchor).toBeGreaterThanOrEqual(startAt-1000);
      expect(Date.now()-anchor).toBeGreaterThanOrEqual(75_000);
      await expect(controls).toContainText('Batch '+firstPause.batch_no+' confirmed');
      await expect(button(controls,'Resume')).toBeEnabled();
      await captureScreen(planner,'first-pause-'+example.domain,controls);
      const updates=planner.locator('app-update-queue');
      const apply=/^Apply update \d+$/;
      await updates.locator('summary').click();
      await expect(updates).toContainText('Awaiting approval');
      await expect(updates.getByRole('link',{name:/Compare results/})).toHaveAttribute('href',route('comparisons'));
      await expect(updates.getByRole('button',{name:apply})).toHaveCount(0);
      await captureScreen(planner,'awaiting-approval-'+example.domain,planner.locator('app-exercise-status-bar'));
      const baseline=await api('/baselines',{name:'Reviewed initial evidence',assumption_ids:[],
        committed_seq:(await api('/baselines/preview')).committed_seq});
      const plans=(await api('/options')).items;
      expect(plans.length).toBeGreaterThanOrEqual(2);
      const conditions={baseline_id:baseline.id,objective_id:(await api('/objectives')).items[0].id,
        horizon_xt:new Date(Date.parse(baseline.baseline_xt)+Math.max(60,draft.deadline_minutes+draft.delay_minutes)*60000).toISOString()};
      const ids:string[]=[];
      for(const option of plans.slice(0,2)){
        const run=await api('/runs',{...conditions,automatic_study:true,option_version_id:option.head.id});
        ids.push(run.id);
        await expect.poll(async()=>(await api('/runs/'+run.id)).status,{timeout:60_000}).toBe('succeeded');
      }
      await planner.goto(route('runs/'+ids[0]));
      const study=planner.getByRole('region',{name:'Automatic analysis'});
      await expect(study).toContainText('2,000 paired draws per plan',{timeout:120_000});
      await expect(planner.locator('app-battle-preview')).toBeVisible();
      await expect(battleButtons).toHaveCount(0);
      const openReplay=button(planner,'Plan timeline · '+(await api('/runs/'+ids[0])).option_name);
      await openReplay.click();
      const replay=dialog(planner);
      await expect(replay.getByRole('combobox',{name:'3D scene',exact:true})).toHaveValue('area');
      await expect(button(replay,'Play 3D battle')).toHaveCount(0);
      expect(errors).toEqual([]);
      await expect(replay.locator('app-exercise-scene')).toHaveAttribute('data-state','ready',{timeout:40_000});
      const map=replay.locator('app-activity-map svg');
      await expect(map).toBeVisible();
      expect(await map.evaluate(svg=>svg.getBoundingClientRect().height)).toBeGreaterThan(90);
      await button(replay,'Play').click();
      await expect.poll(async()=>Number(await replay.getByLabel('Replay time',{exact:true}).inputValue())).toBeGreaterThan(0);
      await button(replay,'Pause').click();
      await expect(button(replay,'Play')).toBeVisible();
      await captureScreen(planner,'creator-replay-'+example.domain);
      const area=replay.locator('app-exercise-scene');
      const slider=replay.getByLabel('Replay time',{exact:true});
      const time=await slider.inputValue();
      await area.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>{
        const loss=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
        if(!loss)throw new Error('The graphics recovery test requires a WebGL context loss extension.');
        loss.loseContext();
      });
      await expect(area).toHaveAttribute('data-state','fallback');
      await expect(area.locator('app-area-relief')).toBeVisible();
      await expect(slider).toHaveValue(time);
      await expect(map).toBeVisible();
      await button(replay,'Next event').click();
      await expect(slider).not.toHaveValue(time);
      const advanced=await slider.inputValue();
      await button(area,'Retry 3D').click();
      await expect(area).toHaveAttribute('data-state','ready',{timeout:40_000});
      await expect(slider).toHaveValue(advanced);
      await button(replay,'Return to results').click();
      // The dialog returns focus and scroll position on the next animation frame.
      // Wait for that handoff before scrolling to the sample disclosure.
      await expect(replay).toHaveCount(0);
      await expect(openReplay).toBeFocused();
      await study.getByText('Choose a sample for 3D replay',{exact:true}).click();
      const samples=study.getByRole('region',{name:'Sample replay'});
      await expect(samples).toBeVisible();
      const typical=samples.getByRole('button',{name:/Typical/});
      await expect(typical).toBeVisible();
      await typical.click();
      await expect(typical).toHaveAttribute('aria-pressed','true');
      await expect(study.getByLabel('Saved sample')).toHaveValue(/\S+/);
      const selected=await study.getByLabel('Saved sample').inputValue();
      expect(selected).toBeTruthy();
      await study.getByRole('button',{name:/Play in 3D /}).click();
      const swap=replay.getByLabel('Compare at this time');
      await expect(swap.locator('option')).toHaveCount(2);
      await expect(button(replay,'Play 3D battle')).toHaveCount(0);
      await expect(swap).toHaveValue(selected);
      const paired=await swap.locator('option').evaluateAll(options=>
        options.map(o=>(o as HTMLOptionElement).value));
      const other=paired.find(id=>id!==selected)!;
      expect(other).toBeTruthy();
      // The click can return before Angular paints the new event. Verify the
      // actual cursor and its time against the sealed baseline before swapping.
      const titleInReplay=replay.locator('.run-heading strong');
      const initialPlan=await titleInReplay.innerText();
      await expect(slider).toHaveValue('0');
      await button(replay,'Next event').click();
      await expect.poll(async()=>Number(await slider.inputValue())).toBeGreaterThan(0);
      const offset=await slider.inputValue();
      const localClock=(page:typeof planner,xt:number)=>page.evaluate(ms=>
        new Date(ms).toTimeString().slice(0,8),xt+firstPause.calendar_offset_ms);
      const instant=await localClock(planner,Date.parse(baseline.baseline_xt)+Number(offset)*60_000);
      await expect(slider).toHaveAttribute('aria-valuetext',instant);
      await expect(replay.locator('.count')).toHaveText(instant+' EX');
      const moment=await replay.locator('.count').innerText();
      const caseNo=(await replay.locator('header').innerText()).match(/Case \d+/)?.[0];
      expect(caseNo).toBeTruthy();
      await swap.selectOption(other);
      await expect(swap).toHaveValue(other);
      await expect(titleInReplay).not.toHaveText(initialPlan);
      await expect(slider).toHaveValue(offset);
      await expect(slider).toHaveAttribute('aria-valuetext',instant);
      await expect(replay.locator('header')).toContainText(caseNo!);
      await expect(replay.locator('.count')).toHaveText(moment);
      await button(replay,'Return to results').click();
      await expect(study.getByLabel('Saved sample')).toHaveValue(selected);
      expect((await api('/decisions')).items).toHaveLength(0);
      const comparison=await api('/comparisons',{name:'Generated exercise review',run_ids:ids,reference_run_id:ids[0]});
      await planner.goto(route('comparisons/'+comparison.id));
      await expect(planner.getByRole('heading',{name:'Generated exercise review'})).toBeVisible();
      await planner.locator('app-exercise-arena').scrollIntoViewIfNeeded();
      await expect(planner.locator('app-exercise-arena app-battle-preview')).toBeVisible();
      await expect(battleButtons).toHaveCount(0);
      await expect(planner.locator('app-decision-form')).toHaveCount(0);
      await expect(planner.locator('app-creator-launcher')).toHaveCount(0);
      const owner=await browser.newPage();
      const reference=ids[plans.findIndex((option:{is_reference:boolean})=>option.is_reference)]!;
      expect(reference).toBeTruthy();
      const projection=await api('/runs/'+reference);
      expect(projection.result_sha256).toBeTruthy();
      try{
        owner.on('pageerror',e=>errors.push(e.message));
        await login(owner,'planning-owner');
        await owner.goto(route('comparisons/'+comparison.id));
        const form=owner.locator('app-decision-form');
        await field(form,'primary_run_id').selectOption(reference);
        await field(form,'rationale').fill('Retain the established staffing profile for the exercise handover.');
        await field(form,'reconsider_condition').fill('Review if the equipment or personnel register changes.');
        await button(owner,'Review decision').click();
        await expect(dialog(owner)).toContainText(reference);
        await button(dialog(owner),'Record decision').click();
        await expect(owner.locator('app-decision-detail')).toContainText('Retain the established staffing profile');
      }finally{await owner.close();}
      const choices=(await api('/decisions')).items;
      expect(choices).toHaveLength(1);
      const decision=choices[0];
      expect(decision.primary_run_id).toBe(reference);
      const reviewPath='/decisions/'+decision.id+'/review';
      const reviewUrl=route('review')+'&decision='+decision.id;
      await planner.goto(reviewUrl);
      await expect(planner.getByLabel('Decision revision')).toHaveValue(decision.id);
      const launch=button(planner,'Play 3D battle · '+decision.plan_name);
      await expect(launch).toBeEnabled();
      await launch.press('Enter');
      const player=dialog(planner).locator('app-battle-player');
      await expect(player.locator('canvas')).toBeVisible({timeout:40_000});
      await expect(player).toContainText(projection.option_name+' v'+projection.version_no);
      await button(player,'Return to results').click();
      await expect(launch).toBeFocused();
      await expect(planner).toHaveURL(reviewUrl);
      expect((await api('/runs/'+reference)).result_sha256).toBe(projection.result_sha256);
      // Approval alone must not begin execution. Resume the generated exercise
      // from its first pause and verify the next stop before applying reports.
      expect((await api(reviewPath)).execution).toBeNull();
      await planner.goto(route('picture'));
      await updates.locator('summary').click();
      await expect(updates).toContainText('Plan approved');
      await expect(updates.getByRole('button',{name:apply})).toHaveCount(0);
      await captureScreen(planner,'awaiting-attempt-'+example.domain,planner.locator('app-exercise-status-bar'));
      await expect(button(controls,'Start')).toHaveCount(0);
      await startFeed('Resume');
      await expect.poll(async()=>(await api('/feed')).state,{timeout:95_000}).toBe('paused');
      const secondPause=await api('/feed');
      expect(secondPause.batch_no).toBeGreaterThan(firstPause.batch_no);
      expect(secondPause.calendar_offset_ms).toBe(firstPause.calendar_offset_ms);
      await expect(controls).toContainText('Batch '+secondPause.batch_no+' confirmed');
      await expect(button(controls,'Resume')).toBeEnabled();
      expect(Date.parse((await api('/feed')).clock_xt)-Date.parse(baseline.baseline_xt)).toBe(300_000);
      const pending=await api(reviewPath);
      expect(pending.execution.state).toBe('active');
      expect(pending.actual_finish_xt).toBeNull();
      await planner.goto(route('picture'));
      await expect(button(controls,'Resume')).toBeEnabled();
      await expect(button(controls,'Start')).toHaveCount(0);
      await expect(controls).toContainText('Batch '+secondPause.batch_no+' confirmed');
      await captureScreen(planner,'second-pause-'+example.domain,planner.locator('app-exercise-status-bar'));
      await updates.locator('summary').click();
      await expect(updates).toContainText(pending.execution.id.slice(0,8));
      await captureScreen(planner,'ready-to-apply-'+example.domain,planner.locator('app-exercise-status-bar'));
      await updates.getByRole('button',{name:apply}).click();
      await expect(dialog(planner)).toContainText(exercise.code);
      await expect(dialog(planner)).toContainText(pending.execution.id);
      await dialog(planner).getByRole('button',{name:apply}).click();
      await expect(updates).toContainText('4 reports imported');
      await expect(updates.getByRole('button',{name:apply})).toHaveCount(0);
      const outcome=await api(reviewPath);
      expect(outcome.execution).toMatchObject({id:pending.execution.id,run_id:reference,state:'completed'});
      expect(outcome.sources).toHaveLength(3);
      expect(outcome.actual_staff_min).toBeGreaterThan(0);
      expect(typeof outcome.objective_met).toBe('boolean');
      const reader=await browser.newPage();
      try{
        reader.on('pageerror',e=>errors.push(e.message));
        await login(reader,'planning-reviewer');
        await reader.goto(reviewUrl+'&execution='+pending.execution.id);
        const review=reader.locator('app-review-page');
        await expect(review).toContainText(outcome.actual_staff_min+' staff-minutes');
        await expect(review).toContainText(outcome.objective_met?'Objective met':'Objective missed');
        await expect(button(reader,'Plan timeline · '+decision.plan_name)).toBeVisible();
        await expect(reader.getByRole('button',{name:/^Play 3D battle/})).toHaveCount(0);
        await expect(button(reader,'Record decision')).toHaveCount(0);
        await captureScreen(reader,'creator-review-'+example.domain,review.locator('.compare-times'));
        await reader.reload();
        await expect(review.getByLabel('Execution attempt')).toHaveValue(pending.execution.id);
        await expect(review).toContainText((await localClock(reader,Date.parse(outcome.actual_finish_xt))).slice(0,5));
      }finally{await reader.close();}
      expect((await api('/runs/'+reference)).result_sha256).toBe(projection.result_sha256);
      expect((await api('/decisions')).items).toEqual(choices);
      expect(errors).toEqual([]);
    }finally{await planner.close();}
  });
}
