import { expect, test } from '@playwright/test';
import type { GetBatchAnalysisResponse } from '../src/app/core/openapi';
import { button, fits, prepare, press, reset } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_E2E_RETRY']!=='1',
  'Requires the standalone disposable worker failure exercise.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:30_000});

test('Failed case changes the denominator and a selective retry preserves every earlier attempt',async({page})=>{
  test.setTimeout(180_000);
  const {conditions,lean,get,post,url}=await prepare(page);
  const caseSet=(await get('/case-sets')).items[0];
  const batch=await post('/batches',{...conditions,case_set_id:caseSet.id,option_version_ids:[lean.option_version_id]});
  const path='/batches/'+batch.id;
  const results=():Promise<GetBatchAnalysisResponse>=>get(path+'/analysis');
  await page.goto(url(path));
  await page.setViewportSize({width:360,height:820});
  const area=page.locator('app-analysis');
  // The same 3/4 ratio can be displayed while case five is in backoff.
  // Wait for the actual failure publication before inspecting the matrix.
  const retry=button(area,'Retry failed case');
  await expect(retry).toBeVisible({timeout:45_000});
  await expect(area).toContainText('Met in 3 of 4 tested cases',{timeout:45_000});
  const before=await results();
  expect(before.finished).toBe(true);
  expect(before.failed).toBe(1);
  expect(before.evaluated).toBe(4);
  const failed=before.cells.find(c=>c.status==='failed')!;
  expect(failed.case_no).toBe(5);
  expect(failed.retryable).toBe(true);
  const field=area.getByLabel('Find case');
  await area.getByLabel('Result status').selectOption('failed');
  await field.fill(failed.name);
  await expect(retry).toHaveCount(1);
  await fits(page);
  const request=page.waitForResponse(r=>r.url().endsWith('/runs/'+failed.run_id+'/retry')&&r.request().method()==='POST');
  await press(retry);
  expect((await request).status()).toBe(202);
  await expect(field).toBeFocused();
  await expect(area).toContainText('Met in 3 of 5 tested cases',{timeout:45_000});
  await expect(field).toHaveValue(failed.name);
  await expect(area.getByLabel('Result status')).toHaveValue('failed');
  await expect(retry).toHaveCount(0);
  const after=await results();
  expect(after.failed).toBe(0);
  expect(after.evaluated).toBe(5);
  expect(after.cells.filter(c=>c.case_no!==5)).toEqual(before.cells.filter(c=>c.case_no!==5));
  const fixed=after.cells.find(c=>c.case_no===5)!;
  expect(fixed.attempts).toHaveLength(2);
  expect(fixed.attempts[0]).toEqual(failed.attempts[0]);
  expect(fixed.attempts[1]).toMatchObject({status:'succeeded',retry_of_run_id:failed.run_id,
    input_sha256:failed.attempts[0]!.input_sha256});
  await page.reload();
  await expect(area).toContainText('Met in 3 of 5 tested cases');
  await expect(retry).toHaveCount(0);
  await reset(page);
});
