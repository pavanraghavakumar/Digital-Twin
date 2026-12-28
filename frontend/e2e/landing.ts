import { expect, type Page } from '@playwright/test';

export async function expectDashboard(page:Page) {
  await expect(page).toHaveURL(/\/dt\/dashboard$/);
  await expect(page.getByRole('heading',{name:'Dashboard',level:1})).toBeVisible();
}

// Exercise workflows start from the same link on desktop and in the mobile layout.
export async function openAssignedExercises(page:Page) {
  await expectDashboard(page);
  await page.getByRole('link',{name:'View exercises',exact:true}).click();
  await expect(page).toHaveURL(/\/dt\/exercises$/);
  await expect(page.locator('app-exercises')).toBeVisible();
}

// The sidebar is shared by the desktop rail and the mobile navigation drawer.
export async function exerciseLink(page:Page, label:string) {
  const open=page.getByRole('button',{name:'Open navigation',exact:true});
  // A resize dispatches the media-query event before Angular has necessarily
  // swapped the drawer for the rail. Wait for the current layout to settle.
  if(await page.evaluate(()=>matchMedia('(max-width: 960px)').matches)){
    if(!await page.locator('dialog#sidebar[open]').count())await open.click();
  }else{
    await expect(page.locator('aside#sidebar')).toBeVisible();
  }
  const destination=page.locator('nav.areas').getByRole('link',{name:label+' ·'});
  await expect(destination).toBeVisible();
  return destination;
}

export async function openExercisePage(page:Page, label:string) {
  const link=await exerciseLink(page,label);
  await link.click();
}
