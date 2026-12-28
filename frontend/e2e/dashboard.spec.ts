import { expect, test, type Page } from '@playwright/test';
import {captureScreen} from './screen-capture';
import type { ListExercisesResponse } from '../src/app/core/openapi';

test.skip(!!process.env['AIMI_BASE_URL'], 'Only use the disposable Playwright accounts.');
test.use({trace:'off', screenshot:'off', video:'off', reducedMotion:'reduce'});

async function signIn(page:Page, user:string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByLabel('Password').press('Enter');
  await expect(page).not.toHaveURL(/\/login/);
}

test('Dashboard shows the assigned directory and keeps links within the current generation', async ({page}) => {
  await signIn(page,'planner-a');
  await expect(page.locator('.exercise-row')).toHaveCount(2);
  const nav = page.locator('nav.areas');
  const dashboard = nav.getByRole('link',{name:'Dashboard',exact:true});
  await expect(nav.getByRole('link').first()).toHaveAccessibleName('Dashboard');
  const response = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/dt/exercises' && r.ok());
  await dashboard.click();
  const directory:ListExercisesResponse = await (await response).json();
  const root = page.locator('app-exercise-dashboard');
  await expect(dashboard).toHaveAttribute('aria-current','page');
  await expect(root.locator('.metrics .all strong')).toHaveText(String(directory.total));
  const open = directory.items.filter(row=>row.status==='open');
  await expect(root.locator('.metrics .open strong')).toHaveText(String(open.length));
  const totals=root.getByRole('list',{name:'Exercise totals'});
  await expect(totals.getByRole('listitem')).toHaveCount(4);
  await expect(totals.locator('button, a, [role=button], [aria-pressed], [tabindex]')).toHaveCount(0);
  const status=root.getByRole('combobox',{name:'Filter by status'});
  for(const field of [root.getByRole('searchbox'),status]){
    await expect(field).toHaveCSS('border-radius','11px');
    const before=await field.boundingBox();
    await field.focus();
    expect(await field.boundingBox()).toEqual(before);
    await expect(field).toBeFocused();
    await expect(field).toHaveCSS('outline-offset','-2px');
    await expect(field).toHaveCSS('outline-width','2px');
    await expect(field).toHaveCSS('outline-style','solid');
    await expect(field).toHaveCSS('outline-color',await field.evaluate(el=>getComputedStyle(el).borderColor));
  }
  await captureScreen(page,'status-focus');
  const mode=root.getByRole('group',{name:'Dashboard charts view'});
  await expect(root.locator('.ring .surface')).toHaveCount(2);
  await mode.getByRole('button',{name:'2D',exact:true}).click();
  await expect(root.locator('.ring')).toHaveCSS('background-image',/conic-gradient/);
  await mode.getByRole('button',{name:'3D',exact:true}).click();
  await expect(root.locator('.ring .surface')).toHaveCount(2);
  await expect(status).toHaveValue('all');
  await status.selectOption('open');
  await expect(root.getByRole('button',{name:'Clear filter'})).toBeVisible();
  for(const card of await totals.getByRole('listitem').all()){
    await card.click();
    await expect(status).toHaveValue('open');
  }
  const rows = root.locator('li.activity-row');
  await expect(rows).toHaveCount(open.length);
  for (const item of open) {
    const row = rows.filter({hasText:item.code});
    for (const [selector,path] of [['.identity','twin'],['.reports','picture']]) {
      await expect(row.locator(selector+' a')).toHaveAttribute('href',
        '/dt/exercises/'+item.id+'/'+path+'?generation='+item.generation);
    }
  }
  await root.getByRole('button',{name:'Clear filter'}).click();
  await root.getByRole('link',{name:'View exercises'}).click();
  await expect(page.locator('.exercise-row')).toHaveCount(directory.total);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Open navigation'}).click();
  await dashboard.click();
  await expect(root.locator('.metrics .all strong')).toHaveText(String(directory.total));
  await expect(page.getByRole('button',{name:'Close navigation'})).toBeHidden();
});

test('Management access alone does not grant permission to open the Dashboard', async ({page}) => {
  await signIn(page,'manager');
  await expect(page.getByRole('heading',{name:'Users',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Dashboard',exact:true})).toHaveCount(0);
  await page.goto('/dt/dashboard');
  await expect(page).toHaveURL(/\/denied$/);
  await expect(page.locator('app-exercise-dashboard')).toHaveCount(0);
});

test('Interrupted dashboard refresh keeps the verified selection until a successful retry', async ({page}) => {
  await signIn(page,'planner-a');
  await page.getByRole('link',{name:'Dashboard',exact:true}).click();
  const root=page.locator('app-exercise-dashboard');
  const rows=root.locator('li.activity-row');
  await expect(rows).toHaveCount(2);
  const search=root.getByRole('searchbox',{name:'Search exercises'});
  await search.fill('EX-YARD');
  await expect(rows).toHaveCount(1);
  const destination=await rows.locator('.identity a').getAttribute('href');
  expect(destination).toContain('generation=');
  await page.context().setOffline(true);
  try {
    await root.getByRole('button',{name:'Refresh',exact:true}).click();
    await expect(root.getByRole('alert')).toContainText('Last verified snapshot');
    await expect(rows.locator('.identity a')).toHaveAttribute('href',destination!);
    await expect(root.locator('.metrics .all strong')).toHaveText('2');
  } finally {
    await page.context().setOffline(false);
  }
  await root.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(root.getByRole('button',{name:'Refresh',exact:true})).toBeEnabled();
  await expect(root.getByRole('alert')).toHaveCount(0);
  await expect(search).toHaveValue('EX-YARD');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('.identity a')).toHaveAttribute('href',destination!);
});
