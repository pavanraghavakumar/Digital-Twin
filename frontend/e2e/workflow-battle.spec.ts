import { expect, test } from '@playwright/test';
import { button, dialog, field, fits, link, login, prepare } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'],'Only use the disposable exercise and worker.');
test.use({trace:'off',video:'off',screenshot:'off'});

test('match a plan once, play three turns, pin the pair and return to the untouched result',async({page})=>{
  test.setTimeout(240_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {fast,lean,get,url,project,comparison}=await prepare(page);
  const anchor=await project(fast.option_version_id,{
    horizon_xt:new Date(Date.parse(fast.horizon_xt)-60_000).toISOString(),automatic_study:true,
  });
  const posts:string[]=[];
  page.on('request',r=>{if(r.method()==='POST' && r.url().endsWith('/runs'))posts.push(r.url());});
  await page.goto(url('/runs/'+anchor.id));
  const choice=page.getByRole('combobox',{name:'Alternative plan'});
  await expect(choice).toBeVisible();
  await choice.selectOption(lean.option_version_id);
  const start=button(page,'Run matching plan');
  await expect(start).toBeEnabled();
  const response=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/runs'));
  await start.dblclick();
  const peer=await (await response).json();
  await expect(page).toHaveURL(url('/runs/'+peer.id));
  await expect.poll(async()=>(await get('/runs/'+peer.id)).status,{timeout:60_000}).toBe('succeeded');
  const saved=await get('/runs/'+peer.id);
  expect(saved.conditions_sha256).toBe(anchor.conditions_sha256);
  expect(saved.option_version_id).toBe(lean.option_version_id);
  expect(posts).toHaveLength(1);
  const study=page.getByRole('region',{name:'Automatic analysis'});
  await expect(study.locator('.badge')).toHaveText('Complete',{timeout:90_000});
  await expect(start).toHaveCount(0);
  await page.reload();
  await expect(study.locator('.badge')).toHaveText('Complete');
  await expect(page.locator('app-battle-preview')).toHaveAttribute('data-state','ready',{timeout:30_000});
  const launch=button(page,'Play 3D battle · Lean');
  await launch.click();
  const player=dialog(page).locator('app-battle-player');
  await expect(player.locator('canvas')).toBeVisible();
  await expect(player).toContainText('Fictional');
  await expect(player.locator('.cinema')).toBeVisible();
  await expect.poll(async()=> (await player.getByLabel('Simulation time').boundingBox())?.width??0)
    .toBeGreaterThan(120);
  await player.getByLabel('Playback speed').selectOption('4');
  for(const [i,move] of ['Guard','Rally','Pressure'].entries()){
    const prompt=player.getByRole('group',{name:'Choose Blue’s next move'});
    await expect(prompt).toBeVisible({timeout:36_000});
    await expect(prompt).toContainText((i+2)+' / 4');
    await expect(button(player,'Your move')).toBeDisabled();
    const before=await player.getByLabel('Simulation time').inputValue();
    await page.waitForTimeout(250);
    expect(await player.getByLabel('Simulation time').inputValue()).toBe(before);
    await prompt.getByRole('button',{name:new RegExp(move)}).click();
    await expect(prompt).toHaveCount(0);
  }
  await expect(button(player,'Finish battle')).toBeVisible({timeout:36_000});
  await button(player,'Finish battle').click();
  await expect(launch).toBeFocused();
  await button(page,'Plan timeline · Lean').click();
  const box=dialog(page);
  const clock=box.getByLabel('Replay time');
  await clock.press('End');
  const instant=await clock.inputValue();
  await button(box,'Play 3D battle').click();
  await expect(box.locator('app-battle-player canvas')).toBeVisible();
  await button(box,'Plan timeline').click();
  await expect(clock).toHaveValue(instant);
  await button(box,'Return to results').click();
  expect((await get('/runs/'+peer.id)).result_sha256).toBe(saved.result_sha256);
  await link(study,'Compare matching plans').click();
  await expect(field(page,'reference_run_id')).toHaveValue(peer.id);
  const plans=page.locator('.pair-preview');
  await expect(plans).toContainText('Lean');
  await expect(plans).toContainText('Fast');
  await expect(field(page,'name')).not.toHaveValue('');
  for(const width of [1366,768,390]){
    await page.setViewportSize({width,height:768});
    await fits(page);
  }
  for(const route of [url('/options'),comparison]){
    await page.setViewportSize({width:1366,height:768});
    await page.goto(route);
    const play=button(page.locator('app-exercise-arena'),'Play 3D battle');
    await expect(play).toBeVisible();
    await play.press('Enter');
    await expect(player.locator('canvas')).toBeVisible();
    await button(player,'Close battle').click();
    await expect(play).toBeFocused();
    await expect(page).toHaveURL(route);
  }
  // Exercise the offline preview with the browser's canvas interface unavailable.
  // Keep the same authenticated session, production assets and saved result.
  await page.addInitScript(()=>Object.defineProperty(window,'CanvasRenderingContext2D',{value:undefined}));
  await page.goto(url('/runs/'+peer.id));
  const fallback=page.locator('app-battle-preview');
  await expect(fallback).toHaveAttribute('data-state','unavailable');
  await expect(fallback).toContainText('Setting preview');
  await expect.poll(()=>fallback.locator('img').evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(button(page,'Plan timeline · Lean')).toBeEnabled();
  expect((await get('/runs/'+peer.id)).result_sha256).toBe(saved.result_sha256);
  expect(posts).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('read-only exercise roles can inspect a saved result without starting trials or approving from results',async({page,browser})=>{
  test.setTimeout(190_000);
  const {fast,url}=await prepare(page);
  for(const account of ['planning-owner','planning-reviewer','planning-viewer']){
    const reader=await browser.newPage();
    try{
      await login(reader,account);
      await reader.goto(url('/runs/'+fast.id));
      const timeline=button(reader,'Plan timeline · Fast');
      await expect(timeline).toBeVisible();
      await expect(reader.getByRole('button',{name:/^Play 3D battle|^Repeat frozen inputs|^Run matching plan|^Record decision/})).toHaveCount(0);
      await timeline.click();
      await expect(dialog(reader).getByLabel('Replay time')).toBeVisible();
      await expect(button(dialog(reader),'Play 3D battle')).toHaveCount(0);
      await button(dialog(reader),'Return to results').click();
      await expect(timeline).toBeFocused();
    }finally{
      await reader.close();
    }
  }
});
