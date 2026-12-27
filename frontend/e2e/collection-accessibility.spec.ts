import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { button, link } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_E2E_COLLECTION']!=='1',
  'Use the isolated collection and its read-only account.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce'});

const viewports=[
  [1920,1080],[1536,864],[1366,768],[1280,720],[1024,768],[768,1024],
  [1024,576],[853,480],[640,360],[360,800],[320,684]
] as const;

test('A numbered scene pin can be found by its visible name and operated by keyboard',async({page})=>{
  test.setTimeout(100_000);
  await page.goto('/login');
  await page.getByLabel('Username').fill('story-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await expect(page.locator('.exercise-row')).toHaveCount(15);
  const exercise=page.locator('[data-exercise="EX-TRAIL-01"]');
  await exercise.locator('summary').filter({hasText:'How to run'}).click();
  await expect(exercise.locator('.instructions')).toContainText('Inspect completed projections');
  await expect(exercise.locator('.instructions')).not.toContainText('After approval, choose Start');
  await link(exercise,'Explore in 3D').click();
  const scene=page.locator('app-exercise-scene[data-area="TRAIL"]');
  await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
  await expect(scene.locator('.pin')).toHaveCount(6);
  for(const pin of await scene.locator('.pin').all()){
    const number=(await pin.innerText()).trim();
    expect(number).toMatch(/^[1-6]$/);
    await expect(pin).toHaveAccessibleName(new RegExp('^'+number+' .*TRAIL-0'+number+' '));
  }
  const truck=scene.getByRole('button',{name:/^5 .*TRAIL-05 /});
  await truck.press('Enter');
  await expect(truck).toHaveAttribute('aria-pressed','true');
  await truck.hover();
  await expect(scene.locator('.caption')).toContainText('Hill supply truck');
  const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
});

test('Directory, open instructions and all ten areas reflow and support keyboard inspection',async({page})=>{
  test.setTimeout(300_000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/login');
  await page.getByLabel('Username').fill('collection-planner');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  const rows=page.locator('.exercise-row');
  await expect(rows).toHaveCount(10);
  const directory=page.url();

  async function inspect(name:string){
    for(const [width,height] of viewports){
      await page.setViewportSize({width,height});
      const layout=await page.evaluate(async()=>{
        await new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
        const controls=document.querySelectorAll<HTMLElement>(
          'main button, main a, main input:not([type=hidden]), main select, main textarea, main summary');
        return {
          overflow:document.documentElement.scrollWidth-innerWidth,
          duplicates:Array.from(document.querySelectorAll('[id]'),el=>el.id)
            .filter((id,index,all)=>id && all.indexOf(id)!==index),
          collapsed:Array.from(controls).filter(el=>{
            if(el.closest('[hidden], [inert]') || el.matches('input[type=checkbox],input[type=radio],input[type=range]'))return false;
            const rect=el.getBoundingClientRect();
            return rect.width>0 && rect.height>0 && (rect.width<4 || rect.height<4);
          }).map(el=>el.tagName+'.'+el.className)
        };
      });
      expect.soft(layout,name+' at '+width+' by '+height).toEqual({overflow:0,duplicates:[],collapsed:[]});
    }
    await page.setViewportSize({width:1366,height:768});
    const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect.soft(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]),name).toEqual([]);
  }

  await inspect('Directory');
  for(const code of ['TRAIL','BRIDGE','LIFT','RUNWAY','REEF','DOCK','DEPOT','FLOOD','FIRE','ISLAND']){
    if(page.url()!==directory)await page.goto(directory);
    await expect(rows).toHaveCount(10);
    const row=page.locator('[data-exercise="EX-'+code+'-01"]');
    await row.locator('summary').filter({hasText:'How to run'}).press('Enter');
    await expect(row.locator('.instructions')).toContainText('Monte Carlo');
    const links=await row.locator('.instructions a').evaluateAll(nodes=>nodes.map(el=>(el as HTMLAnchorElement).href));
    expect(links.length).toBeGreaterThanOrEqual(8);
    const target=new URL(await link(row,'Explore in 3D').evaluate(el=>(el as HTMLAnchorElement).href));
    expect(target.searchParams.get('generation')).toBeTruthy();
    for(const url of links){
      const step=new URL(url);
      expect(step.origin).toBe(new URL(directory).origin);
      expect(step.pathname.split('/').slice(0,4)).toEqual(target.pathname.split('/').slice(0,4));
      expect(step.searchParams.get('generation')).toBe(target.searchParams.get('generation'));
    }
    if(code==='TRAIL')await inspect('Instructions');
    await link(row,'Explore in 3D').click();
    const scene=page.locator('app-exercise-scene[data-area="'+code+'"]');
    await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
    const canvas=scene.locator('canvas');
    await canvas.press('ArrowRight');
    await canvas.press('Home');
    await expect(scene.locator('.pin')).toHaveCount(6);
    await scene.locator('.pin').first().press('Enter');
    await expect(scene.locator('.position')).toBeVisible();
    await inspect(code);
  }
  expect(errors).toEqual([]);
});
