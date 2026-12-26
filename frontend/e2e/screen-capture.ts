import type { Locator, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Capture only the disposable local test workspace. Never record passwords or a supplied runtime.
export async function captureScreen(page:Page, name:string, detail?:Locator) {
  const folder=process.env['AIMI_LAYOUT_CAPTURE'];
  if (!folder || process.env['AIMI_BASE_URL']) return;
  const location=new URL(page.url());
  if (location.hostname!=='127.0.0.1' || !/^[\w-]+$/.test(name) ||
      await page.locator('input[type=password]').evaluateAll(inputs=>inputs.some(el=>(el as HTMLInputElement).value))) {
    throw new Error('Only a local test view with empty password fields may be captured.');
  }
  mkdirSync(folder,{recursive:true});
  const file=resolve(folder,name+'-'+page.viewportSize()!.width+'.png');
  if (detail) {
    if (detail.page()!==page) throw new Error('Detail must belong to the verified page.');
    await detail.screenshot({path:file,animations:'disabled',timeout:20_000});
    return;
  }
  const fullPage=!await page.locator('[role=dialog]:visible, dialog[open], :fullscreen').count();
  const position=await page.evaluate(()=>[window.scrollX,window.scrollY]);
  try {
    if(fullPage) await page.evaluate(async()=>{
      window.scrollTo({top:0,behavior:'instant'});
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    });
    await page.screenshot({path:file,fullPage,animations:'disabled',timeout:20_000});
  } finally {
    if(fullPage) await page.evaluate(([left,top])=>window.scrollTo({left,top,behavior:'instant'}),position);
  }
}
