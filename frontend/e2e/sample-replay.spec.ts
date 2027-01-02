import { expect, test } from '@playwright/test';
import type { GetBatchAnalysisResponse } from '../src/app/core/openapi';
import { button, dialog, fits, prepare, press, reset } from './planning-driver';
import { captureScreen } from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Requires the disposable local exercise and worker.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:20_000});

test('a chosen Monte Carlo sample replays only its matched plans on one clock',async({page})=>{
  test.setTimeout(210_000);
  const {get,post,url,conditions,fast,lean}=await prepare(page);
  const set=await post('/case-sets/sample',{name:'Replay samples',seed:157,count:7,
    ranges:[{kind:'duration',code:'INSPECT',unit:'min',distribution:'uniform',low:0,high:9}]});
  const batch=await post('/batches',{...conditions,case_set_id:set.id,
    option_version_ids:[fast.option_version_id,lean.option_version_id]});
  const path='/batches/'+batch.id;
  await expect.poll(async()=>(await get(path)).finished,{timeout:60_000}).toBe(true);
  const saved:GetBatchAnalysisResponse=await get(path+'/analysis');
  const ordered=saved.cells.filter(c=>c.option_version_id===fast.option_version_id && c.completion_xt)
    .sort((a,b)=>Date.parse(a.completion_xt!)-Date.parse(b.completion_xt!) || a.case_no-b.case_no);
  expect(ordered).toHaveLength(7);
  const typical=ordered[3]!;
  const other=saved.cells.find(c=>c.case_id===typical.case_id && c.option_version_id===lean.option_version_id)!;
  const reads:string[]=[],writes:string[]=[],errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{
    const id=new URL(r.url()).pathname.match(/\/runs\/([^/]+)\/playback$/)?.[1];
    if(id)reads.push(id);
    if(r.method()!=='GET' && r.url().includes('/dt/exercises/'))writes.push(r.method());
  });
  await page.goto(url(path));
  const picker=page.locator('app-sample-replay');
  await picker.getByLabel('Replay plan').selectOption(fast.option_version_id);
  await expect(picker.getByLabel('Saved sample')).toHaveValue('');
  const active=picker.getByRole('button',{pressed:true});
  const launch=picker.getByRole('button',{name:/Play in 3D/});
  await expect(launch).toHaveCount(0);
  await picker.getByLabel('Saved sample').selectOption(typical.run_id!);
  await expect(active).toContainText('Typical');
  await expect(picker.getByRole('status')).toContainText('Case '+typical.case_no);
  await picker.getByLabel('Replay plan').selectOption(lean.option_version_id);
  await expect(picker.getByLabel('Saved sample')).toHaveValue('');
  await expect(active).toHaveCount(0);
  await expect(launch).toHaveCount(0);
  await picker.getByLabel('Replay plan').selectOption(fast.option_version_id);
  for(const [label,index] of [['Favourable',0],['Delayed',6],['Typical',3]] as const){
    await press(picker.getByRole('button',{name:new RegExp(label)}));
    await expect(active).toContainText(label);
    await expect(picker.getByLabel('Saved sample')).toHaveValue(ordered[index]!.run_id);
  }
  expect(reads).toEqual([]);
  await press(launch);
  const box=dialog(page),compare=box.getByLabel('Compare at this time');
  await expect(compare).toHaveValue(typical.run_id);
  await expect(compare.locator('option')).toHaveCount(2);
  await expect(box.locator('header')).toContainText('Case '+typical.case_no);
  await expect(box.locator('header')).toContainText('Typical for Fast');
  expect(reads.sort()).toEqual([typical.run_id,other.run_id].sort());
  await box.getByRole('combobox',{name:'3D scene',exact:true}).selectOption('ridge');
  await expect(box.locator('.landscape')).toHaveAttribute('data-renderer',/^(webgl|software)$/,{timeout:30_000});
  await expect(box.getByRole('img',{name:'Illustrative activity map'})).toBeVisible();
  await captureScreen(page,'sample-projection');
  await press(button(box,'Zoom in'));
  await press(box.getByRole('region',{name:'Projected event log'}).getByRole('button',{name:/Plan finished/}));
  const finish=new Date(typical.completion_xt!).toISOString().slice(11,19);
  await expect(box.locator('.count')).toContainText(finish);
  await expect(box.locator('.readout')).toContainText('3 / 3');
  await expect(box.locator('.pair .current')).toContainText('Fast');
  await compare.selectOption(other.run_id);
  await expect(box.locator('.count')).toContainText(finish);
  await expect(box.locator('.landscape')).toHaveAttribute('data-run',other.run_id);
  await expect(box.locator('.pair .current')).toContainText('Lean');
  await captureScreen(page,'sample-comparison');
  await expect(box.locator('header')).toContainText('Case '+typical.case_no);
  await expect(box.locator('.readout')).not.toContainText('3 / 3');
  await press(box.locator('summary').filter({hasText:'Projection evidence'}));
  await expect(box).toContainText(typical.sample_id);
  await expect(box).toContainText(other.run_id);
  await page.setViewportSize({width:360,height:800});
  await fits(page);
  await expect.poll(()=>box.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await press(button(box,'Return to results'));
  await expect(box).toHaveCount(0);
  await expect(launch).toBeFocused();
  await expect(launch).toBeInViewport();
  await expect(picker.getByLabel('Saved sample')).toHaveValue(typical.run_id);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
  await reset(page);
});
