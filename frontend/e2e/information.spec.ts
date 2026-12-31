import { expect, test, type Page } from '@playwright/test';
import { openAssignedExercises, openExercisePage } from './landing';
import { captureScreen } from './screen-capture';
import { AxeBuilder } from '@axe-core/playwright';

// Disposable local data only. Never publish reports or credentials to an external workspace.
test.skip(!!process.env['AIMI_BASE_URL'],'Requires a local disposable scope and companion journal.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:15_000});
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
const field=(p:Page,name:string)=>['Intake method','Authorised writer','Reporting source','Reported status','Supporting report','Match'].includes(name)
  ? p.getByRole('combobox',{name,exact:true}):p.getByLabel(name,{exact:true});
async function enter(page:Page,role:'planner'|'viewer'){
  await page.goto('/login');
  await field(page,'Username').fill('planning-'+role);
  await field(page,'Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  await page.getByRole('link',{name:'Open picture',exact:true}).click();
  await expect(page.locator('app-picture')).toBeVisible();
  await openExercisePage(page,'Live records');
  await expect(page.locator('.info-stream')).toHaveAttribute('data-live','true');
  await expect(page.locator('body')).not.toContainText('SYNTHETIC DATA');
}
async function register(p:Page,code:string,enterprise=false){
  await field(p,'Source code').fill(code);
  await field(p,'Source name').fill('Office '+code);
  if(enterprise){
    await field(p,'Intake method').selectOption('business_v1');
    await field(p,'Authorised writer').selectOption({label:'planning-planner'});
  }
  await button(p,'Register source').click();
  const item=p.locator('[data-source="'+code+'"]');
  await expect(item).toBeVisible();
  return (await item.getAttribute('data-source-id'))!;
}
test('filters open from the visible field, with no stray clicks from label, gap or neighbouring input',async({page})=>{
  await enter(page,'viewer');
  const filters=page.getByRole('region',{name:'Filter live records'});
  await expect(filters.locator('select')).toHaveCount(4);
  test.skip(!await page.evaluate(()=>CSS.supports('selector(select:open)')&&
    getComputedStyle(document.querySelector('select[name=match]')!).appearance==='base-select'),
    'Popup visibility requires a browser with a customisable native picker');
  const opened=page.locator('select:open');
  for(const viewport of [{width:1536,height:800},{width:390,height:844}]){
    await page.setViewportSize(viewport);
    await filters.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await expect.poll(()=>filters.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const clear=filters.getByRole('button',{name:'Clear filters'});
    await expect(clear).toHaveCSS('border-top-style','solid');
    await expect(clear).not.toHaveCSS('border-top-color','rgba(0, 0, 0, 0)');
    const key=filters.locator('input[name=key]');
    await key.fill('test');
    await clear.click();
    await expect(key).toHaveValue('');
    for(const name of ['match','status','age','conflict']){
      const control=filters.locator('select[name="'+name+'"]');
      const label=control.locator('..');
      const old=await control.inputValue();
      await label.click({position:{x:8,y:7}});
      await expect(control).toBeFocused();
      await expect(opened).toHaveCount(0);
      const {width,height}=(await control.boundingBox())!;
      await label.click({position:{x:width-8,y:8}});
      await expect(opened).toHaveCount(0);
      for(const x of [12,width*.6,width-14]){
        await control.click({position:{x,y:height/2}});
        await expect(opened).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(opened).toHaveCount(0);
      }
      await control.press('Space');
      await expect(opened).toHaveCount(1);
      await filters.locator('input[name=key]').click();
      await expect(opened).toHaveCount(0);
      await expect(control).toHaveValue(old);
    }
  }
});
test('operational reports reconcile across sessions, replay at receipt, respect source grants and retain evidence',async({browser},testInfo)=>{
  test.setTimeout(150000);
  // Repetitions share a journal. Keep the first run's disabled source and
  // immutable receipts intact without inheriting them in subsequent runs.
  const suffix=testInfo.repeatEachIndex || testInfo.retry
    ? '-'+testInfo.repeatEachIndex+'-'+testInfo.retry : '';
  const key='STORE-01'+suffix;
  const partner='PARTNER'+suffix;
  const row=(p:Page)=>p.locator(`app-information .record-row[data-key="${key}"]`);
  const marker=(p:Page)=>p.locator(`app-information .map-point[data-key="${key}"]`);
  const a=await browser.newContext(),b=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Kolkata'});
  const writer=await a.newPage(),viewer=await b.newPage();
  const errors:string[]=[];
  try{
    for(const page of [writer,viewer])page.on('pageerror',e=>errors.push(e.name+': '+e.message.slice(0,180)));
    await enter(writer,'planner');await enter(viewer,'viewer');
    if(!suffix){
      await expect(viewer.locator('app-site-evidence li')).toHaveCount(3);
      await expect(viewer.locator('app-site-evidence')).toContainText('synthetic exercise data');
      await expect(viewer.locator('[data-information-seq] app-site-evidence')).toHaveCount(0);
    }
    const verified = viewer.locator('app-information app-load-status time').first();
    await expect(verified).toHaveAttribute('datetime',/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(await verified.evaluate(el => {
      const stamp = new Date(el.getAttribute('datetime')!);
      return stamp.toISOString().slice(11,19)+' UTC' === el.textContent?.trim() &&
        Math.abs(stamp.getTime()-Date.now()) < 60000;
    })).toBe(true);
    await expect(viewer.getByText('Submit information',{exact:true})).toHaveCount(0);
    await expect(button(viewer,'Register source')).toHaveCount(0);
    await writer.locator('summary').filter({hasText:'Sources and report history'}).click();
    const office=await register(writer,'OFFICE'+suffix);
    const business=await register(writer,partner,true);
    await writer.locator('summary').filter({hasText:'Submit information'}).click();
    await field(writer,'Reporting source').selectOption(office);
    await field(writer,'Report business key').fill(key);
    await field(writer,'Native report ID').fill('A-001');
    await field(writer,'Reported status').selectOption('available');
    await field(writer,'Reported area').fill('EAST');
    await field(writer,'X (metres)').fill('8');
    await field(writer,'Y (metres)').fill('12');
    await field(writer,'Capacity').fill('0');
    await button(writer,'Submit report').click();
    await expect(writer.getByText(/1 accepted/)).toBeVisible();
    await expect(row(viewer)).toHaveAttribute('data-status','available');
    await expect(marker(viewer)).toHaveAttribute('data-status','available');
    await expect(viewer.locator('app-site-evidence')).toHaveCount(0);
    await row(viewer).click();
    await expect(viewer.locator('.info-detail')).toContainText('A-001');
    await captureScreen(viewer,'information-evidence');
    const first=(await viewer.locator('[data-information-seq]').getAttribute('data-information-seq'))!;
    // Keep the same DOM node focused while the writer publishes two new receipts.
    await row(viewer).focus();
    await b.setOffline(true);
    await expect(viewer.locator('.info-stream')).toHaveAttribute('data-live','false');
    for (const name of ['SECOND','THIRD']){
      await register(writer,name+suffix);
    }
    const receipt=writer.locator('[data-information-seq]');
    await expect(receipt).not.toHaveAttribute('data-information-seq',first);
    const after=(await receipt.getAttribute('data-information-seq'))!;
    await b.setOffline(false);
    await expect(viewer.locator('.info-stream')).toHaveAttribute('data-live','true');
    await expect(viewer.locator('[data-information-seq]')).toHaveAttribute('data-information-seq',after);
    await expect(row(viewer)).toHaveCount(1);
    await expect(row(viewer)).toBeFocused();
    await expect(marker(viewer)).toHaveCount(1);
    await field(writer,'Reporting source').selectOption(business);
    const file=field(writer,'Business JSON file');
    const load=(source_id:string)=>file.setInputFiles({name:'business.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({adapter:'business_v1',reports:[{source_id,business_key:key,native_id:'B-002',
        observed_at:new Date().toISOString(),quality:85,values:{status:'limited'}}]}))});
    await load(office);
    await expect(writer.getByText(/Choose a local business_v1/)).toBeVisible();
    await expect(button(writer,'Submit business file')).toBeDisabled();
    await load(business);
    await button(writer,'Submit business file').click();
    await expect(row(viewer)).toHaveAttribute('data-status','limited');
    await expect(marker(viewer)).toHaveAttribute('data-status','limited');
    await expect(viewer.locator('.info-detail')).toHaveAttribute('data-status','limited');
    await expect(viewer.locator('.info-detail')).toContainText('B-002');
    await expect(button(viewer,'Resolve Status')).toHaveCount(0);
    await row(writer).click();
    await button(writer,'Resolve Status').click();
    await field(writer,'Supporting report').selectOption({label:(await field(writer,'Supporting report').locator('option').filter({hasText:'A-001'}).innerText()).trim()});
    await field(writer,'Resolution reason').fill('Confirmed directly with the office');
    await button(writer,'Record resolution').click();
    await expect(viewer.locator('.info-detail')).toContainText('Confirmed directly with the office');
    await expect(row(viewer)).toHaveAttribute('data-status','available');
    await field(viewer,'Receipt to replay').fill(first);
    const receiptField=field(viewer,'Receipt to replay'),submit=button(viewer,'Replay receipt');
    const originalSize=viewer.viewportSize();
    for(const width of [1280,390,320]){
      await viewer.setViewportSize({width,height:840});
      const fieldBox=await receiptField.boundingBox(),buttonBox=await submit.boundingBox();
      expect(fieldBox).not.toBeNull();
      expect(buttonBox).not.toBeNull();
      const a=fieldBox!,b=buttonBox!;
      if(width===1280||b.x>a.x+1){
        expect(Math.abs(a.y-b.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(a.height-b.height)).toBeLessThanOrEqual(1);
        expect(b.x).toBeGreaterThan(a.x+a.width);
      }else{
        expect(b.y).toBeGreaterThan(a.y+a.height);
        expect(Math.abs(a.width-b.width)).toBeLessThanOrEqual(1);
      }
      expect(b.x+b.width).toBeLessThanOrEqual(width);
    }
    if(originalSize)await viewer.setViewportSize(originalSize);
    await button(viewer,'Replay receipt').click();
    await expect(viewer.locator('.info-stream')).toHaveText('Replay');
    await row(viewer).click();await expect(viewer.locator('.info-detail')).toContainText('A-001');
    await expect(viewer.locator('.info-detail')).not.toContainText('B-002');
    await button(viewer,'Return to live').click();await expect(viewer.locator('.info-stream')).toHaveAttribute('data-live','true');
    await button(writer,'Disable '+partner).click();
    await field(writer,'Reason to disable '+partner).fill('End of import window');
    await button(writer,'Confirm change').click();
    await expect(writer.locator(`[data-source="${partner}"]`)).toContainText('Disabled');
    await expect(button(writer,'Submit business file')).toHaveCount(0);
    await button(viewer,'Clear filters').click();
    await field(viewer,'Business key').fill('STORE-0');
    await field(viewer,'Match').selectOption('business_key');
    await button(viewer,'Apply filters').click();
    await expect(row(viewer)).toHaveCount(0);
    await field(viewer,'Match').selectOption('prefix');await button(viewer,'Apply filters').click();
    await expect(row(viewer)).toBeVisible();
    expect(await viewer.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    const results=await new AxeBuilder({page:viewer}).include('app-information').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect(results.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
    expect(errors).toEqual([]);
  } finally {await a.close();await b.close();}
});

test('a viewer disconnected during reset must reselect the new generation and cannot see retired receipts',async({browser})=>{
  test.setTimeout(120_000);
  const a=await browser.newContext(),b=await browser.newContext();
  const writer=await a.newPage(),reader=await b.newPage();
  const errors:string[]=[];
  try{
    for(const page of [writer,reader])page.on('pageerror',error=>errors.push(error.message));
    await enter(writer,'planner');
    await enter(reader,'viewer');
    const old=new URL(reader.url()).searchParams.get('generation');
    expect(old).toBeTruthy();
    await writer.locator('summary').filter({hasText:'Sources and report history'}).click();
    const source=await register(writer,'BEFORE-RESET');
    await writer.locator('summary').filter({hasText:'Submit information'}).click();
    await field(writer,'Reporting source').selectOption(source);
    await field(writer,'Report business key').fill('PRIOR-ONLY');
    await field(writer,'Native report ID').fill('PREVIOUS-001');
    await field(writer,'Reported status').selectOption('limited');
    await button(writer,'Submit report').click();
    await reader.locator('.record-row[data-key="PRIOR-ONLY"]').press('Enter');
    await expect(reader.locator('.info-detail')).toContainText('PREVIOUS-001');
    await b.setOffline(true);
    await expect(reader.locator('.info-stream')).toHaveAttribute('data-live','false');
    await writer.locator('app-information a[href="/dt/exercises"]').click();
    await writer.getByRole('link',{name:'Open picture',exact:true}).click();
    await button(writer,'Reset this exercise').click();
    await writer.getByRole('dialog').getByRole('button',{name:'Reset this exercise'}).click();
    await expect(writer).toHaveURL(/\/dt\/exercises$/);
    await b.setOffline(false);
    await expect(reader).toHaveURL(/\/dt\/exercises$/);
    await expect(reader.locator('.info-detail,.record-row,.map-point')).toHaveCount(0);
    const snapshots=[];
    for(const page of [reader,writer]){
      await page.getByRole('link',{name:'Open picture',exact:true}).click();
      await expect(page.locator('app-picture')).toBeVisible();
      const fresh=page.waitForResponse(r=>r.url().includes('/information/snapshot?')&&r.status()===200);
      await openExercisePage(page,'Live records');
      await expect(page.locator('.info-stream')).toHaveAttribute('data-live','true');
      const {generation,seq,items,total,counts,areas}=await (await fresh).json();
      expect(generation).toBeTruthy();
      expect(generation).not.toBe(old);
      expect(generation).toBe(new URL(page.url()).searchParams.get('generation'));
      expect(items).toEqual([]);
      expect(total).toBe(0);
      await expect(page.locator('app-information')).not.toContainText('PRIOR-ONLY');
      snapshots.push({generation,seq,items,total,counts,areas});
    }
    expect(snapshots[0]).toEqual(snapshots[1]);
    expect(errors).toEqual([]);
  }finally{await a.close();await b.close();}
});
