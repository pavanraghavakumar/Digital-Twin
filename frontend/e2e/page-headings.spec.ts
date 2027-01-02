import { expect, test, type Page } from '@playwright/test';
import { expectDashboard, openAssignedExercises } from './landing';

test.skip(!!process.env['AIMI_BASE_URL'], 'Use only the disposable workspace.');
test.use({trace:'off', screenshot:'off', video:'off', reducedMotion:'reduce'});

async function checkHeading(page: Page, selector: string) {
  const heading=page.locator('main '+selector).filter({has:page.locator('h1')});
  await expect(heading).toHaveCount(1);
  for(const width of [390,1366]) {
    await page.setViewportSize({width,height:800});
    await expect(heading.locator('h1')).toBeVisible();
    await expect(heading).toHaveCSS('background-image','none');
    await expect(heading).toHaveCSS('background-color','rgb(6, 40, 71)');
    await expect(heading.locator('img, picture')).toHaveCount(0);
    for(const pseudo of ['before','after'] as const) {
      await expect(heading).toHaveCSS('background-image','none',{pseudo});
    }
  }
}

test('Page headers stay image-free while scenario previews and the login backdrop remain',async({page})=>{
  test.setTimeout(120_000);
  await page.goto('/login');
  await expect(page.locator('.login-page .landscape')).toHaveAttribute('src','/coastal-twin.png');
  await page.getByLabel('Username').fill('north-planner');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expectDashboard(page);
  await checkHeading(page,'.banner');
  await openAssignedExercises(page);
  await checkHeading(page,'.directory-heading');
  await page.getByRole('link',{name:'Open digital twin',exact:true}).click();
  await checkHeading(page,'.twin-heading');
  for(const [route,selector] of [
    ['picture','.picture-heading'],['information','app-information .intro'],
    ['geography','app-geography .heading'],['combat','.library header'],
  ] as const) {
    await page.locator('nav.areas a[href*="/'+route+'?"]').click();
    await checkHeading(page,selector);
  }
  await expect(page.locator('.library .scene img')).toHaveCount(8);
  await page.goto('/');
  await expectDashboard(page);
  await expect(page.locator('app-overview')).toHaveCount(0);
  await page.goto('/denied');
  await checkHeading(page,'.account-banner');
});
