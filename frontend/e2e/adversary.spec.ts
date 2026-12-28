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
  await expect(scope).toContainText('Unvalidated');
  await expect(scope).toContainText('For demonstration only');
  await expect(scope).toContainText('independently tested against historical data');
  await expect(page.locator('app-adversary app-query-status').first()).toContainText('Last refreshed');
  await click(page,'Refresh model and runs');
  await expect(scope).toContainText('Unvalidated');
  await page.getByLabel('Sealed baseline').selectOption(baseline.id);
  const requests=page.getByLabel('Initial requests');
  await requests.fill('-1');
  await expect(page.getByRole('button',{name:'Run model'})).toBeDisabled();
  await requests.fill('0');
  await click(page,'Run model');
  const heading=page.locator('.decision h3');
  await expect(heading).toContainText('Idle',{timeout:20000});
  await expect(page.locator('.trace .panel-heading')).toContainText('Run · Succeeded');
  await expect(page.locator('.trace .panel-heading')).toContainText('Unvalidated');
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
    await viewer.getByText(/Recorded input observations/).click();
    await expect(viewer.getByText(/Receipt #/).first()).toBeVisible();
  }finally{await viewer.close();}
});
