import { expect, test } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { captureScreen } from './screen-capture';
import { expectDashboard } from './landing';

test.skip(!!process.env['AIMI_BASE_URL'], 'Requires disposable planner credentials.');
test.use({ trace:'off', screenshot:'off', video:'off', reducedMotion:'reduce' });

test('account pages keep roles scoped, filter grants and hide password fields across layouts', async({page})=>{
  test.setTimeout(150000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{if(req.url().endsWith('/auth/password'))errors.push('Unexpected password request');});
  await page.goto('/login');
  await page.getByLabel('Username').fill('planner-a');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expectDashboard(page);
  const account=page.locator('app-account-views');
  for(const view of ['profile','access','security']){
    await page.setViewportSize({width:1536,height:864});
    await page.goto('/account/'+view);
    await expect(account.locator('h1')).toBeVisible();
    await expect(account.locator('.panel')).toHaveCount(2);
    await page.evaluate(()=>document.fonts.ready);
    for(const width of [1536,1280,768,390,320]){
      await page.setViewportSize({width,height:880});
      await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
      const layout=await account.evaluate(el=>({
        overflow:document.documentElement.scrollWidth-innerWidth,
        clipped:[...el.querySelectorAll('section,li,header,button,dd,.body')].filter(n=>n.scrollWidth>n.clientWidth+1).length,
      }));
      expect(layout,view+' at '+width).toEqual({overflow:0,clipped:0});
      if(view==='access'){
        const picker=account.getByRole('combobox',{name:'Workspace'});
        const unused=await picker.evaluate(el=>{
          const body=el.closest('.scope-controls')!;
          const style=getComputedStyle(body);
          return body.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-el.getBoundingClientRect().width;
        });
        expect(Math.abs(unused),'Workspace spans the panel at '+width).toBeLessThan(1);
        await expect(account.locator('.panel-heading .roles .tag')).toBeVisible();
      }
      if(view==='security'&&width>=1280){
        const tops=await account.locator('.deadlines dt').evaluateAll(items=>items.map(i=>i.getBoundingClientRect().top));
        expect(Math.max(...tops)-Math.min(...tops)).toBeLessThanOrEqual(1);
      }
      if(width===1536||width===390){
        await page.evaluate(()=>window.scrollTo(0,0));
        await captureScreen(page,'planner-'+view,width===1536?account:undefined);
      }
    }
    await page.setViewportSize({width:1536,height:864});
    await account.getByRole('button',{name:'Verify session'}).click();
    await expect(account.locator('.verified')).toBeVisible();
    const scan=await new AxeBuilder({page}).include('app-account-views').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
    expect.soft(scan.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]),view).toEqual([]);
    if(view==='profile'){
      await expect(account.locator('.role-list')).toContainText('Planner');
      await account.getByRole('link',{name:'Review my permissions'}).click();
      await expect(page).toHaveURL(/account\/access$/);
    }
    if(view==='access'){
      const search=account.getByRole('searchbox',{name:'Find a permission'});
      const grants=account.locator('#grant-list li code');
      const count=await grants.count();
      expect(count).toBeGreaterThan(1);
      await search.fill(await grants.first().innerText());
      await expect(grants).toHaveCount(1);
      await search.fill('unassigned_permission');
      await expect(grants).toHaveCount(0);
      await account.getByRole('button',{name:'Clear search'}).click();
      await expect(grants).toHaveCount(count);
    }
    if(view==='security'){
      const form=account.locator('form');
      const reveals=form.locator('.reveal');
      await expect(reveals).toHaveCount(3);
      for(const reveal of await reveals.all()){
        await reveal.click();
        await expect(form.locator('.secret [type=text]')).toHaveCount(1);
        await expect(form.locator('.secret [type=password]')).toHaveCount(2);
      }
      await form.getByRole('button',{name:'Save password and sign out'}).click();
      await expect(form.locator('.secret [type=password]')).toHaveCount(3);
      await expect(form.getByText('Enter your current password.')).toBeVisible();
    }
  }
  expect(errors).toEqual([]);
});
