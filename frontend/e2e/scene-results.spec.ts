import { expect, test } from '@playwright/test';
import { button, dialog, fits, link, prepare, press } from './planning-driver';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Requires the disposable exercise database and local worker.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:20_000});

test('saved simulation drives the scene, clock and model states across land, sea and air',async({page})=>{
  test.setTimeout(220_000);
  const errors:string[]=[],writes:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {fast,lean,restricted,project,url,get}=await prepare(page);
  const blocked=await project(fast.option_version_id,{baseline_id:restricted.id});
  page.on('request',r=>{if(r.method()!=='GET' && r.url().includes('/dt/exercises/'))writes.push(r.method());});
  await page.goto(url('/runs/'+fast.id));
  await press(link(page,'Choose a 3D combat scene'));
  const source=page.getByLabel('Scene source');
  await expect(source).toHaveValue(fast.id);
  await expect(page.locator('app-combat')).toHaveCount(0);
  // Customisable native pickers still need to work in the narrow gallery.
  // Browsers using the OS menu exercise selection via selectOption below.
  const customPicker=await source.evaluate(el=>getComputedStyle(el).appearance==='base-select');
  if(customPicker){
    const original=page.viewportSize()!;
    await page.setViewportSize({width:320,height:700});
    await expect(source).not.toHaveCSS('background-image','none');
    await expect(source).toHaveCSS('padding-inline-end','32px');
    await source.click();
    await expect(page.locator('select:open')).toHaveCount(1);
    await expect.poll(()=>source.evaluate(el=>{
      const doc=el.ownerDocument.documentElement;
      const options=Array.from(el.querySelectorAll('option'));
      return doc.scrollWidth<=doc.clientWidth+1 && options.length>1 && options.every(option=>{
        const rect=option.getBoundingClientRect();
        return rect.width>0 && rect.left>=0 && rect.right<=window.innerWidth && option.scrollWidth<=option.clientWidth+1;
      });
    })).toBe(true);
    await page.keyboard.press('Escape');
    await expect(source).toHaveValue(fast.id);
    await page.setViewportSize(original);
  }
  await expect(page.locator('nav.areas a[aria-current="page"]')).toHaveText('3D Combat');
  await captureScreen(page,'scene-results-gallery');
  const card=button(page,'Replay Fast in Dust ridge');
  await press(card);
  const box=dialog(page),landscape=box.locator('.landscape');
  const choose=box.getByRole('combobox',{name:'3D scene',exact:true});
  const rendered=async(id:string,scene:string)=>{
    await expect(landscape).toHaveAttribute('data-run',id);
    await expect(landscape).toHaveAttribute('data-scene',scene);
    await expect(landscape).toHaveAttribute('data-renderer',/^(webgl|software)$/,{timeout:30000});
    await expect(landscape.locator('canvas')).toBeVisible();
  };
  await rendered(fast.id,'ridge');
  await expect(landscape).toBeInViewport({ratio:0.85});
  await expect(choose.locator('optgroup option')).toHaveCount(24);
  if(customPicker){
    await choose.click();
    await expect(box.locator('select:open')).toHaveCount(1);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(box).toBeVisible();
    await expect(box.locator('select:open')).toHaveCount(0);
    await expect(choose).toBeFocused();
    await rendered(fast.id,'ridge');
  }
  await expect(box.locator('.legend')).toContainText('INSPECT');
  await expect(box.locator('.legend')).toContainText('REPORT');
  const camera=box.getByRole('combobox',{name:'Camera',exact:true});
  const blueprint=box.getByRole('complementary',{name:'Activity blueprint'});
  const map=blueprint.getByRole('img',{name:'Illustrative activity map'});
  // Inspection, service and reporting have fixed work areas in the saved run.
  await expect(map.locator('polyline')).toHaveCount(0);
  await page.setViewportSize({width:1536,height:710});
  await expect.poll(()=>box.evaluate(el=>{
    const rect=(selector:string)=>el.querySelector(selector)!.getBoundingClientRect();
    const stage=rect('.landscape'),aside=rect('.model-map'),footer=rect('mat-dialog-actions');
    return stage.height>=390 && aside.left>=stage.right && Math.abs(aside.top-stage.top)<2 &&
      rect('.transport').bottom<=stage.top && rect('.tools').bottom<=footer.top && aside.bottom<=footer.top;
  })).toBe(true);
  const initialTime=await box.getByLabel('Replay time').inputValue();
  await press(blueprint.getByRole('button',{name:/^Follow 2 ·/}));
  await expect(camera).toHaveValue('1');
  await expect(blueprint.locator('.legend button').nth(1)).toHaveAttribute('aria-pressed','true');
  const mapWidth=()=>map.evaluate(el=>el.getBoundingClientRect().width);
  const initialWidth=await mapWidth();
  await press(button(blueprint,'Enlarge'));
  await expect.poll(mapWidth).toBeGreaterThan(initialWidth);
  await press(blueprint.locator('.legend button').first());
  await expect(camera).toHaveValue('0');
  await press(button(blueprint,'Shrink'));
  await expect.poll(mapWidth).toBe(initialWidth);
  await press(button(box,'Activity details'));
  await expect(box.getByRole('heading',{name:'Projected activities'})).toBeFocused();
  await press(button(box,'Back to scene'));
  await expect(choose).toBeFocused();
  await expect(box.getByLabel('Replay time')).toHaveValue(initialTime);
  await camera.selectOption('auto');
  await page.setViewportSize({width:768,height:900});
  await expect.poll(()=>box.locator('.transport .bar-labels').evaluate(el=>
    [el.firstElementChild!,el.lastElementChild!].every(time=>{
      const range=document.createRange();
      range.selectNodeContents(time);
      return range.getClientRects().length===1;
    }) && el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.setViewportSize({width:1440,height:900});
  await box.getByLabel('Replay time').evaluate((input:HTMLInputElement)=>{
    input.value='20';input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await expect(box.locator('.legend button').filter({hasText:'REPORT'})).toContainText('Complete');
  await expect(box.locator('.count')).toContainText('09:50');
  await press(button(box,'Show all tasks'));
  await expect(camera).toHaveValue('overhead');
  await expect(landscape.locator('.tag').first()).toContainText('100%');
  await expect.poll(()=>landscape.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    const tags=Array.from(el.querySelectorAll('.tag'),t=>t.getBoundingClientRect());
    return tags.length>0 && tags.every((a,i)=>a.left>=rect.left && a.right<=rect.right && a.top>=rect.top &&
      a.bottom<=rect.bottom && tags.slice(i+1).every(b=>b.right<=a.left || a.right<=b.left || b.bottom<=a.top || a.bottom<=b.top));
  })).toBe(true);
  await captureScreen(page,'scene-results-land');
  await press(button(box,'Follow active task'));
  await expect(camera).toHaveValue('auto');
  await expect(box.locator('.count')).toContainText('09:50');
  await box.getByLabel('Compare at this time').selectOption(lean.id);
  await rendered(lean.id,'ridge');
  await expect(box.locator('.legend button').filter({hasText:'REPORT'})).toContainText('In progress');
  await expect(box.locator('.count')).toContainText('09:50');
  await expect(box.locator('.phase').filter({hasText:'REPORT'})).toContainText('5 min remaining');
  await choose.selectOption('strait');
  await rendered(lean.id,'strait');
  await expect(box.locator('.legend')).toContainText('Frigate');
  await box.getByRole('combobox',{name:'Camera',exact:true}).selectOption('overview');
  await expect(landscape.locator('.tag').filter({hasText:'REPORT'})).toBeVisible();
  await captureScreen(page,'scene-results-sea');
  await choose.selectOption('escort');
  await rendered(lean.id,'escort');
  await expect(box.locator('.legend')).toContainText('Fighter');
  await expect(box.locator('.count')).toContainText('09:50');
  await press(button(box,'Show all tasks'));
  await expect(landscape.locator('.tag').first()).toBeVisible();
  await captureScreen(page,'scene-results-air');
  await page.setViewportSize({width:360,height:800});
  await fits(page);
  await expect.poll(()=>box.evaluate(el=>{
    const map=el.querySelector('.model-map')!.getBoundingClientRect();
    return map.top>=el.querySelector('.tools')!.getBoundingClientRect().bottom &&
      map.left>=0 && map.right<=innerWidth;
  })).toBe(true);
  await expect(button(blueprint,'Enlarge')).toHaveCount(0);
  await choose.selectOption('stations');
  await expect(box.getByRole('group',{name:'Station minimap'})).toBeVisible();
  const station=box.locator('.screen canvas');
  const retry=button(box,'Retry 3D in Low');
  await box.getByLabel('Replay speed').selectOption('2');
  await expect(station.or(retry)).toBeVisible();
  if(await station.count()){
    await station.dispatchEvent('webglcontextlost',{cancelable:true});
  }
  await expect(retry).toBeVisible();
  await expect(box.locator('.count')).toContainText('09:50');
  await press(retry);
  await expect(station.or(retry)).toBeVisible();
  await expect(box.getByLabel('Replay speed')).toHaveValue('2');
  await expect(box.locator('.count')).toContainText('09:50');
  await expect(box.getByRole('group',{name:'Station minimap'})).toContainText('In progress');
  await fits(page);
  await choose.selectOption('escort');
  await rendered(lean.id,'escort');
  await box.getByLabel('Replay time').press('End');
  await expect(box.locator('.phase.done')).toHaveCount(3);
  await press(button(box,'Return to results'));
  await expect(card).toBeFocused();
  await page.setViewportSize({width:1440,height:900});
  await source.selectOption(blocked.id);
  await expect(page).toHaveURL(new RegExp('run='+blocked.id));
  await page.reload();
  await expect(source).toHaveValue(blocked.id);
  await press(button(page,'Replay Fast in Dust ridge'));
  await rendered(blocked.id,'ridge');
  await box.getByLabel('Replay time').press('End');
  await expect(box.locator('.legend button').filter({hasText:'INSPECT'})).toContainText('Never started');
  await expect(box.getByLabel('Compare at this time')).toHaveCount(0);
  await press(button(box,'Return to results'));
  await page.goto(url('/combat')+'&run=missing');
  await expect(page.getByRole('alert')).toContainText('no available replay');
  await expect(page.locator('button.scene:enabled')).toHaveCount(0);
  await source.selectOption('practice');
  await expect(button(page,'Open Dust ridge')).toBeEnabled();
  for(const r of [fast,lean,blocked])expect((await get('/runs/'+r.id)).result_sha256).toBe(r.result_sha256);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
