import {test, expect, type Page} from '@playwright/test';
import {AxeBuilder} from '@axe-core/playwright';
import {captureScreen} from './screen-capture';
import {expectPlatformDashboard,openExercisePage} from './landing';

test.skip(!!process.env['AIMI_BASE_URL'],'Only use accounts in the disposable browser database.');
test.use({reducedMotion:'reduce',trace:'off',screenshot:'off',video:'off'});
test.setTimeout(90_000);

async function signIn(page:Page, user:string){
  await page.goto('/login');
  await expect(page.locator('app-workspace-tools')).toHaveCount(0);
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByLabel('Password').press('Enter');
  await expect(page.locator('app-workspace-tools')).toBeVisible();
}
const search=(page:Page)=>page.getByRole('combobox',{name:'Search workspace'});
const bell=(page:Page)=>page.getByRole('button',{name:'Notifications',exact:true});
const popup=(page:Page)=>page.getByRole('region',{name:'Workspace notifications'});

async function accessible(page:Page){
  const result=await new AxeBuilder({page}).include('app-workspace-tools')
    .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(result.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
}

test('Search uses authorised destinations, selected generation and keyboard navigation',async({page})=>{
  await signIn(page,'planner-a');
  await expect(page.locator('app-exercise-dashboard .metrics li')).toHaveCount(4);
  await page.keyboard.press('Control+k');
  const field=search(page);
  await expect(field).toBeFocused();
  const matches=page.getByRole('listbox',{name:'Workspace results'});
  await expect(matches).toBeVisible();
  await expect(matches).not.toContainText('Users');
  await expect(matches).not.toContainText('Audit history');
  await expect(matches).not.toContainText('Kestrel airbase readiness');
  await field.press('ArrowDown');
  await expect(field).toHaveAttribute('aria-activedescendant','jump-1');
  await field.press('ArrowUp');
  await expect(field).toHaveAttribute('aria-activedescendant','jump-0');
  await field.fill('no-match-123');
  await expect(page.getByText(/No matches\. Try/)).toBeVisible();
  await field.press('Enter');
  await expect(page).toHaveURL(/\/dt\/dashboard$/);
  await field.fill('EX yard');
  await expect(matches.getByRole('option').first()).toContainText('Glass Yard');
  await accessible(page);
  await captureScreen(page,'workspace-search');
  await field.press('Enter');
  await expect(page).toHaveURL(/\/twin\?generation=/);
  const yard=new URL(page.url());
  await field.fill('site picture');
  await matches.getByRole('option').click();
  await expect(page).toHaveURL(/\/picture\?generation=/);
  expect(new URL(page.url()).search).toBe(yard.search);
  expect(new URL(page.url()).pathname).toBe(yard.pathname.replace(/twin$/,'picture'));
  await page.setViewportSize({width:320,height:740});
  const trigger=page.getByRole('button',{name:'Search workspace'});
  await trigger.click();
  await expect(field).toBeFocused();
  await field.fill('North Hall');
  await expect(matches.getByRole('option').first()).toContainText('North Hall');
  await accessible(page);
  await captureScreen(page,'workspace-search-phone');
  await field.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(field).toHaveValue('');
  await page.locator('.workspace-title').click();
  await expect(matches).toHaveCount(0);
});

for(const user of ['north-planner','manager','auditor'] as const){
  test('Notifications and search are scoped to '+user,async({page})=>{
    const requests:string[]=[];
    page.on('request',request=>requests.push(new URL(request.url()).pathname));
    await signIn(page,user);
    const operator=user==='north-planner';
    if(operator)await expect(page.locator('app-exercise-dashboard .metrics li')).toHaveCount(4);
    else await expectPlatformDashboard(page,user);
    await search(page).click();
    const list=page.getByRole('listbox',{name:'Workspace results'});
    await expect(list).toContainText(user==='manager'?'Users':operator?'North Hall':'Audit history');
    await expect(list).not.toContainText(user==='manager'?'North Hall':'Users');
    await page.keyboard.press('Escape');
    requests.length=0;
    const endpoint=operator?'/api/v1/dt/exercises':user==='manager'?'/api/v1/health':'/api/v1/admin/audit';
    await bell(page).click();
    const alerts=popup(page);
    await expect(alerts).toBeVisible();
    await expect(alerts.getByRole('status')).toContainText('Checked');
    expect(requests).toContain(endpoint);
    if(operator)expect(requests.filter(url=>url.startsWith('/api/v1/admin/'))).toEqual([]);
    else expect(requests.filter(url=>url.startsWith('/api/v1/dt/'))).toEqual([]);
    await accessible(page);
    await captureScreen(page,'notifications-'+user);
    await page.setViewportSize({width:320,height:690});
    await expect(alerts).toBeInViewport({ratio:1});
    const read=alerts.getByRole('button',{name:'Mark all as read'});
    if(operator){
      await expect(alerts.getByRole('link',{name:/North Hall garrison readiness/})).toContainText('unreported');
      await expect(bell(page)).toHaveAccessibleDescription('1 unread');
    }
    if(await read.count()){
      await read.click();
      await expect(bell(page)).toHaveAccessibleDescription('0 unread');
      await expect(read).toBeDisabled();
    }
    await alerts.getByRole('button',{name:'Refresh notifications'}).click();
    await expect(alerts.getByRole('status')).toContainText('Checked');
    if(operator)await expect(bell(page)).toHaveAccessibleDescription('0 unread');
    await page.keyboard.press('Escape');
    await expect(bell(page)).toBeFocused();
    await expect(alerts).toHaveCount(0);
  });
}

test('An interrupted notification refresh preserves the last review and recovers to the correct picture',async({page})=>{
  await signIn(page,'north-planner');
  await expect(bell(page)).toHaveAccessibleDescription('1 unread');
  await page.route('**/api/v1/dt/exercises',route=>route.abort(),{times:1});
  await bell(page).click();
  const alerts=popup(page);
  await expect(alerts.getByRole('status')).toContainText('Refresh failed');
  const review=alerts.getByRole('link',{name:/North Hall garrison readiness/});
  await expect(review).toBeVisible();
  await alerts.getByRole('button',{name:'Refresh notifications'}).click();
  await expect(alerts.getByRole('status')).toContainText('Checked');
  const href=await review.getAttribute('href');
  expect(href).toMatch(/\/picture\?generation=/);
  await review.click();
  await expect(page).toHaveURL(href!);
  await expect(alerts).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleDescription('0 unread');
  await page.locator('.picture-table tbody tr').filter({hasText:'TF-02'}).getByRole('button').click();
  await expect(page).toHaveURL(/[?&]selected=[^&]+/);
  const selected=new URL(page.url()).searchParams.get('selected');
  await page.setViewportSize({width:390,height:800});
  for(const [label,path] of [['Report conflicts','unresolved'],['Site picture','picture']] as const) {
    await openExercisePage(page,label);
    await expect(page).toHaveURL(new RegExp('/'+path+'[?]'));
    expect(new URL(page.url()).searchParams.get('selected')).toBe(selected);
    await expect(page.locator('app-exercise-shell .exercise-tabs')).toHaveCount(0);
  }
  await openExercisePage(page,'Baselines');
  await expect(page).toHaveURL(/\/baselines\?/);
  expect(new URL(page.url()).searchParams.has('selected')).toBe(false);
});
