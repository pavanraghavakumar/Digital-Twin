import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { openAssignedExercises } from './landing';
import { button, dialog, link } from './planning-driver';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL']||process.env['AIMI_E2E_COLLECTION']!=='1',
  'Use only the disposable exercise collection.');
test.use({trace:'off',screenshot:'off',video:'off'});

async function login(page:Page,account:string){
  await page.goto('/login');
  await page.getByLabel('Username').fill(account);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await expect(page.getByRole('button',{name:/Profile menu for/})).toBeVisible();
}

async function open(page:Page,code:string,account='story-viewer'){
  await login(page,account);
  await openAssignedExercises(page);
  await link(page.locator('[data-exercise="'+code+'"]'),'Explore in 3D').click();
}

test('Globe opens the selected maritime scene, retains its canvas and supports compact layouts',async({page})=>{
  test.setTimeout(140_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).hostname!=='127.0.0.1')errors.push(r.url());});
  await open(page,'EX-REEF-01');
  const scene=page.locator('app-exercise-scene[data-area="REEF"]');
  await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
  const marker=scene.locator('.pin[data-key="REEF-05"]');
  await marker.click();
  await expect(page).toHaveURL(/[?&]selected=/);
  const address=page.url(),position=await scene.locator('.caption .position').innerText();
  const canvas=await scene.locator('.view canvas').elementHandle();
  const pin=scene.locator('.exercise-pin');
  await button(scene,'India globe').click();
  await expect(pin).toBeVisible({timeout:30_000});
  await expect(scene.locator('.identity strong')).toHaveText((await pin.innerText()).trim());
  await expect(scene.locator('.identity')).toContainText('Recorded');
  await expect(scene.locator('.identity')).toContainText('Fictional globe location');
  await expect(marker).toHaveAttribute('aria-pressed','true');
  await captureScreen(page,'globe-maritime',scene);
  const audit=await new AxeBuilder({page}).include('app-exercise-globe')
    .withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  await pin.press('Enter');
  await expect(pin).toHaveCount(0);
  await expect(scene.locator('.caption .position')).toHaveText(position);
  await expect(marker).toHaveAttribute('aria-pressed','true');
  expect(await canvas!.evaluate(el=>el.isConnected)).toBe(true);
  await expect(page).toHaveURL(address);
  await captureScreen(page,'globe-return',scene);

  await button(scene,'India globe').click();
  await expect(pin).toBeVisible({timeout:30_000});
  for(const width of [768,360,320]){
    await page.setViewportSize({width,height:856});
    await expect(scene.locator('.view canvas')).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await captureScreen(page,'globe-compact',scene);
    await expect(pin).toBeVisible();
    await pin.click({trial:true,timeout:4_000});
  }
  await button(scene,'Find exercise').click();
  await expect(scene.locator('.zoom-level')).toHaveText('22×');
  await expect(scene.locator('.readout')).toContainText('12.10° N');
  await button(scene,'Zoom into selection').click();
  await expect(scene.locator('.exercise-pin')).toHaveCount(0);
  await expect(marker).toHaveAttribute('aria-pressed','true');
  expect(errors).toEqual([]);
});

test('Globe opens the assigned environment for each of the ten training landscapes',async({page})=>{
  test.setTimeout(330_000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await login(page,'collection-planner');
  await openAssignedExercises(page);
  const directory=page.url();
  for(const code of ['TRAIL','BRIDGE','LIFT','RUNWAY','REEF','DOCK','DEPOT','FLOOD','FIRE','ISLAND']){
    await test.step(code,async()=>{
      if(page.url()!==directory)await page.goto(directory);
      await link(page.locator('[data-exercise="EX-'+code+'-01"]'),'Explore in 3D').click();
      const scene=page.locator('app-exercise-scene[data-area="'+code+'"]');
      await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
      const url=page.url();
      await button(scene,'India globe').click();
      const pin=scene.locator('.exercise-pin');
      await expect(pin).toBeVisible({timeout:30_000});
      const name=await scene.locator('.identity strong').innerText();
      await expect(pin).toHaveAccessibleName('Open '+name+' in 3D scene');
      await expect(scene.locator('.view canvas')).toBeVisible();
      await captureScreen(page,'globe-'+code.toLowerCase(),scene);
      await button(scene,'Open in 3D').click();
      await expect(pin).toHaveCount(0);
      await expect(scene.locator('.view canvas')).toBeFocused();
      await expect(page).toHaveURL(url);
    });
  }
  expect(errors).toEqual([]);
});

test('Saved projection shares the globe preview, current task, selection and simulation clock',async({page})=>{
  test.setTimeout(130_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await open(page,'EX-REEF-01','collection-planner');
  await expect(page.locator('app-exercise-scene')).toHaveAttribute('data-state','ready',{timeout:30_000});
  const current=new URL(page.url());
  const root='/dt/exercises/'+current.pathname.split('/')[3],generation=current.searchParams.get('generation')!;
  const session=await (await page.request.get('/api/v1/auth/me')).json();
  const api=async(path:string,data?:object)=>{
    const result=await page.request.fetch('/api/v1'+root+path,{
      method:data?'POST':'GET',data,headers:{'X-Generation':generation,...(data?
        {'X-CSRF-Token':session.csrf_token,'Idempotency-Key':randomUUID()}:{})}
    });
    expect(result.ok(),path+' returned '+result.status()).toBe(true);
    return result.json();
  };
  const baseline=await api('/baselines',{name:'Globe preview',assumption_ids:[],
    committed_seq:(await api('/baselines/preview')).committed_seq});
  const plan=(await api('/options')).items.find((p:{is_reference:boolean})=>p.is_reference);
  const run=await api('/runs',{baseline_id:baseline.id,objective_id:(await api('/objectives')).items[0].id,
    option_version_id:plan.head.id,horizon_xt:new Date(Date.parse(baseline.baseline_xt)+3600000).toISOString()});
  await expect.poll(async()=>(await api('/runs/'+run.id)).status,{timeout:45_000}).toBe('succeeded');
  await page.goto(root+'/runs/'+run.id+'?generation='+generation);
  await page.getByRole('button',{name:/^Plan timeline/}).first().click();
  const player=dialog(page),scene=player.locator('app-exercise-scene');
  await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
  const clock=player.getByLabel('Replay time',{exact:true});
  await button(player,'Play').click();
  await expect.poll(async()=>Number(await clock.inputValue())).toBeGreaterThan(0);
  await button(scene,'India globe').click();
  await expect(button(player,'Play')).toBeVisible();
  const at=await clock.inputValue();
  await expect(scene.locator('.exercise-pin')).toBeVisible({timeout:30_000});
  await expect(scene.locator('.identity')).toContainText('Projected');
  await expect(clock).toHaveValue(at);
  await button(player,'Next event').click();
  await expect(clock).not.toHaveValue(at);
  const next=await clock.inputValue();
  await expect(scene.locator('.view canvas')).toBeVisible();
  await scene.locator('.pin[data-key="REEF-02"]').click();
  await expect(scene.locator('.pin[data-key="REEF-02"]')).toHaveAttribute('aria-pressed','true');
  await captureScreen(page,'globe-replay',scene);
  await button(scene,'Open in 3D').click();
  await expect(scene.locator('.exercise-pin')).toHaveCount(0);
  await expect(scene.locator('.pin[data-key="REEF-02"]')).toHaveAttribute('aria-pressed','true');
  await expect(clock).toHaveValue(next);
  expect(errors).toEqual([]);
});

test('Authored airfield tour shares its time and camera with the globe',async({page})=>{
  test.setTimeout(100_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await login(page,'training-viewer');
  await openAssignedExercises(page);
  await link(page.locator('[data-exercise="EX-AIR-01"]'),'Training areas').click();
  const map=page.locator('app-geography');
  await expect(map.getByRole('img',{name:/Interactive local 3D/})).toBeVisible();
  await button(map,'Cloud Field tour · Scripted').click();
  await button(map,'Next event').click();
  const time=map.getByRole('slider',{name:'Playback time in seconds'});
  // The event advances the scene before Angular paints the updated range.
  await expect.poll(async()=>Number(await time.inputValue())).toBeGreaterThan(0);
  const value=await time.inputValue();
  await button(map,'India globe').click();
  await expect(map.locator('.exercise-pin')).toBeVisible({timeout:30_000});
  await expect(map.locator('.identity')).toContainText('Scripted');
  await captureScreen(page,'globe-airfield',map.locator('app-exercise-globe'));
  await map.locator('.exercise-pin').click();
  await expect(map.locator('.exercise-pin')).toHaveCount(0);
  await expect(time).toHaveValue(value);
  await button(map,'Previous event').click();
  await expect(time).not.toHaveValue(value);
  expect(errors).toEqual([]);
});

test('An offline AI-created Pier Watch opens its own exercise on the globe',async({page,browser})=>{
  test.skip(process.env['AIMI_CREATOR_E2E']!=='1','Requires the installed offline language model.');
  test.setTimeout(510_000);
  await login(page,'manager');
  await page.locator('nav.areas').getByRole('link',{name:'Scenario management',exact:true}).click();
  await button(page,'Create Exercise with AI').click();
  const form=dialog(page);
  const provider=form.locator('#creator-provider');
  if(await provider.count())await expect(provider).toHaveValue('local');
  await form.locator('#brief').fill('Create a fictional Navy readiness exercise at two naval training piers with three inspection teams, five service boats and limited spare parts. Check safety kits and hand over the equipment within 90 minutes. Rain delays the second inspection by 12 minutes.');
  const generated=page.waitForResponse(r=>r.url().endsWith('/dt/creator/generate'),{timeout:385_000});
  await button(form,'Generate exercise').click();
  const response=await generated;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().external_consent).toBe(false);
  expect((await response.json()).provider).toMatch(/offline/);
  const name='Pier Watch · Navy readiness';
  await form.locator('#draft-title').fill(name);
  const team=form.locator('#team option').filter({hasText:'EX-NORTH-01'}).first();
  await form.locator('#team').selectOption((await team.getAttribute('value'))!);
  await button(form,'Validate exercise').click();
  await form.getByRole('checkbox',{name:/I confirm this exercise/}).check({timeout:40_000});
  const saved=page.waitForResponse(r=>r.url().endsWith('/dt/creator/save'));
  await button(form,'Save exercise').click();
  const receipt=await saved;
  expect(receipt.status()).toBe(200);
  const exercise=await receipt.json();
  const planner=await browser.newPage();
  try{
    await login(planner,'planning-planner');
    await planner.goto('/dt/exercises/'+exercise.id+'/geography?generation='+exercise.generation);
    const scene=planner.locator('app-exercise-scene[data-area="REEF"]');
    await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
    const boat=scene.locator('.pin[data-key="REEF-05"]');
    await boat.click();
    const evidence=await scene.locator('.caption').innerText();
    await button(scene,'India globe').click();
    await expect(scene.locator('.identity strong')).toHaveText(name);
    const pin=scene.locator('.exercise-pin');
    await expect(pin).toHaveAccessibleName('Open '+name+' in 3D scene',{timeout:30_000});
    await expect(pin).toBeVisible({timeout:30_000});
    await captureScreen(planner,'pier-watch-globe',scene);
    await pin.click();
    await expect(pin).toHaveCount(0);
    await expect(boat).toHaveAttribute('aria-pressed','true');
    await expect(scene.locator('.caption')).toHaveText(evidence,{useInnerText:true});
    await captureScreen(planner,'pier-watch-scene',scene);
  }finally{await planner.close();}
});
