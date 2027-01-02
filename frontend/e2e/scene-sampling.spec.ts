import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectDashboard } from './landing';
import { battles, durationOf, resultOf, simulate, snapshot, type Battle } from '../src/app/dt/encounters/battles';
import { createSampler, type SampleResult } from '../src/app/dt/encounters/sampling';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Use the disposable local service and its isolated accounts only.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce',actionTimeout:35_000});

const button=(player:Locator,name:string)=>player.getByRole('button',{name,exact:true});
const slider=(player:Locator)=>player.getByRole('slider',{name:'Simulation time',exact:true});

async function library(page:Page){
  const problems:string[]=[];
  page.on('pageerror',error=>problems.push(error.message));
  page.on('console',message=>{
    // A WebGL shader can fail without throwing a JS exception. A visible
    // canvas and working controls alone do not prove that it drew anything.
    if(message.type()==='error' && /webgl|shader|glsl/i.test(message.text()))problems.push(message.text().slice(0,300));
  });
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.protocol.startsWith('http') && url.hostname!=='127.0.0.1')problems.push(url.hostname);
    if(url.pathname.startsWith('/api/v1/dt/') && !['GET','HEAD'].includes(request.method())){
      problems.push(request.method()+' '+url.pathname);
    }
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill('planner-a');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).press('Enter');
  await expectDashboard(page);
  const menu=page.getByRole('button',{name:'Open navigation'});
  if(await menu.isVisible())await menu.click();
  await expect(page.locator('nav.areas').getByRole('link',{name:'3D Combat',exact:true})).toHaveAttribute('href',/\/combat\?generation=/);
  await page.locator('nav.areas').getByText('3D Combat').click();
  await expect(page.locator('.library .scene')).toHaveCount(8);
  const source=page.getByLabel('Scene source');
  if(await source.count())await source.selectOption('practice');
  await expect(page.locator('.library .scene').first()).toHaveAccessibleName(/^Open /);
  return {player:page.locator('app-battle-player'),problems};
}

test.describe('normal motion',()=>{
  test.use({reducedMotion:'no-preference'});
  test('the moving sea and air views pause, seek backwards and resume the same sampled run',async({page})=>{
    test.setTimeout(150_000);
    const {player,problems}=await library(page);
    for(const [id,selection] of [['strait','1'],['storm','0'],['canyon','0']] as const){
      const battle=battles.find(candidate=>candidate.id===id)!;
      await page.locator('.filters button').filter({hasText:battle.domain}).click();
      await page.getByRole('button',{name:'Open '+battle.name,exact:true}).click();
      await expect(button(player,'Pause')).toBeEnabled({timeout:35_000});
      await button(player,'Pause').click();
      const chapter=player.locator('.chapters button');
      await chapter.nth(1).click();
      await player.getByLabel('Follow unit').selectOption(selection);
      const sample=player.locator('.sampling');
      const expected=reference(battle);
      await expect(sample).toHaveAttribute('data-trial',String(expected.sample.chosen));
      const cursor=String(battle.seconds/4);
      await expect(slider(player)).toHaveValue(cursor);
      const state=snapshot(expected.sim,battle.seconds/4);
      const totals=[state.blue,state.red].map(n=>n+' pts');
      await expect(player.locator('.teams b')).toHaveText(totals);
      await button(player,'Cinema').click();
      await expect(player.locator('canvas')).toBeFocused();
      await captureScreen(page,'moving-'+id);
      await expect(slider(player)).toHaveValue(cursor);
      await button(player,'Play').click();
      await expect.poll(async()=>Number(await slider(player).inputValue())).toBeGreaterThan(Number(cursor));
      await button(player,'Pause').click();
      await page.keyboard.press('Escape');
      await chapter.nth(2).click();
      await expect(slider(player)).toHaveValue(String(battle.seconds/2));
      await chapter.nth(1).click();
      await expect(slider(player)).toHaveValue(cursor);
      await expect(player.locator('.teams b')).toHaveText(totals);
      await expect(sample).toHaveAttribute('data-trial',String(expected.sample.chosen));
      await button(player,'Close battle').click();
      await expect(player).toHaveCount(0);
    }
    expect(problems).toEqual([]);
  });
});

// Repeat the calculation outside the browser. The score displayed by the player must
// also be derivable from the actual events in the selected sample, including its bonus.
function reference(battle:Battle,run=1,orders=[0,0,0,0],locked:number[]=[]){
  const sampler=createSampler({battleId:battle.id,elimination:true,run,orders,locked,trials:1000});
  expect(sampler.step(1000)).toBe(1000);
  const sample=sampler.finish();
  const sim=simulate({...battle,elimination:true},run,orders,sample.streams);
  const end=snapshot(sim,durationOf(sim));
  expect([sample.blue,sample.red]).toEqual([end.blue,end.red]);
  const survivors=sim.units.filter(u=>end.hp[u.id]!>0);
  expect(new Set(survivors.map(u=>u.side))).toEqual(new Set([sample.outcome]));
  expect(sample.counts.Draw).toBe(0);
  expect(sample.counts[sample.outcome]).toBeGreaterThan(0);
  expect(sample.counts.Blue+sample.counts.Draw+sample.counts.Red).toBe(1000);
  expect(sample.chosen).toBeGreaterThanOrEqual(1);
  expect(sample.chosen).toBeLessThanOrEqual(1000);
  return {sample,sim,end,locked:locked.length};
}

async function verified(player:Locator,result:ReturnType<typeof reference>,engine='worker'){
  const panel=player.locator('.sampling');
  await expect(panel).toHaveAttribute('data-status','ready',{timeout:35_000});
  await expect(panel.locator('summary')).toContainText('Monte Carlo');
  const {sample,locked}=result;
  const expected={
    engine,locked,seed:sample.seed,trials:1000,trial:sample.chosen,streams:sample.streams.join(','),
    'blue-wins':sample.counts.Blue,'red-wins':sample.counts.Red,draws:sample.counts.Draw,
    'blue-score':sample.blue,'red-score':sample.red,outcome:sample.outcome,
  };
  for(const [key,value] of Object.entries(expected))await expect(panel).toHaveAttribute('data-'+key,String(value));
}

async function finalScore(player:Locator,sample:SampleResult,bonus:number){
  await slider(player).press('End');
  const loser=sample.outcome==='Blue'?'Red':'Blue';
  await expect(player.locator('.result strong')).toHaveText(sample.outcome+' wins · '+loser+' has no active units');
  await expect(player.locator('.map-key')).toContainText(loser+' 0/');
  await expect(player.locator('.result')).toContainText(bonus+' Blue objective points');
  await expect(player.locator('.teams b')).toHaveText([sample.blue+' pts',sample.red+' pts']);
  await expect(player.locator('.chart time')).toHaveText(await player.locator('.transport time').last().innerText());
}

test('3D practice automatically samples all three domains and replays the exact selected outcome',async({page})=>{
  test.setTimeout(180_000);
  const {player,problems}=await library(page);
  for(const id of ['ridge','strait','canyon']){
    const battle=battles.find(b=>b.id===id)!;
    await page.locator('.filters button').filter({hasText:battle.domain}).click();
    await page.getByRole('button',{name:'Open '+battle.name,exact:true}).click();
    const result=reference(battle);
    await verified(player,result);
    await expect(player.locator('canvas')).toBeVisible();
    await expect(button(player,'Play')).toBeEnabled({timeout:35_000});
    await expect(slider(player)).toHaveValue('0');
    await finalScore(player,result.sample,result.end.bonus);
    await captureScreen(page,'sampled-'+id);
    await button(player,'Replay this run').click();
    await expect(player.locator('.result')).toHaveCount(0);
    await finalScore(player,result.sample,result.end.bonus);
    await verified(player,result);
    await button(player,'Close battle').click();
    await expect(player).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});

test('a next-phase choice preserves completed exchanges and New variation starts a fresh calculation',async({page})=>{
  test.setTimeout(120_000);
  const {player,problems}=await library(page);
  const battle=battles.find(b=>b.id==='ridge')!;
  await page.getByRole('button',{name:'Open '+battle.name,exact:true}).click();
  const first=reference(battle);
  await verified(player,first);
  await expect(button(player,'Play')).toBeEnabled({timeout:35_000});
  const time=slider(player);
  await time.evaluate((input:HTMLInputElement)=>{
    input.value='12';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const prior=snapshot(first.sim,12);
  expect(prior.impacts.length).toBeGreaterThan(0);
  await expect(player.locator('.chart time')).toHaveText('00:12');
  await expect(player.locator('.teams b')).toHaveText([prior.blue+' pts',prior.red+' pts']);
  const event=await player.locator('.now .event').innerText();
  const strength=await player.locator('.teams small').allTextContents();
  const guard=player.locator('.actions button').filter({has:page.getByText('Guard',{exact:true})});
  await guard.click();
  await expect(guard).toHaveAttribute('aria-pressed','true');
  await expect(player.locator('.sampling')).toHaveAttribute('data-locked','1',{timeout:35_000});
  const changed=reference(battle,1,[0,1,0,0],first.sample.streams.slice(0,1));
  await verified(player,changed);
  await expect(time).toHaveValue('12');
  await expect(player.locator('.teams b')).toHaveText([prior.blue+' pts',prior.red+' pts']);
  await expect(player.locator('.teams small')).toHaveText(strength);
  await expect(player.locator('.now .event')).toHaveText(event);
  await player.locator('.chapters button').nth(1).click();
  await expect(player.locator('.now h2')).toContainText('Blue · Guard');
  await finalScore(player,changed.sample,changed.end.bonus);
  await button(player,'New variation').click();
  await expect(player.locator('.title')).toContainText('Simulation 2');
  const fresh=reference(battle,2);
  expect(fresh.sample.seed).not.toBe(first.sample.seed);
  await verified(player,fresh);
  await expect(button(player,'Play')).toBeEnabled({timeout:35_000});
  await expect(time).toHaveValue('0');
  await finalScore(player,fresh.sample,fresh.end.bonus);
  await button(player,'Close battle').click();
  await expect(player).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('mobile practice computes locally without a Worker or WebGL and keeps single-run mode separate',async({page})=>{
  test.setTimeout(120_000);
  await page.setViewportSize({width:360,height:800});
  await page.addInitScript(()=>{
    Object.defineProperty(window,'Worker',{value:undefined,configurable:true});
    const original=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(type:string,...args:unknown[]){
      return type==='webgl2'?null:Reflect.apply(original,this,[type,...args]);
    }});
  });
  const {player,problems}=await library(page);
  const battle=battles.find(b=>b.id==='orchard')!;
  await page.getByRole('button',{name:'Open '+battle.name,exact:true}).click();
  const result=reference(battle);
  await verified(player,result,'local');
  await expect(player.locator('.quality')).toBeVisible({timeout:35_000});
  const panel=player.locator('.sampling');
  const shortcut=button(player,'Show Monte Carlo results');
  const quality=player.locator('.quality');
  const [a,b]=await Promise.all([shortcut.boundingBox(),quality.boundingBox()]);
  expect(a!.x>=b!.x+b!.width || a!.y>=b!.y+b!.height).toBe(true);
  await shortcut.click();
  await expect(panel.locator('summary')).toBeFocused();
  await expect(panel).toHaveJSProperty('open',true);
  const expand=async()=>{
    if(!await panel.evaluate((details:HTMLDetailsElement)=>details.open))await panel.locator('summary').click();
  };
  await expand();
  await captureScreen(page,'sampled-mobile',panel);
  for(const el of [panel,player.locator('.layout')]){
    expect(await el.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  }
  await finalScore(player,result.sample,result.end.bonus);
  await expand();
  await button(player,'Use single run').click();
  await expect(panel).toHaveAttribute('data-status','classic');
  await expect(slider(player)).toHaveValue('0');
  await expect(button(player,'Play')).toBeEnabled();
  const classic=resultOf(simulate({...battle,elimination:true},1,[0,0,0,0]));
  await slider(player).press('End');
  await expect(player.locator('.teams b')).toHaveText([classic.blue+' pts',classic.red+' pts']);
  await expand();
  await button(player,'Use Monte Carlo').click();
  await verified(player,result,'local');
  await expect(slider(player)).toHaveValue('0');
  await expect(button(player,'Play')).toBeEnabled();
  await finalScore(player,result.sample,result.end.bonus);
  await page.keyboard.press('Escape');
  await expect(player).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('larger samples restart from the start and closing during calculation retires the result',async({page})=>{
  test.setTimeout(140_000);
  const {player,problems}=await library(page);
  const battle=battles.find(b=>b.id==='ridge')!;
  const open=page.getByRole('button',{name:'Open '+battle.name,exact:true});
  await open.click();
  await verified(player,reference(battle));
  const panel=player.locator('.sampling');
  await panel.locator('summary').click();
  await captureScreen(page,'sampled-distribution',panel);
  await slider(player).press('End');
  await panel.getByRole('combobox').selectOption('5000');
  await expect(panel).toHaveAttribute('data-trials','5000',{timeout:35_000});
  await expect(slider(player)).toHaveValue('0');
  const sampler=createSampler({battleId:battle.id,elimination:true,run:1,orders:[0,0,0,0],locked:[],trials:5000});
  sampler.step(5000);
  const expanded=sampler.finish();
  await expect(panel).toHaveAttribute('data-blue-wins',String(expanded.counts.Blue));
  await expect(panel).toHaveAttribute('data-draws',String(expanded.counts.Draw));
  await expect(panel).toHaveAttribute('data-red-wins',String(expanded.counts.Red));
  await expect(panel).toHaveAttribute('data-trial',String(expanded.chosen));
  const replay=simulate({...battle,elimination:true},1,[0,0,0,0],expanded.streams);
  await finalScore(player,expanded,snapshot(replay,durationOf(replay)).bonus);
  await panel.getByRole('combobox').selectOption('10000');
  await button(player,'Close battle').click();
  await expect(player).toHaveCount(0);
  await open.click();
  await verified(player,reference(battle,2));
  await expect(slider(player)).toHaveValue('0');
  await button(player,'Close battle').click();
  expect(problems).toEqual([]);
});

test('a last-frame seek and a reset in the same frame keep the thumb, time and map together',async({page})=>{
  test.setTimeout(120_000);
  const {player,problems}=await library(page);
  await page.getByRole('button',{name:'Open Dust ridge',exact:true}).click();
  const panel=player.locator('.sampling');
  await expect(panel).toHaveAttribute('data-status','ready',{timeout:35_000});
  await panel.locator('summary').click();
  // A native range input changes immediately. Deliver the next command in
  // the same browser task so the test cannot depend on a paint in between.
  for(const mode of ['resample','classic'] as const){
    await player.evaluate((el,action)=>{
      const input=el.querySelector<HTMLInputElement>('.transport input[type=range]')!;
      input.value=input.max;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      if(action==='resample'){
        const select=el.querySelector<HTMLSelectElement>('.sampling select')!;
        select.value='5000';
        select.dispatchEvent(new Event('change',{bubbles:true}));
      }else{
        const button=Array.from(el.querySelectorAll<HTMLButtonElement>('.sampling button'))
          .find(b=>b.textContent.trim()==='Use single run')!;
        button.click();
      }
    },mode);
    if(mode==='resample')await expect(panel).toHaveAttribute('data-trials','5000',{timeout:35_000});
    await expect(panel).toHaveAttribute('data-status',mode==='classic'?'classic':'ready',{timeout:35_000});
    await expect(slider(player)).toHaveValue('0');
    await expect(player.locator('.transport time').first()).toHaveText('00:00');
    await expect(player.locator('.chart time')).toHaveText('00:00');
    await expect(player.locator('.result')).toHaveCount(0);
    await expect(button(player,'Play')).toBeEnabled();
  }
  await button(player,'Close battle').click();
  expect(problems).toEqual([]);
});

test('cinema frames the selected model and preserves the sampled timeline across camera changes',async({page})=>{
  test.setTimeout(170_000);
  const {player,problems}=await library(page);
  const shots=[
    ['ridge',0],['town',0],['strait',1],['canyon',0],
  ] as const;
  for(const [id,unit] of shots){
    const b=battles.find(v=>v.id===id)!;
    await page.locator('.filters button').filter({hasText:b.domain}).click();
    await page.getByRole('button',{name:'Open '+b.name,exact:true}).click();
    const result=reference(b);
    await verified(player,result);
    await expect(button(player,'Play')).toBeEnabled({timeout:35_000});
    const canvas=player.locator('canvas');
    await player.locator('.chapters button').nth(1).click();
    await player.getByLabel('Follow unit').selectOption(String(unit));
    const time=b.seconds/4;
    const cursor=String(time);
    const stamp='00:'+Math.floor(time).toString().padStart(2,'0');
    // Native range values can change before the framework paints the score.
    // Use the chosen trial at this chapter as the reference in both layouts.
    const state=snapshot(result.sim,time);
    const points=[String(state.blue),String(state.red)];
    const scores=points.map(n=>n+' pts');
    const sample=String(result.sample.chosen);
    await expect(slider(player)).toHaveValue(cursor);
    await expect(player.locator('.chart time')).toHaveText(stamp);
    await expect(player.locator('.teams b')).toHaveText(scores);
    await expect(player.locator('.sampling')).toHaveAttribute('data-trial',sample);
    const width=await canvas.evaluate(c=>c.clientWidth);
    await button(player,'Cinema').click();
    await expect(canvas).toBeFocused();
    await expect(player.locator('aside')).toBeHidden();
    await expect(player.locator('.match-strip b')).toHaveText(points);
    await expect(player.locator('.match-strip time')).toHaveText(stamp);
    await expect.poll(()=>canvas.evaluate(c=>c.clientWidth)).toBeGreaterThan(width);
    await expect(player.locator('.scene-caption')).toContainText(b.chapters[1]!);
    await captureScreen(page,'cinema-'+id);
    await button(player,'Overhead').click();
    await expect(button(player,'Overhead')).toHaveAttribute('aria-pressed','true');
    await expect(player.locator('.match-strip b')).toHaveText(points);
    await expect(player.locator('.match-strip time')).toHaveText(stamp);
    await captureScreen(page,'overhead-'+id);
    await page.keyboard.press('Escape');
    await expect(player.locator('aside')).toBeVisible();
    await expect(slider(player)).toHaveValue(cursor);
    await expect(player.locator('.sampling')).toHaveAttribute('data-trial',sample);
    await expect(player.locator('.chart time')).toHaveText(stamp);
    await expect(player.locator('.teams b')).toHaveText(scores);
    await expect(button(player,'Play')).toBeEnabled();
    await button(player,'Close battle').click();
    await expect(player).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});

test('Dust ridge helicopters move independently above parked trucks and replay the same exchanges',async({page})=>{
  test.setTimeout(120_000);
  const {player,problems}=await library(page);
  const result=reference(battles.find(b=>b.id==='ridge')!);
  await button(page.locator('.library'),'Open Dust ridge').click();
  await verified(player,result);
  await expect(button(player,'Play')).toBeEnabled({timeout:35_000});
  await button(player,'Overhead').click();
  await button(player,'Top view').click();
  const seek=async(seconds:number)=>{
    await slider(player).evaluate((input:HTMLInputElement,value)=>{
      input.value=String(value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    },seconds);
    await expect(slider(player)).toHaveValue(String(seconds));
  };
  const positions=()=>player.locator('.chart .symbol').evaluateAll(nodes=>
    Object.fromEntries(nodes.map(el=>[el.querySelector('text')!.textContent!,el.getAttribute('transform')])));
  await seek(14);
  const before=await positions();
  await seek(17);
  const after=await positions();
  for(const name of ['A2','A4','A5','R5']){
    expect(before[name]).toBeTruthy();
    expect(after[name]).toBeTruthy();
    if(name.endsWith('5'))expect(after[name]).not.toBe(before[name]);
    else expect(after[name]).toBe(before[name]);
  }
  await seek(14);
  expect(await positions()).toEqual(before);
  for(const name of ['A5','R5']){
    const event=result.sim.events.find(e=>result.sim.units[e.source]!.name===name)!;
    await seek(Math.round((event.at+event.end)*5)/10);
    await expect(player.locator('.exchange b').first()).toHaveText(name);
    await expect(player.locator('.exchange')).toContainText('In flight');
    await player.locator('.symbol').filter({hasText:name}).press('Enter');
    await expect(button(player,'Follow')).toHaveAttribute('aria-pressed','true');
    await expect(player.locator('.scene-caption')).toContainText(name+' · Helicopter');
  }
  await finalScore(player,result.sample,result.end.bonus);
  await button(player,'Close battle').click();
  expect(problems).toEqual([]);
});
