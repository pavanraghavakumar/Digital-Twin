import { expect, test, type Page } from '@playwright/test';
import { openAssignedExercises, openExercisePage } from './landing';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'], 'Requires the local synthetic worker and disposable role accounts.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:24000});
const click=async(page:Page,name:string)=>{
  const button=page.getByRole('button',{name,exact:true});
  await expect(button).toBeEnabled();await button.press('Enter');
};
async function open(page:Page,role:'planner'|'viewer'){
  await page.goto('/login');
  await page.getByLabel('Username').fill('planning-'+role);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await click(page,'Sign in');
  await openAssignedExercises(page);
  await page.getByRole('link',{name:'Open picture',exact:true}).click();
  await expect(page.locator('app-picture')).toBeVisible();
}
test('AI-01 • local queue, decision branch, sealed repeat and read-only replay',async({page,browser})=>{
  test.setTimeout(100000);
  const external:string[]=[];
  await page.route('**/*',route=>{
    const hostname=new URL(route.request().url()).hostname;
    if(!['localhost','127.0.0.1',''].includes(hostname)){
      external.push(hostname);return route.abort();
    }
    return route.continue();
  });
  await open(page,'planner');
  await openExercisePage(page,'Baselines');
  await click(page,'Capture baseline');
  const box=page.getByRole('dialog');
  await box.getByLabel('Baseline name').fill('Service desk '+Date.now());
  await box.getByRole('button',{name:'Review baseline'}).click();
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/baselines'));
  await box.getByRole('button',{name:'Save baseline'}).click();
  const baseline=await (await response).json();
  await expect(box).toHaveCount(0);
  await openExercisePage(page,'Adversary model');
  const scope=page.getByRole('note',{name:'Model validation and use'});
  await expect(page.locator('app-adversary .scope')).toHaveCount(0);
  const evaluation=page.getByRole('region',{name:'Historical evaluation'});
  await expect(evaluation.getByRole('status')).toHaveText('No approved report available');
  await expect(evaluation.locator('.review-scores')).toHaveCount(0);
  const instructions=evaluation.locator('summary').filter({hasText:'How to check historical outcomes'});
  await instructions.press('Enter');
  await expect(scope).toContainText('Unvalidated');
  await expect(scope).toContainText('For training only');
  await expect(scope).toContainText('independently assess the model against historical data');
  await expect(evaluation.getByText('tools/evaluate_offline_models.py')).toBeVisible();
  await instructions.press('Enter');
  await expect(page.locator('app-adversary app-query-status').first()).toContainText('Last refreshed');
  await click(page,'Refresh model and runs');
  await expect(evaluation).toContainText('Historical validation is pending');
  await expect(page.locator('.model-context')).toContainText('Independent rights review pending');
  await expect(page.locator('.model-context')).not.toContainText(/\bdemo(?:nstration)?\b/i);
  await expect(scope).toBeHidden();
  const picker=page.getByLabel('Sealed baseline');
  await expect(picker).toBeEnabled();
  // Empty history belongs below the form, with no column-sized gap.
  const size=page.viewportSize()!;
  for(const width of [1536,1024,390]){
    await page.setViewportSize({width,height:845});
    const history=page.locator('app-adversary .history-list');
    await expect(history).toBeVisible();
    const spacing=await page.locator('app-adversary .workspace > .plan-stack > section').evaluateAll(items=>{
      const [form,saved]=items.map(item=>item.getBoundingClientRect());
      if(!form||!saved) throw Error('Simulation form or history unavailable');
      return {gap:saved.top-form.bottom,widthDifference:Math.abs(form.width-saved.width),
        overflow:document.documentElement.scrollWidth-innerWidth};
    });
    expect(spacing.gap).toBeGreaterThanOrEqual(12);
    expect(spacing.gap).toBeLessThanOrEqual(24);
    expect(spacing.widthDifference).toBeLessThan(2);
    expect(spacing.overflow).toBe(0);
  }
  await page.setViewportSize(size);
  const customizable=await page.evaluate(()=>CSS.supports('appearance: base-select') &&
    CSS.supports('selector(select::picker(select))') && !matchMedia('(forced-colors: active)').matches);
  if(customizable){
    await expect(picker).toHaveCSS('appearance','base-select');
    const original=page.viewportSize()!;
    const value=await picker.inputValue();
    for(const viewport of [original,{width:360,height:740}]){
      await page.setViewportSize(viewport);
      await picker.press('Space');
      await expect(page.locator('select:open')).toHaveCount(1);
      await expect.poll(()=>picker.evaluate((field:HTMLSelectElement)=>{
        const bounds=field.getBoundingClientRect();
        return field.options.length>=2 && Array.from(field.options).every(option=>{
          const rect=option.getBoundingClientRect();
          return rect.width>0 && rect.left>=bounds.left-1 && rect.right<=bounds.right+1 &&
            rect.left>=0 && rect.right<=innerWidth && option.scrollWidth<=option.clientWidth+1;
        });
      })).toBe(true);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Escape');
      await expect(picker).toHaveValue(value);
      await expect(picker).toBeFocused();
    }
    await page.setViewportSize(original);
    await page.emulateMedia({forcedColors:'active'});
    await expect(picker).not.toHaveCSS('appearance','base-select');
    await page.emulateMedia({forcedColors:null});
    await expect(picker).toHaveCSS('appearance','base-select');
  }
  await picker.selectOption(baseline.id);
  const requests=page.getByLabel('Initial requests');
  await requests.fill('-1');
  await expect(page.getByRole('button',{name:'Run model'})).toBeDisabled();
  await requests.fill('0');
  await click(page,'Run model');
  const heading=page.locator('.decision h3');
  await expect(heading).toContainText('Idle',{timeout:20000});
  await expect(page.locator('.trace .panel-heading')).toContainText('Run · Succeeded');
  await expect(page.locator('.trace')).toContainText('Independent rights review pending');
  await expect(page.locator('.trace')).not.toContainText(/\bdemo(?:nstration)?\b/i);
  await expect(page.locator('.trace .panel-heading')).not.toContainText('Unvalidated');
  const evidence=page.locator('.run-evidence');
  await evidence.locator('summary').press('Enter');
  await expect(evidence).toContainText('Validation at run time · Unvalidated');
  await evidence.locator('summary').press('Enter');
  await expect(page.getByText(/Unvalidated/)).toHaveCount(2);
  await expect(page.getByText(/Unvalidated/).filter({visible:true})).toHaveCount(0);
  const trace=page.locator('.small-code').filter({hasText:'Trace SHA-256'});
  const first=await trace.innerText();
  const firstHeading=await heading.innerText();
  await click(page,'Next minute');
  await expect(heading).not.toHaveText(firstHeading);
  await click(page,'Replay saved trace');
  await expect(page.getByText('Read-only replay',{exact:true})).toBeVisible();
  await captureScreen(page,'behaviour-replay');
  await expect(heading).toHaveText(firstHeading);
  const repeat=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/repeat'));
  await click(page,'Repeat frozen inputs');
  const repeatId=(await (await repeat).json()).id;
  await expect(page.getByText('Run '+repeatId,{exact:true})).toBeVisible();
  await expect(trace).toHaveText(first,{timeout:20000});
  await requests.fill('3');
  const different=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/adversary/runs'));
  await click(page,'Run model');
  const id=(await (await different).json()).id;
  await expect(page.getByText('Run '+id,{exact:true})).toBeVisible();
  await expect(heading).toContainText(/Request|Wait/,{timeout:20000});
  await expect(trace).not.toHaveText(first);
  for(const width of [360,320]){
    await page.setViewportSize({width,height:800});
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth),{
      message:'The entire replay must fit the mobile viewport after reflow',
      timeout:2000,
    }).toBeLessThanOrEqual(width);
    await expect(heading).toBeVisible();
    await expect(page.getByLabel('Simulation minute',{exact:true})).toBeVisible();
  }
  expect(external).toEqual([]);
  const viewer=await browser.newPage();
  try{
    await open(viewer,'viewer');
    await openExercisePage(viewer,'Adversary model');
    await expect(viewer.getByText('Read-only replay',{exact:true})).toBeVisible();
    await expect(viewer.getByText('Run '+id,{exact:true})).toBeVisible();
    const count=await viewer.locator('.history-row').count();
    expect(count).toBeGreaterThanOrEqual(3);
    await expect(viewer.locator('app-plan-totals dd').first()).toHaveText(String(count));
    await viewer.locator('.history-row').filter({hasText:id}).click();
    await expect(viewer.locator('.decision h3')).toContainText(/Request|Wait/);
    await expect(viewer.getByRole('button',{name:/Run model|Cancel run|Repeat frozen inputs/})).toHaveCount(0);
    await expect(viewer.getByRole('region',{name:'Historical evaluation'}).getByRole('status'))
      .toHaveText('No approved report available');
    await viewer.getByText(/Recorded input observations/).click();
    await expect(viewer.getByText(/Receipt #/).first()).toBeVisible();
  }finally{await viewer.close();}
});

test('AI-01 • historical review rendering is read-only and separate from validation',async({page})=>{
  test.setTimeout(90000);
  await open(page,'viewer');
  const writes:string[]=[];
  page.on('request',request=>{
    if(request.url().includes('/adversary/') && request.method()!=='GET')writes.push(request.method());
  });
  // Synthetic HTTP response fixtures test the UI, never the offline signature verifier.
  let state:'unavailable'|'reviewed'|'expired'|'mismatched'|'below'='unavailable';
  await page.route('**/adversary/model',async route=>{
    const response=await route.fetch();
    const catalogue=await response.json();
    const model=catalogue.model;
    const summary={
      episodes:240,macro_f1:.811,macro_f1_low:.771,macro_f1_high:.853,better_baseline:.65,
      improvement:.161,improvement_low:.082,improvement_high:.231,min_recall:.677,statistical_thresholds_met:true,
      reviewed_at:new Date(Date.now()-86_400_000).toISOString(),
      expires_at:new Date(Date.now()+(state==='expired'?-60_000:86_400_000)).toISOString(),
      model_version:model.model_version,engine_version:model.engine_version,
      model_sha256:state==='mismatched'?'b'.repeat(64):model.model_sha256,
      ...(state==='below'?{macro_f1:.54,macro_f1_low:.43,macro_f1_high:.61,improvement:-.11,
        improvement_low:-.22,improvement_high:-.01,min_recall:.35,statistical_thresholds_met:false}:{}),
    };
    const historical_review=state==='unavailable'?{state,summary:null}:{state:'reviewed',summary};
    await route.fulfill({response,json:{...catalogue,historical_review}});
  });
  await openExercisePage(page,'Adversary model');
  const section=page.getByRole('region',{name:'Historical evaluation'});
  const status=section.getByRole('status');
  const scores=section.locator('.review-scores');
  const scope=page.getByRole('note',{name:'Model validation and use'});
  await expect(status).toHaveText('Review unavailable');
  await expect(scores).toHaveCount(0);
  state='reviewed';
  await click(page,'Refresh model and runs');
  await expect(status).toHaveText('Signed review available');
  await expect(scope).toBeHidden();
  await expect(section).not.toContainText('No approved report available');
  await expect(section).toContainText('Statistical thresholds met');
  await expect(section).toContainText('differs from overall accuracy');
  for(const text of ['240','81.1%','77.1% to 85.3%','65.0%','+16.1 percentage points','8.2 to 23.1 points','67.7%']){
    await expect(scores).toContainText(text);
  }
  await expect(section.locator('time')).toHaveCount(2);
  await expect(section.locator('input, textarea, select, form')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Run model|Cancel run|Repeat frozen inputs/})).toHaveCount(0);
  await section.locator('summary').filter({hasText:'How to read the scores'}).press('Enter');
  await expect(section.getByText(/Each action has an F1 score/)).toBeVisible();
  await section.locator('summary').filter({hasText:'How to check historical outcomes'}).press('Enter');
  await expect(scope).toContainText('Unvalidated');
  await page.setViewportSize({width:320,height:800});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  state='expired';
  await click(page,'Refresh model and runs');
  await expect(status).toHaveText('Review unavailable');
  await expect(scores).toHaveCount(0);
  state='below';
  await click(page,'Refresh model and runs');
  await expect(section).toContainText('Statistical thresholds not met');
  await expect(scores).toContainText('-11.0 percentage points');
  await expect(scope).toContainText('Unvalidated');
  state='mismatched';
  await click(page,'Refresh model and runs');
  await expect(status).toHaveText('Review unavailable');
  await expect(scores).toHaveCount(0);
  expect(writes).toEqual([]);
});
