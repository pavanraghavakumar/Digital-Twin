import { expect, test, type Page } from '@playwright/test';
import { openAssignedExercises } from './landing';
import { button, dialog } from './planning-driver';
import { captureScreen } from './screen-capture';

// Publication revokes the selected team's existing sessions. Use only the disposable creator suite.
test.skip(process.env['AIMI_CREATOR_E2E']!=='1'||!!process.env['AIMI_BASE_URL'],
  'Requires the local language model and disposable creator server.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:30_000});

async function exercises(page:Page, username:string) {
  if(page.url()==='about:blank')await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  await expect(page.locator('.exercise-row').first()).toBeVisible();
}

test('decision owner creates a scoped exercise with the offline model and retains only owner access',async({page,browser})=>{
  test.setTimeout(500_000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await exercises(page,'planning-owner');
  await expect(button(page,'Import package')).toHaveCount(0);
  await captureScreen(page,'owner-exercises');
  const status=page.waitForResponse(r=>r.url().endsWith('/dt/creator'));
  await button(page,'Create Exercise with AI').click();
  const info=await (await status).json();
  expect(info.key_management_enabled).toBe(false);
  expect(info.scopes.map((s:{code:string})=>s.code)).toEqual(['EX-NORTH-01']);
  const panel=dialog(page);
  await expect(button(panel,'Configure DeepSeek')).toHaveCount(0);
  const provider=panel.locator('#creator-provider');
  if(await provider.count())await expect(provider).toHaveValue('local');
  await panel.locator('#brief').fill('Create a fictional Army equipment readiness exercise at three workshops with two maintenance teams, five vehicles, limited supplies and changing weather. Inspect pump sets and confirm handover.');
  const generation=page.waitForResponse(r=>r.url().endsWith('/dt/creator/generate'),{timeout:390_000});
  await button(panel,'Generate exercise').click();
  const generated=await generation;
  expect(generated.request().postDataJSON().external_consent).toBe(false);
  expect(generated.status()).toBe(200);
  expect((await generated.json()).provider).toMatch(/offline/);
  await panel.locator('#draft-title').fill('Workshop readiness · Owner review');
  await panel.locator('#team').selectOption(info.scopes[0].id);
  await button(panel,'Validate exercise').click();
  const confirm=panel.getByRole('checkbox',{name:/I confirm this exercise/});
  await expect(confirm).toBeVisible({timeout:40_000});
  await expect(button(panel,'Save exercise')).toBeDisabled();
  await captureScreen(page,'owner-confirm');
  await confirm.check();
  const receipt=page.waitForResponse(r=>r.url().endsWith('/dt/creator/save'));
  await button(panel,'Save exercise').click();
  const result=await receipt;
  expect(result.status()).toBe(200);
  const exercise=await result.json();
  expect(exercise.can_open).toBe(true);
  await expect(panel.getByText('Exercise saved',{exact:true})).toBeVisible();
  await expect(panel.getByText('Assigned planners',{exact:true})).toBeVisible();
  await captureScreen(page,'owner-saved');
  await panel.getByRole('link',{name:'Sign in again'}).click();
  await expect(page).toHaveURL('/login');
  await exercises(page,'planning-owner');
  const team=(await (await page.request.get('/api/v1/auth/me')).json()).grants;
  const roles=team.filter((g:{scope_id:string})=>g.scope_id===exercise.id);
  expect(roles).toHaveLength(1);
  expect(roles[0].role_code).toBe('DT_DECISION_OWNER');
  const card=page.locator('[data-exercise="'+exercise.code+'"]');
  await expect(card).toContainText(exercise.name);
  await card.getByRole('link',{name:'Open digital twin'}).click();
  await expect(page).toHaveURL('/dt/exercises/'+exercise.id+'/twin?generation='+exercise.generation);
  await expect(page.locator('app-digital-twin')).toBeVisible();
  expect(errors).toEqual([]);
  for(const username of ['planning-planner','planning-reviewer']){
    const teammate=await browser.newPage();
    try {
      await exercises(teammate,username);
      await expect(teammate.locator('[data-exercise="'+exercise.code+'"]')).toContainText(exercise.name);
      await expect(teammate.locator('app-creator-launcher')).toHaveCount(0);
    } finally { await teammate.close(); }
  }
});
