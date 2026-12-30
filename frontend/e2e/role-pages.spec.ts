import {test, expect, type Page} from '@playwright/test';
import {AxeBuilder} from '@axe-core/playwright';
import {captureScreen} from './screen-capture';
import {openPlatformRecords} from './landing';
import type {ListAuditResponse, ListUsersResponse} from '../src/app/core/openapi';

test.skip(!!process.env['AIMI_BASE_URL'],'Only use the disposable browser database.');
test.use({reducedMotion:'reduce',trace:'off',screenshot:'off',video:'off',actionTimeout:20_000});

const menu=(page:Page)=>page.locator('nav.areas .navigation-list a');
const destinations=(page:Page)=>menu(page).evaluateAll(items=>items.map(item=>item.getAttribute('href')));
const account=['/account/profile','/account/access','/account/security'];
const tasks={
  manager:['/admin/role-assignments','/admin/account-readiness','/admin/exercise-operations',...account],
  auditor:['activity','authentication','access','exercises','actors','operations'].map(path=>'/admin/audit/'+path),
};
async function settle(page:Page){
  await page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  });
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(0);
  const tight=await page.locator('app-role-dashboard .panel, .columns > .panel').evaluateAll(panels=>{
    const boxes=panels.map(p=>p.getBoundingClientRect()).filter(r=>r.width && r.height);
    return boxes.some((a,i)=>boxes.slice(i+1).some(b=>{
      const x=Math.max(a.left,b.left)-Math.min(a.right,b.right);
      const y=Math.max(a.top,b.top)-Math.min(a.bottom,b.bottom);
      return Math.max(x,y)<12;
    }));
  });
  expect(tight,'Adjacent account and dashboard panels need at least 12px of space').toBe(false);
}

async function checkDashboardRecovery(page:Page,role:'manager'|'auditor'){
  const home=page.locator('app-role-dashboard');
  const metrics=home.locator('.metrics strong');
  await expect(metrics).toHaveCount(4);
  const before=await metrics.allTextContents();
  const refresh=home.getByRole('button',{name:'Refresh',exact:true});
  await page.context().setOffline(true);
  try{
    await refresh.click();
    await expect(home.getByRole('alert')).toContainText('Last verified snapshot');
    await expect(metrics).toHaveText(before);
  }finally{await page.context().setOffline(false);}
  const endpoint=role==='manager'?'/api/v1/admin/users':'/api/v1/admin/audit';
  const response=page.waitForResponse(res=>{
    const url=new URL(res.url());
    return url.pathname===endpoint && !url.searchParams.has('action');
  });
  await home.getByRole('button',{name:'Retry',exact:true}).click();
  const result=await response;
  expect(result.status()).toBe(200);
  const records:ListUsersResponse|ListAuditResponse=await result.json();
  await expect(refresh).toBeEnabled();
  await expect(home.getByRole('alert')).toHaveCount(0);
  const first=role==='manager'?records.items.length:records.total;
  await expect(metrics.first()).toHaveText(first.toLocaleString('en-US'));
  await expect(home.locator('.activity .row')).toHaveCount(Math.min(6,records.items.length));
}

for (const role of ['manager','auditor'] as const) {
  test(role+' has stable routes, scoped work and keyboard-accessible controls', async({page})=>{
    test.setTimeout(300_000);
    const errors:string[]=[];
    page.on('pageerror',err=>errors.push(err.message));
    const desktop={width:1366,height:768};
    await page.setViewportSize(desktop);
    await page.goto('/login');
    const login=page.getByLabel('Username');
    await login.focus();
    await expect(login).toHaveCSS('border-radius','13px');
    await expect(login).toHaveCSS('outline-offset','-2px');
    await captureScreen(page,'username-focus');
    await login.fill(role);
    await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
    await page.getByLabel('Password').press('Enter');
    await expect(menu(page).first()).toBeVisible();
    const landing=role==='manager'?'/admin/dashboard':'/admin/audit/dashboard';
    const forbidden=role==='manager'?'/admin/audit/dashboard':'/admin/dashboard';
    await openPlatformRecords(page,role);
    await expect(page.locator('nav.areas a[href="/dt/dashboard"]')).toHaveCount(0);
    const initial=await destinations(page);
    expect(new Set(initial).size).toBeGreaterThanOrEqual(11);
    expect(initial).toEqual(expect.arrayContaining([landing,...tasks[role],...account]));
    expect(initial).not.toContain(forbidden);
    for(const path of [landing,...tasks[role]]){
      const item=page.locator('nav.areas a[href="'+path+'"]');
      const title=await item.getAttribute('aria-label');
      await item.click();
      await expect(page).toHaveURL(new RegExp(path+'$'));
      await expect(page.locator('main h1')).toHaveText(title!);
      await expect(page).toHaveTitle(title+' · Digital Twin · AIMI Labs');
      await expect(item).toHaveAttribute('aria-current','page');
      await expect(page.locator('nav.areas a[aria-current]')).toHaveCount(1);
      expect(await destinations(page)).toEqual(initial);
      if(path.startsWith('/admin/')){
        await expect(page.locator('main .metrics')).toBeVisible();
        await expect(page.locator('main .metrics :is(button,a,[tabindex])')).toHaveCount(0);
      }else{
        await page.getByRole('button',{name:'Verify session'}).click();
        await expect(page.locator('main .verified')).toBeVisible();
      }
      const file=path.slice(1).replaceAll('/','-');
      await settle(page);
      await captureScreen(page,file);
      const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
      expect.soft(axe.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]),path).toEqual([]);
      await page.setViewportSize({width:360,height:800});
      await settle(page);
      await captureScreen(page,file);
      await page.setViewportSize(desktop);
      await expect(item).toBeVisible();
      if(path===landing)await checkDashboardRecovery(page,role);
      if(path==='/admin/role-assignments'){
        const field=page.getByPlaceholder('Name, username or ID');
        await field.focus();
        await expect(field).toHaveCSS('border-radius','11px');
        await expect(field).toHaveCSS('outline-color',await field.evaluate(el=>getComputedStyle(el).borderColor));
        await field.fill('planner-a');
        await field.press('Enter');
        await expect(page.locator('app-load-status')).toContainText('planner-a');
        await expect(page.locator('main .worklist .row:not(:has-text("planner-a"))')).toHaveCount(0);
        await expect(page.locator('main .worklist .row').first()).toBeVisible();
      }
      if(path==='/admin/account-readiness'){
        await page.getByLabel('Check on this page').selectOption('disabled');
        await expect(page.locator('main .worklist .row').first()).toContainText('Disabled');
        await page.getByRole('button',{name:'Clear',exact:true}).click();
        await expect(page.getByLabel('Check on this page')).toHaveValue('');
      }
      if(path==='/admin/exercise-operations'){
        await page.getByRole('searchbox').fill('North Hall');
        await expect(page.locator('main article')).toHaveCount(1);
        await page.getByRole('button',{name:/Inspect North Hall/}).click();
        await expect(page.locator('main .detail')).toContainText('Package version');
        await page.getByRole('button',{name:'Feed controls'}).click();
        await expect(page.locator('app-feed-control')).toBeVisible();
        await page.getByRole('button',{name:'Feed controls'}).click();
        await expect(page.locator('app-feed-control')).toHaveCount(0);
      }
      if(path==='/account/security'){
        const confirm=page.locator('#account-confirm');
        await confirm.focus();
        await confirm.press('Tab');
        await confirm.focus();
        await expect(confirm).toHaveAttribute('aria-invalid','true');
        await expect(confirm).toHaveCSS('outline-color','rgb(180, 35, 54)');
        await captureScreen(page,'password-validation');
      }
      if(path==='/admin/audit/activity'){
        await expect(page.getByRole('button',{name:/^[23]D$/})).toHaveCount(0);
        const bar=page.locator('main app-depth-bar .measure').first();
        await expect(bar).toBeVisible();
        expect(await bar.evaluate(el=>['::before','::after'].every(face=>getComputedStyle(el,face).clipPath.startsWith('polygon(')))).toBe(true);
        const group=page.locator('main details').first();
        await group.locator('summary').press('Enter');
        await group.getByRole('button',{name:/Inspect event/}).first().click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      if(path==='/admin/audit/operations'){
        await page.getByLabel('From (UTC)').fill('2026-06-10');
        await page.getByLabel('To (UTC)').fill('2026-06-09');
        await page.getByRole('button',{name:'Apply filters'}).click();
        await expect(page.locator('#range-error')).toBeVisible();
        await page.getByRole('button',{name:'Clear filters'}).click();
        await expect(page.locator('#range-error')).toHaveCount(0);
      }
    }
    await page.reload();
    await expect(page.locator('main h1')).toBeVisible();
    expect(await destinations(page)).toEqual(initial);
    await page.goto(forbidden);
    await expect(page).toHaveURL('/denied');
    await expect(page.locator('app-role-dashboard')).toHaveCount(0);
    if(role==='auditor'){
      await page.goto('/admin/settings/demo');
      await expect(page).toHaveURL('/denied');
      await expect(page.locator('app-exercises')).toHaveCount(0);
    }
    await page.goto(role==='manager'?'/admin/audit/operations':'/admin/role-assignments');
    await expect(page.getByRole('heading',{name:'Access unavailable'})).toBeVisible();
    await expect(page.locator('main .metrics')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
