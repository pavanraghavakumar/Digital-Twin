import { expect, test } from '@playwright/test';
import { openAssignedExercises } from './landing';
import { AxeBuilder } from '@axe-core/playwright';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Use only the local disposable database.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce'});

test('a shared record position can be inspected, reframed and filtered without inventing locations',async({page})=>{
  test.setTimeout(165_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',message=>{
    if(message.type()==='error'&&/webgl|glsl|shader|three\.js/i.test(message.text()))errors.push(message.text());
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill('north-planner');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await openAssignedExercises(page);
  await page.getByRole('link',{name:'Open picture',exact:true}).click();
  await page.locator('nav.areas a[href*="/geography"]').first().click();
  const area=page.locator('app-geography');
  await area.locator('.areas button').filter({hasText:'Coordination desk'}).click();
  const map=area.locator('app-area-relief.record-map');
  const button=(name:string)=>map.getByRole('button',{name,exact:true});
  const list=area.locator('.list');
  await expect(list.locator('button')).toHaveCount(4);
  await list.getByRole('button',{name:/OP-01/}).click();
  await expect(map.locator('.marker')).toHaveCount(1);
  await expect(map.locator('.record-summary')).toContainText('4 of 4 located · 1 position');
  await expect(map.locator('.co-located button')).toHaveCount(4);
  await expect(map.locator('.marker')).toContainText('Coordination desk');
  await expect(button('Fit positions')).toHaveAttribute('aria-pressed','true');
  await expect(map.locator('canvas')).toBeVisible();
  const surface=map.locator('canvas');
  await expect(surface).toHaveAttribute('data-renderer','webgl');
  await expect(surface).toHaveAttribute('data-view','camp');
  await expect.poll(()=>surface.evaluate((el:HTMLCanvasElement)=>!!el.getContext('webgl2'))).toBe(true);
  await expect(map.locator('.grid-note')).toContainText(/Grid · [\d.]+ m/);
  await captureScreen(page,'desk-records',area.locator('.workspace'));
  const scale=await map.locator('.grid-note').innerText();
  await button('Full area').click();
  await expect(button('Full area')).toHaveAttribute('aria-pressed','true');
  await expect(surface).toHaveAttribute('data-view','grid');
  await expect(map.locator('.grid-note')).not.toHaveText(scale);
  const anchor=()=>map.locator('.marker').evaluate(el=>[el.style.left,el.style.top]);
  const position=await anchor();
  for(const key of ['OP-02','OP-03','SV-10','OP-01']){
    await button(key).click();
    await expect(button(key)).toHaveAttribute('aria-pressed','true');
    await expect(map.locator('.position')).toContainText('E 700 · N 100 m');
    await expect(map.locator('.marker')).toHaveCount(1);
    expect(await anchor()).toEqual(position);
  }
  await surface.evaluate(node=>node.scrollIntoView({block:'center'}));
  const bounds=(await surface.boundingBox())!;
  const x=bounds.x+bounds.width*.32,y=bounds.y+bounds.height*.6;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+54,y-25,{steps:6});
  await page.mouse.up();
  await expect.poll(anchor).not.toEqual(position);
  await expect(button('OP-01')).toHaveAttribute('aria-pressed','true');
  await surface.press('ArrowUp');
  await surface.press('Equal');
  await expect(map.locator('.zoom-level')).toHaveText('2×');
  await surface.press('Home');
  await button('Full area').click();
  await expect.poll(anchor).toEqual(position);
  await button('Fit positions').click();
  const yards=new Set<string>();
  for(const id of ['OP-01','OP-02','OP-03','SV-10']){
    await button(id).click();
    await expect(button(id)).toHaveAttribute('aria-pressed','true');
    await expect(map.locator('.position')).toContainText('E 700 · N 100 m');
    await captureScreen(page,'inspect-'+id,map);
    const rect=(await surface.boundingBox())!;
    // Check the surroundings away from the central icon and its label.
    const edge=await page.screenshot({clip:{x:rect.x+40,y:rect.y+100,width:110,height:80}});
    yards.add(edge.toString('base64'));
  }
  expect(yards.size).toBe(4);
  await button('SV-10').click();
  await expect(area.locator('.detail h2')).toHaveText('Support vehicle 10');
  await expect(map.locator('.marker')).toContainText('Support vehicle 10');
  await button('Rotate area left').click();
  await button('Zoom into selection').click();
  await expect(map.locator('.zoom-level')).toHaveText('2×');
  await expect(button('Zoom out of selection')).toBeEnabled();
  await button('Reset area camera').click();
  await expect(map.locator('.zoom-level')).toHaveText('1×');
  await expect(button('Fit positions')).toHaveAttribute('aria-pressed','true');
  await expect(button('SV-10')).toHaveAttribute('aria-pressed','true');
  await surface.evaluate(node=>node.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
  await expect(map.getByText('3D view unavailable')).toBeVisible();
  await expect(map.locator('.position')).toContainText('E 700 · N 100 m');
  await button('Retry 3D').click();
  await expect(surface).toHaveAttribute('data-renderer','webgl');
  await expect(map.locator('.marker')).toContainText('Support vehicle 10');
  const external:string[]=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if(/^https?:$/.test(url.protocol)&&url.hostname!=='127.0.0.1')external.push(url.hostname);
  });
  const globe=button('India globe'),readout=map.locator('.readout');
  await page.route('**/india-places.json',route=>route.fulfill({status:503,body:''}),{times:1});
  await globe.click();
  await expect(map.getByText('Earth imagery unavailable')).toBeVisible();
  await button('Retry globe').click();
  const places=map.getByRole('combobox',{name:'Find a place in India'});
  await expect(surface).toHaveAttribute('data-view','earth');
  await expect(button('India')).toBeVisible({timeout:30_000});
  await expect(readout).toContainText('21.00° N · 78.00° E · Elevation ~342 m');
  await expect(map.locator('.marker')).toHaveCount(0);
  await expect(places.locator('option')).toHaveCount(215);
  await surface.press('ArrowRight');
  await expect(readout).toContainText('96.00° E');
  await surface.press('Home');
  await expect(readout).toContainText('78.00° E');
  // Check every displayed update during the drag, including the frame
  // before WebGL redraws. New coordinates must never carry the old height.
  const readings=await readout.evaluateHandle(el=>{
    const samples:string[]=[];
    const observer=new MutationObserver(()=>samples.push(el.textContent??''));
    observer.observe(el,{subtree:true,childList:true,characterData:true});
    return {observer,samples};
  });
  const field=(await surface.boundingBox())!;
  const mx=field.x+field.width*.37,my=field.y+field.height*.44;
  await page.mouse.move(mx,my);
  await page.mouse.down();
  await page.mouse.move(mx-17,my+34);
  await page.mouse.up();
  await expect(readout).toContainText('31.88° N · 83.44° E · Elevation ~5132 m');
  const samples=await readings.evaluate(({observer,samples})=>{observer.disconnect();return samples;});
  await readings.dispose();
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.every(s=>s.includes('31.88° N · 83.44° E · Elevation ~5132 m'))).toBe(true);
  for(const zoom of [2,3,4,5,6,7,8,10,12,14,17,20,22]){
    await button('Zoom into selection').click();
    await expect(map.locator('.zoom-level')).toHaveText(zoom+'×');
  }
  await expect(button('Zoom into selection')).toBeDisabled();
  await captureScreen(page,'high-terrain',map);
  const image=await surface.screenshot();
  const varied=await page.evaluate(async bytes=>{
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(bytes),v=>v.charCodeAt(0))],{type:'image/png'}));
    const ctx=new OffscreenCanvas(100,60).getContext('2d')!;
    ctx.drawImage(bitmap,bitmap.width*.25,bitmap.height*.25,bitmap.width*.5,bitmap.height*.5,0,0,100,60);
    bitmap.close();
    return new Set(new Uint32Array(ctx.getImageData(0,0,100,60).data.buffer)).size;
  },image.toString('base64'));
  expect(varied).toBeGreaterThan(200);
  await surface.press('Home');
  await expect(button('Show 7 fictional camps')).toBeVisible();
  await surface.click({position:{x:Math.round(bounds.width/2)-58,y:Math.round(bounds.height/2)}});
  await expect(readout).not.toContainText('78.00° E');
  await button('Focus on India').click();
  await expect(map.locator('.zoom-level')).toHaveText('4×');
  await button('Mumbai').click();
  await expect(readout).toContainText('19.02° N · 72.86° E');
  for(const zoom of [12,14,17,20,22]){
    await button('Zoom into selection').click();
    await expect(map.locator('.zoom-level')).toHaveText(zoom+'×');
  }
  await expect(button('Zoom into selection')).toHaveAttribute('title','Open Mumbai streets');
  await page.route('**/india-streets.json',route=>route.abort(),{times:1});
  await button('Zoom into selection').click();
  await expect(map.getByText('Street data unavailable')).toBeVisible();
  await page.route('**/india-streets.json',route=>route.fulfill({json:{sites:{}}}),{times:1});
  await Promise.all([
    page.waitForResponse('**/india-streets.json'),
    button('Retry streets').click(),
  ]);
  await expect(map.getByText('Street data unavailable')).toBeVisible();
  await button('Retry streets').click();
  await expect(map.locator('.street-caption')).toContainText('Mumbai');
  await expect(map.locator('.road').first()).toBeVisible();
  const credit=map.locator('.attribution summary');
  await credit.click();
  await expect(map.locator('.attribution span').first()).toContainText('Open Database License');
  await credit.press('Enter');
  await button('Inspect 3D camp').click();
  await expect(map.locator('.zoom-level')).toHaveText('7/8');
  await button('Zoom into selection').click();
  await expect(button('Zoom into selection')).toBeDisabled();
  await surface.press('Home');
  await expect(map.locator('.zoom-level')).toHaveText('1/8');
  await button('Zoom out of selection').click();
  await expect(map.locator('.zoom-level')).toHaveText('22×');
  await expect(button('Mumbai')).toBeVisible();
  const city=places.locator('option').filter({hasText:'Bengaluru'}).first();
  await places.selectOption((await city.getAttribute('value'))!);
  await expect(readout).toContainText('12.97° N · 77.56° E');
  await expect(button('Bengaluru')).toBeVisible();
  await expect(map.locator('.earth-scale')).toContainText('km');
  await button('Labels').click();
  await expect(map.locator('.india')).toHaveCount(0);
  await expect(readout).toContainText('Bengaluru');
  await expect(button('Labels')).toHaveAttribute('aria-pressed','false');
  if(await page.evaluate(()=>document.fullscreenEnabled)){
    await button('Full screen').click();
    await expect(button('Exit full screen')).toBeVisible();
    await expect.poll(()=>map.evaluate(el=>document.fullscreenElement===el&&el.clientWidth===innerWidth)).toBe(true);
    await expect(map.locator('.zoom-level')).toHaveText('22×');
    await captureScreen(page,'india-full',map);
    await button('Exit full screen').click();
    await expect(button('Full screen')).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
  }
  await button('Labels').click();
  await expect(button('Bengaluru')).toBeVisible();
  await captureScreen(page,'india-close',map);
  await button('Reset area camera').click();
  await expect(button('India')).toBeVisible();
  await expect(button('Zoom out of selection')).toBeDisabled();
  await captureScreen(page,'india-globe',map);
  await button('Show 7 fictional camps').click();
  await expect(map.locator('.zoom-level')).toHaveText('4×');
  await captureScreen(page,'india-pins',map);
  const environments=new Map<string,number[]>();
  for(const name of ['Mumbai','New Delhi','Chennai','Kolkata','Hyderabad','Bengaluru','Shimla']){
    await button('Open '+name+' fictional camp').click();
    await expect(surface).toHaveAttribute('data-view','streets');
    await expect(map.locator('.zoom-level')).toHaveText('6/8');
    await expect(map.locator('.street-caption')).toContainText(name);
    if(name==='Chennai')await expect(map.locator('.street-caption')).toContainText('Army motor pool');
    await expect(map.locator('.position')).toContainText(/\d+ buildings · \d+ road segments/);
    await expect(map.locator('.attribution')).toContainText('OpenStreetMap');
    await captureScreen(page,'streets-'+name.replace(' ',''),map);
    await button('Camp close-up').click();
    await expect(map.locator('.zoom-level')).toHaveText('7/8');
    // Compare the scenery on either side, excluding the title, centre
    // model and footer. A label or centre-only swap must fail this check.
    await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const sample=await page.evaluate(async png=>{
      const image=await createImageBitmap(new Blob([Uint8Array.from(atob(png),v=>v.charCodeAt(0))],{type:'image/png'}));
      const ctx=new OffscreenCanvas(80,48).getContext('2d')!;
      ctx.drawImage(image,0,0,80,48);image.close();
      return [2,56].flatMap(x=>Array.from(ctx.getImageData(x,12,22,28).data));
    },(await surface.screenshot()).toString('base64'));
    for(const [other,prior] of environments){
      const side=sample.length/2;
      for(const start of [0,side]){
        let changes=0;
        for(let i=start;i<start+side;i+=4)
          if([0,1,2].some(j=>Math.abs(sample[i+j]!-prior[i+j]!)>20))changes++;
        expect(changes*4/side,name+' vs '+other+(start?' right':' left')).toBeGreaterThan(.15);
      }
    }
    environments.set(name,sample);
    await button('Rotate area right').click();
    await captureScreen(page,'camp-'+name.replace(' ',''),map);
    await button('Zoom into selection').click();
    await expect(map.locator('.zoom-level')).toHaveText('8/8');
    await button('Back to globe').click();
    await expect(map.locator('.zoom-level')).toHaveText('4×');
  }
  await surface.press('Home');
  const globeAudit=await new AxeBuilder({page}).include('app-area-relief.record-map')
    .withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
  expect(globeAudit.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  await button('Back to exercise').click();
  await expect(button('SV-10')).toHaveAttribute('aria-pressed','true');
  await expect(surface).toHaveAttribute('data-view','camp');
  expect(external).toEqual([]);
  const search=area.getByRole('searchbox');
  await search.fill('SV-10');
  await expect(map.locator('.record-summary')).toContainText('1 of 1 located');
  await expect(map.locator('.record-summary')).toContainText('E 700 · N 100 m');
  await search.fill('no such place');
  await expect(map.locator('.empty')).toContainText('No matching records');
  await expect(map.locator('.marker')).toHaveCount(0);
  await button('Show all records').click();
  await expect(search).toHaveValue('');
  await expect(map.locator('.marker')).toHaveCount(1);
  await search.fill('no such place');
  await area.getByRole('button',{name:'Clear search'}).click();
  await expect(map.locator('.marker')).toHaveCount(1);
  await expect(map.locator('.co-located button')).toHaveCount(4);
  const audit=await new AxeBuilder({page}).include('app-area-relief.record-map')
    .withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  for(const width of [1280,720,360,320]){
    await page.setViewportSize({width,height:820});
    await expect.poll(()=>map.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1)).toBe(true);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await button('OP-01').press('Enter');
    await expect(area.locator('.detail h2')).toHaveText('Coordination desk');
    await expect.poll(()=>map.evaluate(el=>{
      const field=el.querySelector('.map')!.getBoundingClientRect();
      const tag=el.querySelector('.marker span')!.getBoundingClientRect();
      const controls=el.querySelector('.record-summary')!;
      return tag.x>=field.x && tag.right<=field.right && tag.y>=field.y && tag.bottom<=field.bottom &&
        controls.scrollHeight<=controls.clientHeight+1 && controls.scrollWidth<=controls.clientWidth+1;
    })).toBe(true);
    await captureScreen(page,'desk-map',map);
    await globe.click();
    await button('Focus on India').click();
    await expect(map.locator('.india').first()).toBeVisible();
    await expect(map.locator('.camp-pin')).toHaveCount(7);
    await expect.poll(()=>map.evaluate(el=>{
      const box=el.querySelector('.map')!.getBoundingClientRect();
      const tags=Array.from(el.querySelectorAll('.india,.camp-pin,.readout,.places-toggle')).map(node=>node.getBoundingClientRect());
      const controls=el.querySelector('.earth-summary')!;
      return controls.scrollHeight<=controls.clientHeight+1 && controls.scrollWidth<=controls.clientWidth+1 &&
        tags.every((tag,i)=>tag.x>=box.x && tag.right<=box.right && tag.y>=box.y && tag.bottom<=box.bottom &&
          tags.slice(0,i).every(other=>tag.right<=other.x||tag.x>=other.right||tag.bottom<=other.y||tag.top>=other.bottom));
    })).toBe(true);
    await captureScreen(page,'india-places',map);
    await map.getByLabel('Open a fictional camp').selectOption('kolkata');
    await expect(map.locator('.street-caption')).toContainText('Kolkata');
    await expect.poll(()=>map.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1)).toBe(true);
    await captureScreen(page,'district',map);
    await button('Back to globe').click();
    await button('Back to exercise').click();
  }
  expect(errors).toEqual([]);
});
