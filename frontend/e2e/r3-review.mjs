// Run via r3_review.py. The process receives ephemeral test data on stdin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect as check } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const input=JSON.parse(readFileSync(0,'utf8'));
const {url,exercise,generation,fast,lean,screens}=input;
assert.equal(new URL(url).hostname,'127.0.0.1');
const expect=check.configure({timeout:15_000});
const browser=await chromium.launch({channel:process.env.AIMI_BROWSER??'chrome'});
try{
  const context=await browser.newContext({baseURL:url,viewport:{width:1400,height:900}});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{
    if(response.status()>=400)errors.push(response.status()+' '+new URL(response.url()).pathname);
  });
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===url)return route.continue();
    errors.push('External request');
    return route.abort();
  });
  const ready={waitUntil:'domcontentloaded'};
  await page.goto('/login',ready);
  await page.getByLabel('Username').fill('reviewer');
  await page.getByLabel('Password').fill(input.secret);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page).toHaveURL(/\/dt\/dashboard$/);
  await page.goto('/dt/exercises/'+exercise+'/review?'+new URLSearchParams({
    generation,decision:fast[0],execution:fast[1],
  }),ready);
  const view=page.locator('app-review-page');
  const history=view.getByRole('region',{name:'Historical variance'});
  const slider=view.getByRole('slider',{name:'Evidence time'});
  const timeline=view.getByRole('region',{name:'Timeline entries'});
  const details=history.locator('details');
  const inspect=details.locator('.activity').filter({hasText:'INSPECT'});
  const latest=view.locator('.compare-times .measure').last();
  const relative=(minute,offset)=>new Date(Date.UTC(2026,11,25,9,minute,offset)).toISOString().slice(11,19);
  async function choose(minute){
    const at=relative(minute,0);
    await timeline.getByRole('button',{name:new RegExp('^'+at+' ·')}).first().click();
    await expect(history.getByRole('heading')).toContainText(at);
  }
  async function verify(minute,offset,attempt){
    const cursor=relative(minute,offset);
    await expect(history.getByRole('heading')).toContainText(cursor);
    const first=attempt===fast;
    const received=(first?[39,49,54]:[74,78,83]).filter(m=>m*60<=minute*60+offset).length;
    await expect(history).toContainText(received+' of 3 activities reported');
    const corrected=first && minute*60+offset>=84*60;
    if(received===3)await expect(history).toContainText(first?'4 min later':'28 min later');
    else await expect(history).toContainText('Waiting for completion evidence');
    await expect(history.locator('.warning')).toHaveCount(first && minute*60+offset>=40*60?1:0);
    if(!await details.evaluate(el=>el.open))await details.locator('summary').click();
    await expect(inspect).toContainText(received<2?'No outcome observed':(first?(corrected?77:76):48)+' staff-minutes');
    await expect(inspect.locator('.change')).toHaveCount(corrected?1:0);
    await expect(history).not.toContainText('999');
    await expect(latest).toContainText((first?137:83)+' staff-minutes');
  }
  async function boundaries(attempt,minutes){
    for(const minute of minutes){
      await choose(minute);
      await slider.press('ArrowLeft');
      await verify(minute,-1,attempt);
      await slider.press('ArrowRight');
      await verify(minute,0,attempt);
      await slider.press('ArrowRight');
      await verify(minute,1,attempt);
    }
  }
  async function capture(name){
    if(screens){
      await history.evaluate(async el=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        el.scrollIntoView({block:'center',behavior:'instant'});
      });
      await history.screenshot({path:join(screens,'r3-'+name+'.png'),animations:'disabled'});
    }
  }
  await expect(view.getByLabel('Execution attempt')).toHaveValue(fast[1]);
  await boundaries(fast,[39,40,49,54,84]);
  await capture('correction');
  await inspect.getByRole('button',{name:'Receipt · 10:24:00 · INSPECT'}).click();
  await expect(page.getByRole('dialog')).toContainText('Corrected effort');
  await page.keyboard.press('Escape');
  await view.getByLabel('Decision revision').selectOption(lean[0]);
  await view.getByLabel('Execution attempt').selectOption(lean[1]);
  await expect(history.getByRole('heading')).toContainText('09:54');
  await choose(49);
  await expect(history).toContainText('had not been approved');
  await page.setViewportSize({width:360,height:800});
  await boundaries(lean,[74,78,83,84]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
  if(screens){
    await page.setViewportSize({width:360,height:1050});
    await capture('revised-mobile');
    await page.setViewportSize({width:360,height:800});
  }
  const axe=await new AxeBuilder({page}).include('app-receipt-variance').analyze();
  assert.deepEqual(axe.violations.map(v=>v.id),[]);
  await page.reload(ready);
  await expect(view.getByLabel('Execution attempt')).toHaveValue(lean[1]);
  await expect(latest).toContainText('83 staff-minutes');
  await expect(history).toContainText('0 of 3 activities reported');
  // The reviewer stays signed in while a second user tries to publish an obsolete predecessor.
  const api='/api/v1/dt/exercises/'+exercise;
  const headers={'X-Generation':generation};
  const before=await (await page.request.get(api+'/status',{headers})).json();
  assert.ok(Number.isInteger(before.seq));
  const planner=await browser.newPage({baseURL:url});
  planner.on('pageerror',error=>errors.push(error.message));
  await planner.goto('/login',ready);
  await planner.getByLabel('Username').fill('demo-planner');
  await planner.getByLabel('Password').fill(input.planner);
  await planner.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(planner).toHaveURL(/\/dt\/dashboard$/);
  await planner.goto('/dt/exercises/'+exercise+'/picture?generation='+generation,ready);
  const queue=planner.locator('app-update-queue');
  await queue.locator('summary').click();
  const apply={name:'Apply update 85',exact:true};
  await queue.getByRole('button',apply).click();
  const confirmation=planner.getByRole('dialog').getByRole('button',apply);
  await expect(confirmation).toBeEnabled();
  const [failure]=await Promise.all([
    planner.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname.includes('/updates/')),
    confirmation.click(),
  ]).catch(async err=>{
    console.error('Pending queue',await queue.innerText(),errors);
    throw err;
  });
  assert.equal(new URL(failure.url()).pathname,api+'/updates/r3-update-85/apply');
  assert.equal(failure.status(),422);
  assert.equal((await failure.json()).code,'INVALID_OUTCOME');
  await expect(queue).toContainText('correction order');
  await expect(queue.getByRole('button',apply)).toBeEnabled();
  const events=await page.request.get(api+'/stream?after='+before.seq+'&once=true',{headers});
  assert.equal(events.status(),200);
  assert.doesNotMatch(await events.text(),/^data:/m);
  await expect(latest).toContainText('83 staff-minutes');
  await planner.close();
  await context.close();
  assert.deepEqual(errors,[]);
  console.log('R3',browser.version(),'27 cursor checks, earlier approval, receipt link, axe, mobile, reload and stale rejection passed.');
}finally{
  await browser.close();
}
