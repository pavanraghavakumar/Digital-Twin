import { expect, test, type Browser, type Page } from '@playwright/test';
import type { Run } from '../src/app/core/openapi';
import { assumption, button, dialog, field, fits, link, login, prepare, press } from './planning-driver';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Only use the disposable exercise and worker.');
test.use({trace:'off',video:'off',screenshot:'off'});

async function approve(browser:Browser,comparison:string,run:Run,revision=false){
  const owner=await browser.newPage();
  try{
    await login(owner,'planning-owner');
    await owner.goto(comparison);
    const form=owner.locator('app-decision-form');
    await field(form,'primary_run_id').selectOption(run.id);
    const details=form.locator('details.assumptions');
    await details.locator('summary').press('Enter');
    await expect(details.locator('dd')).toHaveText([run.id,run.option_version_id]);
    await expect(details.locator('li')).toHaveCount(run.assumptions.length);
    const viewport=owner.viewportSize()!;
    await owner.setViewportSize({width:360,height:800});
    await expect.poll(()=>details.evaluate(panel=>{
      const box=panel.getBoundingClientRect();
      return box.left>=0 && box.right<=innerWidth && panel.scrollWidth<=panel.clientWidth+1 &&
        [...panel.querySelectorAll('dd')].every(el=>el.scrollWidth<=el.clientWidth+1 &&
          el.getBoundingClientRect().left>=box.left+10);
    })).toBe(true);
    await owner.setViewportSize(viewport);
    await details.locator('summary').press('Space');
    await expect(details.locator('dd').first()).toBeHidden();
    await field(form,'rationale').fill(run.option_name==='Lean'
      ?'Keep staff available for the next shift.':'Leave more time for the handover.');
    await field(form,'assumptions').fill(assumption);
    await field(form,'reconsider_condition').fill('Review if the equipment register changes.');
    if(revision)await field(form,'revision_reason').fill('Reserve the additional staff for later work.');
    await press(button(form,'Review decision'));
    await expect(dialog(owner)).toContainText('Primary run · '+run.id);
    const recorded=owner.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/decisions'));
    await press(button(dialog(owner),revision?'Record revised decision':'Record decision'));
    const response=await recorded;
    expect(response.status()).toBe(200);
    const decision=await response.json();
    expect(decision).toMatchObject({current:true,primary_run_id:run.id,decided_by:'planning-owner'});
    await expect(owner.locator('app-decision-detail')).toContainText(decision.rationale);
    return decision;
  }finally{await owner.close();}
}

async function noBattle(page:Page){
  await expect(page.getByRole('button',{name:/^Play 3D battle/})).toHaveCount(0);
  await expect(page.locator('app-battle-player')).toHaveCount(0);
}

async function timelineOnly(page:Page,name:string){
  const timeline=button(page,'Plan timeline · '+name);
  await expect(timeline).toBeVisible();
  await noBattle(page);
  await press(timeline);
  const box=dialog(page);
  await expect(box.getByLabel('Replay time',{exact:true})).toBeVisible();
  await expect(button(box,'Play 3D battle')).toHaveCount(0);
  await press(button(box,'Return to results'));
  await expect(timeline).toBeFocused();
}

async function previewOnly(page:Page){
  const arena=page.locator('app-exercise-arena');
  await arena.scrollIntoViewIfNeeded();
  await expect(arena.locator('app-battle-preview')).toBeVisible();
  await noBattle(page);
}

test('match a plan once, save the pair and play three turns only in the approved review',async({page,browser})=>{
  test.setTimeout(300_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {fast,lean,get,url,project}=await prepare(page);
  const anchor=await project(fast.option_version_id,{
    horizon_xt:new Date(Date.parse(fast.horizon_xt)-60_000).toISOString(),automatic_study:true,
  });
  const posts:string[]=[];
  page.on('request',r=>{if(r.method()==='POST' && r.url().endsWith('/runs'))posts.push(r.url());});
  await page.goto(url('/runs/'+anchor.id));
  const choice=page.getByRole('combobox',{name:'Alternative plan'});
  await expect(choice).toBeVisible();
  await noBattle(page);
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
  await expect(page.locator('app-run-result .measure').first()).toContainText('min simulated');
  await captureScreen(page,'elapsed-result',page.locator('app-run-result .overview'));
  await timelineOnly(page,'Lean');
  await link(study,'Compare matching plans').click();
  await expect(field(page,'reference_run_id')).toHaveValue(peer.id);
  const plans=page.locator('.pair-preview');
  await expect(plans).toContainText('Lean');
  await expect(plans).toContainText('Fast');
  await expect(field(page,'name')).not.toHaveValue('');
  await noBattle(page);
  for(const width of [1366,768,390]){
    await page.setViewportSize({width,height:768});
    await fits(page);
  }
  await page.setViewportSize({width:1366,height:768});
  const saving=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/comparisons'));
  await press(button(page,'Save comparison'));
  const responsePair=await saving;
  expect(responsePair.status()).toBe(200);
  const pair=await responsePair.json();
  expect(pair.reference_run_id).toBe(peer.id);
  expect(pair.runs.map((r:{run_id:string})=>r.run_id).sort()).toEqual([peer.id,anchor.id].sort());
  const comparison=url('/comparisons/'+pair.id);
  await expect(page).toHaveURL(comparison);
  await previewOnly(page);
  await expect(page.locator('.scores .compare-row b').first()).toContainText('min');
  await captureScreen(page,'elapsed-comparison',page.locator('app-comparison .overview'));
  await timelineOnly(page,'Lean');
  for(const [route,content] of [['/twin','app-digital-twin .steps'],['/options','app-option-list .saved'],
    ['/comparisons','app-comparison-list .plan-grid']] as const){
    await page.goto(url(route));
    await expect(page.locator(content)).toBeVisible();
    await expect(page.locator('app-exercise-arena,app-battle-preview')).toHaveCount(0);
    await noBattle(page);
    if(route==='/options'){
      const card=page.locator('app-option-card').filter({has:link(page,'View results for Lean v'+saved.version_no)});
      await expect(card.locator('.sequence.simulated .step')).toHaveCount(saved.activities.length);
      await expect(card.locator('.summary')).toContainText('min simulated');
      for(const width of [1366,768,390]){
        await page.setViewportSize({width,height:768});
        await fits(page);
        await captureScreen(page,'plan-overview',width===1366?page.locator('.saved-options'):card);
      }
      await page.setViewportSize({width:1366,height:768});
    }
  }
  await page.goto(url('/review'));
  await expect(page.locator('app-review-page')).toContainText('No decisions recorded yet');
  await noBattle(page);

  const decision=await approve(browser,comparison,saved);
  const review=url('/review')+'&decision='+decision.id;
  await page.goto(review);
  await expect(page.getByLabel('Decision revision')).toHaveValue(decision.id);
  await expect(link(page,'Original projection')).toHaveAttribute('href',url('/runs/'+peer.id));
  const launch=button(page,'Play 3D battle · Lean');
  await captureScreen(page,'review-current');
  await press(launch);
  const player=dialog(page).locator('app-battle-player');
  await expect(player.locator('canvas')).toBeVisible();
  await expect(player).toContainText('Fictional');
  await expect(player).toContainText('Lean v'+saved.version_no);
  await expect(player.locator('.cinema')).toBeVisible();
  await expect.poll(async()=> (await player.getByLabel('Simulation time').boundingBox())?.width??0)
    .toBeGreaterThan(120);
  await player.getByLabel('Playback speed').selectOption('4');
  const menus=new Set<string>();
  const played:string[]=[];
  for(const [i,move] of [3,4,5].entries()){
    const prompt=player.getByRole('group',{name:'Choose Blue’s next move',exact:true});
    await expect(prompt).toBeVisible({timeout:36_000});
    await expect(prompt).toContainText((i+2)+' / 4');
    await expect(button(player,'Your move')).toBeDisabled();
    const choices=await prompt.locator('button[data-move]').evaluateAll(buttons=>
      buttons.map(b=>b.getAttribute('data-move')).sort());
    expect(new Set(choices).size).toBeGreaterThanOrEqual(4);
    menus.add(choices.join(','));
    const before=await player.getByLabel('Simulation time').inputValue();
    await page.waitForTimeout(250);
    expect(await player.getByLabel('Simulation time').inputValue()).toBe(before);
    const next=prompt.locator('[data-move="'+move+'"]');
    await expect(next).toBeVisible();
    await expect(next).toBeEnabled();
    const bounds=await player.locator('.view').boundingBox();
    const panel=await prompt.boundingBox();
    expect(panel!.y).toBeGreaterThanOrEqual(bounds!.y+bounds!.height-1);
    await captureScreen(page,'review-move-'+move);
    played.push((await next.locator('b').textContent())!.trim());
    if(i===0)await press(next);
    else await next.click();
    await expect(prompt).toHaveCount(0);
  }
  expect(menus.size).toBe(3);
  await expect(button(player,'Finish battle')).toBeVisible({timeout:36_000});
  const recap=await player.locator('.result-moves').textContent();
  await captureScreen(page,'review-complete');
  expect(recap?.split('·').map(move=>move.trim())).toEqual(played);
  await button(player,'Finish battle').click();
  await expect(launch).toBeFocused();
  const timeline=button(page,'Plan timeline · Lean');
  await press(timeline);
  const box=dialog(page);
  const clock=box.getByLabel('Replay time');
  await expect(box).toContainText('Run '+peer.id);
  await expect(box).toContainText(saved.result_sha256);
  await clock.press('End');
  await expect(clock).not.toHaveValue('0');
  const instant=await clock.inputValue();
  await button(box,'Play 3D battle').click();
  await expect(box.locator('app-battle-player canvas')).toBeVisible();
  await button(box,'Plan timeline').click();
  await expect(clock).toHaveValue(instant);
  await button(box,'Return to results').click();
  await expect(timeline).toBeFocused();
  for(const width of [768,390]){
    await page.setViewportSize({width,height:768});
    await press(launch);
    await expect(player.locator('canvas')).toBeVisible();
    await press(button(player,'Return to results'));
    await expect(launch).toBeFocused();
    await expect(page).toHaveURL(review);
  }
  const reviewed=await get('/decisions/'+decision.id+'/review');
  expect(reviewed.decision).toMatchObject({id:decision.id,current:true,primary_run_id:peer.id});
  expect(reviewed.execution).toBeNull();
  expect((await get('/runs/'+peer.id)).result_sha256).toBe(saved.result_sha256);
  await page.setViewportSize({width:1366,height:768});
  await page.goto(comparison);
  await previewOnly(page);
  // Exercise the offline preview with the browser's canvas interface unavailable.
  // Keep the same authenticated session, production assets and saved result.
  await page.addInitScript(()=>Object.defineProperty(window,'CanvasRenderingContext2D',{value:undefined}));
  await page.goto(url('/runs/'+peer.id));
  const fallback=page.locator('app-battle-preview');
  await expect(fallback).toHaveAttribute('data-state','unavailable');
  await expect(fallback).toContainText('Setting preview');
  await expect.poll(()=>fallback.locator('img').evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(button(page,'Plan timeline · Lean')).toBeEnabled();
  await noBattle(page);
  expect((await get('/runs/'+peer.id)).result_sha256).toBe(saved.result_sha256);
  expect(posts).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('readers and planners inspecting a superseded decision retain only the timeline',async({page,browser})=>{
  test.setTimeout(240_000);
  const {fast,lean,url,comparison}=await prepare(page);
  const decision=await approve(browser,comparison,fast);
  const review=url('/review')+'&decision='+decision.id;
  for(const account of ['planning-owner','planning-reviewer','planning-viewer']){
    const reader=await browser.newPage();
    try{
      await login(reader,account);
      await reader.goto(url('/runs/'+fast.id));
      await timelineOnly(reader,'Fast');
      await expect(reader.getByRole('button',{name:/^Play 3D battle|^Repeat frozen inputs|^Run matching plan|^Record decision/})).toHaveCount(0);
      await reader.goto(review);
      await expect(reader.getByLabel('Decision revision')).toHaveValue(decision.id);
      await timelineOnly(reader,'Fast');
    }finally{
      await reader.close();
    }
  }
  const revised=await approve(browser,comparison,lean,true);
  expect(revised.supersedes_decision_id).toBe(decision.id);
  await page.goto(review);
  await expect(page.getByRole('heading',{name:'Fast · Superseded approval',exact:true})).toBeVisible();
  await timelineOnly(page,'Fast');
  await page.getByLabel('Decision revision').selectOption(revised.id);
  await expect(button(page,'Play 3D battle · Lean')).toBeVisible();
  await expect(button(page,'Play 3D battle · Fast')).toHaveCount(0);
});
