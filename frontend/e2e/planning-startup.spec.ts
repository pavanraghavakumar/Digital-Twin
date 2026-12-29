import { expect, test } from '@playwright/test';
import { button, field, prepare, press, reset } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'], 'Requires a disposable exercise with a real event stream.');
test.use({trace:'off',screenshot:'off',video:'off'});

test('Live changes preserve a comparison retry and a single projection click',async({page})=>{
  test.setTimeout(180_000);
  const data=await prepare(page);
  const compare='**'+data.api+'/comparisons/*';
  let attempts=0;
  await page.route(compare,route=>++attempts===1 ? route.abort('failed') : route.continue());
  await page.goto(data.comparison);
  const retry=button(page,'Retry comparison');
  await expect(retry).toBeVisible();
  await retry.focus();
  const changed=page.waitForResponse(r=>new URL(r.url()).pathname===data.api+'/journey' && r.ok());
  await data.project(data.fast.option_version_id);
  await changed;
  expect(attempts).toBe(1);
  await expect(retry).toBeFocused();
  await press(retry);
  await expect(page.locator('app-comparison .run-row')).toHaveCount(3);
  await page.unroute(compare);
  await page.goto(data.url('/runs'));
  const setup=page.locator('app-run-setup');
  const runButton=button(setup,'Run projection');
  await field(setup,'baseline_id').selectOption(data.restricted.id);
  await setup.locator('select').first().selectOption({label:'Current plan'});
  await expect(runButton).toBeEnabled();
  const posts:string[]=[];
  page.on('request',request=>{
    if(request.method()==='POST' && new URL(request.url()).pathname===data.api+'/runs')posts.push(request.url());
  });

  // Hold actual read responses while a different projection publishes events.
  // A changed input cancels the first intent. Only the next explicit click can run.
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const options=(url:URL)=>url.pathname===data.api+'/options';
  await page.route(options,async route=>{
    await gate;
    await route.continue().catch(()=>{}); // superseded reads may already be cancelled
  });
  const refreshing=page.waitForRequest(r=>options(new URL(r.url())));
  const queued=page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname===data.api+'/runs');
  try{
    await data.project(data.lean.option_version_id);
    await refreshing;
    await runButton.click();
    await expect(button(setup,'Cancel request')).toBeVisible();
    await field(setup,'horizon').fill('61');
    await expect(setup).toContainText('Projection not submitted');
    await field(setup,'horizon').fill('60');
    await runButton.click();
    await expect(button(setup,'Cancel request')).toBeVisible();
    expect(posts).toHaveLength(0);
  } finally {
    release();
    await page.unroute(options);
  }
  const response=await queued;
  expect(response.status()).toBe(202);
  const run=await response.json();
  expect(run.baseline_id).toBe(data.restricted.id);
  expect(run.option_name).toBe('Current plan');
  await expect(page.locator('app-run-result')).toContainText('Succeeded',{timeout:45000});
  expect(posts).toHaveLength(1);
  await reset(page);
});
