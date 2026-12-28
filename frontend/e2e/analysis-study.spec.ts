import { expect, test } from '@playwright/test';
import { button, dialog, field, fits, link, login, openVersions, prepare, press, reset } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'], 'Only the disposable North Hall database can be changed.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:45_000});

test('Inspection changes, aligned playback, no-effect rehearsal and viewer access',async({page,browser})=>{
  test.setTimeout(240_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {ready,fast,lean,url,get}=await prepare(page);
  const area=page.locator('app-analysis');
  await page.goto(url('/analysis'));
  await page.setViewportSize({width:360,height:800});
  await field(area,'baseline_id').selectOption(ready.id);
  const picker=await openVersions(page);
  await picker.getByRole('checkbox',{name:/Fast/}).check();
  await picker.getByRole('checkbox',{name:/Lean/}).check();
  await press(button(picker,'Done'));
  await expect(area.getByRole('button',{name:/^Option versions/})).toBeFocused();
  await expect(area.getByLabel('Shared case set')).not.toHaveValue('');
  await press(button(area,'Run paired cases'));
  await expect(area).toContainText('Met in 3 of 5 tested cases',{timeout:45_000});
  const sensitivity=area.locator('section').filter({has:page.getByRole('heading',{name:'Inspection sensitivity'})});
  for(const expected of ['09:50','09:55','09:56','10:01','4 min early','1 min late','effort change 24 staff-min','effort change 12 staff-min']){
    await expect(sensitivity).toContainText(expected);
  }
  await area.getByLabel('Find case').fill('C4');
  await area.getByLabel('Result status').selectOption('succeeded');
  await fits(page);
  const launch=button(area,'Play in 3D · Fast inspection sensitivity');
  await press(launch);
  const box=dialog(page);
  const choose=box.getByLabel('Compare at this time');
  await expect(choose.locator('option')).toHaveCount(4);
  await box.getByLabel('Replay time').evaluate((input:HTMLInputElement)=>{
    input.value='20';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  for(const [index,name,delay,finish] of [[0,'Fast',0,'09:50'],[1,'Fast',6,'09:56'],[2,'Lean',0,'09:55'],[3,'Lean',6,'10:01']] as const){
    await choose.selectOption({index});
    await expect(box.locator('header')).toContainText(name);
    await expect(box.locator('header')).toContainText('INSPECT +'+delay+' min');
    await expect(box.locator('.count')).toContainText('09:50:00');
    await expect(box.locator('p.notice').filter({hasText:'Saved result'})).toContainText(finish);
  }
  await press(button(box,'Return to results'));
  await expect(launch).toBeFocused();
  await expect(area.getByLabel('Find case')).toHaveValue('C4');
  await expect(area.getByLabel('Result status')).toHaveValue('succeeded');
  await page.goto(url('/runs/'+lean.id));
  await press(link(page,'Rehearse this version'));
  await expect(field(area,'baseline_id')).toHaveValue(ready.id);
  await openVersions(page);
  await expect(picker.getByRole('checkbox',{name:/Lean/})).toBeChecked();
  await press(button(picker,'Done'));
  await area.getByLabel('Prepared event').selectOption({label:'Seven-minute handover'});
  const offset=area.getByLabel('Minutes from baseline',{exact:true});
  await offset.fill('61');
  await press(button(area,'Rehearse one option'));
  await expect(offset).toBeFocused();
  await expect(area).toContainText('between 0 and 60');
  await offset.fill('30');
  await press(button(area,'Rehearse one option'));
  await expect(area).toContainText('did not change the original activity timeline',{timeout:45_000});
  const saved=page.url();
  await page.reload();
  await expect(area).toContainText('Event effect · No Effect');
  await expect(area.getByLabel('Revised version')).toBeVisible();
  await fits(page);
  const viewer=await browser.newPage({viewport:{width:360,height:800}});
  try{
    await login(viewer,'planning-viewer');
    await viewer.goto(saved);
    await expect(viewer.locator('app-analysis')).toContainText('did not change the original activity timeline');
    await expect(viewer.getByLabel('Revised version')).toHaveCount(0);
    await expect(button(viewer,'Retry failed run')).toHaveCount(0);
  }finally{await viewer.close();}
  for(const original of [fast,lean])expect((await get('/runs/'+original.id)).result_sha256).toBe(original.result_sha256);
  expect((await get('/decisions')).total).toBe(0);
  expect(errors).toEqual([]);
  await reset(page);
});
