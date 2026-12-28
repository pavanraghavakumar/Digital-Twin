import { test, expect } from '@playwright/test';
import { openAssignedExercises } from '../landing';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_PROFILE_SCENES']!=='1',
  'Use the explicit scene profile against the disposable exercise store.');
test.use({trace:'off',screenshot:'off',video:'off'});

test('R5 · measure scene changes, playback frames and retained resources without reloading',async({page})=>{
  test.setTimeout(360_000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.goto('/login');
  await page.getByLabel('Username').fill('training-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('Sign in');
  await openAssignedExercises(page);
  await expect(page.locator('.exercise-row')).toHaveCount(4);
  const origin=await page.evaluate(()=>performance.timeOrigin);
  const cycles=[];
  const areas=['Glass Yard','Cloud Field','Blue Quay'];
  for(let cycle=0;cycle<4;cycle++){
    const visits=[];
    for(const area of areas) {
      const row=page.locator('.exercise-row').filter({hasText:area});
      const then=performance.now();
      await row.getByRole('link',{name:'Training areas'}).click();
      await expect(page.locator('#geo-title')).toHaveText(area);
      await expect(page.getByRole('img',{name:/Interactive local 3D/})).toBeVisible();
      await click((area==='Glass Yard'?'Yard':area)+' tour · Scripted');
      const interactive_ms=performance.now()-then;
      const start=performance.now();
      await click('Play');
      await expect(page.getByRole('button',{name:'Pause',exact:true})).toBeVisible();
      const feedback_ms=performance.now()-start;
      const frames=await page.evaluate(async()=>{
        const deltas:number[]=[];
        let prev=await new Promise<number>(ok=>requestAnimationFrame(ok));
        while(deltas.length<60){
          const next=await new Promise<number>(ok=>requestAnimationFrame(ok));
          deltas.push(next-prev);
          prev=next;
        }
        return deltas;
      });
      await click('Pause');
      expect(Number(await page.getByRole('slider',{name:'Playback time in seconds'}).inputValue())).toBeGreaterThan(0);
      visits.push({area,interactive_ms,feedback_ms,frames,within_budget:frames.filter(ms=>ms<=33.3).length});
      await page.getByRole('link',{name:'Exercises',exact:true}).click();
      await expect(page.locator('.exercise-row')).toHaveCount(4);
      await expect(page.locator('app-geography,main canvas')).toHaveCount(0);
      expect(await page.evaluate(()=>performance.timeOrigin)).toBe(origin);
    }
    await cdp.send('HeapProfiler.collectGarbage');
    const memory=await cdp.send('Memory.getDOMCounters');
    const heap=(await cdp.send('Runtime.getHeapUsage')).usedSize;
    cycles.push({cycle,warmup:cycle===0,visits,memory,heap});
  }
  const directory=resolve('../artifacts');
  mkdirSync(directory,{recursive:true});
  writeFileSync(resolve(directory,'scene-cycles.json'),JSON.stringify({
    browser:page.context().browser()?.version(),cycles,errors,
    note:'Headless local trial. Frame intervals are browser animation callbacks during playback. Retained JS heap excludes GPU memory.',
  },null,2)+'\n');
  expect(errors).toEqual([]);
});
