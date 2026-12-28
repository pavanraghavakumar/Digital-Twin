import { expect, test, type Page } from '@playwright/test';
import { expectDashboard } from './landing';
import { captureScreen } from './screen-capture';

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
  for(const [d,b] of [['Land','Dust ridge'],['Sea','Carrier strait'],['Air','Canyon pursuit']]){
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
    await expect(player.locator('.symbol').first()).toBeVisible();
    expect(await player.locator('.chart svg').evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThan(130);
    await expect(player.getByLabel('Playback speed')).toHaveValue('1');
    await expect(player.locator('.actions button')).toHaveCount(3);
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
  const labels=player.getByRole('button',{name:'Labels',exact:true});
  const tag=player.locator('.view .tag').first();
  await player.getByRole('button',{name:'Overhead'}).click();
  await labels.click();
  await expect(tag).toBeVisible();
  const before=await tag.getAttribute('style');
  await player.locator('canvas').press('ArrowRight');
  await expect.poll(()=>tag.getAttribute('style')).not.toBe(before);
  await labels.click();
  await expect(tag).toHaveCount(0);
  await expect(player.locator('.chart time')).toHaveText('00:00');
  await page.keyboard.press('Escape');
  await expect(player).toHaveCount(0);
  await expect(card).toBeFocused();
  await card.click();
  await player.getByRole('button',{name:'Close battle'}).click();
  await expect(card).toBeFocused();
  await expect(player).toHaveCount(0);
});
