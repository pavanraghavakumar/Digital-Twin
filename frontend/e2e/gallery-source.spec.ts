import { expect, test } from '@playwright/test';
import { button, link, login, prepare, press } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'],'Uses only the disposable local exercise and worker.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce'});

test('worker completion refreshes the gallery without replacing the selected run or leaving practice over it',async({page})=>{
  test.setTimeout(150_000); // Includes feed reset and four separate worker jobs.
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  const {fast,restricted,project,url}=await prepare(page);
  await page.goto(url('/combat')+'&run='+fast.id);
  const source=page.getByLabel('Scene source');
  await expect(source).toHaveValue(fast.id);
  const sea=page.getByRole('group',{name:'Battle environment'}).getByRole('button',{name:/^Sea/});
  await sea.click();
  await expect(sea).toHaveAttribute('aria-pressed','true');
  const other=await project(fast.option_version_id,{baseline_id:restricted.id});
  expect(other.id).not.toBe(fast.id);
  expect(other.activities.length).toBeGreaterThan(0);
  await expect(source.locator('option[value="'+other.id+'"]')).toHaveCount(1);
  await expect(source).toHaveValue(fast.id);
  await expect(sea).toHaveAttribute('aria-pressed','true');
  await source.selectOption('practice');
  await expect(page).toHaveURL(/mode=practice/);
  await press(button(page,'Open Dust ridge'));
  await expect(page.locator('app-battle-player')).toBeVisible();
  await page.goBack();
  await expect(source).toHaveValue(fast.id);
  await expect(page.locator('app-battle-player,app-combat')).toHaveCount(0);
  await expect(button(page,'Replay Fast in Dust ridge')).toBeEnabled();
  await page.goForward();
  await expect(source).toHaveValue('practice');
  await expect(page.locator('app-battle-player')).toHaveCount(0);
  await expect(button(page,'Open Dust ridge')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a missing exercise or failed history read never starts a practice game implicitly',async({page})=>{
  await login(page,'planning-planner');
  const current=new URL(page.url());
  const exercise=current.pathname.split('/')[3]!;
  const gallery='/dt/exercises/'+exercise+'/combat?generation='+current.searchParams.get('generation');
  const history=(url:URL)=>url.pathname==='/api/v1/dt/exercises/'+exercise+'/runs';
  await page.route(history,route=>route.abort('failed'));
  await page.goto(gallery);
  await expect(page.getByRole('alert')).toContainText('Saved runs could not be verified');
  await expect(page.getByLabel('Scene source')).toHaveValue('missing');
  await expect(page.locator('button.scene:enabled,app-combat')).toHaveCount(0);
  await press(button(page,'Use practice scenarios'));
  await expect(page.getByLabel('Scene source')).toHaveValue('practice');
  await expect(button(page,'Open Dust ridge')).toBeEnabled();
  await page.unroute(history);
  const refreshed=page.waitForResponse(response=>history(new URL(response.url())) && response.ok());
  await press(button(page,'Retry saved runs'));
  await refreshed;
  await expect(button(page,'Refresh saved runs')).toBeEnabled();
  await expect(page.getByLabel('Scene source')).toHaveValue('practice');
  await page.goto('/dt/combat?run=missing');
  await expect(page.getByRole('alert')).toContainText('A saved run needs its exercise');
  await expect(page.locator('button.scene:enabled,app-combat')).toHaveCount(0);
  await press(link(page,'Use practice scenarios'));
  await expect(button(page,'Open Dust ridge')).toBeEnabled();
  await expect(page.locator('app-combat')).toHaveCount(1);
});
