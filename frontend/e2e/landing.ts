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
