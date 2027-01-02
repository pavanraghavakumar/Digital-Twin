import { test, expect, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { randomBytes } from 'node:crypto';
import { captureScreen } from './screen-capture';
import { expectPlatformDashboard, openAssignedExercises, openPlatformRecords } from './landing';

// Only the bundled, isolated webServer receives these temporary accounts.
// Traces and screenshots must never capture authentication request bodies.
test.skip(!!process.env['AIMI_BASE_URL'], 'Access tests require the disposable Playwright database.');
test.use({trace:'off', screenshot:'off', video:'off', actionTimeout:10_000});
const secret = process.env['AIMI_E2E_SECRET'] ?? '';
const button = (page:Page, name:string) => page.getByRole('button',{name,exact:true});
const link = (page:Page, name:string) => page.getByRole('link',{name,exact:true});
const heading = (page:Page, name:string) => page.getByRole('heading',{name,exact:true});

async function enter(page: Page, name: string, password = secret) {
  await page.getByLabel('Username').fill(name);
  await page.getByLabel('Password').fill(password);
  await expect(button(page,'Sign in')).toBeEnabled();
  await page.getByLabel('Password').press('Enter');
}

async function login(page:Page, name:string, title:string) {
  await page.goto('/login');
  await enter(page,name);
  if (title==='Users') await openPlatformRecords(page,'manager');
  await expect(heading(page,title)).toBeVisible();
  await expect(page.locator('.topbar .crumbs, nav.areas select')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Profile menu for/})).toBeVisible();
  await expect(page.locator('.topbar app-synthetic-banner')).toHaveCount(0);
  await expect(page.locator('.page > footer')).toHaveCount(0);
}

async function loginToExercises(page:Page, name:string) {
  await login(page,name,'Dashboard');
  await expect(link(page,'Dashboard')).toHaveAttribute('aria-current','page');
  await expect(link(page,'Dashboard')).toHaveClass(/\bselected\b/);
  await expect(page.locator('nav.areas a[aria-current]')).toHaveCount(1);
  await openAssignedExercises(page);
  await expect(heading(page,'Exercises')).toBeVisible();
  await expect(link(page,'Exercises')).toHaveAttribute('aria-current','page');
  await expect(link(page,'Exercises')).toHaveClass(/\bselected\b/);
  await expect(link(page,'Dashboard')).not.toHaveClass(/\bselected\b/);
  await expect(link(page,'Dashboard')).not.toHaveAttribute('aria-current','page');
}

async function narrow(page:Page) {
  for (const width of [720,360]) {
    await page.setViewportSize({width,height:800});
    // Wait for the responsive drawer's media query and the subsequent
    // Angular render before measuring the newly selected viewport.
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    });
    const violations = await page.evaluate(() => ({
      overflows:document.documentElement.scrollWidth > window.innerWidth,
      small: [...document.querySelectorAll('button,a,input,select,textarea')]
        .filter(el => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 40)
        .map(el => el.tagName),
    }));
    expect(violations).toEqual({overflows:false, small:[]});
  }
  const audit = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations.map(v => [v.id,v.nodes.map(n=>n.target)])).toEqual([]);
}

test('sidebar, mobile drawer and local directory filters keep account actions accessible', async ({page}) => {
  await login(page,'manager','Users');
  await expect(link(page,'Change password')).toHaveCount(0);
  await page.goto('/account/password');
  await openPlatformRecords(page,'manager');
  await expect(heading(page,'Change password')).toHaveCount(0);
  const rows = page.locator('.directory tbody tr');
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();
  const due = rows.filter({hasText:'Password change due'});
  const dueCount = await due.count();
  expect(dueCount).toBeGreaterThan(0);
  expect(dueCount).toBeLessThan(total);
  await button(page,'Collapse sidebar').click();
  await expect(link(page,'Users')).toHaveAttribute('aria-current','page');
  const compact=page.locator('aside .navigation-list a');
  await expect.poll(()=>compact.evaluateAll(links=>links.every(link=>link.clientWidth>=40 && link.clientHeight>=36))).toBe(true);
  await captureScreen(page,'sidebar-compact');
  await link(page,'Settings').click();
  await expect(heading(page,'Settings')).toBeVisible();
  await button(page,'Expand sidebar').click();
  await link(page,'Users').click();
  const totals=page.locator('.summaries');
  await expect(totals.locator('button, a, [role=button], [tabindex]')).toHaveCount(0);
  const accountFilter=page.getByRole('combobox',{name:'Filter users on this page'});
  await totals.locator('[data-status=due]').click();
  await expect(accountFilter).toHaveValue('all');
  await expect(rows).toHaveCount(total);
  await accountFilter.selectOption('due');
  await expect(rows).toHaveCount(dueCount);
  await expect(due).toHaveCount(dueCount);
  await due.first().locator('summary').click();
  await expect(due.first().getByText(/Version \d+/)).toBeVisible();
  await button(page,'Clear').click();
  await expect(rows).toHaveCount(total);
  await page.setViewportSize({width:390,height:844});
  const menu = button(page,'Open navigation');
  await menu.click();
  await expect(page.getByRole('dialog',{name:'Navigation'})).toBeVisible();
  await expect(link(page,'Change password')).toHaveCount(0);
  await expect(page.getByRole('dialog',{name:'Navigation'}).getByRole('button',{name:'Sign out'})).toBeVisible();
  await expect(link(page,'Audit history')).toHaveCount(0);
  await captureScreen(page,'admin-drawer');
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await menu.click();
  await link(page,'Settings').click();
  await expect(heading(page,'Settings')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(menu).toBeFocused();
});

test('profile menu supports keyboard, outside dismissal and mobile sign out', async ({page}) => {
  await loginToExercises(page,'planner-a');
  const trigger=page.getByRole('button',{name:/Profile menu for Test planner-a/});
  const panel=page.locator('.account-panel');
  const signOut=page.getByRole('menuitem',{name:'Sign out'});
  await trigger.press('ArrowDown');
  await expect(trigger).toHaveAttribute('aria-expanded','true');
  await expect(signOut).toBeFocused();
  await expect(panel).toContainText('@planner-a');
  await expect(panel).toContainText(/Assigned exercises\s*2/);
  await expect(panel).toContainText(/Session expires\s*\d+:\d{2}/);
  await expect(panel).not.toContainText('Change password');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded','false');
  await trigger.click();
  await expect(panel).toBeVisible();
  await captureScreen(page,'profile-menu');
  const audit=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(audit.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  await heading(page,'Exercises').click();
  await expect(panel).toHaveCount(0);
  await trigger.click();
  await page.setViewportSize({width:360,height:800});
  await expect(panel).toHaveCount(0);
  await trigger.click();
  await expect(signOut).toBeVisible();
  const rect=await panel.boundingBox();
  expect(rect && rect.x>=0 && rect.x+rect.width<=360 && rect.y+rect.height<=800).toBe(true);
  await captureScreen(page,'profile-menu');
  await signOut.click();
  await expect(heading(page,'Sign in')).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(trigger).toHaveCount(0);
});

test('exercise selection stays on Exercises and each sidebar page opens its own content', async ({page}) => {
  test.setTimeout(150_000);
  await loginToExercises(page,'planner-a');
  const nav=page.locator('nav.areas');
  const title=page.locator('.workspace-title');
  const scoped=nav.locator('a[href^="/dt/exercises/"]');
  const rows=page.locator('.exercise-row');
  await expect(rows).toHaveCount(2);
  // The directory starts on the newest assignment. Select the planner exercise
  // explicitly before checking its header and sidebar on every destination.
  await expect(rows.first()).toHaveClass(/\bcurrent-exercise\b/);
  await rows.filter({hasText:'EX-NORTH-01'}).getByRole('link',{name:'Open picture'}).click();
  await expect(title).toHaveText('North Hall garrison readiness');
  await nav.getByRole('link',{name:'Exercises',exact:true}).click();
  await expect(page.locator('.current-exercise')).toContainText('North Hall garrison readiness');
  await expect(title).toHaveText('Exercise library');
  await expect(page.locator('.workspace-context')).toHaveText('Digital Twin');
  await expect(page.locator('.workspace-code')).toHaveCount(0);
  await expect(nav.locator('select')).toHaveCount(0);
  await expect(nav.getByText('3D scene')).toHaveCount(0);
  const paths=await scoped.evaluateAll(links=>links.map(a=>new URL((a as HTMLAnchorElement).href).pathname));
  expect(paths.length).toBe(14);
  expect(new Set(paths).size).toBe(paths.length);
  const initialLinks=await nav.locator('a').evaluateAll(links=>links.map(a=>a.getAttribute('href')));
  const views=[
    ['Digital twin','twin','app-digital-twin .steps'],
    ['Report conflicts','unresolved','app-unresolved table'],
    ['Site picture','picture','.picture-table'],
    ['Live records','information','[data-information-seq]'],
    ['Area map','geography','app-geography .stage'],
    ['Baselines','baselines','app-baselines .plan-grid'],
    ['Plan options','options','app-option-list .plan-stack'],
    ['Simulation runs','runs','app-runs .panel'],
    ['Compare results','comparisons','app-comparison-list .plan-grid'],
    ['Scenario analysis','analysis','app-analysis .plan-stack'],
    ['Adversary model','adversary','main .provenance'],
    ['Decisions','decisions','app-decision-list .plan-stack'],
    ['Decision review','review','app-review-page app-query-status'],
  ] as const;
  for (const [name,path,content] of views) {
    const link=nav.getByText(name,{exact:true});
    await link.click();
    await expect(page).toHaveURL(new RegExp('/'+path+'[?]generation='));
    await expect(page.locator('main h1')).toHaveText(name);
    await expect(page).toHaveTitle(name+' · Digital Twin · AIMI Labs');
    expect(await nav.locator('a').evaluateAll(links=>links.map(a=>a.getAttribute('href')))).toEqual(initialLinks);
    await expect(page.locator(content).first()).toBeVisible();
    await expect(page.locator('.status-strip')).toHaveCount(path==='picture' ? 1 : 0);
    await expect(page.locator('#exercise-controls')).toHaveCount(path==='picture' ? 1 : 0);
    await expect(page.locator('app-update-queue')).toHaveCount(path==='picture' ? 1 : 0);
    await expect(rows).toHaveCount(0);
    await expect(nav.locator('[aria-current=page]')).toHaveCount(1);
    await expect(title).toHaveText('North Hall garrison readiness');
    await expect(page.locator('.topbar #exercise-workflow,.topbar .step-toggle')).toHaveCount(0);
    await expect.poll(()=>page.locator('main h1').evaluate(el=>el.getBoundingClientRect().top)).toBeLessThan(450);
    if(path==='twin'||path==='options'||path==='comparisons'){
      await expect(page.locator('main app-exercise-arena,main app-battle-preview')).toHaveCount(0);
    }
    if(path==='unresolved'){
      const tools=page.locator('app-unresolved .toolbar');
      const field=tools.getByRole('searchbox',{name:'Filter this page'});
      const clear=tools.getByRole('button',{name:'Clear',exact:true});
      const refresh=tools.getByRole('button',{name:'Refresh',exact:true});
      await field.fill('no-such-report-98765');
      await expect(page.locator('app-unresolved table')).toContainText('No matches on this page.');
      await expect(refresh).toBeEnabled();
      const response=page.waitForResponse(r=>r.url().includes('/reports?')&&r.url().includes('association=unresolved')&&r.ok());
      await refresh.click();
      await response;
      await expect(field).toHaveValue('no-such-report-98765');
      await clear.click();
      await expect(field).toHaveValue('');
      await expect(field).toBeFocused();
      await expect(page.locator('app-unresolved table')).not.toContainText('No matches on this page.');
      await captureScreen(page,'report-conflicts');
    }
    if(path==='review') {
      await page.setViewportSize({width:390,height:640});
      await button(page,'Open navigation').click();
      const drawer=page.getByRole('dialog',{name:'Navigation'});
      const current=drawer.locator('[aria-current="page"]');
      await expect(current).toHaveText('Decision review');
      await expect(current).toBeInViewport({ratio:0.99});
      const signOut=drawer.getByRole('button',{name:'Sign out'});
      await expect(signOut).toBeInViewport({ratio:0.99});
      await expect.poll(async()=> (await current.boundingBox())!.y+(await current.boundingBox())!.height)
        .toBeLessThanOrEqual((await signOut.boundingBox())!.y);
      await captureScreen(page,'planner-drawer');
      await page.keyboard.press('Escape');
      await page.setViewportSize({width:1440,height:900});
    }
  }
  await nav.getByRole('link',{name:'Exercises',exact:true}).click();
  await rows.filter({hasText:'EX-YARD-01'}).getByRole('link',{name:'Training areas'}).click();
  await expect(title).toHaveText('Glass Yard depot inspection');
  await expect(page.locator('main h1')).toHaveText('3D scene');
  await expect(page.locator('app-exercise-status-bar')).toHaveCount(0);
  await expect(nav.getByRole('link',{name:'3D scene · Glass Yard'})).toHaveAttribute('aria-current','page');
  await expect(nav.getByText('Area map')).toHaveCount(0);
  await expect(nav.locator('a[aria-label*="North Hall"]')).toHaveCount(0);
  const overview=page.locator('app-geography .overview');
  await overview.locator('summary').click();
  await expect(overview.locator('.portals a')).toHaveCount(0);
  await overview.getByRole('link',{name:'Switch exercise'}).click();
  await expect(page).toHaveURL('/dt/exercises');
  await expect(page.locator('.current-exercise')).toContainText('Glass Yard');
  await expect(title).toHaveText('Exercise library');
  await nav.getByText('Plan options').click();
  await expect(page.locator('main h1')).toHaveText('Plan options');
  await expect(title).toHaveText('Glass Yard depot inspection');
  await page.goto('/dt/exercises?view=unresolved');
  await expect(page.locator('main h1')).toHaveText('Report conflicts');
  await expect(rows).toHaveCount(0);
  await page.goto('/dt/exercises?view=analysis&view=options');
  await expect(rows.getByRole('link',{name:'Open picture'})).toHaveCount(2);
  await page.goto('/dt/exercises?view=unknown');
  await expect(rows.getByRole('link',{name:'Open picture'})).toHaveCount(2);
  await expect(title).toHaveText('Exercise library');
});

test('digital twin uses the selected exercise, scoped records and read-only permissions',async({page})=>{
  test.setTimeout(100_000);
  await loginToExercises(page,'planner-a');
  const twin=page.locator('app-digital-twin');
  const rows=page.locator('.exercise-row');
  await rows.filter({hasText:'EX-NORTH-01'}).getByRole('link',{name:'Open digital twin'}).click();
  await expect(twin).toContainText('10 records');
  await expect(twin.getByRole('button',{name:/^[23]D$/})).toHaveCount(0);
  const ring=twin.locator('app-availability-chart app-domain-chart');
  await expect(ring.locator('svg')).toBeVisible();
  await expect(ring.locator('path.surface')).toHaveCount(3);
  await expect(ring.locator('path[data-domain=known_limited]')).toHaveCount(0);
  await expect(ring.locator('path.surface[data-domain=known_available]')).toHaveAttribute('data-count','7');
  await expect(ring.locator('path[data-domain=known_available]')).toHaveCount(2);
  const availability = twin.getByRole('listbox',{name:'Availability by record'});
  await expect(availability.getByRole('option').locator('strong')).toHaveText(['7','0','2','1']);
  const reading = twin.locator('app-availability-chart output');
  await availability.press('Home');
  await expect(reading).toContainText('7 of 10 · 70%');
  await availability.press('ArrowRight');
  await expect(reading).toContainText('0 of 10 · 0%');
  await availability.getByRole('option',{name:/^Unavailable/}).click();
  await expect(reading).toContainText('2 of 10 · 20%');
  await expect(availability.getByRole('option',{selected:true})).toHaveAccessibleName('Unavailable · 2 of 10 · 20%');
  await expect(availability.getByRole('option').locator('strong')).toHaveText(['7','0','2','1']);
  await expect(twin).toContainText('No saved baseline yet');
  await expect(twin.getByRole('link',{name:'Prepare a baseline'})).toBeVisible();
  await expect(twin.locator('app-playback-launcher')).toHaveCount(0);
  await expect(page.locator('app-exercise-status-bar')).toHaveCount(0);
  await captureScreen(page,'twin-start');
  const north=new URL(page.url());
  const data=twin.getByRole('region',{name:'01 Exercise data'});
  const api='/api/v1'+north.pathname.replace(/\/twin$/,'');
  const headers={'X-Generation':north.searchParams.get('generation')!};
  const status=await page.request.get(api+'/status',{headers});
  const summary=await page.request.get(api+'/summary?group_by=area',{headers});
  expect(status.ok() && summary.ok()).toBe(true);
  const {clock_xt,latest_report_xt,feed,code,package_version}=await status.json();
  const {freshness,total,record_types}=await summary.json();
  await expect(data.locator('.coverage')).toContainText(freshness.current+' of '+total+' records current');
  await expect(data.locator('.readings dd')).toHaveText([
    clock_xt.slice(11,19),latest_report_xt?.slice(11,19)??'No reports yet',feed.items_sent+' sent',
  ]);
  const types=record_types.length>3 ? record_types.length+' configured' : record_types.map((t:{name:string})=>t.name).join(' · ');
  await expect(data.locator('.source-details dd')).toHaveText([
    code+' · v'+package_version,types,feed.speed+'× speed · Pause points '+(feed.pause_points_on?'on':'off'),
  ].filter(Boolean));
  await expect(data.locator('app-load-status time')).toHaveText(/^\d\d:\d\d:\d\d UTC$/);
  await expect(data.getByRole('link',{name:'View feed controls'})).toHaveAttribute('href',/controls=open/);
  await twin.getByRole('link',{name:'Inspect site picture'}).click();
  await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
  await link(page,'Review baselines').click();
  await expect(page.locator('app-baselines')).toBeVisible();
  await link(page,'Exercises').click();
  await rows.filter({hasText:'EX-YARD-01'}).getByRole('link',{name:'Open digital twin'}).click();
  await expect(twin).toContainText('Glass Yard');
  await expect(twin).not.toContainText('North Hall');
  await expect(data).toContainText('EX-YARD-01');
  await expect(data).not.toContainText('EX-NORTH-01');
  await expect(data.getByRole('link',{name:'View feed controls'})).toHaveCount(0);
  await expect(data.getByRole('link',{name:'View feed details'})).toHaveAttribute('href',/controls=open/);
  await expect(twin.getByRole('link',{name:'Open 3D scene'})).toBeVisible();
  await expect(twin).toContainText('No saved baseline yet');
  await expect(twin.getByRole('link',{name:'Prepare a baseline'})).toHaveCount(0);
  await expect(twin.getByRole('link',{name:'Set up a simulation'})).toHaveCount(0);
  const yard=new URL(page.url());
  await link(page,'3D Combat').click();
  await link(page,'View simulations for Glass Yard depot inspection').click();
  await expect(page.locator('app-runs h1')).toHaveText('Simulation runs');
  await expect(page.locator('app-runs app-run-setup')).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(yard.pathname.replace(/\/twin$/,'/runs'));
  expect(new URL(page.url()).searchParams.get('generation')).toBe(yard.searchParams.get('generation'));
  await page.locator('nav.areas').getByText('Digital twin',{exact:true}).click();
  await expect(twin).toContainText('Glass Yard');
  north.searchParams.set('generation','obsolete');
  await page.goto(north.href);
  await expect(page).toHaveURL('/dt/exercises');
  await expect(twin).toHaveCount(0);
});

test('a connection failure outside Site picture still offers recovery without the exercise panel',async({page})=>{
  await loginToExercises(page,'north-planner');
  let offline=true;
  await page.route('**/stream?*',route=>offline ? route.abort('failed') : route.continue());
  const nav=page.locator('nav.areas');
  await nav.getByText('Report conflicts',{exact:true}).click();
  await expect(page.locator('main h1')).toHaveText('Report conflicts');
  await expect(button(page,'Reconnect')).toBeVisible();
  await expect(page.locator('app-exercise-status-bar, #exercise-controls')).toHaveCount(0);
  offline=false;
  await button(page,'Reconnect').click();
  await expect(button(page,'Reconnect')).toHaveCount(0);
  await expect(page.locator('app-unresolved table')).toBeVisible();
  await nav.getByText('Site picture',{exact:true}).click();
  await expect(page.locator('app-picture .status-strip')).toContainText('Live updates');
  await nav.getByText('Report conflicts',{exact:true}).click();
  await expect(page.locator('app-unresolved table')).toBeVisible();
  await expect(page.locator('app-exercise-status-bar, #exercise-controls')).toHaveCount(0);
});

test('sidebar motion follows the user preference and keeps the workspace aligned',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await login(page,'manager','Users');
  const rail=page.locator('aside.side');
  const initial=await rail.evaluate(el=>el.getBoundingClientRect().width);
  for (const label of ['Collapse sidebar','Expand sidebar']) {
    const duration=await button(page,label).evaluate(async button=>{
      const sidebar=document.querySelector('aside.side')!;
      const before=sidebar.getBoundingClientRect().width;
      (button as HTMLButtonElement).click();
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      const transition=sidebar.getAnimations().find(a=>a instanceof CSSTransition && a.transitionProperty==='width');
      if(!transition) return 0;
      const duration=Number(transition.effect!.getTiming().duration);
      transition.pause();
      transition.currentTime=duration/2;
      const mid=sidebar.getBoundingClientRect().width;
      const aligned=Math.abs(document.querySelector('.page')!.getBoundingClientRect().left-mid)<1;
      transition.finish();
      const end=sidebar.getBoundingClientRect().width;
      return aligned && mid>Math.min(before,end) && mid<Math.max(before,end) ? duration : 0;
    });
    expect(duration).toBeGreaterThanOrEqual(300);
  }
  await expect.poll(()=>rail.evaluate(el=>el.getBoundingClientRect().width)).toBe(initial);
  await page.emulateMedia({reducedMotion:'reduce'});
  await button(page,'Collapse sidebar').click();
  await expect(rail).toHaveCSS('transition-duration','0s');
});

test('real bootstrap, lockout, replacement challenge and neutral rejection', async ({page}) => {
  let requests = 0;
  page.on('request',request => {if (request.url().endsWith('/auth/bootstrap')) requests++;});
  await page.goto('/login');
  await enter(page,'unrecognised','wrong');
  await expect(page.getByRole('alert')).toContainText('Sign-in failed');
  for (let attempt=1; attempt<=5; attempt++) {
    const status = page.waitForResponse(r => r.url().endsWith('/auth/login'));
    await enter(page,'locked-test','wrong');
    expect((await status).status()).toBe(attempt === 5 ? 429 : 401);
    await expect(button(page,'Sign in')).toBeEnabled();
  }
  await expect(page.getByRole('alert')).toContainText(/Try again in \d+ seconds/);
  expect(requests).toBe(7);
  await enter(page,'unassigned');
  await expect(heading(page,'Access unavailable')).toBeVisible();
  await captureScreen(page,'access-unavailable');
  await expect(link(page,'Users')).toHaveCount(0);
});

test('first-use password gate, field errors, keyboard change, reload and sign out', async ({page}) => {
  await login(page,'first-use','Change password');
  await page.goto('/account/access');
  await expect(page).toHaveURL(/account\/password$/);
  await expect(page.locator('nav.areas a')).toHaveCount(0);
  await captureScreen(page,'change-password');
  await expect(link(page,'Users')).toHaveCount(0);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/account\/password$/);
  await expect(page.locator('app-role-dashboard')).toHaveCount(0);
  await page.goto('/admin/users');
  await expect(page).toHaveURL(/account\/password$/);
  await narrow(page);
  const next = randomBytes(18).toString('hex');
  await page.getByLabel('Current password').fill('wrong');
  await page.locator('input[formcontrolname="new_password"]').fill('short');
  await page.getByLabel('Confirm new password').fill('mismatch');
  await button(page,'Change password and sign out').click();
  await expect(page.getByText('Enter the same new password in both fields.')).toBeVisible();
  await page.locator('input[formcontrolname="new_password"]').fill(next);
  await page.getByLabel('Confirm new password').fill(next);
  await button(page,'Change password and sign out').click();
  await expect(page.getByText('Check the current password.')).toBeVisible();
  await page.getByLabel('Current password').fill(secret);
  await expect(page.getByText('Check the current password.')).toHaveCount(0);
  await page.getByLabel('Confirm new password').press('Enter');
  await expect(heading(page,'Sign in')).toBeVisible();
  await enter(page,'first-use',next);
  await openPlatformRecords(page,'manager');
  await page.goto('/account/security');
  await expect(heading(page,'Session security')).toBeVisible();
  const renewed=randomBytes(18).toString('hex');
  await page.locator('#account-current').fill(next);
  await page.locator('#account-new').fill(renewed);
  await page.locator('#account-confirm').fill(renewed);
  await button(page,'Save password and sign out').click();
  await expect(heading(page,'Sign in')).toBeVisible();
  await enter(page,'first-use',renewed);
  await openPlatformRecords(page,'manager');
  await page.reload();
  await expect(page.locator('.directory')).toBeVisible();
  await page.getByRole('button',{name:/Profile menu for/}).click();
  await page.getByRole('menuitem',{name:'Sign out'}).click();
  await expect(heading(page,'Sign in')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.directory')).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)))).toEqual([]);
});

test('a different administrator or a changed grant cannot recover a prior settings draft', async ({page, browser, baseURL}) => {
  await page.clock.install();
  await login(page, 'manager', 'Users');
  const size = page.locator('app-setting').last().getByRole('spinbutton');
  const expireDraft = async () => {
    await size.fill('49');
    await page.clock.setFixedTime(new Date(Date.now() + 61 * 60_000));
    await expect(heading(page, 'Sign in')).toBeVisible();
    await expect(size).toHaveCount(0);
    await page.clock.setFixedTime(new Date());
  };
  await link(page, 'Settings').click();
  await expect(size).toBeVisible();
  const saved = await size.inputValue();
  await expireDraft();
  await enter(page, 'second-manager');
  await expectPlatformDashboard(page,'manager');
  await link(page, 'Settings').click();
  await expect(size).toHaveValue(saved);
  await expect(page.getByText(/Unsaved entry recovered/)).toHaveCount(0);
  await expireDraft();
  const independent = await browser.newContext({baseURL});
  try {
    const manager = await independent.newPage();
    await login(manager, 'manager', 'Users');
    const me = await (await manager.request.get('/api/v1/auth/me')).json();
    // Keep this change in exercise B so the separate exercise A audit example remains isolated.
    const directory = await (await manager.request.get('/api/v1/admin/users')).json();
    const exerciseB = directory.scopes.find((s: {code: string}) => s.code === 'EX-YARD-01');
    expect(exerciseB).toBeDefined();
    const response = await manager.request.post('/api/v1/admin/users/second-manager/role-assignments', {
      headers: {'X-CSRF-Token': me.csrf_token, 'If-Match': '"1"'},
      data: {role_code: 'DT_VIEWER', scope_id: exerciseB.id, reason: 'Allow a single exercise'},
    });
    expect(response.status()).toBe(201);
  } finally {
    await independent.close();
  }
  await enter(page, 'second-manager');
  await expectPlatformDashboard(page,'manager');
  await expect(link(page, 'Exercises')).toBeVisible();
  await link(page, 'Settings').click();
  await expect(size).toHaveValue(saved);
  await expect(page.getByText(/Unsaved entry recovered/)).toHaveCount(0);
});

async function expectAssignment(page:Page,code:string,label:string) {
  const badge=page.locator('.exercise-row .assignment[title="'+code+'"]');
  await expect(badge).toHaveCount(1);
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText(label);
}

for (const [username,role,label] of [
  ['planner-a','DT_PLANNER','Planner'],['decision-owner','DT_DECISION_OWNER','Decision Owner'],
  ['reviewer','DT_REVIEWER','Reviewer'],['viewer','DT_VIEWER','Viewer'],
] as const) {
  test(username + ' has only its allowed assignments and no administrative data', async ({page}) => {
    const calls: string[] = [];
    page.on('request',req => {if (req.url().includes('/api/v1/admin/')) calls.push(req.url());});
    await loginToExercises(page,username);
    await expectAssignment(page,role,label);
    await expect.poll(()=>page.locator('nav.areas a').evaluateAll(links=>
      new Set(links.map(a=>a.getAttribute('href'))).size)).toBeGreaterThanOrEqual(10);
    await expect(page.locator('main .records > div')).toHaveCount(username === 'planner-a' ? 2 : 1);
    if (username === 'planner-a') {
      await expectAssignment(page,'DT_VIEWER','Viewer');
      const scoped=page.locator('nav.areas a[href^="/dt/exercises/"]');
      const previous=await scoped.evaluateAll(links=>links.map(a=>a.getAttribute('href')));
      await link(page,'My access').click();
      const choices=page.locator('#inspect-scope');
      await expect(choices.locator('option')).toHaveCount(2);
      for(const name of ['North Hall garrison readiness','Glass Yard']){
        const id=await choices.locator('option').filter({hasText:name}).getAttribute('value');
        await choices.selectOption(id!);
        await expect(page.locator('.permissions')).toContainText('dt.exercise.read');
        await expect(page.locator('.permissions code').filter({hasText:'dt.run.execute'})).toHaveCount(name==='Glass Yard'?0:1);
        expect(await scoped.evaluateAll(links=>links.map(a=>a.getAttribute('href')))).toEqual(previous);
      }
    }
    for (const name of ['Users','Audit history','Settings']) await expect(link(page,name)).toHaveCount(0);
    for(const path of ['/admin/dashboard','/admin/audit/dashboard']){
      await expect(page.locator('nav.areas a[href="'+path+'"]')).toHaveCount(0);
      await page.goto(path);
      await expect(page).toHaveURL('/denied');
      await expect(page.locator('app-role-dashboard')).toHaveCount(0);
    }
    await page.goto('/admin/users');
    await expect(heading(page,'Access unavailable')).toBeVisible();
    expect(calls).toEqual([]);
    await expect(page.locator('tbody tr')).toHaveCount(0);
  });
}

test('service credentials cannot be used for human sign-in', async ({page}) => {
  await page.goto('/login');
  await enter(page,'ingest');
  await expect(page.getByRole('alert')).toContainText('Sign-in failed');
  await expect(page.locator('nav.areas')).toHaveCount(0);
});


test('an administrator manages accounts, and auditor links and data remain unavailable', async ({page}) => {
  const auditCalls:string[] = [];
  page.on('request',req => {if (req.url().includes('/api/v1/admin/audit')) auditCalls.push(req.url());});
  await login(page,'manager','Users');
  await expect(page.locator('.directory')).toBeVisible();
  await expect(link(page,'Audit history')).toHaveCount(0);
  await expect(link(page,'Exercises')).toHaveCount(0);
  await narrow(page);
  const create = button(page,'Create user');
  await create.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(create).toBeFocused();
  await create.click();
  await expect(dialog.getByLabel('Username')).toBeFocused();
  await captureScreen(page,'create-account');
  await dialog.getByLabel('Username').fill('MANAGER');
  await dialog.getByLabel('Display name').fill('Demo operator');
  await dialog.getByLabel('Temporary password').fill(randomBytes(20).toString('hex'));
  await expect(dialog.getByLabel('Temporary password')).toBeFocused();
  // Keep even disposable credentials out of assertion output.
  expect(await dialog.getByLabel('Username').evaluate((e:HTMLInputElement)=>e.value==='MANAGER')).toBe(true);
  expect(await dialog.getByLabel('Temporary password').evaluate((e:HTMLInputElement)=>
    e.type==='password' && e.value.length===40)).toBe(true);
  await dialog.getByLabel('Reason').fill('Requested for rehearsal');
  await dialog.getByRole('button',{name:'Create user'}).click();
  await expect(dialog.getByText(/Names are case-insensitive/)).toBeVisible();
  await dialog.getByLabel('Username').fill('new-person');
  await dialog.getByRole('button',{name:'Create user'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.directory')).toContainText('new-person');
  await button(page,'Edit new-person').click();
  await dialog.getByLabel('Display name').fill('Renamed operator');
  await dialog.getByLabel('Reason').fill('Name corrected');
  await button(page,'Save changes').click();
  await expect(page.locator('.directory')).toContainText('Renamed operator');
  await button(page,'Disable new-person').click();
  await expect(dialog).toContainText('immediately ends all sessions');
  await dialog.getByLabel('Reason').fill('Rehearsal finished');
  await button(page,'Disable user').click();
  await expect(button(page,'Enable new-person')).toBeVisible();
  await page.getByLabel('Find a user').fill('no-such-result');
  await button(page,'Search').click();
  await expect(page.getByText(/No matching users/)).toBeVisible();
  await button(page,'Clear').click();
  await expect(page.locator('.directory')).toBeVisible();
  await page.goto('/admin/audit');
  await expect(heading(page,'Access unavailable')).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(0);
  expect(auditCalls).toEqual([]);
  expect((await page.request.get('/api/v1/admin/audit')).status()).toBe(403);
});

test('grant and revoke affect live sessions and produce searchable immutable evidence', async ({page,browser,baseURL}) => {
  const other = await browser.newContext({baseURL});
  const recipient = await other.newPage();
  await login(recipient,'recipient','Access unavailable');
  await login(page,'manager','Users');
  await button(page,'Grant role to recipient').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Role').selectOption('DT_PLANNER');
  await captureScreen(page,'assign-role');
  const directory = await (await page.request.get('/api/v1/admin/exercises')).json();
  const north = directory.items.find((row:{code:string}) => row.code==='EX-NORTH-01');
  await dialog.getByLabel('Exercise scope').selectOption(north.id);
  await dialog.getByLabel('Reason').fill('Approved for A');
  await dialog.getByRole('button',{name:'Grant role',exact:true}).click();
  const revoke = page.getByRole('button',{name:/Revoke DT_PLANNER for recipient/});
  await expect(revoke).toBeVisible();
  await recipient.reload();
  await expect(heading(recipient,'Sign in')).toBeVisible();
  await enter(recipient,'recipient');
  await openAssignedExercises(recipient);
  await expectAssignment(recipient,'DT_PLANNER','Planner');
  await revoke.click();
  await button(page,'Revoke role').click();
  await expect(dialog.getByText(/Enter a reason/)).toBeVisible();
  await dialog.getByLabel('Reason').fill('Assignment completed');
  await button(page,'Revoke role').click();
  await expect(revoke).toHaveCount(0);
  await recipient.reload();
  await expect(heading(recipient,'Sign in')).toBeVisible();
  await expect(recipient.locator('body')).not.toContainText('DT_PLANNER');
  await expect(recipient.locator('.assignment, [title=DT_PLANNER]')).toHaveCount(0);
  await other.close();
  await button(page,'Sign out').click();
  await enter(page,'auditor');
  await openPlatformRecords(page,'auditor');
  await expect(link(page,'Settings')).toHaveCount(0);
  await expect(link(page,'Users')).toHaveCount(0);
  await page.getByLabel('Actor ID').fill('manager');
  await page.getByLabel('Scope ID').fill(north.id);
  await button(page,'Search history').click();
  await expect(page.locator('.audit tbody tr')).toHaveCount(2);
  await expect(page.locator('.audit')).toContainText('role.granted');
  await expect(page.locator('.audit')).toContainText('role.revoked');
  await narrow(page);
  const inspect = page.getByRole('button',{name:/Inspect event/}).first();
  await inspect.focus();
  await page.keyboard.press('Enter');
  for (const text of ['PLATFORM_ADMIN',north.id,north.generation,'Operation ID','Assignment completed','DT_PLANNER','Before','After']) {
    await expect(dialog).toContainText(text);
  }
  await expect(dialog.getByRole('button')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(inspect).toBeFocused();
  await page.getByLabel('Action').fill('missing.action');
  await button(page,'Search history').click();
  await expect(page.getByText(/No events match/)).toBeVisible();
  await button(page,'Clear filters').click();
  await page.getByLabel('Results per page').selectOption('10');
  await button(page,'Search history').click();
  await expect(page.locator('.audit tbody tr')).toHaveCount(10);
  await button(page,'Next').click();
  await expect(page.locator('.paging')).toContainText('Page 2');
  await button(page,'Previous').click();
  await expect(page.locator('.paging')).toContainText('Page 1');
  await page.goto('/admin/settings');
  await expect(heading(page,'Access unavailable')).toBeVisible();
  await expect(page.locator('app-setting, .audit')).toHaveCount(0);
});


test('settings reject partial values, preserve snapshots on disconnect and reconcile real 409 writes', async ({page,browser,baseURL}) => {
  await login(page,'manager','Users');
  await link(page,'Settings').click();
  const panel = page.locator('app-setting').first();
  const size = panel.getByRole('spinbutton');
  await expect(size).toHaveValue('50');
  await narrow(page);
  await size.fill('12.5');
  await button(page,'Save default page size').click();
  await expect(panel.getByText(/Enter a whole number/)).toBeVisible();
  await size.fill('27');
  await page.route('**/api/v1/admin/settings/default_page_size',route => route.abort('failed'),{times:1});
  await panel.getByRole('button',{name:'Refresh'}).click();
  await expect(panel.getByRole('alert')).toContainText('Last verified snapshot');
  await expect(size).toHaveValue('27');
  await expect(panel.getByText(/Last verified/).first()).toBeVisible();
  await panel.getByRole('button',{name:'Retry'}).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  const other = await browser.newContext({baseURL});
  const winner = await other.newPage();
  await login(winner,'manager','Users');
  await link(winner,'Settings').click();
  await winner.locator('app-setting').first().getByRole('spinbutton').fill('26');
  await button(winner,'Save default page size').click();
  await expect(winner.getByText('Saved version 2.')).toBeVisible();
  await other.close();
  const write = page.waitForResponse(r => r.request().method() === 'PUT');
  await button(page,'Save default page size').click();
  expect((await write).status()).toBe(409);
  await expect(panel).toContainText('Current value 26 · Version 2');
  await expect(size).toHaveValue('27');
  await expect(button(page,'Save default page size')).toBeDisabled();
  await button(page,'Keep my entry against version 2').click();
  await button(page,'Save default page size').click();
  await expect(panel.getByText('Saved version 3.')).toBeVisible();
  await page.goBack();
  await expect(heading(page,'Users')).toBeVisible();
  await page.goForward();
  await expect(size).toHaveValue('27');
});

test('warning, expiry and same-user recovery protect drafts in memory only', async ({page}) => {
  await page.clock.install();
  await login(page,'manager','Users');
  await link(page,'Settings').click();
  const audit = page.locator('app-setting').last().getByRole('spinbutton');
  await expect(audit).toBeVisible();
  const original = await audit.inputValue();
  await audit.fill('47');
  await page.clock.setFixedTime(new Date(Date.now() + 59*60_000));
  await expect(page.getByRole('alert')).toContainText('less than two minutes');
  await page.clock.setFixedTime(new Date(Date.now() + 61*60_000));
  await expect(heading(page,'Sign in')).toBeVisible();
  await expect(page.locator('app-setting,.directory,.audit,.mat-mdc-dialog-container')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Test manager');
  await page.clock.setFixedTime(new Date());
  await enter(page,'manager');
  await openPlatformRecords(page,'manager');
  await link(page,'Settings').click();
  await expect(audit).toHaveValue('47');
  await expect(page.getByText(/Unsaved entry recovered/)).toBeVisible();
  await button(page,'Sign out').click();
  await expect(heading(page,'Sign in')).toBeVisible();
  await enter(page,'manager');
  await expectPlatformDashboard(page,'manager');
  await link(page,'Settings').click();
  await expect(audit).toHaveValue(original);
  expect(await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)))).toEqual([]);
});

test('cross-tab sign-in removes credentials typed into another open form', async ({page,context}) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill('unfinished-account');
  await page.getByLabel('Password').fill('unfinished-entry');
  const other = await context.newPage();
  await login(other,'manager','Users');
  await expect(page.getByText(/sign-in changed in another tab/)).toBeVisible();
  await expect(page.locator('.welcome input')).toHaveCount(0);
  await link(page,'Reload sign-in').click();
  await openPlatformRecords(page,'manager');
  await button(other,'Sign out').click();
  await expect(heading(page,'Sign in')).toBeVisible();
  await expect(page.locator('.directory,nav.areas')).toHaveCount(0);
});

test('self grant invalidates other tabs and clears their unsaved setting and authenticated navigation', async ({page,context}) => {
  await login(page,'tab-manager','Users');
  const other = await context.newPage();
  await other.goto('/admin/settings');
  const input = other.locator('app-setting').last().getByRole('spinbutton');
  await expect(input).toBeVisible();
  const original = await input.inputValue();
  await input.fill('46');
  await button(page,'Grant role to tab-manager').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Role').selectOption('DT_VIEWER');
  const directory = await (await page.request.get('/api/v1/admin/exercises')).json();
  const north = directory.items.find((row:{code:string}) => row.code==='EX-NORTH-01');
  await dialog.getByLabel('Exercise scope').selectOption(north.id);
  await dialog.getByLabel('Reason').fill('Scope assignment for this operator');
  await dialog.getByRole('button',{name:'Grant role',exact:true}).click();
  await expect(heading(page,'Sign in')).toBeVisible();
  await expect(heading(other,'Sign in')).toBeVisible({timeout:5_000});
  await expect(other.locator('app-setting,nav.areas')).toHaveCount(0);
  await expect(other.locator('body')).not.toContainText('Test tab-manager');
  await other.reload();
  await enter(other,'tab-manager');
  await expectPlatformDashboard(other,'manager');
  await link(other,'Settings').click();
  await expect(input).toHaveValue(original);
  await expect(other.getByText(/Unsaved entry recovered/)).toHaveCount(0);
});
