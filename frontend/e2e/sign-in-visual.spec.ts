import { test, expect } from '@playwright/test';

test.skip(!!process.env['AIMI_BASE_URL'], 'Requires the disposable local service.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce'});
// Keep the rasterizer deterministic for the byte-for-byte assertion. Other browser
// tests, including the WebGL suite, retain their normal graphics configuration.
test.use({launchOptions:{args:['--disable-gpu-rasterization','--disable-gpu',
  '--force-color-profile=srgb','--disable-lcd-text','--disable-skia-runtime-opts']}});
test('R5 · the sign-in form renders identically after mobile reflow and a reload',async({page},testInfo)=>{
  await page.goto('/login');
  const form=page.locator('main form');
  async function render(name:string) {
    await page.waitForLoadState('load');
    await expect(form.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
    await page.mouse.move(1,1);
    const username=form.getByLabel('Username');
    await expect(username).toHaveValue('');
    await expect(form.locator('#password')).toHaveValue('');
    await username.focus();
    await expect(username).toBeFocused();
    await page.locator('.login-page .landscape').evaluate(async el=>{
      const image=el as HTMLImageElement;
      await Promise.all([image.decode(),document.fonts.ready]);
      if(!image.naturalWidth || !image.naturalHeight)throw new Error('Login background failed to decode');
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    });
    // Settle each rendering independently. Never retry a difference between the
    // initial and reloaded forms or accept a tolerance in their pixel comparison.
    const capture=()=>form.screenshot({path:testInfo.outputPath(name+'.png'),animations:'disabled',caret:'hide'});
    let current=await capture();
    await expect.poll(async()=>{
      const previous=current;
      current=await capture();
      return current.equals(previous);
    },{message:'Two consecutive captures of '+name+' must be identical'}).toBe(true);
    await expect(username).toBeFocused();
    return current;
  }
  const first=await render('initial');
  await page.setViewportSize({width:360,height:800});
  await expect(page.getByLabel('Username')).toBeVisible();
  await expect.poll(()=>form.evaluate(el=>{
    const bounds=el.getBoundingClientRect();
    return innerWidth===360 && bounds.left>=0 && bounds.right<=innerWidth;
  })).toBe(true);
  await page.setViewportSize({width:1440,height:900});
  await page.reload();
  const again=await render('reloaded');
  if (!again.equals(first)) {
    await testInfo.attach('initial',{body:first,contentType:'image/png'});
    await testInfo.attach('reloaded',{body:again,contentType:'image/png'});
  }
  expect(again.equals(first)).toBe(true);
});
