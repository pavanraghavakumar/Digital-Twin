import { expect, test } from '@playwright/test';
import { openAssignedExercises } from './landing';

test.skip(!!process.env['AIMI_BASE_URL'],'Use a disposable training package and local test users.');
test.use({trace:'off',screenshot:'off',video:'off',viewport:{width:360,height:800}});

test('Cloud Field retains the optional return, actor, playback rate and environment through graphics loss',async({page})=>{
  test.setTimeout(120_000);
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const select=(name:string)=>page.getByRole('combobox',{name,exact:true});
  const scene=page.getByRole('img',{name:/Interactive local 3D/});
  const time=page.getByRole('slider',{name:'Playback time in seconds'});
  const label=page.locator('.selection-badge');
  const problems:string[]=[];
  page.on('pageerror',err=>problems.push(err.message));
  page.on('request',request=>{
    const {hostname,protocol,pathname}=new URL(request.url());
    if((protocol.startsWith('http') && hostname!=='127.0.0.1') ||
        (pathname.includes('/dt/exercises/') && request.method()!=='GET'))problems.push(pathname);
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill('training-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button('Sign in').press('Enter');
  await openAssignedExercises(page);
  await page.locator('.exercise-row').filter({hasText:'Cloud Field'}).getByRole('link',{name:'Training areas'}).press('Enter');
  await expect(scene).toBeVisible();
  await button('Cloud Field tour · Scripted').press('Enter');
  await button('Low').press('Enter');
  await page.locator('.list button').filter({hasText:'LIFT'}).first().press('Enter');
  await expect(label).toContainText('LIFT');
  await button('Include transport return').press('Enter');
  await expect(time).toHaveAttribute('max','130');
  await time.press('End');
  await time.press('ArrowLeft');
  const cursor=await time.inputValue();
  expect(Number(cursor)).toBeGreaterThan(90);
  await select('Speed').selectOption('2');
  const pose=page.locator('app-geography .detail').getByText(/Scripted pose/);
  await expect(pose).toBeVisible();
  const frozen=await pose.innerText();
  const weather=select('Weather');
  if(await weather.evaluate(el=>getComputedStyle(el).appearance==='base-select')){
    await weather.press('End');
    await expect(weather).toHaveValue('Mist');
    await weather.press('ArrowDown');
    await expect(weather).toHaveValue('Mist');
    await weather.press('ArrowUp');
    await expect(weather).toHaveValue('Light rain');
    await weather.press('Space');
    await expect(page.locator('select:open')).toHaveCount(1);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(page.locator('select:open')).toHaveCount(0);
    await expect(weather).toHaveValue('Light rain');
    await expect(time).toHaveValue(cursor);
    await expect(pose).toHaveText(frozen);
  }
  for(const day of ['Daylight','Dusk','Night']){
    if(day!=='Daylight')await select('Lighting').press('ArrowDown');
    await select('Weather').press('Home');
    for(const sky of ['Clear','Overcast','Light rain','Mist']){
      if(sky!=='Clear')await select('Weather').press('ArrowDown');
      await expect(page.locator('.weather span')).toContainText(day+' · '+sky);
      await expect(pose).toHaveText(frozen);
    }
  }
  for(const key of ['f','ArrowLeft','ArrowDown','Shift+ArrowRight','Equal','Minus','Home'])await scene.press(key);
  await expect(time).toHaveValue(cursor);
  await expect(label).toContainText('LIFT');
  await scene.evaluate((canvas:HTMLCanvasElement)=>{
    const extension=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if(!extension)throw new Error('WEBGL_lose_context unavailable');
    extension.loseContext();
  });
  await expect(button('Retry in Low detail')).toBeVisible();
  await expect(time).toHaveValue(cursor);
  await button('Retry in Low detail').press('Enter');
  await expect(scene).toBeVisible();
  await expect(time).toHaveAttribute('max','130');
  await expect(time).toHaveValue(cursor);
  await expect(button('Include transport return')).toHaveAttribute('aria-pressed','true');
  await expect(select('Speed')).toHaveValue('2');
  await expect(button('Play')).toBeVisible();
  await expect(button('Low')).toHaveAttribute('aria-pressed','true');
  await expect(label).toContainText('LIFT');
  await expect(pose).toHaveText(frozen);
  await expect(page.locator('.weather span')).toContainText('Night · Mist');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await button('Include transport return').press('Enter');
  await expect(time).toHaveAttribute('max','90');
  await expect(time).toHaveValue('90');
  expect(problems).toEqual([]);
});

test('Blue Quay cutaway changes the submerged view without changing the timeline or evidence',async({page})=>{
  test.setTimeout(120_000);
  await page.setViewportSize({width:1440,height:900});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const scene=page.getByRole('img',{name:/Interactive local 3D/});
  const slider=page.getByRole('slider',{name:'Playback time in seconds'});
  const writes:string[]=[];
  page.on('request',r=>{
    if(r.method()!=='GET'&&r.url().includes('/dt/exercises/'))writes.push(new URL(r.url()).pathname);
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill('training-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button('Sign in').press('Enter');
  await openAssignedExercises(page);
  await page.locator('.exercise-row').filter({hasText:'Blue Quay'}).getByRole('link',{name:'Training areas'}).press('Enter');
  await expect(scene).toBeVisible();
  await button('Blue Quay tour · Scripted').press('Enter');
  await button('Locate submarine').press('Enter');
  const seek=async (value:number)=>{
    await slider.evaluate((e:HTMLInputElement,v)=>{e.valueAsNumber=v;e.dispatchEvent(new Event('input',{bubbles:true}));},value);
    await expect(slider).toHaveValue(String(value));
    await button('Focus').press('Enter');
  };
  // Compare the rendered hull at the centre, excluding labels, the map and the depth inset.
  const frame=async()=>{
    await scene.evaluate(e=>e.scrollIntoView({block:'center'}));
    await page.evaluate(async()=>{for(let i=0;i<4;i++)await new Promise(requestAnimationFrame);});
    const box=(await scene.boundingBox())!;
    return page.screenshot({clip:{x:Math.round(box.x+box.width/2)-60,y:Math.round(box.y+box.height/2)-45,
      width:120,height:90}});
  };
  await seek(44);
  const depth=page.locator('#geo-selection');
  await expect(depth).toContainText('Depth 9 m · Below water');
  const toggle=button('Depth cutaway');
  await expect(toggle).toHaveAttribute('aria-pressed','true');
  const below=await frame();
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  expect((await frame()).equals(below)).toBe(false);
  await toggle.press('Enter');
  expect((await frame()).equals(below)).toBe(true);
  await expect(slider).toHaveValue('44');
  await expect(depth).toContainText('Depth 9 m · Below water');
  await seek(56);
  await expect(depth).toContainText('At surface');
  const surfaced=await frame();
  expect(surfaced.equals(below)).toBe(false);
  await toggle.press('Enter');
  expect((await frame()).equals(surfaced)).toBe(true);
  expect(writes).toEqual([]);
});
