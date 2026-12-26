import { test, expect } from '@playwright/test';

test.skip(!!process.env['AIMI_BASE_URL'], 'Requires the disposable local service.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce'});
// Keep the rasterizer deterministic for the byte-for-byte assertion. Other browser
// tests, including the WebGL suite, retain their normal graphics configuration.
test.use({launchOptions:{args:['--disable-gpu-rasterization','--disable-gpu']}});
test('R5 · the sign-in form renders identically after mobile reflow and a reload',async({page},testInfo)=>{
  await page.goto('/login');
  const form=page.locator('main form');
  async function render(name:string) {
    await expect(form.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
    await page.getByLabel('Username').focus();
    await page.mouse.move(1,1);
    await page.evaluate(async()=>{
      const image=new Image();
      image.src='/exercise-terrain.webp';
      await Promise.all([image.decode(),document.fonts.ready]);
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    });
    return form.screenshot({path:testInfo.outputPath(name+'.png'),animations:'disabled',caret:'hide'});
  }
  const first=await render('initial');
  await page.setViewportSize({width:360,height:800});
  await expect(page.getByLabel('Username')).toBeVisible();
  await page.setViewportSize({width:1440,height:900});
  await page.reload();
  const again=await render('reloaded');
  if (!again.equals(first)) {
    await testInfo.attach('initial',{body:first,contentType:'image/png'});
    await testInfo.attach('reloaded',{body:again,contentType:'image/png'});
  }
  expect(again.equals(first)).toBe(true);
});
