import { expect, test } from '@playwright/test';
import type { GetBatchAnalysisResponse, GetRehearsalResponse } from '../src/app/core/openapi';
import { button, dialog, login, prepare, press, reset } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'], 'Only the disposable North Hall database can be changed.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:45_000});

test('Rehearsal conflicts, delayed replay and cancellation preserve saved evidence',async({page})=>{
  test.setTimeout(240_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {get,post,url,conditions,fast,lean}=await prepare(page);
  const area=page.locator('app-analysis');
  const event=(await get('/event-templates')).items.find((t:{name:string})=>t.name==='Seven-minute handover');
  const injection=await post('/injections',{event_template_id:event.id,baseline_id:conditions.baseline_id,
    at_xt:new Date(Date.parse(lean.baseline_xt)+300_000).toISOString(),horizon_xt:conditions.horizon_xt});
  const study=await post('/rehearsals',{...conditions,option_version_id:lean.option_version_id,injection_id:injection.id});
  const path='/rehearsals/'+study.id;
  await page.goto(url(path));
  await expect(area).toContainText('10:02',{timeout:45_000});
  await expect(area).toContainText('REPORT → INSPECT → '+injection.id);
  await expect(area).toContainText('event at 09:35 EX');
  await area.getByLabel('Revised version').selectOption({label:'Fast v1'});
  // Hold the UI request while a second real write wins. The API supplies
  // the conflict, current version and replacement evidence.
  await page.route('**'+path+'/revision',async route=>{
    await post(path+'/revision',{option_version_id:fast.option_version_id},study.version);
    await route.continue();
  },{times:1});
  const failure=page.waitForResponse(r=>r.url().endsWith(path+'/revision')&&r.status()===409);
  await press(button(area,'Rehearse revision'));
  expect((await (await failure).json()).code).toBe('VERSION_CONFLICT');
  await expect(area).toContainText('Another action changed this study');
  await expect(area).toContainText('09:57',{timeout:45_000});
  await expect(area.getByLabel('Revised version')).toHaveCount(0);
  const saved:GetRehearsalResponse=await get(path);
  expect(saved.attempts['revised']).toHaveLength(1);
  for(const run of [saved.affected,saved.revised!])expect(run.conditions['injection_id']).toBe(injection.id);
  await page.reload();
  await expect(area).toContainText('148 staff-min');
  // Check the first narrow layout as well as the settled Angular menu.
  // Desktop navigation must not occupy a phone-width viewport for a frame.
  for(const width of [360, 1440, 320, 960, 961, 360, 1440]){
    await page.setViewportSize({width,height:820});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width<=960)await expect(button(page,'Open navigation')).toBeVisible();
    else await expect(page.locator('aside.side')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const launch=button(area,'Play in 3D · Lean with event');
  await press(launch);
  const box=dialog(page);
  await expect(box.getByLabel('Compare at this time').locator('option')).toHaveCount(3);
  await expect(box.locator('p.notice').filter({hasText:'Saved result'})).toContainText('10:02');
  await press(button(box,'Return to results'));
  await expect(launch).toBeFocused();
  await expect(area).toContainText('09:57');

  const sample=await post('/case-sets/sample',{name:'Incomplete inspection',count:1000,seed:902,
    ranges:[{kind:'duration',code:'INSPECT',unit:'min',distribution:'fixed',value:90}]});
  const batch=await post('/batches',{...conditions,case_set_id:sample.id,option_version_ids:[lean.option_version_id]});
  const runs='/batches/'+batch.id;
  await page.goto(url(runs));
  const reason=area.getByLabel('Reason for cancellation');
  await reason.fill('short');
  await press(button(area,'Cancel batch'));
  await expect(reason).toBeFocused();
  await expect(area).toContainText('at least 10 characters');
  await reason.fill('End the outstanding duration study');
  await press(button(area,'Cancel batch'));
  await expect(button(dialog(page),'Cancel')).toBeFocused();
  const cancel=page.waitForResponse(r=>r.url().endsWith(runs+'/cancel')&&r.request().method()==='POST',{timeout:45_000});
  await press(button(dialog(page),'Cancel batch'));
  expect((await cancel).status()).toBe(200);
  await expect(area).toContainText('Outstanding cases cancelled',{timeout:45_000});
  await expect(area.getByRole('heading',{name:'Paired case study'})).toBeFocused();
  const result:GetBatchAnalysisResponse=await get(runs+'/analysis');
  expect(result.cancelled).toBeGreaterThan(0);
  expect(result.evaluated+result.cancelled).toBe(sample.count);
  expect(result.evaluated).toBe(result.incomplete);
  expect(result.cells.every(c=>!c.retryable)).toBe(true);
  await expect(area).toContainText('No completed observations');
  await area.getByLabel('Result status').selectOption('cancelled');
  await expect(area).toContainText('of '+result.cancelled+' results');
  await expect(button(area,'Retry failed case')).toHaveCount(0);
  await press(button(page,'Sign out'));
  await expect(page).toHaveURL(/\/login/);
  await login(page,'planning-planner');
  await page.goto(url(runs));
  await expect(area).toContainText(result.cancelled+' cancelled');
  await expect(button(area,'Cancel batch')).toHaveCount(0);
  await expect(area).toContainText(result.alternatives[0]!.attainment.label);
  expect(errors).toEqual([]);
  await reset(page);
});
