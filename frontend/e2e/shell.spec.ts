import { test, expect, type Page } from '@playwright/test';
import {captureScreen} from './screen-capture';
import { AxeBuilder } from '@axe-core/playwright';

async function verify(page: Page) {
  await page.goto('/');
  await expect(page.locator('.mast .sign-in')).toBeVisible();
  await expect(page.locator('.page > header app-synthetic-banner')).toHaveCount(0);
  await expect(page.locator('.page > footer')).toHaveCount(0);
  await expect(page.getByText('Contract example 001', { exact: true })).toBeVisible();
}

test('local health and API examples, keyboard, charts and focus restoration', async ({page, baseURL}) => {
  const external: string[] = [];
  const errors: string[] = [];
  page.on('request', (r) => { if (new URL(r.url()).origin !== baseURL) external.push(r.url()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await verify(page);
  await expect(page.locator('app-service-map')).toContainText('Database');
  await expect(page.locator('.comparison')).toContainText('Unknown');
  for (const [id, amount] of [['001', '1.25'], ['002', '2.00']]) {
    const inspect = page.getByRole('button',{ name: 'Inspect Contract example ' + id });
    await inspect.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toContainText(amount + ' staff-hours');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(inspect).toBeFocused();
  }
  await page.getByRole('button',{name:'Chart'}).click();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByRole('button',{name:/^[23]D$/})).toHaveCount(0);
  const effort=page.locator('app-effort-chart');
  const canvas=effort.locator('canvas');
  await expect(canvas).toHaveCount(1);
  await expect(effort.locator('li').first()).toContainText('75 staff-minutes');
  await expect(effort.locator('li').nth(1)).toContainText('120 staff-minutes');
  // Verify that the projected end face is painted on the actual canvas.
  await expect.poll(()=>canvas.evaluate((c:HTMLCanvasElement)=>{
    const pixels=c.getContext('2d')!.getImageData(0,0,c.width,c.height).data;
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i]===6 && pixels[i+1]===71 && pixels[i+2]===102 && pixels[i+3]===255)return true;
    }
    return false;
  })).toBe(true);
  await captureScreen(page,'staff-effort-3d');
  await expect(effort.locator('img, picture')).toHaveCount(0);
  const selection=effort.getByRole('status');
  const choices=effort.getByRole('radiogroup',{name:'Inspect staff effort'}).getByRole('radio');
  await expect(choices).toHaveCount(5);
  await expect(choices.first()).toBeChecked();
  await expect(selection).toContainText('Contract example 001');
  await expect(selection).toContainText('75 staff-minutes');
  await expect(selection).toContainText('Scripted');
  // Both plotted rows share the same baseline. Check their actual canvas hit targets.
  await canvas.hover({position:{x:80,y:128}});
  await expect(choices.nth(1)).toBeChecked();
  await expect(selection).toContainText('Contract example 002');
  await expect(selection).toContainText('120 staff-minutes');
  await canvas.click({position:{x:80,y:50}});
  await expect(choices.first()).toBeChecked();
  await choices.first().press('ArrowRight');
  await expect(choices.nth(1)).toBeFocused();
  await expect(selection).toContainText('120 staff-minutes');
  await choices.nth(1).press('ArrowRight');
  await expect(choices.nth(2)).toBeChecked();
  await expect(selection).toContainText('Contract example 003');
  await expect(selection).toContainText('Unknown');
  await expect(selection).not.toContainText('0 staff-minutes');
  await choices.nth(2).press('ArrowLeft');
  await expect(selection).toContainText('120 staff-minutes');
  await page.getByRole('button',{name:'Table'}).click();
  await expect(canvas).toHaveCount(0);
  await page.getByRole('button',{name:'Next'}).click();
  await expect(page.getByText('Contract example 006', { exact:true })).toBeVisible();
  await page.getByRole('button',{name:'Previous'}).click();
  await expect(page.getByText('Contract example 001', { exact:true })).toBeVisible();
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test.describe('Staff effort on touchscreens',()=>{
  test.use({hasTouch:true,viewport:{width:360,height:800}});
  test('zero stays selectable and refreshed evidence replaces the current reading',async({page})=>{
    // The normal installation has no zero-valued fixtures. Supply the edge case to this test only.
    const items=[
      {id:'001',label:'First interval',staff_minutes:0,basis:'recorded',version:1},
      {id:'002',label:'Second interval',staff_minutes:null,basis:'assumed',version:1},
      {id:'003',label:'<b>Third interval</b>',staff_minutes:120,basis:'projected',version:1},
    ];
    await page.route('**/api/v1/fixture*',route=>route.fulfill({
      json:{data_origin:'synthetic',items,total:items.length,next_cursor:null},
    }));
    await page.goto('/');
    await expect(page.locator('.comparison')).toContainText('First interval');
    await page.getByRole('button',{name:'Chart',exact:true}).click();
    const effort=page.locator('app-effort-chart');
    const canvas=effort.locator('canvas');
    const selection=effort.getByRole('status');
    await expect(canvas).toBeVisible();
    await expect(selection).toContainText('0 staff-minutes');
    await expect(selection).toContainText('Recorded');
    await canvas.tap({position:{x:80,y:128}});
    await expect(selection).toContainText('<b>Third interval</b>');
    await expect(selection.locator('b')).toHaveCount(0);
    await expect(selection).toContainText('Projected');
    await expect(selection).toContainText('120 staff-minutes');
    await canvas.tap({position:{x:80,y:50}});
    await expect(selection).toContainText('0 staff-minutes');
    await effort.getByRole('radio',{name:/Second interval/}).tap();
    await expect(selection).toContainText('Unknown');
    await expect(selection).toContainText('Working assumption');
    await effort.getByRole('radio',{name:/Third interval/}).tap();
    items[2]!.staff_minutes=30;
    await page.getByRole('button',{name:'Refresh',exact:true}).click();
    await expect(selection).toContainText('30 staff-minutes');
    await expect(canvas).toHaveCount(1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
});

test('360px, 200% equivalent and projector layouts preserve labels without page overflow', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await verify(page);
  for (const width of [1440,1280,1100,1099,760,759,720,640,360]) {
    await page.setViewportSize({width,height: width === 1440 ? 900 : 720});
    const layout = await page.evaluate(() => {
      const runtime = document.querySelector('.details')!.getBoundingClientRect();
      const map = document.querySelector('.topology')!.getBoundingClientRect();
      return {
        stacked: runtime.top >= map.bottom,
        block: getComputedStyle(document.querySelector('tbody tr')!).display === 'block',
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        targets: [...document.querySelectorAll('button, a')].every(el => el.getBoundingClientRect().height >= 40),
      };
    });
    expect(layout, String(width)).toEqual({ stacked: width<1100, block: width<760, overflow: false, targets: true });
  }
  await expect(page.locator('.mast .sign-in')).toBeVisible();
  await expect(page.locator('.page > header app-synthetic-banner')).toHaveCount(0);
});

test('cold failure, recovery, stale refresh, revocation and empty state', async ({page}) => {
  const api = '**/api/v1/**';
  await page.route(api, (route) => route.abort('failed'));
  await page.goto('/');
  await expect(page.getByText(/Cannot reach the local service/).first()).toBeVisible();
  await expect(page.locator('tbody tr, .details dd')).toHaveCount(0);
  await page.unroute(api);
  await page.getByRole('button',{name:'Refresh'}).click();
  await expect(page.getByText('Contract example 001', {exact:true})).toBeVisible();
  const endpoint = '**/api/v1/fixture*';
  const last = await page.locator('.samples .stamp').innerText();
  await page.route(endpoint, (route) => route.abort('failed'), {times:1});
  await page.getByRole('button',{name:'Refresh'}).click();
  await expect(page.getByText(/Last verified snapshot/)).toBeVisible();
  await expect(page.locator('.samples .stamp')).toHaveText(last);
  await expect(page.getByText('Contract example 001', {exact:true})).toBeVisible();
  await page.route(endpoint, (r) => r.fulfill({status:403, json:{code:'PERMISSION_DENIED',data_origin:'synthetic'}}), {times:1});
  await page.getByRole('button',{name:'Refresh'}).click();
  await expect(page.getByRole('alert')).toContainText('unavailable for your account');
  await expect(page.locator('tbody tr')).toHaveCount(0);
  await page.route(endpoint, (r) => r.fulfill({json:{data_origin:'synthetic',items:[],next_cursor:null,total:0}}), {times:1});
  await page.getByRole('button',{name:'Refresh'}).click();
  await expect(page.getByText('No example records are available.')).toBeVisible();
});

test('protected deep links open the login screen and recover to the public shell', async ({page}) => {
  await page.goto('/dt/decisions/private');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('body')).not.toContainText('private');
  await expect(page.getByRole('heading',{name:'Sign in'})).toBeVisible();
  await expect(page.locator('app-synthetic-banner')).toHaveCount(0);
  await expect(page.locator('app-service-map')).toHaveCount(0);
  await expect(page.getByLabel('Username')).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveAttribute('type','password');
  await expect(page.getByRole('button',{name:'Sign in'})).toBeEnabled();
  await expect(page.getByRole('link', {name:'Open system overview'})).toHaveCount(0);
  await page.getByRole('link', {name:'AIMI Labs'}).click();
  await expect(page.locator('app-service-map')).toContainText('Database');
  await expect(page.getByText('Contract example 001',{exact:true})).toBeVisible();
  await expect(page.locator('.page > header app-synthetic-banner')).toHaveCount(0);
  await expect(page.locator('.page > footer')).toHaveCount(0);
});

test('the dashboard requires a session before requesting assignment data', async ({page}) => {
  const exerciseRequests:string[]=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if (path.startsWith('/api/v1/dt/')) exerciseRequests.push(path);
  });
  await page.goto('/dt/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
  await expect(page.locator('app-exercise-dashboard, app-exercises, nav.areas')).toHaveCount(0);
  expect(exerciseRequests).toEqual([]);
});

test('login fits a single viewport and shows scenario coverage without a service popup', async ({page}) => {
  const healthChecks: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/health') healthChecks.push(request.url());
  });
  await page.goto('/login');
  const password = page.getByLabel('Password');
  const submit = page.getByRole('button',{name:'Sign in',exact:true});
  await expect(submit).toBeEnabled();
  await expect(page.getByText('24 scenarios',{exact:true})).toBeVisible();
  await expect(page.locator('.scenario-summary dt')).toHaveText(['Land','Sea','Air']);
  await expect(page.locator('.scenario-summary dd')).toHaveText(['8','8','8']);
  await expect(page.getByText('Sample exercise inventory')).toHaveCount(0);
  await expect(page.getByText(/Local services|Last checked/)).toHaveCount(0);
  await expect(page.locator('dialog, app-service-map')).toHaveCount(0);
  expect(healthChecks).toEqual([]);
  for (const [width,height] of [[1534,678],[1520,690],[1280,600],[820,1180],[390,844],[360,640],[320,731],[320,568],[844,390],[568,320]] as const) {
    await page.setViewportSize({width,height});
    expect(await page.evaluate(() => {
      const root = document.documentElement;
      return [root.scrollWidth - window.innerWidth, root.scrollHeight - window.innerHeight];
    }), width + '×' + height).toEqual([0,0]);
    await expect(submit).toBeInViewport({ratio:1});
    await expect(password).toBeInViewport({ratio:1});
  }
  await page.setViewportSize({width:390,height:844});
  await expect(password).toHaveAttribute('type','password');
  await page.getByRole('button',{name:'Show password'}).click();
  await expect(password).toHaveAttribute('type','text');
  await page.getByRole('button',{name:'Hide password'}).click();
  await expect(password).toHaveAttribute('type','password');
  await page.setViewportSize({width:320,height:568});
  await submit.click();
  await expect(page.getByText('Enter your username.', {exact:true})).toBeVisible();
  await expect(page.getByText('Enter your password.', {exact:true})).toBeVisible();
  await expect(submit).toBeInViewport({ratio:1});
});

test('login recovers when the local service is initially unavailable', async ({page}) => {
  await page.setViewportSize({width:360,height:640});
  await page.route('**/api/v1/auth/bootstrap', r => r.abort('failed'), {times:1});
  await page.goto('/login');
  const retry = page.getByRole('button',{name:'Retry sign-in setup'});
  await expect(retry).toBeInViewport({ratio:1});
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await retry.click();
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('automated WCAG A and AA checks on the loaded overview', async ({page}) => {
  await verify(page);
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n=>n.target) }))).toEqual([]);
});

test('five independent English browser contexts use separate, non-persistent state', async ({browser, baseURL}) => {
  const contexts = await Promise.all(Array.from({length:5}, () => browser.newContext({baseURL,locale:'en-US'})));
  try {
    const pages = await Promise.all(contexts.map((c) => c.newPage()));
    await Promise.all(pages.map(verify));
    for (const c of contexts) expect((await c.storageState()).origins).toEqual([]);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test('skip link keeps the login route and focuses its main content', async ({page}) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name:'Sign in' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name:'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page).toHaveURL(/\/login(?:#workspace)?$/);
  await expect(page.getByRole('heading',{name:'Tactical Digital Twin'})).toBeVisible();
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations.map(v => v.id)).toEqual([]);
});

test('failed page turn retains rows, cursor and checked time until retry succeeds', async ({page}) => {
  await verify(page);
  const priorTime = await page.locator('.samples .stamp').innerText();
  const next = page.getByRole('button', {name:'Next'});
  await page.route('**/api/v1/fixture*', r => r.abort('failed'), {times:1});
  await next.click();
  await expect(page.getByRole('alert')).toContainText('Last verified snapshot');
  await expect(page.locator('.samples .stamp')).toHaveText(priorTime);
  await expect(page.locator('.paging')).toContainText('Page 1');
  await expect(page.locator('tbody')).toContainText('Contract example 001');
  await next.click();
  await expect(page.locator('tbody')).toContainText('Contract example 006');
  await page.getByRole('button', {name:'Chart'}).click();
  await expect(page.getByText(/No recorded staff effort/)).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.getByRole('button',{name:'Previous'}).click();
  await expect(page.locator('canvas')).toBeVisible();
});

test('broken evidence and an unavailable database never manufacture a successful result', async ({page}) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/v1/health', (route) => route.fulfill({json: {
    data_origin:'synthetic', status:'degraded', database:'unavailable', schema:'unknown', sqlite_version:'3.53.1',
    worker:'offline', feed:'offline', failed_jobs:0, oldest_waiting_ms:null, last_feed_contact_at:null,
  }}));
  await page.route('**/api/v1/fixture*', (route) => route.fulfill({json: {
    data_origin:'synthetic', items:null, total:1, next_cursor:null,
  }}));
  await page.goto('/');
  await expect(page.locator('.samples [role=alert]')).toContainText('verify');
  await expect(page.getByText('Failed jobs').locator('..')).toContainText('Unknown');
  await expect(page.getByText('Oldest waiting job').locator('..')).toContainText('Unknown');
  await expect(page.locator('tbody tr')).toHaveCount(0);
  expect(errors).toEqual([]);
});

