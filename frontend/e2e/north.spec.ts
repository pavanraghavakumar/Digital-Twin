import { expect, test, type Page } from '@playwright/test';
import { expectPlatformDashboard, openAssignedExercises, openExercisePage } from './landing';
import { AxeBuilder } from '@axe-core/playwright';
import { captureScreen } from './screen-capture';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

test.skip(!!process.env['AIMI_BASE_URL'],'Requires the ephemeral package and service identities.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:12_000});
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
const link=(page:Page,name:string)=>page.getByRole('link',{name,exact:true});
const clock=(page:Page)=>page.locator('.status-strip .clock');
const row=(page:Page,ref:string)=>page.locator('.picture-table tbody tr').filter({hasText:ref});
const metrics=(page:Page)=>page.locator('.metric strong');
const controls=(page:Page)=>page.locator('app-feed-control');
const api='/api/v1';

async function login(page:Page,username:string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
}

async function picture(page:Page,username='north-planner') {
  await login(page,username);
  await openAssignedExercises(page);
  await link(page,'Open picture').click();
  await expect(page.locator('.status-strip')).toContainText('Live updates');
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
}

async function narrow(page:Page) {
  for (const width of [1280,720,360]) {
    await page.setViewportSize({width,height:800});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width)).toBe(true);
  }
  const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(axe.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
}

async function target(page:Page) {
  const id=new URL(page.url()).pathname.split('/')[3]!;
  const base=api+'/dt/exercises/'+id;
  const session=await (await page.request.get(api+'/auth/me')).json();
  const status=await (await page.request.get(base+'/status')).json();
  const headers={'X-CSRF-Token':session.csrf_token,'X-Generation':status.generation,
    'If-Match':'"'+status.version+'"','Idempotency-Key':randomUUID()};
  return {base,id,status,headers};
}

test('North Hall initial state, read-only role, accessible layout and recoverable outages',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await picture(page,'north-viewer');
  await expect(clock(page)).toHaveText('09:00:00');
  await expect(metrics(page)).toHaveText(['7','0','2','1']);
  await expect(controls(page).getByRole('button')).toHaveCount(0);
  await expect(row(page,'OP-03')).toContainText('Unreported');
  await expect(row(page,'SV-07')).toContainText('Current');
  await row(page,'TF-02').getByRole('button').press('Enter');
  await expect(page.locator('.evidence-stack')).toContainText('TF-02');
  await expect(page.getByRole('button',{name:/assumption/i})).toHaveCount(0);
  const drawer=page.locator('#evidence-view');
  const evidence=page.getByRole('region',{name:'Evidence details'});
  // This record fits on tall displays. Exercise the independent scroll area on a short laptop.
  await page.setViewportSize({width:1440,height:560});
  await expect(drawer).toHaveCSS('position','sticky');
  await expect(evidence).toHaveCSS('overflow-y','auto');
  await evidence.evaluate(el=>el.scrollTop=el.scrollHeight);
  await expect.poll(()=>evidence.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await row(page,'SV-07').getByRole('button').click();
  await expect(evidence.locator('.record-identity')).toContainText('SV-07');
  await expect(evidence).toHaveJSProperty('scrollTop',0);
  await page.setViewportSize({width:1180,height:800});
  await row(page,'TF-02').getByRole('button').click();
  await expect(drawer).toHaveCSS('position','static');
  await expect(evidence.locator('.record-identity')).toBeInViewport();
  await expect(evidence).toHaveCSS('overflow-y','visible');
  await narrow(page);
  const source='**/api/v1/dt/exercises/*/records?*';
  await page.route(source,route=>route.abort('failed'),{times:1});
  await button(page,'Refresh picture').click();
  await expect(page.getByText(/Last verified snapshot/)).toBeVisible();
  await expect(metrics(page)).toHaveText(['7','0','2','1']);
  await button(page,'Retry picture').click();
  await expect(page.getByText(/Last verified snapshot/)).toHaveCount(0);
  await page.route(source,route=>route.abort('failed'));
  await page.reload();
  await expect(button(page,'Retry picture')).toBeVisible();
  await expect(metrics(page)).toHaveCount(0);
  await page.unroute(source);
  await button(page,'Retry picture').click();
  await expect(metrics(page)).toHaveText(['7','0','2','1']);
  expect(errors).toEqual([]);
});


test('North Hall through 09:30, live report latency, selection, evidence and the planner draft',async({page},testInfo)=>{
  test.setTimeout(95_000);
  await picture(page);
  const {base}=await target(page);
  await expect(page.locator('.site-grid section')).toHaveCount(3);
  await row(page,'TF-02').getByRole('button').click();
  await expect(page.locator('#evidence-view')).toBeFocused();
  await expect(page).toHaveURL(/[?&]selected=[^&]+/);
  const selected=page.url();
  const geo=await page.context().newPage();
  const destination=new URL(selected);
  const tf=await (await page.request.get(base+'/records/'+destination.searchParams.get('selected'))).json();
  destination.pathname=destination.pathname.replace('/picture','/geography');
  destination.searchParams.set('area_id',tf.area_id);
  await geo.goto(destination.toString());
  const geoRow=geo.locator('app-geography .list button').filter({hasText:'TF-02'});
  await expect(geoRow).toContainText('Known Available');
  await geo.evaluate(()=>{
    const observer=new MutationObserver(()=>{
      if (![...document.querySelectorAll('app-geography .list button')].some(row=>
        row.textContent?.includes('TF-02') && row.textContent.includes('Known Limited'))) return;
      observer.disconnect();
      requestAnimationFrame(()=>document.body.dataset['visibleAt']=String(Date.now()));
    });
    observer.observe(document.body,{subtree:true,childList:true,characterData:true});
  });
  await page.bringToFront();
  await expect(button(page,'Record Availability assumption')).toBeVisible();
  await expect(geo.locator('app-exercise-status-bar')).toHaveCount(0);
  const speedOnMap=geo.waitForResponse(async r=>new URL(r.url()).pathname===base+'/status' &&
    r.ok() && (await r.json()).feed.speed===4);
  const speed=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/feed/speed'));
  await button(page,'4×').click();
  expect((await speed).status()).toBe(200);
  await expect(button(page,'4×')).toHaveAttribute('aria-pressed','true');
  // Wait for the other tab to receive the committed speed through the event stream.
  // The command response alone can precede the status refresh that disables Start.
  await speedOnMap;
  await page.evaluate(()=>{
    const observer=new MutationObserver(()=>{
      const text=document.querySelector('.picture-table .chosen')?.textContent;
      if (!text?.includes('Known Limited') || !text.includes('Conflict') ||
          document.querySelector('.metric strong')?.textContent!=='6') return;
      observer.disconnect();
      requestAnimationFrame(()=>document.body.dataset['visibleAt']=String(Date.now()));
    });
    observer.observe(document.body,{subtree:true,childList:true,characterData:true});
  });
  const start=button(page,'Start');
  await expect(start).toBeEnabled();
  await start.focus();
  await expect(start).toBeFocused();
  const started=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/feed/start'));
  await start.press('Enter');
  expect((await started).status()).toBe(200);
  await expect(button(page,'Pause')).toBeVisible();
  const search=page.getByLabel('Find a record');
  await search.fill('TF-02');
  await button(page,'Record Availability assumption').click();
  const dialog=page.getByRole('dialog');
  const reason=dialog.getByLabel('Reason');
  await dialog.getByLabel('Assumed value').selectOption('known_available');
  await reason.fill('short');
  await button(page,'Record assumption').click();
  await expect(dialog).toContainText('Enter 10 to 1,000 characters');
  const note='Limitation affects the car park only';
  await reason.fill(note);
  const scroll=await page.evaluate(()=>document.documentElement.style.top);
  await expect(clock(page)).toHaveText('09:24:00',{timeout:35_000});
  await expect(metrics(page)).toHaveText(['6','1','2','1']);
  await expect(row(page,'TF-02')).toContainText('Conflict');
  await expect.poll(()=>page.evaluate(()=>document.body.dataset['visibleAt'])).toBeTruthy();
  const visible=await page.evaluate(()=>Number(document.body.dataset['visibleAt']));
  const feed=await (await page.request.get(base+'/feed')).json();
  const delay=visible-Date.parse(feed.last_confirmed_at);
  testInfo.annotations.push({type:'North Hall confirmation to visible',description:delay+' ms'});
  console.log('North Hall confirmation to visible (ms)',delay);
  expect(delay).toBeGreaterThanOrEqual(0);
  expect(delay).toBeLessThanOrEqual(2_000);
  expect(feed.state).toBe('paused');
  await expect(geoRow).toContainText('Known Limited');
  await expect.poll(()=>geo.evaluate(()=>document.body.dataset['visibleAt'])).toBeTruthy();
  const geoDelay=await geo.evaluate(()=>Number(document.body.dataset['visibleAt']))-Date.parse(feed.last_confirmed_at);
  console.log('North Hall confirmation to geography (ms)',geoDelay);
  testInfo.annotations.push({type:'North Hall confirmation to geography',description:geoDelay+' ms'});
  expect(geoDelay).toBeGreaterThanOrEqual(0);
  expect(geoDelay).toBeLessThanOrEqual(2_000);
  await geo.close();
  expect(page.url()).toBe(selected);
  await expect(search).toHaveValue('TF-02');
  await expect(reason).toBeFocused();
  await expect(reason).toHaveValue(note);
  expect(await page.evaluate(()=>document.documentElement.style.top)).toBe(scroll);
  await expect(row(page,'SV-07')).toContainText('Stale');
  await expect(row(page,'OP-03')).toContainText('Unreported');
  await expect(dialog.locator('.conflict')).toContainText('Open conflict');
  const sources=dialog.locator('.sources > div');
  const available=sources.filter({hasText:'Known Available'});
  const limited=sources.filter({hasText:'Known Limited'});
  await expect(available).toContainText('SEN-1');
  await expect(limited).toContainText('AER-1');
  await expect(available).toContainText('Observed 09:20');
  await expect(limited).toContainText('Observed 09:22');
  await expect(limited).toContainText('Received 09:24');
  await expect(button(page,'Record assumption')).toBeDisabled();
  await button(page,'Use reviewed evidence').click();
  await button(page,'Record assumption').click();
  const assumption=page.locator('.assumption');
  await expect(assumption).toContainText(note);
  await expect(assumption).toContainText('Working assumption');
  await expect(assumption).toContainText('north-planner');
  await expect(assumption).toContainText('09:24');
  await expect(assumption).toContainText('Known Available');
  await expect(button(page,'Revise Availability assumption')).toBeFocused();
  await expect(page.locator('.conflict .sources > div')).toHaveCount(2);
  await expect(metrics(page)).toHaveText(['6','1','2','1']);
  await page.getByRole('combobox',{name:'Narrow results by availability'}).selectOption('known_limited');
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(1);
  await expect(row(page,'TF-02')).toContainText('Known Limited');
  await page.goBack();
  await expect(page).toHaveURL(selected);
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  await expect(assumption).toContainText(note);
  await page.locator('.history summary').press('Enter');
  await button(page,'Open source report').first().click();
  await expect(dialog).toContainText('TF-02');
  await button(page,'Close').click();
  await expect(button(page,'Open source report').first()).toBeFocused();
  await expect(button(page,'Start')).toHaveCount(0);
  await button(page,'Resume').click();
  await expect(clock(page)).toHaveText('09:30:00');
  await expect(controls(page)).toContainText('Feed Paused');
  await expect(assumption).toContainText(note);
  await expect(metrics(page)).toHaveText(['6','1','2','1']);
  await openExercisePage(page,'Report conflicts');
  await expect(page.getByRole('heading',{name:'Unresolved reports'})).toBeVisible();
  await expect(page.getByRole('button',{name:/link report/i})).toHaveCount(0);
  await openExercisePage(page,'Site picture');
  await expect(assumption).toContainText(note);
  await expect(clock(page)).toHaveText('09:30:00');
});


test('expired event position and transport failure renew the snapshot, revocation removes it',async({page})=>{
  let attempts=0, snapshots=0;
  let fail=true;
  page.on('request',request=>{if (request.url().endsWith('/status')) snapshots++;});
  await page.route('**/stream?*',async route=>{
    attempts++;
    if (attempts===1) {
      const url=new URL(route.request().url());
      url.searchParams.set('after','9007199254740991');
      return route.continue({url:url.href});
    }
    if (fail) return route.abort('failed');
    return route.continue();
  });
  await login(page,'north-viewer');
  await openAssignedExercises(page);
  await link(page,'Open picture').click();
  await expect(button(page,'Reconnect')).toBeVisible();
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  await expect(page.locator('.status-strip')).toContainText('Verified at');
  await expect.poll(()=>attempts).toBeGreaterThanOrEqual(2);
  fail=false;
  await button(page,'Reconnect').click();
  await expect(page.locator('.status-strip')).toContainText('Live updates');
  expect(snapshots).toBeGreaterThanOrEqual(3);
  const {headers}=await target(page);
  await row(page,'TF-02').getByRole('button').click();
  await expect(page.locator('.evidence-stack')).toContainText('TF-02');
  const logout=await page.request.post(api+'/auth/logout',{headers:{'X-CSRF-Token':headers['X-CSRF-Token']}});
  expect(logout.status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('.evidence-stack,.picture-table,.status-strip')).toHaveCount(0);
});

test('named reset cancels safely, replaces the active view and rejects stale generation bookmarks',async({page})=>{
  await picture(page);
  const initial=await target(page);
  const old=page.url();
  const other=await page.context().newPage();
  await other.goto(old);
  await expect(other.locator('.status-strip')).toContainText('Live updates');
  await row(other,'TF-02').getByRole('button').click();
  await expect(other.locator('.evidence-stack')).toContainText('TF-02');
  let writes=0;
  page.on('request',req=>{if (req.url().endsWith('/feed/reset')) writes++;});
  const reset=controls(page).getByRole('button',{name:'Reset this exercise'});
  await reset.press('Enter');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText(initial.status.name);
  await expect(dialog).toContainText(initial.status.generation);
  await button(page,'Cancel').press('Enter');
  await expect(reset).toBeFocused();
  expect(writes).toBe(0);
  await reset.click();
  await dialog.getByRole('button',{name:'Reset this exercise'}).click();
  await expect(page).toHaveURL(/\/dt\/exercises$/);
  await expect(other).toHaveURL(/\/dt\/exercises$/);
  expect(writes).toBe(1);
  await expect(other.locator('.evidence-stack,.picture-table,.status-strip')).toHaveCount(0);
  await other.goto(old);
  await expect(other).toHaveURL(/\/dt\/exercises$/);
  await other.close();
  await link(page,'Open picture').click();
  await expect(clock(page)).toHaveText('09:00:00');
  await expect(metrics(page)).toHaveText(['7','0','2','1']);
  await expect(controls(page)).toContainText('Feed Paused');
  expect((await target(page)).status.generation).not.toBe(initial.status.generation);
});

test('silent exercise clock refreshes SV-07 at the freshness boundary and freezes on pause',async({page})=>{
  await picture(page);
  async function command(data:Record<string,string>) {
    const {base,headers}=await target(page);
    const result=await page.request.post(base+'/clock',{headers,data});
    expect(result.status()).toBe(200);
  }
  if ((await target(page)).status.clock_xt.slice(11,19)>'09:19:58') {
    await button(page,'Reset this exercise').click();
    await page.getByRole('dialog').getByRole('button',{name:'Reset this exercise'}).click();
    await link(page,'Open picture').click();
    await expect(clock(page)).toHaveText('09:00:00');
  }
  await command({action:'advance',to_xt:'2026-12-25T09:19:58Z'});
  await expect(clock(page)).toHaveText('09:19:58');
  await expect(row(page,'SV-07')).toContainText('Current');
  await command({action:'run'});
  await expect(row(page,'SV-07')).toContainText('Stale');
  await command({action:'pause'});
  const {status}=await target(page);
  const paused=status.clock_xt.slice(11,19);
  await expect(clock(page)).toHaveText(paused);
  await expect(row(page,'SV-07')).toContainText('Stale');
  await openExercisePage(page,'Report conflicts');
  await openExercisePage(page,'Site picture');
  await expect(clock(page)).toHaveText(paused);
  await expect(controls(page)).toContainText('Feed Paused');
});


test('close confirmation, reopen and independent drilldowns preserve the saved exercise',async({page})=>{
  await picture(page);
  const {status}=await target(page);
  const totals=page.getByRole('group',{name:'Availability totals'});
  await expect(totals.locator('button, a, [role=button], [tabindex]')).toHaveCount(0);
  await totals.locator('.metric').first().click();
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  const narrowResults=page.getByRole('combobox',{name:'Narrow results by availability'});
  await narrowResults.selectOption('known_available');
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(7);
  await narrowResults.selectOption('known_unavailable');
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(0);
  await expect(page.locator('app-picture')).toContainText('No records match');
  await page.getByRole('combobox',{name:'Availability',exact:true}).selectOption('known_unavailable');
  await button(page,'Apply').click();
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(2);
  await button(page,'Clear').click();
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  await link(page,'Exercises').click();
  await expect(link(page,'Training areas')).toHaveCount(0);
  let writes=0;
  page.on('request',req=>{if (req.url().endsWith('/close')) writes++;});
  const manage=page.locator('.exercise-row').filter({hasText:'EX-NORTH-01'}).getByRole('button',{name:'Manage',exact:true});
  await manage.click();
  await expect(manage).toHaveAttribute('aria-expanded','true');
  const close=page.getByRole('menuitem',{name:'Close',exact:true});
  await close.click();
  await button(page,'Cancel').click();
  await expect(manage).toBeFocused();
  expect(writes).toBe(0);
  await manage.press('Enter');
  await close.click();
  await button(page,'Close exercise').click();
  await expect(button(page,'Reopen')).toBeVisible();
  expect(writes).toBe(1);
  await button(page,'Reopen').press('Enter');
  await expect(clock(page)).toHaveText(status.clock_xt.slice(11,19));
  await expect(controls(page)).toContainText('Feed Paused');
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
});

function packageBytes(mode:'duplicate'|'new'|'conflict') {
  const python=process.env['AIMI_PYTHON'] ?? resolve('../backend/.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  return execFileSync(python,['-c',`
import json, pathlib, shutil, sys, tempfile
from aimi.dt.packages import ROOT, build_package
with tempfile.TemporaryDirectory() as work:
    folder = shutil.copytree(ROOT / 'EX-NORTH-01', pathlib.Path(work) / 'new')
    file = folder / 'exercise.json'
    if sys.argv[1] != 'duplicate':
        exercise = json.loads(file.read_bytes())
        exercise['name'] = 'Verification exercise'
        if sys.argv[1] == 'new':
            exercise['code'] = 'EX-VERIFY-01'
        file.write_text(json.dumps(exercise), encoding='utf8')
    sys.stdout.buffer.write(build_package(folder))
`,mode],{cwd:resolve('../backend')});
}

test('metadata-only administration verifies local imports, archives and global reset scope',async({page})=>{
  test.setTimeout(90_000);
  const reads:string[]=[];
  page.on('request',r=>{if (/\/(?:records|summary|areas|reports)(?:[?/]|$)/.test(r.url())) reads.push(r.url());});
  await login(page,'manager');
  await expectPlatformDashboard(page,'manager');
  await link(page,'Settings').click();
  await link(page,'Scenario management').click();
  await expect(page).toHaveURL('/admin/settings/scenarios');
  const north=page.locator('.exercise-row').filter({hasText:'EX-NORTH-01'});
  await expect(north).toContainText('North Hall garrison readiness');
  const original=await north.locator('dt').textContent();
  await expect(link(page,'Open picture')).toHaveCount(0);
  await north.getByRole('button',{name:'Feed controls'}).click();
  await expect(controls(page)).toContainText('Feed Paused');
  await expect(button(page,'Reset this exercise')).toBeVisible();
  await north.getByRole('button',{name:'Feed controls'}).click();
  await button(page,'Import package').click();
  const dialog=page.getByRole('dialog');
  const file=dialog.locator('input[type=file]');
  const send=button(page,'Verify and import');
  const choose=async(name:string,buffer:Buffer)=>file.setInputFiles({name,mimeType:'application/zip',buffer});
  await choose('wrong.txt',Buffer.from('bad'));
  await expect(send).toBeDisabled();
  await choose('empty.zip',Buffer.alloc(0));
  await expect(send).toBeDisabled();
  await choose('empty.aimiex',Buffer.alloc(0));
  await expect(send).toBeDisabled();
  await choose('north.aimiex',packageBytes('duplicate'));
  await expect(send).toBeEnabled();
  await captureScreen(page,'package-import');
  await send.click();
  await expect(page.getByText(/Already installed EX-NORTH-01/)).toBeVisible();
  await button(page,'Import package').click();
  await choose('corrupt.zip',Buffer.from('not a zip'));
  await send.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await choose('conflict.zip',packageBytes('conflict'));
  await send.click();
  await expect(dialog).toContainText('exercise.json');
  await choose('duplicate.zip',packageBytes('duplicate'));
  await send.click();
  await expect(page.getByText(/Already installed EX-NORTH-01/)).toBeVisible();
  await expect(north.locator('dt')).toHaveText(original!);
  await button(page,'Import package').click();
  await choose('new.zip',packageBytes('new'));
  await send.click();
  await expect(page.getByText(/Published EX-VERIFY-01/)).toBeVisible();
  await expect(page.locator('.exercise-row').filter({hasText:'EX-VERIFY-01'})).toContainText('Verification exercise');
  await page.getByLabel('Archive scope').selectOption({label:'North Hall garrison readiness'});
  await button(page,'Create archive').click();
  await expect(page.getByText(/Verified archive .*North Hall garrison readiness/)).toBeVisible({timeout:30_000});
  await captureScreen(page,'archive-recovery');
  await page.route('**/archives/*/verify',route=>route.fulfill({status:507,json:{data_origin:'synthetic',
    code:'INSUFFICIENT_STORAGE',required_bytes:9999,errors:[{field:'assets/example',message:'Dependency unavailable'}]}}),{times:1});
  await button(page,'Verify').first().click();
  await expect(page.getByText('Required space 9999 bytes.')).toBeVisible();
  await expect(page.getByText(/assets\/example/)).toBeVisible();
  await expect(north.locator('dt')).toHaveText(original!);
  await button(page,'Verify').first().click();
  await expect(page.getByText(/Verified .* files\./)).toBeVisible();
  await button(page,'Preview restore').first().click();
  await expect(page.locator('.preview')).toContainText('North Hall garrison readiness');
  await button(page,'Review restore').click();
  await expect(dialog).toContainText('North Hall garrison readiness');
  await button(page,'Cancel').click();
  await button(page,'Cancel preview').click();
  let writes=0;
  page.on('request',req=>{if (req.url().endsWith('/demo/reset')) writes++;});
  await button(page,'Reset all scenarios').click();
  await expect(dialog).toContainText('North Hall garrison readiness');
  await expect(dialog).toContainText('Verification exercise');
  await expect(dialog).toContainText('ends all sessions');
  await button(page,'Cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(button(page,'Reset all scenarios')).toBeFocused();
  expect(writes).toBe(0);
  await button(page,'Reset all scenarios').click();
  await page.route('**/api/v1/admin/exercises',async route=>{
    const response=await route.fetch();
    const json=await response.json();
    json.items[0].version++;
    await route.fulfill({response,json});
  },{times:1});
  await dialog.getByRole('button',{name:'Reset all scenarios'}).click();
  await expect(page.getByText(/No reset was requested/)).toBeVisible();
  expect(writes).toBe(0);
  expect(reads).toEqual([]);
  await narrow(page);
});


test('incomplete and blocked intervals stay unpublished and the contact warning recovers',async({page})=>{
  const path='**/api/v1/dt/exercises/*/status';
  let phase='awaiting_confirmation';
  await page.route(path,async route=>{
    const response=await route.fetch();
    const json=await response.json();
    json.feed.state=phase;
    json.feed.not_responding=false;
    if (phase==='running') json.feed.error='Check this exercise assignment';
    json.feed.last_contact_at=new Date(Date.now()-(phase==='running'?11_000:0)).toISOString();
    json.feed.pending={id:'part',from_xt:json.clock_xt,to_xt:json.clock_xt,missing_parts:[1,3]};
    await route.fulfill({response,json});
  });
  await picture(page);
  const confirmed=await clock(page).textContent();
  await expect(controls(page)).toContainText('Pending reports have not been published');
  await expect(controls(page)).toContainText('Missing parts 1, 3');
  phase='pausing';
  await page.reload();
  await expect(controls(page)).toContainText('Pausing after');
  await expect(button(page,'Start')).toHaveCount(0);
  phase='blocked';
  await page.reload();
  await expect(controls(page)).toContainText('Blocked. Check');
  await expect(button(page,'Start')).toHaveCount(0);
  await expect(button(page,'Resume after repair')).toBeEnabled();
  phase='running';
  await page.reload();
  await expect(controls(page)).toContainText('Feed not responding');
  await expect(controls(page)).toContainText('Check this exercise assignment');
  await expect(clock(page)).toHaveText(confirmed!);
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  await page.unroute(path);
  await button(page,'Retry feed status').click();
  await expect(controls(page)).toContainText('Feed Paused');
  await expect(button(page,'Retry feed status')).toHaveCount(0);
});
