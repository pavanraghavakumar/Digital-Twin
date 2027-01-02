import { expect, test, type Page } from '@playwright/test';
import { expectDashboard, openPlatformRecords } from './landing';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Use the disposable local database only.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:15_000});

async function enter(page:Page,user='planner-a') {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  if(user==='manager')await openPlatformRecords(page,'manager');
  else {
    await expectDashboard(page);
    // Wait for the assignment before using the scoped gallery link in the sidebar.
    await expect(page.getByRole('link',{name:'3D Combat',exact:true})).toHaveAttribute('href',/\/combat\?generation=/);
  }
}

test('planner sidebar opens 3D combat, plays two turns and reviews a previous response',async({page})=>{
  test.setTimeout(120_000);
  const errors:string[]=[], writes:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error' && /webgl|shader|glsl/i.test(message.text()))errors.push(message.text().slice(0,300));
  });
  await enter(page);
  const nav=page.locator('nav.areas');
  await expect(nav.getByText('System overview')).toHaveCount(0);
  await expect(nav.getByRole('link',{name:/Area map · North Hall/})).toHaveAttribute('href',/\/geography\?generation=/);
  await expect(nav.getByText('Live records')).toBeVisible();
  await expect(page.locator('.topbar .crumbs, nav.areas select')).toHaveCount(0);
  await expect(page.locator('.topbar app-synthetic-banner')).toHaveCount(0);
  page.on('request',req=>{
    if(new URL(req.url()).hostname!=='127.0.0.1' || req.method()!=='GET') writes.push(req.url());
  });
  await nav.getByText('3D Combat').click();
  const canvas=page.locator('app-combat canvas');
  await expect(canvas).toBeVisible();
  await expect(page.locator('app-combat .marker')).toHaveCount(6);
  await expect(page.locator('app-combat .next')).toContainText('Start with Advance');
  await page.locator('app-combat summary').click();
  await expect(page.locator('app-combat .guide ol')).toContainText('Advance scores 2 against Regroup');
  await captureScreen(page,'combat-guide');
  await page.locator('app-combat summary').click();
  await captureScreen(page,'combat');
  const action=(name:string)=>page.locator('app-combat .choice').filter({has:page.getByText(name,{exact:true})});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await action('Advance').click();
  await expect(action('Advance')).toBeDisabled();
  await expect(page.locator('.response')).toContainText('Red · Advance');
  await expect(button('Replay')).toBeVisible();
  await action('Advance').click();
  await button('Skip').click();
  await expect(page.locator('.response')).toContainText('Red · Defend');
  await expect(action('Advance')).toBeDisabled();
  await expect(action('Regroup')).toBeEnabled();
  await button('Blue').click();
  await expect(button('Blue')).toHaveAttribute('aria-pressed','true');
  await captureScreen(page,'combat-close');
  await page.locator('.history button').first().click();
  await button('Return to current turn').click();
  await expect(page.locator('.history button')).toHaveCount(2);
  await button('Restart').click();
  await expect(page.locator('.history')).toHaveCount(0);
  await page.setViewportSize({width:375,height:812});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await captureScreen(page,'combat-mobile');
  await page.getByRole('button',{name:/Choose move 1/}).click();
  await expect(page.locator('.command')).toBeFocused();
  await button('Open navigation').click();
  await expect(nav.getByText('Scenario analysis')).toBeVisible();
  await nav.getByRole('link',{name:'Exercises',exact:true}).click();
  await page.locator('.exercise-row').filter({hasText:'Glass Yard'}).getByRole('link',{name:'Training areas'}).click();
  await expect(page.getByRole('img',{name:/Interactive local 3D/})).toBeVisible();
  // The mobile link must follow the newly selected exercise. Opening the
  // previous exercise or the unscoped gallery would lose scoped results.
  const yard=new URL(page.url());
  expect(yard.pathname).toMatch(/^\/dt\/exercises\/[^/]+\/geography$/);
  const generation=yard.searchParams.get('generation');
  expect(generation).toBeTruthy();
  await button('Open navigation').click();
  const gallery=nav.getByRole('link',{name:'3D Combat',exact:true});
  await expect(gallery).toBeVisible();
  await gallery.focus();
  await expect(gallery).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(url=>url.origin===yard.origin &&
    url.pathname===yard.pathname.replace(/\/geography$/,'/combat') &&
    url.searchParams.get('generation')===generation);
  await expect(page.locator('app-combat .choice:enabled').first()).toBeVisible();
  await expect(page.locator('app-combat .history button')).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
});

test('Valley Cinema tracks both sides, rewinds and hands off to manual zoom',async({page})=>{
  test.setTimeout(120_000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error'&&/webgl|shader|glsl/i.test(message.text()))errors.push(message.text().slice(0,600));
  });
  await page.emulateMedia({reducedMotion:'no-preference'});
  await enter(page);
  await page.getByRole('link',{name:'3D Combat',exact:true}).click();
  const scene=page.locator('app-combat'),stage=scene.locator('.stage'),canvas=stage.locator('canvas');
  const button=(name:string)=>scene.getByRole('button',{name,exact:true});
  const slider=scene.getByLabel('Turn playback in seconds');
  const seek=async(seconds:number)=>{
    await slider.evaluate((input:HTMLInputElement,t)=>{
      input.value=String(t);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    },seconds);
    await expect(scene.locator('.playback-clock')).toContainText(seconds.toFixed(1)+' / 6 s');
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  };
  await expect(scene.locator('.marker')).toHaveCount(6);
  await captureScreen(page,'forest',stage);
  await button('Aerial').click();
  await expect(scene.locator('.marker')).toHaveCount(0);
  await captureScreen(page,'aerial',stage);
  await button('Cinema').click();
  await expect(scene.locator('.marker')).toHaveCount(0);
  await expect(button('Cinema')).toHaveAttribute('aria-pressed','true');
  await scene.locator('.choice').first().click();
  await seek(.9);
  await captureScreen(page,'advance',stage);
  await seek(1.5);
  await captureScreen(page,'muzzle',stage);
  await seek(2.3);
  await captureScreen(page,'impact',stage);
  await seek(2.6);
  await captureScreen(page,'plume',stage);
  await seek(3.2);
  await captureScreen(page,'response',stage);
  await seek(4.1);
  await captureScreen(page,'return',stage);
  await seek(1.5);
  await expect(button('Play')).toBeVisible();
  await canvas.hover();
  await page.mouse.wheel(0,180);
  await expect(button('Cinema')).toHaveAttribute('aria-pressed','false');
  await seek(3.8);
  await expect(button('Cinema')).toHaveAttribute('aria-pressed','false');
  await button('Cinema').click();
  await expect(button('Cinema')).toHaveAttribute('aria-pressed','true');
  await button('Valley').click();
  await expect(scene.locator('.marker')).toHaveCount(6);
  await captureScreen(page,'crossing',stage);
  await button('Aerial').click();
  await captureScreen(page,'pass',stage);
  await button('Skip').click();
  await expect(scene.locator('.next')).toContainText('No points this turn');
  await expect(scene.locator('.history button')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a graphics failure preserves 3D models and permits a hardware retry',async({page})=>{
  await page.addInitScript(()=>{
    const context=HTMLCanvasElement.prototype.getContext;
    let fail=true;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(this:HTMLCanvasElement,kind:string,...args:unknown[]) {
      if(kind==='webgl2' && fail) return null;
      return Reflect.apply(context,this,[kind,...args]);
    }});
    document.addEventListener('click',event=>{
      if((event.target as HTMLElement)?.textContent==='Retry 3D')fail=false;
    },true);
  });
  await enter(page,'north-planner');
  await page.getByRole('link',{name:'3D Combat'}).click();
  await expect(page.locator('app-combat .camera-row')).toContainText('WebGL 2');
  await expect(page.locator('app-area-relief canvas')).toBeVisible();
  await expect(page.locator('.choice').first()).toBeEnabled();
  await page.getByRole('button',{name:'Select Atlas 1'}).click();
  await page.getByRole('button',{name:'Zoom into selection'}).click();
  await captureScreen(page,'combat-software');
  await page.getByRole('button',{name:'Retry 3D'}).click();
  await expect(page.locator('app-combat .stage > canvas')).toBeVisible();
  await expect(page.locator('app-area-relief')).toHaveCount(0);
});

test('administrators without exercise access cannot open the combat route',async({page})=>{
  await enter(page,'manager');
  await expect(page.locator('nav.areas')).not.toContainText('3D Combat');
  await page.goto('/dt/combat');
  await expect(page).toHaveURL(/\/denied$/);
  await expect(page.locator('app-combat')).toHaveCount(0);
});


test('six turns, review, restart and reduced motion keep the current result intact',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await enter(page,'north-planner');
  await page.getByRole('link',{name:'3D Combat'}).click();
  const scene=page.locator('app-combat');
  const play=async(move:string)=>scene.locator('.choice').filter({has:page.getByText(move,{exact:true})}).click();
  const sequence=['Advance','Advance','Regroup','Defend','Regroup','Defend'];
  for (const [index,move] of sequence.entries()) {
    await play(move);
    await expect(scene.locator('.response')).toContainText('Turn '+(index+1)+' result');
    await expect(scene.locator('.history button')).toHaveCount(index+1);
    if(index===0)await expect(scene.locator('.earned')).toHaveText('No points this turn.');
    if(index===1)await expect(scene.locator('.limits')).toContainText('No energy left');
  }
  const turns=scene.getByRole('region',{name:'Turn controls'});
  await expect(turns.getByRole('status')).toContainText('All six turns are complete');
  await expect(scene.locator('.choice')).toHaveCount(0);
  const result=scene.locator('.command h2,.teams,.score');
  const final=await result.allTextContents();
  await captureScreen(page,'combat-finished');
  await scene.locator('.history button').first().click();
  await expect(scene.locator('.command h2')).toHaveText('Review');
  await expect(scene.locator('.choice')).toHaveCount(0);
  await scene.getByRole('button',{name:'Return to current turn'}).click();
  await expect(result).toHaveText(final);
  await expect(scene.locator('.history button')).toHaveCount(6);
  await scene.getByRole('button',{name:'Restart'}).click();
  await expect(scene.locator('.score strong')).toHaveText('Even');
  await expect(scene.locator('meter')).toHaveCount(2);
  await expect(scene.locator('.history')).toHaveCount(0);
});

test('inspect, pause, scrub, full screen and graphics recovery preserve one exchange',async({page})=>{
  test.setTimeout(120_000);
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  await enter(page,'north-planner');
  await page.getByRole('link',{name:'3D Combat'}).click();
  const scene=page.locator('app-combat'),canvas=scene.locator('.stage > canvas');
  const button=(name:string)=>scene.getByRole('button',{name,exact:true});
  await button('Inspect Atlas 1').click();
  await expect(button('Inspect Atlas 1')).toHaveAttribute('aria-pressed','true');
  await canvas.press('ArrowLeft');
  await canvas.press('+');
  await canvas.press('Home');
  await expect(button('Valley')).toHaveAttribute('aria-pressed','true');
  await scene.locator('.choice').first().click();
  await button('Pause').click();
  const time=scene.getByRole('slider');
  await time.press('Home');
  await time.press('ArrowRight');
  await expect(time).toHaveValue('0.1');
  await expect(scene.getByLabel('Turn playback speed')).toHaveValue('1');
  await scene.getByLabel('Turn playback speed').selectOption('0.5');
  await button('Full screen').click();
  await expect(button('Exit full screen')).toBeVisible();
  await expect(scene.locator('.screen-label')).toContainText('SYNTHETIC DATA');
  await captureScreen(page,'combat-fullscreen');
  await button('Exit full screen').click();
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await canvas.evaluate(el=>el.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
  await expect(scene.locator('app-area-relief canvas')).toBeVisible();
  await expect(button('Play')).toBeVisible();
  const saved=await time.inputValue();
  await page.setViewportSize({width:360,height:800});
  await button('Select Atlas 1').click();
  await button('Zoom into selection').click();
  await button('Rotate area right').click();
  await button('Reset area camera').click();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect.poll(()=>scene.evaluate(container=>{
    const base=container.querySelector('.stage-caption')!.getBoundingClientRect().top;
    return Array.from(container.querySelectorAll('app-area-relief .marker span'))
      .filter(tag=>tag.getBoundingClientRect().bottom<=base).length;
  })).toBe(6);
  await captureScreen(page,'combat-paused-fallback');
  await button('Retry 3D').click();
  await expect(canvas).toBeVisible();
  await expect(time).toHaveValue(saved);
  await button('Skip').click();
  await expect(scene.locator('.history button')).toHaveCount(1);
  await expect(scene.locator('.score strong')).toHaveText('Even');
  expect(errors).toEqual([]);
});

test('missing terrain is explained and recoverable without a reload',async({page})=>{
  await page.route('**/combat-elevation.bin',route=>route.fulfill({status:404}));
  await enter(page,'north-planner');
  await page.getByRole('link',{name:'3D Combat'}).click();
  const scene=page.locator('app-combat');
  await expect(scene.getByRole('alert')).toContainText('local 3D map could not load');
  await expect(scene.locator('.choice').first()).toBeDisabled();
  await page.unroute('**/combat-elevation.bin');
  await scene.getByRole('button',{name:'Retry 3D'}).click();
  await expect(scene.locator('.marker')).toHaveCount(6);
  await expect(scene.locator('.choice').first()).toBeEnabled();
});
