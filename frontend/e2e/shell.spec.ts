import { test, expect, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

async function verify(page: Page) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading',{name:'Sign in',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
  await expect(page.locator('app-overview, app-service-map, .mast .sign-in')).toHaveCount(0);
}

test('root, refresh and unknown URLs show sign-in without loading diagnostics',async({page,baseURL})=>{
  const unexpected:string[]=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.origin!==baseURL || /^\/api\/v1\/(fixture|health)/.test(url.pathname))unexpected.push(url.pathname);
  });
  const errors:Error[]=[];
  page.on('pageerror',error=>errors.push(error));
  await verify(page);
  await page.reload();
  await expect(page.getByLabel('Username')).toBeVisible();
  for(const path of ['/overview','/admin/overview','/old-bookmark']){
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.locator('app-overview')).toHaveCount(0);
  }
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});

for(const [user,path] of [
  ['planner-a','/dt/dashboard'],['manager','/admin/dashboard'],
  ['auditor','/admin/audit/dashboard'],['first-use','/account/password'],
] as const){
  test('root respects the active session for '+user,async({page})=>{
    test.skip(!!process.env['AIMI_BASE_URL']||!process.env['AIMI_E2E_SECRET'],'Requires disposable accounts.');
    await verify(page);
    await page.getByLabel('Username').fill(user);
    await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page).toHaveURL(path);
    await page.goto('/');
    await expect(page).toHaveURL(path);
    await expect(page.locator('main h1')).toHaveText(user==='first-use'?'Change password':'Dashboard');
    await expect(page.getByText('System overview',{exact:true})).toHaveCount(0);
    await expect(page.locator('app-overview')).toHaveCount(0);
  });
}

test('protected deep links open the login screen and stay there on a logo click', async ({page}) => {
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
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('app-overview, app-service-map')).toHaveCount(0);
  await expect(page.getByLabel('Username')).toBeVisible();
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

