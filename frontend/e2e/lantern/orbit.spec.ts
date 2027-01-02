import { expect, test } from '@playwright/test';
import { captureScreen } from '../screen-capture';
import { btn, exit, launch, seek, start } from './actions';

test.skip(!!process.env['AIMI_BASE_URL'],'Use the disposable local Lantern package.');
test.use({trace:'off',screenshot:'off',video:'off'});

test('Lantern Basin opening is interactive without starting a story or earning credit',async({page})=>{
  const verify=await start(page,'Geography');
  const player=await launch(page);
  const preview=player.getByRole('region',{name:'Opening preview'});
  await expect(preview.locator('canvas')).toHaveAttribute('data-ready','true');
  await expect(preview).toContainText('Minute 0 · Scripted opening');
  await expect(player.getByRole('slider')).toHaveCount(0);
  await expect(btn(player,'Play')).toHaveCount(0);
  await captureScreen(page,'lantern-opening');
  await btn(preview,'Zoom into yard').press('Enter');
  await expect(preview.locator('.orbit b')).toHaveText('1.5×');
  for(const key of ['A','B']){
    const choice=btn(player,'Story '+key);
    await expect(choice).toHaveAttribute('aria-pressed','false');
    await expect(choice).toContainText('0 / 45 s viewed');
  }
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await page.setViewportSize({width:360,height:760});
  await expect.poll(()=>player.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(preview.locator('canvas')).toBeVisible();
  await btn(player,'Story B').press('Enter');
  await expect(preview).toHaveCount(0);
  await expect(player.locator('app-story-stage .orbit b')).toHaveText('1.5×');
  await expect(player.getByRole('slider')).toHaveValue('0');
  await expect(btn(player,'Play')).toBeEnabled();
  await expect(btn(player,'Story B')).toContainText('0 / 45 s viewed');
  await exit(page,'Back');verify();
});

test('Lantern Basin 3D controls preserve the paused shot and clock',async({page})=>{
  const verify=await start(page,'Geography');
  const player=await launch(page);
  await btn(player,'Story A').click();
  const slider=player.getByRole('slider'),stage=player.locator('app-story-stage');
  await expect(stage.locator('canvas')).toHaveAttribute('data-ready','true');
  await seek(player,7.9);
  const canvas=stage.locator('canvas');
  await captureScreen(page,'yard-perspective',stage);
  const positions=()=>stage.locator('.name').evaluateAll(tags=>tags.map(el=>el.getAttribute('style')));
  const original=await positions();
  expect(original.length).toBeGreaterThan(2);
  await btn(stage,'Rotate yard right').click();
  await expect.poll(positions).not.toEqual(original);
  await canvas.press('Equal');
  await expect(stage.locator('.orbit b')).toHaveText('1.5×');
  await btn(stage,'Labels').click();
  await expect(stage.locator('.name')).toHaveCount(0);
  await captureScreen(page,'yard-orbit',stage);
  await btn(stage,'Labels').click();
  await canvas.press('Home');
  await expect.poll(positions).toEqual(original);
  await expect(slider).toHaveValue('7.9');
  await exit(page,'Back');verify();
});

test('Lantern Basin keeps the playback bar below the yard and the map clear on desktop',async({page})=>{
  const verify=await start(page,'Geography');
  const player=await launch(page);
  await btn(player,'Story A').click();
  const stage=player.locator('app-story-stage');
  await expect(stage.locator('canvas')).toHaveAttribute('data-ready','true');
  await expect(stage.getByLabel('Camera')).toHaveValue('director');
  await expect(player.getByRole('group',{name:'Story playback'}).getByLabel('Speed')).toHaveValue('1');
  for(const width of [1280,1536]){
    await page.setViewportSize({width,height:765});
    const geometry=await player.evaluate(el=>{
      const rect=(selector:string)=>el.querySelector(selector)!.getBoundingClientRect();
      const scene=rect('.scene'),controls=rect('.controls'),map=rect('aside svg');
      const arch=rect('aside svg text');
      return {
        height:scene.height,controls:controls.top>=scene.bottom-1,
        alongside:map.left>scene.right&&map.top<scene.bottom,
        clear:[...el.querySelectorAll('aside svg g[transform]')].every(g=>{
          const r=g.getBoundingClientRect();
          return r.left>arch.right||r.right<arch.left||r.top>arch.bottom||r.bottom<arch.top;
        }),
        overflow:el.scrollWidth-el.clientWidth,
      };
    });
    expect(geometry.height).toBeGreaterThan(360);
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(geometry).toMatchObject({controls:true,alongside:true,clear:true});
  }
  await btn(player,'Next event').click();
  await expect(player.getByRole('slider')).toHaveValue('8');
  await exit(page,'Back');verify();
});
