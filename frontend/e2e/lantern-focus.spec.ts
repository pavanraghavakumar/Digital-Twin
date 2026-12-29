import { expect, test } from '@playwright/test';
import { btn, dialog, exit, start, trigger } from './lantern/actions';

test.skip(!!process.env['AIMI_BASE_URL'], 'Use only a disposable exercise and synthetic accounts.');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('Review keeps the first keyboard selection through the Lantern opening animation', async ({ page }) => {
  await page.clock.install();
  const verify = await start(page, 'Review');
  await expect(trigger(page)).toBeEnabled();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 750));
  await trigger(page).press('Enter');
  const player = dialog(page);
  const choice = btn(player, 'Story B');

  // Let Angular render the real catalogue and both boards while keeping
  // animation time short, even on a slow network or a cold browser.
  await expect.poll(async () => {
    await page.clock.runFor(16);
    return choice.isVisible();
  }).toBe(true);
  await expect(player.getByRole('heading', { name: 'Lantern Basin', exact: true })).toBeFocused();
  await expect(choice).toBeEnabled();
  await choice.focus();
  await page.clock.runFor(400);
  await expect(choice).toBeFocused();
  await page.clock.resume();
  // Do not refocus the button with locator.press. Send Enter to the actual
  // active element, just as a keyboard user would.
  await page.keyboard.press('Enter');
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await expect(player.getByRole('slider', { name: 'Story time in seconds' })).toHaveValue('0');
  await exit(page, 'Back');
  verify();
});
