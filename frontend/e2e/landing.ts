import { expect, type Page } from '@playwright/test';

export async function expectDashboard(page:Page) {
  await expect(page).toHaveURL(/\/dt\/dashboard$/);
  await expect(page.getByRole('heading',{name:'Dashboard',level:1})).toBeVisible();
}

type PlatformRole = 'manager' | 'auditor';

export async function expectPlatformDashboard(page:Page,role:PlatformRole) {
  const path=role==='manager'?'/admin/dashboard':'/admin/audit/dashboard';
  await expect(page).toHaveURL(path);
  await expect(page.locator('main h1')).toHaveText('Dashboard');
  await expect(page.locator('nav.areas a[aria-current=page]')).toHaveAttribute('href',path);
  await expect(page.locator('app-role-dashboard .metrics > li')).toHaveCount(4);
  await expect(page.locator('app-exercise-dashboard')).toHaveCount(0);
}

// Start directory and history workflows from the same dashboard as the user.
export async function openPlatformRecords(page:Page,role:PlatformRole) {
  await expectPlatformDashboard(page,role);
  await showNavigation(page);
  const title=role==='manager'?'Users':'Audit history';
  const destination=page.locator('nav.areas').getByRole('link',{name:title,exact:true});
  await destination.click();
  await expect(page).toHaveURL(role==='manager'?'/admin/users':'/admin/audit');
  await expect(page.locator('nav.areas a[aria-current=page]')).toHaveAttribute('href',role==='manager'?'/admin/users':'/admin/audit');
  await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
}

// Exercise workflows start from the same link on desktop and in the mobile layout.
export async function openAssignedExercises(page:Page) {
  await expectDashboard(page);
  await page.getByRole('link',{name:'View exercises',exact:true}).click();
  await expect(page).toHaveURL(/\/dt\/exercises$/);
  await expect(page.locator('app-exercises')).toBeVisible();
}

// The sidebar is shared by the desktop rail and the mobile navigation drawer.
async function showNavigation(page:Page) {
  const open=page.getByRole('button',{name:'Open navigation',exact:true});
  // A resize dispatches the media-query event before Angular has necessarily
  // swapped the drawer for the rail. Wait for the current layout to settle.
  if(await page.evaluate(()=>matchMedia('(max-width: 960px)').matches)){
    if(!await page.locator('dialog#sidebar[open]').count())await open.click();
  }else{
    await expect(page.locator('aside#sidebar')).toBeVisible();
  }
}

export async function exerciseLink(page:Page, label:string) {
  await showNavigation(page);
  const destination=page.locator('nav.areas').getByRole('link',{name:label+' ·'});
  await expect(destination).toBeVisible();
  return destination;
}

export async function openExercisePage(page:Page, label:string) {
  const link=await exerciseLink(page,label);
  await link.click();
}
