import { expect, test, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import {captureScreen} from './screen-capture';
import { expectDashboard, openAssignedExercises, openPlatformRecords } from './landing';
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
  const response = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/dt/exercises' && r.ok());
  await signIn(page,'planner-a');
  await expectDashboard(page);
  const nav = page.locator('nav.areas');
  const dashboard = nav.getByRole('link',{name:'Dashboard',exact:true});
  await expect(nav.getByRole('link').first()).toHaveAccessibleName('Dashboard');
  const directory:ListExercisesResponse = await (await response).json();
  expect(directory.total).toBe(2);
  const root = page.locator('app-exercise-dashboard');
  await expect(dashboard).toHaveAttribute('aria-current','page');
  await expect(root.locator('.metrics .all strong')).toHaveText(String(directory.total));
  const open = directory.items.filter(row=>row.status==='open');
  await expect(root.locator('.metrics .open strong')).toHaveText(String(open.length));
  expect(open.every(row=>row.planning)).toBe(true);
  const activity=root.getByRole('region',{name:'Planning activity'});
  const expected=['plans','completed_runs','studies','recommendations','comparisons','rehearsals'] as const;
  const counts=expected.map(key=>open.reduce((sum,row)=>sum+row.planning![key],0).toLocaleString('en-US'));
  await expect(activity.locator('dd')).toHaveText(counts);
  await expect(activity.locator('button, a, [role=button], [aria-pressed], [tabindex]')).toHaveCount(0);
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
  await expect(root.getByRole('button',{name:/^[23]D$/})).toHaveCount(0);
  await expect(root.locator('.ring .surface')).toHaveCount(2);
  await expect(root.locator('.ring path[fill="url(#domain-side)"]')).toHaveCount(2);
  await expect(root.locator('.ring')).toHaveCSS('background-image','none');
  await expect(status).toHaveValue('all');
  await status.selectOption('open');
  await expect(activity.locator('dd')).toHaveText(counts);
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
  await expect(activity.locator('dd')).toHaveText(counts);
  await expect(page.getByRole('button',{name:'Close navigation'})).toBeHidden();
});

test('Dashboard balances five activity rows and reflows short results without empty space below the list', async ({page}) => {
  await signIn(page,'story-viewer');
  await expectDashboard(page);
  const dashboard=page.locator('app-exercise-dashboard');
  const rows=dashboard.locator('li.activity-row');
  await expect(rows).toHaveCount(5);
  for(const [width,height] of [[1920,870],[1520,700],[1366,768]] as const){
    await page.setViewportSize({width,height});
    const layout=await dashboard.evaluate(async root=>{
      await document.fonts.ready;
      const box=(selector:string)=>root.querySelector(selector)!.getBoundingClientRect();
      const table=box('.activity');
      const report=box('.quality');
      const last=box('li.activity-row:last-child');
      const pager=root.querySelector('.paging')?.getBoundingClientRect();
      return {
        columns:report.left>table.right,
        alignment:Math.abs(table.bottom-report.bottom),
        belowRows:Math.abs((pager?.top ?? table.bottom)-last.bottom),
        belowPager:Math.abs(table.bottom-(pager ?? last).bottom),
      };
    });
    expect(layout.columns).toBe(true);
    expect(layout.alignment).toBeLessThanOrEqual(1);
    expect(layout.belowRows).toBeLessThanOrEqual(2);
    expect(layout.belowPager).toBeLessThanOrEqual(2);
  }
  // Domain filters can leave a partial page with tall, wrapped objectives.
  // The chart must not inherit that entire height on its own.
  for (const choice of await dashboard.locator('button.domain').all()) {
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed','true');
    const selected=await choice.locator('span').first().innerText();
    await dashboard.locator('button.domain').last().hover();
    await expect(dashboard.locator('.readout strong')).toHaveText(selected);
    const gaps=await dashboard.evaluate(root=>{
      const box=(selector:string)=>root.querySelector(selector)!.getBoundingClientRect();
      const chart=box('.ring'),key=box('.legend');
      return [Math.min(chart.top,key.top)-box('#domain-heading+p').bottom,
        box('.chart-controls').top-Math.max(chart.bottom,key.bottom)];
    });
    expect(Math.max(...gaps)).toBeLessThan(56);
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed','false');
  }
  // Search also matches words in the objective. Both the yard and
  // Lantern Basin mention a yard, whereas Lantern has a unique name.
  await dashboard.getByRole('searchbox').fill('Lantern Basin');
  await expect(rows).toHaveCount(1);
  const table=(await dashboard.locator('.activity').boundingBox())!;
  const report=(await dashboard.locator('.quality').boundingBox())!;
  expect(report.y).toBeGreaterThan(table.y+table.height);
  expect(report.width).toBeGreaterThan(table.width);
  await page.setViewportSize({width:390,height:844});
  await expect(dashboard.getByRole('button',{name:'Clear filter'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Exercise library is an explicit choice, with package controls only for the assigned role', async ({page}) => {
  await signIn(page,'planner-a');
  await expectDashboard(page);
  await page.goto('/login');
  await openAssignedExercises(page);
  const north = page.locator('[data-exercise="EX-NORTH-01"]');
  const yard = page.locator('[data-exercise="EX-YARD-01"]');
  await expect(north.getByRole('heading',{name:'North Hall garrison readiness'})).toBeVisible();
  await expect(north.locator('.assignment')).toHaveText('Planner');
  await expect(north.locator('.directory-time time')).toHaveText(/\d\d:\d\d UTC/);
  await expect(yard.locator('.assignment')).toHaveText('Viewer');
  await expect(yard.getByRole('button',{name:/Manage|Close|Replace package/})).toHaveCount(0);
  const manage = north.getByRole('button',{name:'Manage',exact:true});
  const replace = page.getByRole('menuitem',{name:'Replace package'});
  await expect(manage).toHaveAttribute('aria-expanded','false');
  await expect(replace).toHaveCount(0);
  await manage.press('Enter');
  await expect(manage).toHaveAttribute('aria-expanded','true');
  await expect(replace).toBeVisible();
  await expect(page.getByRole('menuitem',{name:'Close',exact:true})).toBeVisible();
  const accessibility=await new AxeBuilder({page}).include('.package-menu')
    .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(accessibility.violations.map(item=>[item.id,item.nodes.map(node=>node.target)])).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(manage).toBeFocused();
  await expect(replace).toHaveCount(0);
  await manage.click();
  await replace.click();
  const upload=page.getByRole('dialog',{name:'Import exercise package'});
  await expect(upload).toContainText('Replace North Hall garrison readiness');
  await expect(upload.getByRole('button',{name:'Verify and import'})).toBeDisabled();
  await upload.getByRole('button',{name:'Cancel'}).click();
  await expect(upload).toHaveCount(0);
  await expect(manage).toBeFocused();
  await manage.click();
  const search = page.getByRole('searchbox');
  await search.click();
  await expect(replace).toHaveCount(0);
  await search.fill('yard');
  await expect(north).toHaveCount(0);
  await search.clear();
  await expect(manage).toHaveAttribute('aria-expanded','false');
  await expect(replace).toHaveCount(0);
  await page.reload();
  await expect(north).toBeVisible();
  await expect(page.locator('nav.areas [aria-current=page]')).toHaveText('Exercises');
  await page.locator('a.brand').click();
  await expectDashboard(page);
  await expect(page.locator('nav.areas [aria-current=page]')).toHaveText('Dashboard');
});

test('Management access opens the admin dashboard and cannot open the exercise dashboard', async ({page}) => {
  await signIn(page,'manager');
  await openPlatformRecords(page,'manager');
  await expect(page.getByRole('link',{name:'Dashboard',exact:true})).toHaveAttribute('href','/admin/dashboard');
  await expect(page.locator('a[href="/dt/dashboard"]')).toHaveCount(0);
  await page.goto('/dt/dashboard');
  await expect(page).toHaveURL(/\/denied$/);
  await expect(page.locator('app-exercise-dashboard')).toHaveCount(0);
});

test('Exercise guide and management overlay leave the grid in place on desktop and mobile', async ({page}) => {
  await signIn(page,'planner-a');
  await openAssignedExercises(page);
  const rows=page.locator('.directory-cards .exercise-row');
  await expect(rows).toHaveCount(2);
  const north=page.locator('[data-exercise="EX-NORTH-01"]');
  const how=north.getByRole('button',{name:'How to run'});
  const manage=north.getByRole('button',{name:'Manage',exact:true});
  const panel=page.getByRole('dialog',{name:/How to run .*North Hall/});
  const geometry=()=>rows.evaluateAll(els=>els.map(node=>{
    const el=node as HTMLElement;
    return [el.offsetLeft,el.offsetTop,el.offsetHeight,el.offsetWidth];
  }));
  for(const [width,height] of [[1440,900],[390,844],[320,720]] as const){
    await page.setViewportSize({width,height});
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
    await how.scrollIntoViewIfNeeded();
    const cards=await geometry();
    await how.click();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button',{name:'Close guide'})).toBeFocused();
    expect(await panel.evaluate(el=>el.matches(':modal') && el.scrollWidth<=el.clientWidth)).toBe(true);
    expect(await geometry()).toEqual(cards);
    await expect(panel.getByRole('link',{name:'Open digital twin'})).toBeInViewport();
    await expect(panel.locator('.instructions')).toContainText('Plan options');
    await captureScreen(page,'assignment-guide');
    const scrollTop=await page.evaluate(()=>window.scrollY);
    await panel.locator('.instructions').press('End');
    await expect(panel.locator('.generation')).toBeInViewport();
    await expect(panel.getByRole('button',{name:'Close guide'})).toBeInViewport();
    await expect(panel.getByRole('link',{name:'Open digital twin'})).toBeInViewport();
    expect(await page.evaluate(()=>window.scrollY)).toBe(scrollTop);
    if(width>600) await page.mouse.click(30,110);
    else if(width===390) await panel.getByRole('button',{name:'Back to exercises'}).click();
    else await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(how).toBeFocused();
    await manage.press('Enter');
    const menu=page.getByRole('menu',{name:/Manage North Hall/});
    await expect(menu).toBeInViewport();
    await expect(menu.getByRole('menuitem')).toHaveCount(2);
    expect(await geometry()).toEqual(cards);
    await page.keyboard.press('Escape');
    await expect(manage).toBeFocused();
    expect(await geometry()).toEqual(cards);
  }
  await how.press('Enter');
  const twin=panel.getByRole('link',{name:'Open digital twin'});
  const url=await twin.getAttribute('href');
  await twin.click();
  await expect(page).toHaveURL(url!);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('app-digital-twin')).toContainText('North Hall garrison readiness');
});

test('Domain chart supports direct slice selection, rotation without filtering and keyboard reset',async ({page})=>{
  await signIn(page,'planner-a');
  await expectDashboard(page);
  const root=page.locator('app-exercise-dashboard');
  const ring=root.locator('.ring');
  const surface=ring.locator('.surface[data-domain=land]');
  await expect(surface).toHaveAttribute('data-count','1');
  await expect(ring.locator('img, image')).toHaveCount(0);
  const face=await surface.getAttribute('d');
  const graph=ring.locator('svg');
  await graph.scrollIntoViewIfNeeded();
  const box=(await graph.boundingBox())!;
  const x=box.x+box.width*.87, y=box.y+box.height*.45;
  await page.mouse.move(x,y);
  await expect(root.locator('.readout')).toContainText('1 of 2 · 50%');
  await page.mouse.click(x,y);
  const domain=root.getByRole('combobox',{name:'Filter by domain'});
  await expect(domain).toHaveValue('land');
  await expect(root.locator('li.activity-row')).toHaveCount(1);
  await expect(ring.locator('strong')).toHaveText('2');
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-44,y+16,{steps:5});
  await page.mouse.up();
  await expect(surface).not.toHaveAttribute('d',face!);
  await expect(domain).toHaveValue('land');
  await root.getByRole('button',{name:'Reset chart view'}).press('Enter');
  await expect(surface).toHaveAttribute('d',face!);
  await root.getByRole('button',{name:'Change chart tilt'}).press('Enter');
  await expect(surface).not.toHaveAttribute('d',face!);
  await root.getByRole('button',{name:'Reset chart view'}).click();
  await root.getByRole('button',{name:'Rotate chart right'}).click();
  await expect(surface).not.toHaveAttribute('d',face!);
  await root.getByRole('button',{name:'Rotate chart left'}).click();
  await expect(surface).toHaveAttribute('d',face!);
  await root.locator('.legend button').filter({hasText:'Land'}).press('Enter');
  await expect(domain).toHaveValue('');
  await expect(root.locator('li.activity-row')).toHaveCount(2);
  const ticks=root.locator('.report-share .scale span');
  await expect(ticks).toHaveCount(5);
  expect(await ticks.evaluateAll(marks=>marks.every(el=>el.clientHeight<=el.parentElement!.clientHeight))).toBe(true);
});

test('Interrupted dashboard refresh keeps the verified selection until a successful retry', async ({page}) => {
  await signIn(page,'planner-a');
  await expectDashboard(page);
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
