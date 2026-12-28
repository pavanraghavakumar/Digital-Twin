import { expect, test, type Page } from '@playwright/test';
import { openAssignedExercises } from './landing';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Local disposable training exercises only.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:20000});
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
const panel=(page:Page)=>page.locator('app-geography .detail');
async function seek(page:Page,time:number){
  const input=page.getByRole('slider',{name:'Playback time in seconds'});
  await input.evaluate((slider:HTMLInputElement,t)=>{slider.valueAsNumber=t;slider.dispatchEvent(new Event('input',{bubbles:true}));},time);
  await expect(input).toHaveValue(String(time));
}
async function enter(page:Page,exercise:'Cloud Field'|'Blue Quay'){
  await page.goto('/login');
  await page.getByLabel('Username').fill('training-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  await page.locator('.exercise-row').filter({hasText:exercise}).getByRole('link',{name:'Training areas'}).click();
  await expect(page.locator('#geo-title')).toHaveText(exercise);
  await expect(page.getByRole('img',{name:/Interactive local 3D/})).toBeVisible();
  const guide=page.locator('app-geography .scene-guide');
  await expect(guide.locator('summary')).toContainText(exercise+' tour');
  await guide.locator('summary').click();
  await expect(guide.locator('ol')).toContainText(exercise==='Cloud Field'?'PILOT-2':'Locate submarine');
  await captureScreen(page,exercise==='Cloud Field'?'cloud-guide':'quay-guide');
  await guide.locator('summary').click();
  await button(page,exercise+' tour · Scripted').press('Enter');
  await expect(page.getByRole('combobox',{name:'Speed',exact:true})).toHaveValue('1');
  await expect(guide.locator('summary')).toContainText('Paused');
}
async function select(page:Page,key:string){
  await page.locator('.list button').filter({hasText:key}).first().click();
  await expect(panel(page).locator('.eyebrow').first()).toContainText(key);
}
for(const area of ['Cloud Field','Blue Quay'] as const){
  test('Training scene · '+area+' · offline deterministic seeks and independent evidence',async({page})=>{
    test.setTimeout(120000);
    const outside:string[]=[],mutations:string[]=[],errors:string[]=[];
    page.on('request',r=>{
      const url=new URL(r.url());
      if(url.protocol.startsWith('http')&&url.hostname!=='127.0.0.1')outside.push(url.host);
      if(url.pathname.includes('/dt/exercises/')&&r.method()!=='GET')mutations.push(url.pathname);
    });
    page.on('pageerror',err=>errors.push(err.message));
    await enter(page,area);
    const key=area==='Cloud Field'?'PILOT-2':'LOAD';
    await select(page,key);
    await seek(page,52);
    const location=panel(page).getByText(/Scripted pose/);
    await expect(location).toBeVisible();
    const sample=await location.innerText();
    const play=page.locator('app-geography .player button.primary');
    await expect(play).toHaveCSS('background-color','rgb(24, 49, 72)');
    await play.hover();
    await expect(play).toHaveCSS('background-color','rgb(24, 49, 72)');
    await captureScreen(page,area==='Cloud Field'?'cloud-field':'blue-quay');
    for(const light of ['Daylight','Dusk','Night']){
      await page.getByRole('combobox',{name:'Lighting',exact:true}).selectOption(light);
      for(const weather of ['Clear','Overcast','Light rain','Mist']){
        await page.getByRole('combobox',{name:'Weather',exact:true}).selectOption(weather);
        await expect(page.locator('.weather span')).toContainText(light+' · '+weather);
        await expect(location).toHaveText(sample);
      }
    }
    await button(page,'Low').click();
    await seek(page,79);
    await seek(page,52);
    await expect(location).toHaveText(sample);
    if(area==='Cloud Field'){
      await expect(page.locator('.caption')).toContainText('Cockpit occupied');
      await select(page,'LIFT');
      const extension=button(page,'Include transport return');
      const playhead=page.getByRole('slider',{name:'Playback time in seconds'});
      await expect(playhead).toHaveAttribute('max','90');
      await extension.click();
      // Setting a range input before Angular commits the new max silently clamps it to 90.
      await expect(extension).toHaveAttribute('aria-pressed','true');
      await expect(playhead).toHaveAttribute('max','130');
      await seek(page,130);
      await expect(page.locator('.caption')).toContainText('Transport parked');
      await extension.click();
      await expect(extension).toHaveAttribute('aria-pressed','false');
      await expect(playhead).toHaveAttribute('max','90');
      await expect(playhead).toHaveValue('90');
      await button(page,'Live · Recorded').click();
      await button(page,'Reporting post').click();
      await expect(panel(page)).toContainText('Current');
      await button(page,'Open report history').click();
      await expect(page.getByRole('button',{name:/Original POST-01-00/}).first()).toBeVisible();
    }else{
      await button(page,'Locate submarine').click();
      await seek(page,44);
      await expect(panel(page)).toContainText('Depth 9 m · Below water');
      await expect(page.getByRole('img',{name:/Submarine depth/})).toBeVisible();
      await button(page,'Reduced motion').click();
      await seek(page,56);
      await expect(panel(page)).toContainText('At surface');
      await seek(page,44);
      await expect(panel(page)).toContainText('Below water');
      await expect(page.locator('.station')).toContainText('switch to Live for recorded service');
      await button(page,'Live · Recorded').click();
      await expect(page.locator('.station')).toContainText('No confirmed service completion');
    }
    await expect(page.getByRole('img',{name:/Interactive local 3D/})).toBeVisible();
    expect({outside,mutations,errors}).toEqual({outside:[],mutations:[],errors:[]});
  });
}
