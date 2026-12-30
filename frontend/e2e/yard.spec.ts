import { expect, test, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { openAssignedExercises, exerciseLink } from './landing';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'], 'Only use the local disposable yard and test accounts.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:10_000});
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
async function yard(page:Page,account='yard-viewer',count=53) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(account);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']??'');
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  const yardRow=page.locator('.exercise-row').filter({hasText:'EX-YARD-01'});
  await expect(yardRow).toBeVisible();
  await yardRow.getByRole('link',{name:'Training areas',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Glass Yard',exact:true}).last()).toBeVisible();
  await expect(page.getByText(count+' of '+count+' items')).toBeVisible();
}
async function seek(page:Page,time:number) {
  await page.getByRole('slider',{name:'Playback time in seconds'}).evaluate((input:HTMLInputElement,t)=>{
    input.valueAsNumber=t;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  },time);
}

test('map report history keeps sources, selection and keyboard focus together for a viewer',async({page})=>{
  test.setTimeout(120_000);
  const writes:string[]=[];
  await yard(page);
  page.on('request',r=>{if(r.method()!=='GET' && r.url().includes('/dt/exercises/'))writes.push(r.url());});
  const trigger=button(page,'Open report history');
  const report=page.getByRole('region',{name:'Report history',exact:true});
  const title=report.getByRole('heading',{name:'Portable generator 01'});
  await trigger.press('Enter');
  await expect(report).toBeFocused();
  await expect(title).toBeInViewport({ratio:1});
  await expect(report.locator('.readings')).toContainText('For decisions');
  await expect(report.getByRole('button',{name:/assumption/i})).toHaveCount(0);
  const original=report.getByRole('button',{name:/Original GY-GEN-01-/}).first();
  await original.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Original report'});
  await expect(dialog).toContainText('GY-GEN-01-');
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await expect(original).toBeFocused();
  await report.locator('.history summary').press('Enter');
  await expect(report.getByRole('button',{name:'Open source report'}).first()).toBeVisible();
  const audit=await new AxeBuilder({page}).include('#map-evidence')
    .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations).toEqual([]);
  await page.setViewportSize({width:360,height:740});
  await expect.poll(()=>report.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await report.getByRole('button',{name:'Back to map'}).press('Enter');
  await expect(report).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport();
  await expect(page.locator('#geo-selection')).toContainText('Portable generator 01');
  expect(writes).toEqual([]);
});

test('Glass Yard uses checked local resources, linked evidence and a read-only deterministic tour',async({page})=>{
  const outside:string[]=[],changes:string[]=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.protocol.startsWith('http')&&url.hostname!=='127.0.0.1')outside.push(url.host);
    if(url.pathname.includes('/dt/')&&request.method()!=='GET')changes.push(url.pathname);
  });
  await yard(page);
  await expect(page.getByRole('img',{name:/Interactive local 3D/})).toBeVisible();
  await expect(page.getByText(/14 people · 12 vehicles/)).toBeVisible();
  await expect(page.getByRole('heading',{name:'Portable generator 01'})).toBeVisible();
  const guide=page.locator('.scene-guide');
  await expect(guide.locator('summary')).toContainText('Yard tour');
  await guide.locator('summary').press('Enter');
  await expect(guide.locator('ol')).toContainText('GY-GEN-01');
  await captureScreen(page,'glass-yard-guide');
  await guide.locator('summary').press('Enter');
  await captureScreen(page,'glass-yard');
  await button(page,'Open report history').click();
  await expect(page.getByRole('button',{name:/Original GY-GEN-01-/}).first()).toBeVisible();
  await button(page,'Close evidence').click();
  await button(page,'Low').click();
  await expect(page.getByText(/8 people · 6 vehicles/)).toBeVisible();
  await button(page,'Yard tour · Scripted').click();
  const slider=page.getByRole('slider',{name:'Playback time in seconds'});
  await expect(slider).toHaveValue('0');
  const rate=page.getByRole('combobox',{name:'Speed',exact:true});
  await expect(rate).toHaveValue('1');
  await rate.selectOption('2');
  await expect(rate).toHaveValue('2');
  await button(page,'Reset playback').click();
  await expect(rate).toHaveValue('1');
  await seek(page,46);
  await expect(page.getByText('Generator running',{exact:true})).toBeVisible();
  await button(page,'Previous event').click();
  await expect(slider).toHaveValue('45');
  await button(page,'Previous event').click();
  await expect(page.getByText('Check the panel',{exact:true})).toBeVisible();
  await button(page,'Next event').click();
  await expect(page.getByText('Generator running',{exact:true})).toBeVisible();
  await button(page,'Play').click();
  await expect.poll(async()=>Number(await slider.inputValue())).toBeGreaterThan(45);
  await button(page,'Pause').click();
  await seek(page,90);
  await expect(button(page,'Play')).toBeDisabled();
  await button(page,'Reset playback').click();
  await expect(slider).toHaveValue('0');
  await button(page,'Close playback').click();
  await page.getByRole('button',{name:/GY-HQ-01/}).first().click();
  await button(page,'Open briefing display').click();
  await expect(page.getByRole('heading',{name:'Glass Yard briefing'})).toBeVisible();
  await button(page,'Close briefing').click();
  await expect(button(page,'Open briefing display')).toBeFocused();
  expect(outside).toEqual([]);
  expect(changes).toEqual([]);
});

test('No-WebGL keyboard fallback keeps the same reduced-motion stills and selection',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(this:HTMLCanvasElement,kind:string,...args:unknown[]){
      return kind.startsWith('webgl')?null:Reflect.apply(original,this,[kind,...args]);
    }});
  });
  await yard(page);
  await expect(button(page,'Retry in Low detail')).toBeVisible();
  await expect(button(page,'Reduced motion')).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Select Mechanic 01',exact:true}).press('Enter');
  await button(page,'Yard tour · Scripted').press('Enter');
  await seek(page,40);
  await expect(page.getByText('Mechanic 01 · Operate the generator panel',{exact:true})).toBeVisible();
  await captureScreen(page,'glass-yard-fallback');
  await button(page,'Retry in Low detail').click();
  await expect(page.getByRole('slider')).toHaveValue('40');
  await expect(page.getByRole('heading',{name:'Mechanic 01'})).toBeVisible();
  await page.setViewportSize({width:360,height:800});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Context loss rebuilds a fresh surface, retaining the pinned actor, mode and paused cursor',async({page})=>{
  await yard(page);
  await button(page,'Yard tour · Scripted').click();
  await seek(page,56);
  const surface=page.getByRole('img',{name:/Interactive local 3D/});
  await surface.evaluate((c:HTMLCanvasElement)=>{
    const loss=c.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if(loss)loss.loseContext();
    else c.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
  });
  await expect(button(page,'Retry in Low detail')).toBeVisible();
  await button(page,'Retry in Low detail').click();
  await expect(surface).toBeVisible();
  await expect(button(page,'Low')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('slider')).toHaveValue('56');
  await expect(button(page,'Play')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Portable generator 01'})).toBeVisible();
  await expect(page.getByText('Generator running',{exact:true})).toBeVisible();
});

test('Missing scene rechecks area access and preserves marker evidence until retry',async({page})=>{
  const detail='**/scenes/yard-scene';
  await page.route(detail,route=>route.fulfill({
    status:404,contentType:'application/problem+json',
    body:JSON.stringify({status:404,code:'NOT_FOUND',detail:'Scene unavailable.'})
  }));
  await yard(page,'yard-viewer',51);
  await expect(button(page,'Retry area')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Portable generator 01'})).toBeVisible();
  await button(page,'Open report history').click();
  await expect(page.getByRole('button',{name:/Original GY-GEN-01-/}).first()).toBeVisible();
  await button(page,'Close evidence').click();
  await page.unroute(detail);
  await button(page,'Retry area').click();
  await expect(page.getByText('53 of 53 items')).toBeVisible();
  await expect(page.getByRole('img',{name:/Interactive local 3D/})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Portable generator 01'})).toBeVisible();
});

test('A committed Yard feed supplies time-bounded track replay for two movers',async({page})=>{
  test.setTimeout(90_000);
  await yard(page,'yard-planner');
  await page.getByRole('button',{name:/GY-TNK-01/}).first().click();
  await expect(page.locator('app-exercise-status-bar')).toHaveCount(0);
  const picture=await page.context().newPage();
  const href=await (await exerciseLink(page,'Site picture'))
    .evaluate((a:HTMLAnchorElement)=>a.href);
  await picture.goto(href);
  await button(picture,'4×').click();
  await expect(button(picture,'4×')).toHaveAttribute('aria-pressed','true');
  await button(picture,'Start').click();
  await expect(button(picture,'Pause')).toBeVisible();
  await page.bringToFront();
  await expect(page.locator('.detail')).toContainText(/GY-LOC · observed 09:(?:1[0257]|[2-4][0257]):/, {timeout:35000});
  // The two tabs refresh independently. Each committed batch advances both
  // the picture clock and the feed version required for Pause.
  await picture.bringToFront();
  const clock=picture.locator('.status-strip .clock');
  const previous=await clock.innerText();
  await expect(clock).not.toHaveText(previous);
  const [paused]=await Promise.all([
    picture.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/feed/pause')),
    button(picture,'Pause').click(),
  ]);
  expect(paused.status()).toBe(200);
  await expect(button(picture,'Resume')).toBeVisible();
  await expect(button(picture,'Start')).toHaveCount(0);
  await page.bringToFront();
  await expect(page.locator('.scene-guide summary')).toContainText('Live feed paused.');
  await button(page,'Track replay · Recorded').click();
  const slider=page.getByRole('slider',{name:'Playback time in seconds'});
  await expect(slider).toHaveValue('0');
  await seek(page,20);
  const detail=page.locator('.detail');
  await expect(detail).toContainText('Reported point · E 38.75 N 44 U 0 m');
  await expect(detail).toContainText('Source GY-LOC · observed 09:10:00 · received 09:10:00');
  await page.getByRole('button',{name:/GY-CAR-01/}).first().click();
  await expect(detail).toContainText('Reported point · E 34.33333 N 41 U 0 m');
  await seek(page,0);
  await expect(detail).toContainText('Reported point · E 27 N 41 U 0 m');
  await expect(detail).not.toContainText('09:10:00');
  await button(page,'Live · Recorded').click();
  await expect(detail).toContainText('Source GY-LOC · observed');
  await expect(button(picture,'Resume')).toBeVisible();
  await expect(button(picture,'Start')).toHaveCount(0);
  await expect(page.locator('#exercise-controls')).toHaveCount(0);
  await picture.close();
});
