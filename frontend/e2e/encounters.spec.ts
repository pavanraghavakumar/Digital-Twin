import { expect, test, type Page } from '@playwright/test';
import { expectDashboard } from './landing';
import { captureScreen } from './screen-capture';
import { airImpact, battles, simulate } from '../src/app/dt/encounters/battles';

test.skip(!!process.env['AIMI_BASE_URL'],'Use the disposable local database only.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:35_000});

async function enter(page:Page){
  await page.goto('/login');
  await page.getByLabel('Username').fill('planner-a');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expectDashboard(page);
  const menu=page.getByRole('button',{name:'Open navigation'});
  if(await menu.isVisible())await menu.click();
  await expect(page.locator('nav.areas').getByRole('link',{name:'3D Combat',exact:true})).toHaveAttribute('href',/\/combat\?generation=/);
  await page.locator('nav.areas').getByText('3D Combat').click();
  await expect(page.locator('.library .scene')).toHaveCount(8);
}

test('Director toggles off during playback and manual zoom stays available while paused',async({page})=>{
  test.setTimeout(100_000);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await enter(page);
  await page.getByRole('button',{name:'Open Dust ridge',exact:true}).click();
  const player=page.locator('app-battle-player');
  const button=(name:string)=>player.getByRole('button',{name,exact:true});
  const director=button('Director'),reset=button('Reset view');
  const canvas=player.locator('.view canvas'),time=player.getByLabel('Simulation time');
  await expect(director).toBeEnabled({timeout:35000});
  await expect(director).toHaveAttribute('aria-pressed','true');
  const activeColour=await director.evaluate(el=>getComputedStyle(el).backgroundColor);
  await director.click();
  await expect(director).toHaveAttribute('aria-pressed','false');
  await expect(director).not.toHaveCSS('background-color',activeColour);
  await expect(reset).toBeEnabled();
  const before=Number(await time.inputValue());
  await expect.poll(async()=>Number(await time.inputValue())).toBeGreaterThan(before);
  await button('Pause').click();
  const paused=await time.inputValue();
  await captureScreen(page,'director-close',player.locator('.playback'));
  const close=await canvas.screenshot();
  await button('Zoom out').click();
  await expect.poll(async()=>close.equals(await canvas.screenshot())).toBe(false);
  const middle=await canvas.screenshot();
  await canvas.hover();
  await page.mouse.wheel(0,420);
  await expect.poll(async()=>middle.equals(await canvas.screenshot())).toBe(false);
  await captureScreen(page,'director-off',player.locator('.playback'));
  const wide=await canvas.screenshot();
  const box=(await canvas.boundingBox())!;
  await page.mouse.down({button:'right'});
  await page.mouse.move(box.x+box.width*.67,box.y+box.height/2,{steps:4});
  await page.mouse.up({button:'right'});
  await expect.poll(async()=>wide.equals(await canvas.screenshot())).toBe(false);
  await captureScreen(page,'director-pan',player.locator('.playback'));
  await expect(time).toHaveValue(paused);
  await button('Next exchange').click();
  await expect(director).toHaveAttribute('aria-pressed','false');
  await director.click();
  await expect(director).toHaveAttribute('aria-pressed','true');
  await expect(reset).toBeDisabled();
  await director.press('Space');
  await expect(director).toHaveAttribute('aria-pressed','false');
  await canvas.press('Home');
  await expect(director).toHaveAttribute('aria-pressed','true');
  await button('Overview').click();
  await expect(button('Overview')).toHaveAttribute('aria-pressed','true');
  await director.click();
  await expect(director).toHaveAttribute('aria-pressed','true');
});

test('Watch crew selects a ship and keyboard playback keeps the blueprint in sync',async({page})=>{
  test.setTimeout(100_000);
  await page.emulateMedia({reducedMotion:'reduce'});
  await enter(page);
  await page.locator('.library .filters button').filter({hasText:'Sea'}).click();
  await page.getByRole('button',{name:'Open Carrier strait',exact:true}).click();
  const player=page.locator('app-battle-player');
  const deck=player.getByRole('button',{name:'Watch crew',exact:true});
  await expect(deck).toBeEnabled({timeout:35000});
  await deck.click();
  await expect(deck).toHaveAttribute('aria-pressed','true');
  await expect(player.getByLabel('Follow unit').locator('option:checked')).toContainText(/Frigate|Cutter/i);
  const bar=player.locator('.transport');
  const time=bar.getByLabel('Simulation time');
  const initial=Number(await time.inputValue());
  expect(initial).toBeGreaterThan(0);
  expect((await time.boundingBox())!.width).toBeLessThanOrEqual(1);
  await expect(bar.getByRole('button',{name:/^(Forward|Back) 5 s/})).toHaveCount(0);
  await time.press('ArrowRight');
  expect(Number(await time.inputValue())).toBeCloseTo(initial+.1);
  await expect(player.locator('.chart time')).toHaveText(await bar.locator('time').first().innerText());
  await time.press('ArrowLeft');
  expect(Number(await time.inputValue())).toBeCloseTo(initial);
  await time.press('Home');
  await expect(time).toHaveValue('0');
  const live=bar.getByRole('timer',{name:'Live local time'});
  await expect(live).toHaveText(/Live\s*\d{2}:\d{2}:\d{2}/);
  const local=await live.innerText();
  await expect.poll(()=>live.innerText()).not.toBe(local);
  await expect(time).toHaveValue('0');
  await time.press('ArrowRight');
  await expect(time).toHaveValue('0.1');
  const director=player.getByRole('button',{name:'Director',exact:true});
  await director.click();
  await player.getByRole('button',{name:'Zoom in',exact:true}).click();
  const reset=player.getByRole('button',{name:'Reset view',exact:true});
  await expect(reset).toBeEnabled();
  await expect(director).toHaveAttribute('aria-pressed','true');
  await reset.click();
  await expect(reset).toBeDisabled();
  await player.locator('.view canvas').hover();
  await page.mouse.wheel(0,-140);
  await expect(reset).toBeEnabled();
  await expect(director).toHaveAttribute('aria-pressed','true');
  await reset.click();
  await expect(reset).toBeDisabled();
  await expect(player.getByRole('button',{name:'Labels',exact:true})).toHaveCount(0);
  const map=player.getByRole('region',{name:'Battle blueprint'});
  const sides=map.locator('.map-side');
  await expect(sides).toHaveText([/Ours.*Blue \d+\/\d+/,/Enemy.*Red \d+\/\d+/]);
  await player.getByRole('button',{name:'Overhead',exact:true}).click();
  await expect(player.locator('.view .tag,.view .map-side')).toHaveCount(0);
  await map.getByRole('button',{name:'Enlarge',exact:true}).click();
  await expect(map.getByRole('timer',{name:'Live local time'})).toBeVisible();
  await expect(sides).toHaveCount(2);
  const enemy=map.getByRole('button',{name:/^Follow Red /}).first();
  await enemy.focus();
  await enemy.press('Enter');
  await expect(player.getByRole('button',{name:'Follow',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(player.getByLabel('Follow unit').locator('option:checked')).toContainText(/^R\d/);
  await expect(player.locator('.view .tag,.view .map-side')).toHaveCount(0);
});

test('Watch patrol follows a real exchange and respects reduced motion',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await enter(page);
  await page.getByRole('button',{name:'Open Orchard line',exact:true}).click();
  const player=page.locator('app-battle-player');
  const button=(name:string)=>player.getByRole('button',{name,exact:true});
  const slider=player.getByLabel('Simulation time');
  await button('Watch patrol').click();
  await expect(button('Follow')).toHaveAttribute('aria-pressed','true');
  await expect(button('Play')).toBeVisible();
  const selected=player.getByLabel('Follow unit').locator('option:checked');
  await expect(selected).toContainText('Foot patrol');
  const name=(await selected.innerText()).split(' · ')[0]!;
  await expect(player.locator('.scene-caption .exchange b').first()).toHaveText(name);
  const at=Number(await slider.inputValue());
  expect(at).toBeGreaterThan(0);
  await slider.press('Home');
  await button('Watch patrol').click();
  await expect(slider).toHaveValue(String(at));
  await button('Close battle').click();
});

test('practice cards show all 24 local scenes, with accurate duration and teams at every width',async({page})=>{
  test.setTimeout(135_000);
  await enter(page);
  const library=page.locator('.library');
  const cards=library.locator('button.scene');
  const choose=(name:string)=>library.getByRole('group',{name:'Library battle length'}).getByRole('button',{name,exact:true});
  const preview=new Set<string>();
  for(const domain of ['Land','Sea','Air']){
    await library.locator('.filters button').filter({hasText:domain}).click();
    await expect(cards).toHaveCount(8);
    await expect(library.locator('.collection h2')).toHaveText(domain+' scenarios');
    await expect.poll(()=>cards.locator('img').evaluateAll(els=>els.every(el=>(el as HTMLImageElement).naturalWidth>0))).toBe(true);
    for(const card of await cards.all()){
      const src=await card.locator('img').getAttribute('src');
      expect(src).toMatch(/^\/battle-library\/[a-z]+\.webp$/);
      preview.add(src!);
      await expect(card.locator('.play')).toHaveText('Play');
      const count=async(team:string)=>parseInt(await card.locator('.teams .'+team).innerText(),10);
      await expect(card.locator('.roster i:not(.opponent)')).toHaveCount(await count('blue'));
      await expect(card.locator('.roster .opponent')).toHaveCount(await count('red'));
    }
    const durations=library.locator('.scene .duration');
    const initial=await durations.allTextContents();
    await captureScreen(page,'library-'+domain,library.locator('.cards'));
    await choose('Extended').click();
    await expect(durations).toHaveText(initial.map(s=>(2*parseInt(s,10))+'s'));
    for(const width of [1536,1280,880,640,390,320]){
      await page.setViewportSize({width,height:900});
      await expect.poll(()=>library.evaluate(el=>{
        const elements=[el,...el.querySelectorAll('.scene,.cover,.scene-title,.conditions,.teams,.switch,.length')];
        return elements.every(n=>n.scrollWidth<=n.clientWidth+1);
      })).toBe(true);
      if(domain==='Land'&&[1280,390].includes(width)){
        await captureScreen(page,'length-'+domain,library.locator('.length'));
        await captureScreen(page,'card-'+domain,cards.first());
      }
    }
    await page.setViewportSize({width:1440,height:900});
    await choose('Standard').click();
    await expect(durations).toHaveText(initial);
  }
  expect(preview.size).toBe(24);
});

test('descent follows an actual loss through ground and water contact and rewinds',async({page})=>{
  test.setTimeout(140_000);
  await enter(page);
  await page.locator('.library .filters button').filter({hasText:'Air'}).click();
  for(const [name,surface] of [['Glacier run','Ground'],['Crimson horizon','Water']] as const){
    const b=battles.find(s=>s.name===name)!;
    const sim=simulate({...b,elimination:true},1,[0,0,0,0]);
    const down=sim.units.filter(u=>Number.isFinite(u.lost)).sort((a,b)=>a.lost-b.lost)[0]!;
    const at=airImpact(sim,down)!.at;
    await page.getByRole('button',{name:'Open '+name,exact:true}).click();
    const player=page.locator('app-battle-player');
    const button=(name:string)=>player.getByRole('button',{name,exact:true});
    await expect(button('Next exchange')).toBeEnabled({timeout:35000});
    const panel=player.locator('.sampling');
    if(!await panel.evaluate((element:HTMLDetailsElement)=>element.open))await panel.locator('summary').click();
    await button('Use single run').click();
    await button('Cinema').click();
    await player.getByLabel('Playback speed').selectOption('0.5');
    await button('Watch descent').click();
    await expect(button('Follow')).toHaveAttribute('aria-pressed','true');
    await button('Pause').click();
    const time=player.getByLabel('Simulation time');
    const position=async(t:number)=>time.evaluate((element:HTMLInputElement,value:number)=>{
      element.value=String(value);
      element.dispatchEvent(new Event('input',{bubbles:true}));
    },t);
    const caption=player.locator('.scene-caption');
    await position(at-.7);
    await expect(caption).toContainText('Descending');
    await captureScreen(page,'fall-'+surface,player.locator('.view'));
    await position(at+.3);
    await expect(caption).toContainText(surface+' impact');
    await captureScreen(page,'contact-'+surface,player.locator('.view'));
    await position(at-.7);
    await expect(caption).toContainText('Descending');
    await time.press('Home');
    await expect(caption).not.toContainText('Descending');
    await expect(caption).not.toContainText(surface+' impact');
    await position(at+2.2);
    await button('Play').click();
    await expect(button('Director')).toHaveAttribute('aria-pressed','true');
    await button('Close battle').click();
  }
});

test('White valley shows both firing gestures in the paused patrol exchange',async({page})=>{
  test.setTimeout(90_000);
  await enter(page);
  await page.getByRole('button',{name:'Open White valley',exact:true}).click();
  const player=page.locator('app-battle-player');
  const button=(name:string)=>player.getByRole('button',{name,exact:true});
  await expect(button('Next exchange')).toBeEnabled({timeout:35_000});
  const panel=player.locator('.sampling');
  if(!await panel.evaluate((element:HTMLDetailsElement)=>element.open))await panel.locator('summary').click();
  await button('Use single run').click();
  const time=player.getByLabel('Simulation time');
  await time.press('Home');
  await player.getByLabel('Follow unit').selectOption('7');
  await button('Follow').click();
  await expect(player.getByLabel('Follow unit').locator('option:checked')).toContainText('R3');
  const canvas=player.locator('.view canvas');
  await button('Next exchange').click();
  await player.getByLabel('Follow unit').selectOption('7');
  await button('Follow').click();
  await expect(button('Play')).toBeVisible();
  await expect(time).toHaveValue('1.8');
  await expect(player.locator('.scene-caption')).toContainText('R3 · Foot patrol · Firing');
  await expect(player.locator('.scene-caption .exchange b').first()).toHaveText('R3');
  await captureScreen(page,'white-valley-support',canvas);
  await button('Cinema').click();
  await expect(button('Exit cinema')).toBeVisible();
  await expect(time).toHaveValue('1.8');
  await captureScreen(page,'white-valley-cinema',player.locator('.view'));
  await button('Zoom in').click();
  await expect(button('Reset view')).toBeEnabled();
  await button('Reset view').click();
  await expect(button('Reset view')).toBeDisabled();
  await button('Exit cinema').click();
  await expect(button('Follow')).toHaveAttribute('aria-pressed','true');
  await expect(time).toHaveValue('1.8');
  for(let i=0;i<5;i++)await time.press('ArrowLeft');
  await expect(time).toHaveValue('1.3');
  await expect(player.locator('.scene-caption')).toContainText('R3 · Foot patrol · Firing');
  await expect(player.locator('.scene-caption .exchange b').first()).toHaveText('R3');
  await captureScreen(page,'white-valley-lead',canvas);
  await time.press('Home');
  await expect(player.locator('.scene-caption')).not.toContainText('Firing');
  await button('Close battle').click();
});

test('Watch patrol keeps both firing frames on the shared clock at 4×',async({page})=>{
  test.setTimeout(90_000);
  await page.clock.install();
  await enter(page);
  await page.getByRole('button',{name:'Open White valley',exact:true}).click();
  const player=page.locator('app-battle-player');
  const button=(name:string)=>player.getByRole('button',{name,exact:true});
  await expect(button('Next exchange')).toBeEnabled({timeout:35_000});
  const panel=player.locator('.sampling');
  if(!await panel.evaluate((element:HTMLDetailsElement)=>element.open))await panel.locator('summary').click();
  await button('Use single run').click();
  const speed=player.getByLabel('Playback speed');
  await speed.selectOption('4');
  await page.clock.pauseAt(new Date(Date.now()+1000));
  await button('Watch patrol').click();
  const time=player.getByLabel('Simulation time');
  const caption=player.locator('.scene-caption');
  // Deliver one animation frame per 245 ms. Uninterrupted jumps of
  // 0.98 s would miss both flashes in this single-run exchange.
  for(let i=0;i<5;i++){
    await page.clock.fastForward(245);
    await page.clock.runFor(3);
    if(i===2||i===3){
      await expect(time).toHaveValue(i===2?'1.3':'1.7');
      await expect(caption).toContainText('R3 · Foot patrol · Firing');
      await captureScreen(page,'volley-'+i,player.locator('.view'));
    }
  }
  await expect(caption).not.toContainText('Firing');
  await expect(speed).toHaveValue('4');
  await page.clock.resume();
  await button('Close battle').click();
});

test('Extended samples a longer game, follows a patrol and leaves Standard intact',async({page})=>{
  test.setTimeout(100_000);
  await enter(page);
  const choose=(name:string)=>page.getByRole('group',{name:'Library battle length'}).getByRole('button',{name,exact:true});
  const card=page.getByRole('button',{name:'Open Orchard line',exact:true});
  await expect(card.locator('.duration')).toHaveText('78s');
  await choose('Extended').click();
  await expect(card.locator('.duration')).toHaveText('156s');
  await card.click();
  const player=page.locator('app-battle-player');
  const click=(name:string)=>player.getByRole('button',{name,exact:true}).click();
  const slider=player.getByLabel('Simulation time');
  await expect.poll(async()=>Number(await slider.getAttribute('max'))).toBeGreaterThan(156);
  await expect(player.getByLabel('Playback speed')).toHaveValue('1');
  await expect(player.getByRole('button',{name:'Next exchange',exact:true})).toBeEnabled({timeout:35000});
  await click('Next exchange');
  await player.getByLabel('Follow unit').selectOption('0');
  await click('Follow');
  await expect(player.getByLabel('Follow unit')).toContainText('Foot patrol');
  await slider.evaluate((el:HTMLInputElement)=>{
    el.value='156';
    el.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await expect(player.locator('.chart time')).toHaveText('02:36');
  await expect(player.locator('.scene-caption')).toContainText('Overtime');
  await expect(player.locator('.result')).toHaveCount(0);
  await slider.press('End');
  await expect(player.locator('.result')).toContainText('has no active units');
  await expect(player.locator('.map-key')).toContainText(/(Red|Blue) 0\//);
  await expect(player.locator('.chart time')).toHaveText(await player.locator('.transport time').last().innerText());
  await click('Previous exchange');
  expect(Number(await slider.inputValue())).toBeGreaterThan(78);
  await click('Next battle');
  await expect(player.locator('.title')).toContainText('Station square');
  await expect.poll(async()=>Number(await slider.getAttribute('max'))).toBeGreaterThan(164);
  await click('Close battle');
  await choose('Standard').click();
  await expect(card.locator('.duration')).toHaveText('78s');
});

test('library, two synchronized views, order previews and in-tab replay',async({page})=>{
  test.setTimeout(165_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().includes('Shader Error'))errors.push(m.text());});
  await enter(page);
  const libraryUrl=page.url();
  await expect.poll(()=>page.locator('.scene img').evaluateAll(els=>els.every(el=>(el as HTMLImageElement).naturalWidth>0))).toBe(true);
  expect(await page.locator('.scene').evaluateAll(els=>els.every(el=>el.scrollWidth<=el.clientWidth+1))).toBe(true);
  await captureScreen(page,'battle-library',page.locator('.library'));
  const player=page.locator('app-battle-player');
  const button=(name:string)=>player.getByRole('button',{name,exact:true});
  const time=player.getByLabel('Simulation time');
  for(const [d,b] of [['Land','Dust ridge'],['Sea','Carrier strait'],['Air','Canyon pursuit']] as const){
    await page.locator('.filters button').filter({hasText:d}).click();
    await expect(page.locator('.scene img')).toHaveCount(8);
    await expect.poll(()=>page.locator('.scene img').evaluateAll(els=>els.every(el=>(el as HTMLImageElement).naturalWidth>0))).toBe(true);
    const card=page.getByRole('button',{name:'Open '+b});
    await card.click();
    await expect(player.locator('canvas')).toBeVisible();
    expect(await player.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return !document.fullscreenElement && box.width===innerWidth && box.height===innerHeight;
    })).toBe(true);
    await expect(button('Pause')).toBeEnabled({timeout:30000});
    await button('Pause').click();
    await player.locator('.chapters button').first().click();
    await time.press('Home');
    await expect(player.locator('.chart time')).toHaveText('00:00');
    const previous=button('Previous exchange');
    await expect(previous).toBeDisabled();
    await button('Next exchange').click();
    const first=await time.inputValue();
    await button('Next exchange').click();
    await expect(previous).toBeEnabled();
    await previous.click();
    await expect(time).toHaveValue(first);
    await expect(button('Play')).toBeEnabled();
    await button('Zoom in').click();
    await expect(button('Reset view')).toBeEnabled();
    await button('Zoom out').click();
    // The inverse step restores the default lens. First verify that return,
    // then move past the default so Reset has an adjustment to undo.
    await expect(button('Reset view')).toBeDisabled();
    await button('Zoom out').click();
    await expect(button('Reset view')).toBeEnabled();
    await button('Reset view').click();
    await expect(button('Reset view')).toBeDisabled();
    await expect(time).toHaveValue(first);
    await button('Enlarge').click();
    const blueprint=player.getByRole('region',{name:'Battle blueprint'});
    await blueprint.getByRole('button',{name:'Next exchange',exact:true}).click();
    await blueprint.getByRole('button',{name:'Previous exchange',exact:true}).click();
    await expect(player.getByLabel('Blueprint time')).toHaveValue(first);
    await button('Shrink').click();
    await expect(time).toHaveValue(first);
    await time.press('Home');
    await expect(player.locator('.symbol').first()).toBeVisible();
    expect(await player.locator('.chart svg').evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThan(130);
    await expect(player.getByLabel('Playback speed')).toHaveValue('1');
    await expect(player.locator('.actions button')).toHaveCount(4);
    await player.locator('.actions button').filter({has:page.getByText('Guard',{exact:true})}).click();
    await expect(player.locator('.actions button[aria-pressed=true]')).toContainText('Guard');
    await player.locator('.chapters button').nth(1).click();
    await expect(player.locator('.now h2')).toContainText('Blue · Guard');
    await expect(player.locator('.chart time')).toHaveText(await player.locator('.transport time').first().innerText());
    await button('Follow').click();
    await button('Enlarge').click();
    await expect(player.locator('.chart.large svg')).toBeVisible();
    await button('Shrink').click();
    await captureScreen(page,'battle-'+d.toLowerCase());
    await time.press('End');
    await expect(player.locator('.result')).toBeVisible();
    await button('Replay this run').click();
    await expect(player.locator('.result')).toHaveCount(0);
    await button('New variation').click();
    await expect(player.locator('.title')).toContainText('Simulation 2');
    await button('Next battle').click();
    await expect(player.locator('.title')).not.toContainText(b);
    await button('Close battle').click();
    await expect(player).toHaveCount(0);
    await expect(page).toHaveURL(libraryUrl);
    await expect(card).toBeFocused();
    expect(page.context().pages()).toHaveLength(1);
  }
  expect(errors).toEqual([]);
});

test('small screens, reduced motion, software path and keyboard exit',async({page})=>{
  test.setTimeout(100_000);
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(type:string,...args:unknown[]){
      return type==='webgl2'?null:Reflect.apply(original,this,[type,...args]);
    }});
  });
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await enter(page);
  const card=page.getByRole('button',{name:'Open Orchard line'});
  await card.click();
  const player=page.locator('app-battle-player');
  await expect(player.locator('.quality')).toBeVisible();
  await expect(player.getByRole('button',{name:'Play',exact:true})).toBeEnabled();
  await expect(player.locator('.chart time')).toHaveText('00:00');
  await expect(player.locator('.layout').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).resolves.toBe(true);
  await captureScreen(page,'battle-mobile');
  const overhead=player.getByRole('button',{name:'Overhead'});
  await overhead.click();
  await expect(overhead).toHaveAttribute('aria-pressed','true');
  await player.locator('canvas').press('ArrowRight');
  await expect(overhead).toHaveAttribute('aria-pressed','false');
  await expect(player.locator('.view .tag,.view .map-side')).toHaveCount(0);
  await expect(player.locator('.chart .map-side')).toHaveCount(2);
  await expect(player.locator('.chart time')).toHaveText('00:00');
  await page.keyboard.press('Escape');
  await expect(player).toHaveCount(0);
  await expect(card).toBeFocused();
  await card.click();
  await player.getByRole('button',{name:'Close battle'}).click();
  await expect(card).toBeFocused();
  await expect(player).toHaveCount(0);
});
