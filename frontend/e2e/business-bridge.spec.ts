import { expect, test } from '@playwright/test';
import type { Accepted, Run, Source } from '../src/app/core/openapi';
import { button, dialog, field, fits, link, login, prepare, reset } from './planning-driver';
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
  const register=(code:string,name:string):Promise<Source>=>post('/information/sources',{code,name,actor_id,
    adapter:'business_v1',trust:90,interval_minutes:60});
  const report=async(source:Source,native_id:string,status:'available'|'unavailable')=>{
    const receipt:Accepted=await post('/information/reports',{reports:[{
      source_id:source.id,native_id,business_key:'STAFF-TEAM',quality:80,
      observed_at:new Date().toISOString(),values:{status},
    }]},source.version);
    expect(receipt).toMatchObject({accepted:1,items:[{native_id,result:'accepted'}]});
    return receipt.items[0]!.record_id;
  };
  const office=await register('OFFICE','Schedule desk');
  const record=await report(office,'INITIAL','available');
  expect(record).toBeTruthy();
  const live=page.getByRole('region',{name:'Live availability'});
  const totals=page.getByRole('group',{name:'Availability totals'});
  const checkPicture=async(count:number)=>{
    await page.goto(url('/picture'));
    await expect(live.locator('header')).toContainText(count+' linked · Live');
    await expect(totals).toBeVisible();
    const cards=await totals.boundingBox(),panel=await live.boundingBox();
    expect(panel!.y-(cards!.y+cards!.height)).toBeGreaterThanOrEqual(12);
    await fits(page);
  };
  await checkPicture(0);
  await expect(live).toContainText('Link a live status');
  await link(live,'Review live records').click();
  await expect(page).toHaveURL(url('/information'));
  await page.locator('.record-row[data-key="STAFF-TEAM"]').click();
  const mapping=page.locator('app-availability-mapping');
  await mapping.getByRole('combobox',{name:'Exercise record'}).selectOption('TF-02');
  await button(mapping,'Map availability').click();
  await expect(mapping).toContainText('Mapped to TF-02');
  await captureScreen(page,'business-mapping',mapping);
  await checkPicture(1);
  await expect(live).not.toContainText('Link a live status');
  await live.locator('summary').press('Enter');
  await expect(live.locator('article')).toContainText('Live Available');
  await expect(live.locator('article')).toContainText('Quality 80/100');
  const observed=live.locator('article time');
  const timestamp=await observed.getAttribute('datetime');
  expect(timestamp).toBeTruthy();
  await expect(observed).toHaveText(new Date(timestamp!).toISOString().replace('T',' ').replace('Z',' UTC'));
  await captureScreen(page,'picture-live-status',live);
  await link(live,'Inspect STAFF-TEAM history').click();
  await expect(mapping).toContainText('Mapped to TF-02');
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
  const availability=page.locator('app-baselines app-business-bridge');
  await expect(availability).toBeVisible();
  expect(await availability.evaluate(el=>el.nextElementSibling!.getBoundingClientRect().top-el.getBoundingClientRect().bottom))
    .toBeGreaterThanOrEqual(16);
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
    const missReport=async(source:Source,native:string,status:'available'|'unavailable',notice:string)=>{
      // An open EventSource can survive network emulation. Check that the viewer
      // retired it before publishing, then require a fresh snapshot and live stream.
      const channel=readOnly.locator('header');
      await expect(channel).toContainText('1 linked · Live');
      await other.setOffline(true);
      await expect(readOnly).toContainText('Reconnecting to Live records');
      expect(await report(source,native,status)).toBe(record);
      await expect(bridge).toContainText(notice);
      await expect(readOnly).not.toContainText(notice);
      await other.setOffline(false);
      await expect(readOnly).toContainText(notice,{timeout:20_000});
      await expect(channel).toContainText('1 linked · Live',{timeout:20_000});
      await expect(readOnly.getByRole('button',{name:/Revise baseline/})).toHaveCount(0);
    };
    await missReport(office,'UPDATE','unavailable','Live evidence changed');
    for(const panel of [bridge,readOnly]){
      await expect(panel.locator('article')).toContainText('Frozen Known Available');
      await expect(panel.locator('article')).toContainText('Live Unavailable');
    }
    await fits(viewer);
    await captureScreen(viewer,'business-alert',readOnly);

    await page.reload();
    await captureScreen(page,'business-alert',bridge);
    await button(bridge,'Revise baseline and rerun').click();
    const revised=await save();
    expect(revised).not.toBe(baseline_id);
    const second=await get('/baselines/'+revised);
    expect(second.content_sha256).not.toBe(first.content_sha256);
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
    const latest:Run=await get('/runs/'+id);
    expect(latest.baseline_id).toBe(revised);
    expect(latest.option_version_id).toBe(original.option_version_id);
    expect(latest.objective_id).toBe(original.objective_id);
    expect(latest.resources).toEqual(original.resources);
    expect(latest.deadline_xt).toBe(original.deadline_xt);
    expect(latest.case_id).toBe(original.case_id);
    const duration=(r:Run)=>Date.parse(r.horizon_xt)-Date.parse(r.baseline_xt);
    expect(duration(latest)).toBe(duration(original));
    expect(latest.completion_xt).toBeNull();
    expect(latest.activities.some(a=>a.delay_cause==='unavailable:TF-02')).toBeTruthy();

    await viewer.goto(url('/runs/'+id));
    for(const participant of [page,viewer]){
      await expect(participant.locator('app-run-result .evidence-strip')).toContainText(second.name);
      await expect(participant.locator('app-run-result .measure-grid')).toContainText('No finish');
    }
    const roster=await register('ROSTER','Staffing desk');
    const conflict='Resolve outstanding conflicts first.';
    await missReport(roster,'DISPUTE','available',conflict);
    for(const panel of [bridge,readOnly]){
      await expect(panel.locator('article')).toContainText('Frozen Known Unavailable');
      await expect(panel.getByText(conflict,{exact:true})).toBeVisible();
    }
    await fits(viewer);
    await captureScreen(viewer,'business-conflict',readOnly);
    await button(bridge,'Revise baseline and rerun').click();
    await expect(dialog(page)).toContainText(conflict);
    await expect(choice).toBeDisabled();
    await expect(choice).not.toBeChecked();
    await button(dialog(page),'Cancel').click();
    await expect(dialog(page)).toHaveCount(0);
    await page.reload();
    await expect(bridge.getByText(conflict,{exact:true})).toBeVisible();
    expect((await get('/baselines/'+baseline_id)).content_sha256).toBe(first.content_sha256);
    expect((await get('/baselines/'+revised)).content_sha256).toBe(second.content_sha256);
    for(const saved of [original,latest]){
      const reopened:Run=await get('/runs/'+saved.id);
      expect(reopened.input_sha256).toBe(saved.input_sha256);
      expect(reopened.result_sha256).toBe(saved.result_sha256);
    }
  } finally {await other.close();}
  expect(errors).toEqual([]);
  // The planning and North Hall accounts share the same disposable exercise.
  // Leave it at the opening snapshot after all frozen-evidence checks have passed.
  await reset(page);
});
