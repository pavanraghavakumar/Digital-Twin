import { expect, test, type Locator } from '@playwright/test';
import { captureScreen } from '../screen-capture';
import { btn, exit, launch, seek, start, step, type Branch } from './actions';

test.skip(!!process.env['AIMI_BASE_URL'],'Run only against the disposable local Lantern package.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:10000});

async function capture(player:Locator,name:string){
  const path=process.env['AIMI_LANTERN_EVIDENCE'];
  if(path)await player.screenshot({path:path+'/'+name+'.png'});
}

test('DR-14.T2 · Director cuts and the deadline reconstruct on seek, WebGL loss pauses, fixed view and reset recover',async({page})=>{
  test.setTimeout(90_000);
  const verify=await start(page,'Geography');
  const player=await launch(page);
  const slider=player.getByRole('slider'),stage=player.locator('app-story-stage');
  for(const key of ['A','B'] as const) {
    await btn(player,'Story '+key).click();
    await expect(stage.locator('canvas')).toHaveAttribute('data-ready','true');
    await expect(player.locator('.damages span')).toHaveCount(0);
    await expect(player.locator('.damages small')).toHaveText('None at this point in the story.');
    await expect(slider).toHaveValue('0');
    await expect(player.getByLabel('Speed')).toHaveValue('1');
    expect(await player.locator('aside svg').evaluate(e=>e.getBoundingClientRect().height)).toBeGreaterThan(120);
    const openingHeight=await stage.evaluate(e=>e.clientHeight);
    await capture(player,key+'-00');
    await seek(player,15);await capture(player,key+'-15');
    await expect(player.locator('.cue')).toContainText('Both Dusk vehicles will still be in the square at 22 seconds.');
    if(key==='A')await captureScreen(page,'lantern-basin');
    await seek(player,18);await capture(player,key+'-18');
    await seek(player,21.9);
    await expect(player.locator('.cue')).not.toContainText('Scripted event');
    await seek(player,22);
    await expect(player.locator('.cue')).toContainText(key==='A'?'Both stayed. Forecast correct.':'One left. Forecast wrong.');
    await seek(player,22.2);await capture(player,key+'-22');
    await expect(player.locator('.caption')).toHaveText('Scripted · Dusk 1 signals a vehicle fault. The amber beacon starts a safety drill.');
    await seek(player,23.5);await capture(player,key+'-23');
    await seek(player,24.2);await capture(player,key+'-24');
    await seek(player,25.7);await capture(player,key+'-25');
    await expect(player.locator('.damages')).toContainText('Sunbird 1');
    await seek(player,28.2);await capture(player,key+'-28');
    await expect(player.locator('.damages')).toContainText(key==='A'?'Dusk 1':'Sunbird 2');
    await expect(player.locator('.damages span').filter({hasText:'maintenance'})).toHaveCount(2);
    await expect(player.locator('aside app-story-map')).toContainText('Maintenance');
    await expect(stage).not.toContainText('· hit');
    await seek(player,39.9);
    await expect(player.locator('.deadline')).toHaveCount(0);
    await seek(player,40);await capture(player,key+'-40');
    const txt=await player.locator('.deadline').innerText();
    expect(txt).toContain(key==='A'?'Met, 2 of 2':'Missed, 1 of 2');
    const marks=await player.locator('aside svg g[transform]').evaluateAll(els=>els.map(e=>e.getAttribute('transform')));
    await seek(player,45);await capture(player,key+'-45');
    expect(await player.locator('.deadline').innerText()).toBe(txt);
    expect(await stage.evaluate(e=>e.clientHeight)).toBe(openingHeight);
    expect(await player.locator('aside svg g[transform]').evaluateAll(els=>els.map(e=>e.getAttribute('transform')))).toEqual(marks);
    await seek(player,10);
    await expect(player.locator('.cue')).not.toContainText('Scripted');
    await expect(player.locator('.damages span')).toHaveCount(0);
  }
  await player.getByLabel('Camera').selectOption('wide');
  await player.getByLabel('Speed').selectOption('0.5');
  await seek(player,25.4);
  await btn(player,'Play').click();
  await expect.poll(async()=>Number(await slider.inputValue()),{intervals:[50,70,100]}).toBeGreaterThan(25.5);
  await btn(player,'Pause').click();
  // Pause credits the last fraction of a second. Read its position only
  // after the completed pause has rendered the Play control.
  await expect(btn(player,'Play')).toBeVisible();
  const paused=await slider.inputValue();
  await capture(player,'mid-effect');
  await btn(player,'Full screen').click();
  await expect(btn(player,'Exit full screen')).toBeVisible();
  const notices=player.locator('header');
  await expect(notices).toBeVisible();
  await expect(notices).toContainText('Fictional demonstration · 100% synthetic data');
  await expect(notices).toContainText('SYNTHETIC DATA · DEMONSTRATION');
  await expect(notices).toContainText('SYNTHETIC DATA · FICTIONAL SCENARIO');
  await btn(player,'Exit full screen').click();
  await expect(slider).toHaveValue(paused);
  await stage.locator('canvas').evaluate(canvas=>canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
  await expect(btn(player,'Retry 3D')).toBeVisible();
  await expect(slider).toHaveValue(paused);
  await btn(player,'Retry 3D').click();
  await expect(stage.locator('canvas')).toHaveAttribute('data-ready','true');
  await btn(player,'Reset').press('Enter');
  await expect(slider).toHaveValue('0');
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await page.setViewportSize({width:360,height:760});
  await expect.poll(()=>player.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await capture(player,'narrow-view');
  await exit(page,'Back');verify();
});

test('DR-14.T2 · review originals B then A, both verified and scope changes withhold all previously visible evidence',async({page})=>{
  const verify=await start(page,'Review');
  const player=await launch(page);
  await step(player,'B');await step(player,'A');
  await btn(player,'Compare endings').press('Enter');
  await expect(player.locator('app-story-scorecard')).toContainText('Story A has the higher fictional arrival score');
  await capture(player,'comparison');
  if(process.env['AIMI_LAYOUT_CAPTURE']){
    await player.locator('main').evaluate(node=>node.scrollTo({top:0,behavior:'instant'}));
  }
  await captureScreen(page,'lantern-comparison');
  if(process.env['AIMI_LAYOUT_CAPTURE']){
    await player.locator('app-story-scorecard').evaluate(card=>card.scrollIntoView({block:'end',behavior:'instant'}));
    await captureScreen(page,'lantern-scorecard',player.locator('app-story-scorecard'));
  }
  await page.route('**/lantern-basin/stories',async route=>{
    const response=await route.fetch();const data=await response.json();
    await route.fulfill({response,json:{...data,generation:'unrelated'}});
  });
  await expect(player.locator('app-story-scorecard')).toHaveCount(0);
  await expect(player.getByRole('alert')).toContainText('could not be verified');
  await exit(page,'Skip');verify();
});

test('DR-14.T2 · a delayed foreground frame neither earns viewing time nor strands playback',async({page})=>{
  await page.clock.install();
  const verify=await start(page,'Review');
  const player=await launch(page);
  await btn(player,'Story B').click();
  await expect(player.locator('app-story-stage canvas')).toHaveAttribute('data-ready','true');
  const slider=player.getByRole('slider');
  await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+750));
  await btn(player,'Play').press('Enter');
  await page.clock.runFor(240);
  const position=Number(await slider.inputValue());
  expect(position).toBeGreaterThan(0);
  // A delayed callback fires once. None of the 3.5 seconds was presented.
  await page.clock.fastForward(3500);
  expect(Number(await slider.inputValue())).toBe(position);
  await page.clock.runFor(240);
  const after=Number(await slider.inputValue());
  expect(after).toBeGreaterThan(position);
  expect(after-position).toBeLessThan(0.4);
  await expect(btn(player,'Story B')).toContainText('0 / 45 s viewed');
  await btn(player,'Pause').press('Enter');
  await page.clock.resume();
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await exit(page,'Back');verify();
});

// The real-time matrix is opt-in because each two-story presentation itself lasts 90 seconds.
for(const origin of ['Geography','Review'] as const)for(const order of ['AB','BA']) {
  test('DR-14.T1 · unattended 1× playback, '+origin+' '+order,async({page})=>{
    test.skip(process.env['AIMI_LANTERN_REALTIME']!=='1','Use the explicit real-time rehearsal run.');
    test.setTimeout(200_000);
    const verify=await start(page,origin);
    const player=await launch(page);
    const responses:number[]=[];
    const catalogue='/lantern-basin/stories';
    page.on('response',r=>{if(r.url().endsWith(catalogue))responses.push(r.status());});
    page.on('requestfailed',r=>{if(r.url().endsWith(catalogue))responses.push(0);});
    for(const key of order as Iterable<Branch>){
      await btn(player,'Story '+key).click();
      await expect(player.locator('app-story-stage canvas')).toHaveAttribute('data-ready','true');
      if(order==='BA')await player.getByLabel('Camera').selectOption('wide');
      await expect(player.getByLabel('Speed')).toHaveValue('1');
      // Keep timings and control state only. No account data, request bodies,
      // saved run IDs or screenshots are needed to diagnose a dropped frame.
      const probe=await player.evaluateHandle(root=>{
        let hidden=0,losses=0,frames=0,stalls=0,peak=0,prior=performance.now();
        const canvas=root.querySelector<HTMLCanvasElement>('app-story-stage canvas')!;
        const originalWidth=canvas.width;
        let minimumWidth=originalWidth;
        const events=new AbortController();
        document.addEventListener('visibilitychange',()=>{if(document.hidden)hidden++;},{signal:events.signal});
        root.addEventListener('webglcontextlost',()=>losses++,{capture:true,signal:events.signal});
        const frame=()=>{
          const now=performance.now(),elapsed=now-prior;
          if(elapsed>1200)stalls++;
          peak=Math.max(peak,elapsed);prior=now;frames++;
          minimumWidth=Math.min(minimumWidth,canvas.width);
          id=requestAnimationFrame(frame);
        };
        let id=requestAnimationFrame(frame);
        return ()=>{
          events.abort();cancelAnimationFrame(id);
          return {hidden,losses,frames,stalls,peakMs:Math.round(peak),
            originalWidth,minimumWidth,finalWidth:canvas.width,
            ready:root.querySelector('app-story-stage canvas')?.getAttribute('data-ready')==='true',
            time:root.querySelector<HTMLInputElement>('input[type=range]')?.value,
            playing:root.querySelector('button.primary')?.textContent?.trim()==='Pause',
            alert:!!root.querySelector('[role=alert]')};
        };
      });
      responses.length=0;
      let fullDetail=false;
      const start=performance.now();await btn(player,'Play').click();
      try{
        await expect(btn(player,'Story '+key)).toContainText('Viewed',{timeout:65000});
        expect(performance.now()-start).toBeGreaterThanOrEqual(44900);
        await expect(player.getByRole('slider')).toHaveValue('45');
        await expect(player.locator('app-story-stage canvas')).toHaveAttribute('data-ready','true');
      }finally{
        const state=await probe.evaluate(stop=>stop());
        await probe.dispose();
        console.log('Presentation',JSON.stringify({origin,order,key,ms:Math.round(performance.now()-start),responses,...state}));
        fullDetail=state.originalWidth>0&&state.finalWidth===state.originalWidth;
      }
      expect(fullDetail,'Playback must finish at the original drawing resolution').toBe(true);
      await capture(player,origin+'-'+order+'-'+key+'-1x');
    }
    await btn(player,'Compare endings').click();
    await expect(player.locator('app-story-scorecard')).toContainText('Difference of one point.');
    await exit(page,'Back');verify();
  });
}

test('DR-14.T2 · a fresh page and a second signed-out tab cannot recover earlier viewing credit',async({page,context})=>{
  const verify=await start(page,'Review');
  const player=await launch(page);
  await step(player,'A');
  await page.reload();
  await expect(player).toHaveCount(0);
  await launch(page);
  await expect(btn(player,'Story A')).toContainText('0 / 45 s');
  await btn(player,'Story A').click();
  await expect(player.getByRole('slider')).toHaveValue('0');
  await expect(btn(player,'Play')).toBeEnabled();
  const other=await context.newPage();
  await other.goto('/dt/exercises');
  await btn(other,'Sign out').click();
  await expect(player).toHaveCount(0);
  await expect(page.locator('app-story-scorecard,app-story-stage')).toHaveCount(0);
  await other.close();verify();
});

test('DR-14.T2 · temporary local outage pauses at a verified time until the original package is rechecked',async({page})=>{
  const verify=await start(page,'Review');
  const player=await launch(page);
  await btn(player,'Story A').click();await seek(player,22);
  await page.route('**/lantern-basin/stories',route=>route.abort(),{times:1});
  await expect(player.getByRole('alert')).toContainText('Connection interrupted at 22.0 s');
  await expect(btn(player,'Next event')).toBeDisabled();
  await expect(player.locator('.cue')).toContainText('Forecast correct.');
  await expect(btn(player,'Next event')).toBeEnabled();
  await expect(player.getByRole('slider')).toHaveValue('22');
  await exit(page,'Back');verify();
});

test('DR-14.T2 · a silent verification read can be replaced within the same deadline',async({page})=>{
  const verify=await start(page,'Geography');
  const player=await launch(page);
  await btn(player,'Story A').click();
  await expect(player.locator('app-story-stage canvas')).toHaveAttribute('data-ready','true');
  const path='**/lantern-basin/stories';
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  let intercepted=0;
  // Leave one read unanswered. Every subsequent check must use the real
  // authorised server and the player must still enforce its normal timeout.
  await page.route(path,async route=>{
    intercepted++;
    await held;
    await route.abort().catch(()=>undefined);
  },{times:1});
  try{
    await btn(player,'Play').click();
    await expect.poll(()=>intercepted).toBe(1);
    const response=await page.waitForResponse(r=>r.url().endsWith('/lantern-basin/stories'),{timeout:6900});
    expect(response.status()).toBe(200);
    await expect(btn(player,'Pause')).toBeEnabled();
    const slider=player.getByRole('slider');
    const position=Number(await slider.inputValue());
    await expect.poll(async()=>Number(await slider.inputValue())).toBeGreaterThan(position);
    await expect(player.getByRole('alert')).toHaveCount(0);
    await expect(btn(player,'Compare endings')).toBeDisabled();
    await btn(player,'Pause').click();
  }finally{
    release();
  }
  await exit(page,'Back');verify();
});
