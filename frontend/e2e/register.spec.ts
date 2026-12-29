import { randomUUID } from 'node:crypto';
import { openAssignedExercises } from './landing';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { GetAreaLayersResponse, ListAreasResponse } from '../src/app/core/openapi';

// These checks insert reports and need their own expanded North Hall, never the operator's store.
test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_E2E_REGISTER']!=='1',
  'Run this spec alone with AIMI_E2E_REGISTER=1 and a disposable server.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:15_000});

async function login(page:Page,user:string){
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).press('Enter');
  await openAssignedExercises(page);
}

test('six local profile layers keep matched, corrected and unresolved evidence across keyboard toggles and disconnection',async({browser})=>{
  test.setTimeout(120_000);
  const author=await browser.newContext(),reader=await browser.newContext({viewport:{width:360,height:800}});
  try{
    const write=await author.newPage(),view=await reader.newPage();
    const errors:string[]=[];
    for(const [page,user] of [[write,'training-planner'],[view,'training-viewer']] as const){
      page.on('pageerror',e=>errors.push(e.message));
      await login(page,user);
      await page.locator('.exercise-row').filter({hasText:'Cloud Field'}).getByRole('link',{name:'Training areas'}).click();
      await expect(page.locator('#geo-title')).toHaveText('Cloud Field');
      await expect(page.locator('app-synthetic-layers')).toContainText('No profile reports');
    }
    const layers=view.locator('app-synthetic-layers');
    await expect(layers.getByText('Import authored profiles')).toHaveCount(0);
    await write.getByText('Import authored profiles',{exact:true}).click();
    const publication=write.waitForResponse(r=>r.url().endsWith('/reports')&&r.request().method()==='POST');
    await write.getByLabel('Fictional profile file').setInputFiles(resolve('../fixtures/profiles/cloud-field.v1.json'));
    const receipt=await (await publication).json();
    expect(receipt.accepted).toHaveLength(7);
    expect(receipt.unresolved).toHaveLength(1);
    expect(receipt.rejected).toEqual([]);
    const reports=layers.locator('.layer-list button');
    await expect(reports).toHaveCount(8);
    const catalogue=await reports.allTextContents();
    await reports.filter({hasText:'OFFLINE-UNMATCHED-1'}).press('Enter');
    await expect(layers).toContainText('Unresolved ·');
    await reports.filter({hasText:'OFFLINE-LATE-1'}).press('Enter');
    await expect(layers).toContainText('Exact exercise reference POST-01 linked 3 profile reports');
    await expect(layers).toContainText('13:59:00');
    await expect(layers).not.toContainText('Conflicting profile reports');
    await expect(layers.getByRole('img')).toBeVisible();
    const controls=layers.getByRole('checkbox');
    await expect(controls).toHaveCount(6);
    const base='/api/v1/dt/exercises/'+new URL(view.url()).pathname.split('/')[3];
    // A client using the documented area endpoint must see the same receipts,
    // including the non-positional and unmatched reports in the existing UI.
    const areas=await view.request.get(base+'/areas');
    expect(areas.ok()).toBe(true);
    const cloud=(await areas.json() as ListAreasResponse).items.find(area=>area.code==='CLOUD');
    expect(cloud).toBeDefined();
    const response=await view.request.get(base+'/areas/'+cloud!.id+'/layers');
    expect(response.ok()).toBe(true);
    const area=await response.json() as GetAreaLayersResponse;
    expect(area.total).toBe(catalogue.length);
    expect(area.legend).toHaveLength(6);
    for(const [index,report] of area.items.entries()){
      expect(catalogue[index]).toContain(report.external_ref);
      expect(catalogue[index]).toContain(report.source);
    }
    for(const entry of area.legend){
      await expect(layers.getByRole('checkbox',{name:entry.label,exact:true})).toHaveCount(1);
      expect(entry.reports).toEqual(area.items.filter(r=>r.profile.layer===entry.layer).length);
    }
    const summary=async()=>{const response=await view.request.get(base+'/summary');expect(response.ok()).toBe(true);return response.json();};
    const before=await summary();
    await reader.setOffline(true);
    for(const control of await controls.all()){
      await control.press('Space');
      await expect(control).not.toBeChecked();
      await expect(control).toBeFocused();
    }
    await expect(reports).toHaveCount(0);
    await expect(layers).toContainText('Selected layer hidden. Evidence retained.');
    for(const control of await controls.all())await control.press('Space');
    await expect(reports).toHaveCount(8);
    expect(await reports.allTextContents()).toEqual(catalogue);
    await reader.setOffline(false);
    await expect(layers).toContainText('POST-01 linked 3 profile reports');
    await layers.getByRole('button',{name:/Original OFFLINE-LATE-1/}).press('Enter');
    await expect(view.getByRole('dialog')).toContainText('POST-01');
    await view.getByRole('dialog').getByRole('button',{name:'Close'}).press('Enter');
    const after=await summary();
    expect([after.total,after.counts,after.committed_seq]).toEqual([before.total,before.counts,before.committed_seq]);
    expect(await view.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  }finally{await author.close();await reader.close();}
});

test('1,000-record keyboard navigation restores a focused late page after a transfer and links all three totals',async({page})=>{
  test.setTimeout(150_000);
  await login(page,'north-planner');
  await page.getByRole('link',{name:'Open picture',exact:true}).click();
  const form=page.locator('app-record-filter');
  const choose=(key:string)=>form.locator('[formControlName="'+key+'"]');
  const apply=()=>form.getByRole('button',{name:'Apply',exact:true}).press('Enter');
  const viewport=page.getByRole('region',{name:'Matching records'});
  const loaded=page.locator('app-virtual-records .range-info');
  const groups=page.locator('app-site-overview .area-link');
  // Group order is based on the installation's generated area IDs.
  const areaTotals=async()=>(await groups.allInnerTexts()).map(value=>value.trim()).sort();
  const row=(ref:string)=>viewport.locator('.virtual-record').filter({hasText:ref});
  const batches:string[][]=[];
  page.on('response',async response=>{
    const url=new URL(response.url());
    if(!response.ok()||!url.pathname.endsWith('/records')||url.searchParams.get('ref_prefix')!=='F11-')return;
    const data=await response.json();
    batches.push(data.items.map((item:{exercise_ref:string})=>item.exercise_ref));
  });
  await choose('match').selectOption('ref_prefix');
  await choose('q').fill('F11-');
  await apply();
  await expect(loaded).toContainText('1000 matching');
  await expect.poll(areaTotals).toEqual(['FIRST · 400','SECOND · 350','THIRD · 250']);
  await expect(row('F11-0000')).toBeVisible();
  for(let count=50;count<1000;count+=100){
    await viewport.press('End');
    await expect(loaded).toContainText(Math.min(count+100,1000)+' loaded');
  }
  await viewport.press('End');
  await expect(row('F11-0999')).toBeInViewport();
  const expected=Array.from({length:1000},(_,i)=>'F11-'+String(i).padStart(4,'0'));
  await expect.poll(()=>batches.flat().length).toBe(1000);
  expect(batches.flat()).toEqual(expected);
  await row('F11-0998').focus();
  const offset=await viewport.evaluate(el=>el.scrollTop);
  const url=new URL(page.url());
  const me=await (await page.request.get('/api/v1/auth/me')).json();
  const endpoint='/api/v1/dt/exercises/'+url.pathname.split('/')[3]+'/reports';
  const response=await page.request.post(endpoint,{
    headers:{'X-CSRF-Token':me.csrf_token,'X-Generation':url.searchParams.get('generation')!,'Idempotency-Key':randomUUID()},
    data:[{data_origin:'synthetic',source:'STF-1',external_ref:'F11-TRANSFER',shared_ref:'F11-0000',
      observed_xt:'2026-12-25T09:00:00Z',values:{area:'SECOND'}}],
  });
  expect(response.ok()).toBe(true);
  expect((await response.json()).accepted).toHaveLength(1);
  const totals=['FIRST · 399','SECOND · 351','THIRD · 250'];
  await expect.poll(areaTotals).toEqual(totals);
  await expect(row('F11-0998')).toBeFocused();
  await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBe(offset);
  await expect(choose('q')).toHaveValue('F11-');
  for(const title of totals){
    await groups.filter({hasText:title}).press('Enter');
    await expect(loaded).toContainText(title.split(' · ')[1]+' matching');
    await choose('area_id').selectOption('');
    await apply();
    await expect.poll(areaTotals).toEqual(totals);
  }
  await choose('match').selectOption('exercise_ref');
  await choose('q').fill('F11-0000');
  await choose('area_id').selectOption({label:'SECOND'});
  await choose('record_type').selectOption('facility');
  await choose('availability').selectOption('unknown');
  await choose('freshness').selectOption('unreported');
  await apply();
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.picture-table')).toContainText('F11-0000');
  await page.locator('app-area-changes summary').press('Enter');
  const entry=page.locator('app-area-changes article').filter({hasText:'F11-0000'});
  await expect(entry).toContainText('Position cleared');
  await entry.getByRole('button',{name:'Original report'}).press('Enter');
  await expect(page.getByRole('dialog')).toContainText('F11-TRANSFER');
});
