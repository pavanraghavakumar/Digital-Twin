import { expect, test } from '@playwright/test';
import { button, dialog, field, fits, link, login, prepare } from './planning-driver';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Uses only the disposable planning exercise and local journal.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:15_000});

test('an explicit live status affects a sealed projection, then offers a separate revision and rerun',async({page,browser})=>{
  test.setTimeout(190_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {get,post,url,project,plans}=await prepare(page);
  const actors=(await get('/information/actors')).items as {id:string;username:string}[];
  const actor_id=actors.find(item=>item.username==='planning-planner')!.id;
  const source=await post('/information/sources',{code:'OFFICE',name:'Schedule desk',actor_id,
    adapter:'business_v1',trust:90,interval_minutes:60});
  const report=(native_id:string,status:string)=>post('/information/reports',{reports:[{
    source_id:source.id,native_id,business_key:'STAFF-TEAM',quality:80,
    observed_at:new Date().toISOString(),values:{status},
  }]},source.version);
  await report('INITIAL','available');
  await page.goto(url('/information'));
  await page.locator('.record-row[data-key="STAFF-TEAM"]').click();
  const mapping=page.locator('app-availability-mapping');
  await mapping.getByRole('combobox',{name:'Exercise record'}).selectOption('TF-02');
  await button(mapping,'Map availability').click();
  await expect(mapping).toContainText('Mapped to TF-02');
  await captureScreen(page,'business-mapping',mapping);
  await link(mapping,'Continue to baselines').click();
  await button(page,'Capture baseline').click();
  await field(dialog(page),'name').fill('Live input');
  const choice=dialog(page).getByLabel('Use TF-02 from Live records');
  const save=async()=>{
    await expect(choice).not.toBeChecked();
    await choice.check();
    await button(dialog(page),'Review baseline').click();
    await expect(dialog(page)).toContainText('Freeze TF-02');
    await captureScreen(page,'business-capture');
    await button(dialog(page),'Save baseline').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/baseline=[^&]+/);
    return new URL(page.url()).searchParams.get('baseline')!;
  };
  const baseline_id=await save();
  const first=await get('/baselines/'+baseline_id);
  await expect(page.locator('app-baselines')).toContainText('Frozen live status');
  expect(JSON.stringify(first)).not.toContain('STAFF-TEAM');
  const original=await project(plans[0]!.option_version_id,{baseline_id});
  expect(original.completion_xt).toBeTruthy();
  const path=url('/runs/'+original.id);
  await page.goto(path);
  const bridge=page.locator('app-business-bridge');
  await expect(bridge).toContainText('1 linked');
  const other=await browser.newContext({viewport:{width:390,height:844}});
  try {
    const viewer=await other.newPage();
    viewer.on('pageerror',e=>errors.push(e.message));
    await login(viewer,'planning-viewer');
    await viewer.goto(path);
    const readOnly=viewer.locator('app-business-bridge');
    await expect(readOnly).toContainText('1 linked');
    await other.setOffline(true);
    await report('UPDATE','unavailable');
    await expect(bridge).toContainText('Live evidence changed');
    await other.setOffline(false);
    await expect(readOnly).toContainText('Live evidence changed',{timeout:20_000});
    await expect(readOnly.getByRole('button',{name:/Revise baseline/})).toHaveCount(0);
    await fits(viewer);
    await captureScreen(viewer,'business-alert',readOnly);
  } finally {await other.close();}
  await page.reload();
  await captureScreen(page,'business-alert',bridge);
  await button(bridge,'Revise baseline and rerun').click();
  const revised=await save();
  expect(revised).not.toBe(baseline_id);
  await expect(page).toHaveURL(/rerun=/);
  await page.reload();
  const run=button(page,'Run revised simulation');
  await expect(run).toBeEnabled();
  await captureScreen(page,'business-rerun');
  await run.click();
  await expect(page).toHaveURL(/\/runs\/[^?]+\?/);
  const id=new URL(page.url()).pathname.split('/').at(-1)!;
  expect(id).not.toBe(original.id);
  await expect.poll(async()=>(await get('/runs/'+id)).status,{timeout:45_000}).toBe('succeeded');
  const latest=await get('/runs/'+id);
  expect(latest.baseline_id).toBe(revised);
  expect(latest.option_version_id).toBe(original.option_version_id);
  expect(latest.completion_xt).toBeNull();
  expect(latest.activities.some((a:{delay_cause:string})=>a.delay_cause==='unavailable:TF-02')).toBeTruthy();
  expect((await get('/baselines/'+baseline_id)).content_sha256).toBe(first.content_sha256);
  expect((await get('/runs/'+original.id)).result_sha256).toBe(original.result_sha256);
  expect(errors).toEqual([]);
});
