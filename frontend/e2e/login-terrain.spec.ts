import { expect, test } from '@playwright/test';
import { battles } from '../src/app/dt/encounters/battles';

test.skip(!!process.env['AIMI_BASE_URL'], 'Use the disposable local service only.');
test.use({trace:'off',screenshot:'off',video:'off'});

test('the full-width terrain stays still and keeps the form in view',async({page})=>{
  await page.goto('/login');
  const image=page.locator('.login-page .landscape');
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src','/coastal-twin.png');
  await expect(image).toHaveCSS('filter','none');
  await expect(image).toHaveCSS('mask-image','none');
  await expect(page.locator('footer')).toHaveCount(0);
  await expect(page.locator('.welcome')).toHaveCSS('color-scheme','light');
  await expect(page.locator('.welcome')).toHaveCSS('background-color','rgb(255, 255, 255)');
  await expect(page.locator('.welcome')).toHaveCSS('background-image','none');
  await expect(page.locator('.welcome > svg')).toHaveCount(0);
  const submit=page.getByRole('button',{name:'Sign in',exact:true});
  await expect(submit).toBeEnabled();
  await page.mouse.move(0,0);
  const color=await submit.evaluate(el=>getComputedStyle(el).backgroundColor);
  await submit.hover();
  await submit.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)).then(()=>null));
  await expect(submit).toHaveCSS('background-color',color);
  await page.mouse.move(0,0);
  await image.evaluate(el=>(el as HTMLImageElement).decode());
  const font=await page.evaluate(async()=>{
    const faces=await document.fonts.load('400 16px "IBM Plex Sans"');
    const elements=document.querySelectorAll('.wordmark, .identity h1, .scene-details, .login-features, .welcome h2, .welcome label, .welcome input, .welcome button');
    return {loaded:faces.some(face=>face.status==='loaded'),
      families:[...new Set(Array.from(elements,el=>getComputedStyle(el).fontFamily))]};
  });
  expect(font).toEqual({loaded:true,families:['"IBM Plex Sans"']});
  await expect(page.locator('.scene-intro p')).toHaveText(
    'Explore land, sea, and air scenarios in 3D. Replay decisions and compare outcomes with a mission-ready digital twin.',
  );
  const features=page.locator('.login-features');
  await expect(features.locator('strong')).toHaveText(['3D Environment','Plan & Compare','Replay & Analyze','Multi-Domain']);
  await expect(page.locator('.scene-details')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(page.getByRole('button',{name:/terrain animation/})).toHaveCount(0);
  const summary=page.locator('.scenario-summary');
  await expect(summary).toHaveCSS('background-image','none');
  await expect(summary).toHaveCSS('border-top-width','0px');
  await expect(summary.locator('strong')).toHaveText(battles.length+' scenarios');
  const durations=battles.map(b=>b.seconds);
  const phases=new Set(battles.map(b=>b.chapters.length));
  expect(phases.size).toBe(1);
  await expect(summary.locator('.catalogue-details span')).toHaveText([
    Math.min(...durations)+'–'+Math.max(...durations)+' seconds',
    battles[0]!.chapters.length+' phases each',
  ]);
  for(const domain of new Set(battles.map(b=>b.domain))){
    const row=summary.locator('dl > div').filter({hasText:domain});
    const names=battles.filter(b=>b.domain===domain).map(b=>b.name);
    await expect(row.locator('dd')).toHaveText(String(names.length));
    const examples=summary.locator('.catalogue-examples li').filter({hasText:domain+' examples'});
    const listed=(await examples.textContent())!.replace(domain+' examples','').trim().split(' · ');
    expect(listed).toHaveLength(2);
    for(const name of listed) expect(names).toContain(name);
  }
  for(const [width,height] of [[1848,851],[1534,696],[1200,585],[1024,768],[820,871],[768,800],[390,844],[375,761],[360,726],[320,568],[568,320]]){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const rect=(s:string)=>document.querySelector(s)!.getBoundingClientRect();
      const art=rect('.landscape');
      return {
        fullWidth:art.left===0&&art.right===innerWidth,
        clearPhoto:getComputedStyle(document.querySelector('.terrain')!,'::after').content==='none',
        titleVisible:rect('.scene-intro').bottom<=art.bottom,
        staticScene:document.querySelector('.terrain')!.getAnimations({subtree:true}).length===0,
        formFits:rect('.welcome').top>=0&&rect('.welcome').bottom<=innerHeight+1,
      };
    });
    expect(layout,width+'×'+height).toEqual({fullWidth:true,clearPhoto:true,titleVisible:true,staticScene:true,formFits:true});
    if(width>820 || height>=800){
      await expect(summary).toBeVisible();
      const stacked=await page.evaluate(()=>{
        const bounds=(sel:string)=>Array.from(document.querySelectorAll(sel),e=>e.getBoundingClientRect());
        const [intro,note,heading,...rows]=bounds('.scene-intro, .scene-note, .catalogue-heading, .scenario-summary dl > div');
        const examples=bounds('.catalogue-examples li');
        const gap=note!.top-intro!.bottom;
        return gap>=(innerWidth>820?18:0)&&note!.bottom<=heading!.top&&rows.length===3&&rows.every((row,i)=>{
          const previous=i===0?heading!:rows[i-1]!;
          const example=examples[i]!;
          return previous.bottom<=row.top&&row.right<=example.left&&example.top<row.bottom&&row.top<example.bottom;
        });
      });
      expect(stacked,width+'×'+height+' scenario rows').toBe(true);
    }
    if(width>=1200){
      await expect(features).toBeInViewport({ratio:1});
      expect(await features.evaluate(list=>{
        const area=list.getBoundingClientRect();
        const rows=Array.from(list.children,item=>item.getBoundingClientRect());
        return rows.every(row=>row.top===area.top && row.right<=area.right+1)
          && area.top>document.querySelector('.scenario-summary')!.getBoundingClientRect().bottom
          && area.right<document.querySelector('.welcome')!.getBoundingClientRect().left
          && area.bottom<innerHeight;
      }),width+'×'+height+' feature row').toBe(true);
    }
    await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeInViewport({ratio:1});
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(page.locator('.welcome')).toHaveCSS('animation-name','none');
});

test('login keeps both controls in place when the form shows validation messages',async({page})=>{
  for(const [width,height] of [[1848,851],[1534,696],[1366,768],[1440,900],[1280,600],[390,844],[320,568],[844,390],[568,320]]){
    await page.setViewportSize({width,height});
    await page.goto('/login');
    const form=page.locator('.welcome');
    const submit=form.getByRole('button',{name:'Sign in',exact:true});
    await expect(submit).toBeEnabled();
    await expect(page.getByText('Preview your next move.',{exact:true})).toBeInViewport({ratio:1});
    const positions=()=>form.evaluate(el=>[el,...el.querySelectorAll('input,button[type=submit]')].map(element=>{
      const rect=element.getBoundingClientRect();
      return [rect.y,rect.height];
    }));
    const before=await positions();
    if(width>820&&height>540){
      expect(before[0]![1]).toBeGreaterThanOrEqual(Math.min(520,height*.69));
      expect(before[0]![1]).toBeLessThanOrEqual(height*.76);
      await expect(form.locator('.intro-text')).toBeVisible();
    }
    if(width>820||height<=540){
      const [top,cardHeight]=before[0]!;
      const bottom=height-top-cardHeight;
      // Desktop artwork has slightly more headroom above the sign-in form.
      const headroom=height>540 ? height*.0105 : 0;
      expect(Math.abs(top-bottom-headroom),width+'×'+height+' vertical alignment').toBeLessThan(1);
    }
    await submit.click();
    await expect(form.getByText('Enter your username.',{exact:true})).toBeVisible();
    await expect(form.getByText('Enter your password.',{exact:true})).toBeVisible();
    if(width>820&&height>540) await expect(form.locator('.intro-text')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollHeight-innerHeight)).toBe(0);
    await expect(submit).toBeInViewport({ratio:1});
    expect(await positions(),width+'×'+height).toEqual(before);
  }
});

test('login never paints public navigation while loading or reloading a slow route',async({page})=>{
  await page.addInitScript(()=>{
    const frames={count:0,otherPage:false};
    Object.defineProperty(window,'loginFrames',{value:frames});
    function check(){
      const shell=document.querySelector('app-root > .shell');
      if(shell){
        frames.count++;
        if(!shell.querySelector('.login-page .terrain')||shell.querySelector('.sign-in, footer, app-overview')){
          frames.otherPage=true;
        }
      }
      if(!shell?.querySelector('.login-screen form'))requestAnimationFrame(check);
    }
    requestAnimationFrame(check);
  });
  // Keep the lazy component pending for several frames on a fast local machine.
  await page.route('**/chunk-*.js',async route=>{
    await new Promise(resolve=>setTimeout(resolve,350));
    await route.continue();
  });
  await page.goto('/login?view=workspace#workspace');
  for(const attempt of ['initial','reload']){
    if(attempt==='reload')await page.reload();
    await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
    const frames=await page.evaluate(()=>(window as Window & {loginFrames?:{count:number;otherPage:boolean}}).loginFrames);
    expect(frames?.count,attempt).toBeGreaterThan(0);
    expect(frames?.otherPage,attempt).toBe(false);
  }
});
