import { expect, test } from '@playwright/test';
import { captureScreen } from '../screen-capture';
import { btn, exit, launch, seek, start } from './actions';

test.skip(!!process.env['AIMI_BASE_URL'],'Use the disposable local Lantern package.');
test.use({trace:'off',screenshot:'off',video:'off'});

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
