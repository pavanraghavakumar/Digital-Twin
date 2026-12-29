import {expect, test, type Page} from '@playwright/test';
import {statfsSync} from 'node:fs';
import {freemem} from 'node:os';
import {openAssignedExercises, openExercisePage} from '../landing';

// Run each population in a fresh launcher-owned workspace. A profile must
// never add trial reports to a configured site or a normal browser suite.
const size=Number(process.env['AIMI_UI_POPULATION']);
const folder=process.env['AIMI_E2E_RUN_DIR'];
test.skip(!!process.env['AIMI_BASE_URL']||!folder||![1000,10000,100000].includes(size),
  'Opt-in population trial requires a disposable server and an explicit size.');
test.use({trace:'off',video:'off',screenshot:'off'});

async function records(page:Page,role:'planner'|'viewer'){
  await page.goto('/login');
  await page.getByLabel('Username').fill('planning-'+role);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  const login=page.waitForResponse(r=>r.url().endsWith('/auth/login')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const token=(await (await login).json()).csrf_token;
  await openAssignedExercises(page);
  await page.getByRole('link',{name:'Open picture',exact:true}).click();
  await expect(page.locator('app-picture')).toBeVisible();
  await openExercisePage(page,'Live records');
  await expect(page.locator('.info-stream')).toHaveAttribute('data-live','true');
  return token as string;
}

test('two roles reconcile a live area transfer with a paged list and bounded map',async({page,browser})=>{
  test.setTimeout(1_200_000);
  const token=await records(page,'planner');
  let minimumDisk=Infinity,minimumRam=Infinity;
  function checkResources(){
    const {bavail,bsize}=statfsSync(folder!);
    minimumDisk=Math.min(minimumDisk,bavail*bsize);
    minimumRam=Math.min(minimumRam,freemem());
    if(minimumDisk<1024**3||minimumRam<220*1024**2)throw Error('Insufficient trial headroom');
  }
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.name));
  const post=(path:string,data:unknown,version?:number)=>page.evaluate(async args=>{
    const headers:Record<string,string>={'Content-Type':'application/json','X-CSRF-Token':args.token,
      'X-Generation':new URL(location.href).searchParams.get('generation')!,
      'Idempotency-Key':crypto.randomUUID()};
    if(args.version)headers['If-Match']='"'+args.version+'"';
    const r=await fetch('/api/v1'+location.pathname+'/'+args.path,
      {method:'POST',headers,body:JSON.stringify(args.data)});
    if(!r.ok)throw Error('Population trial returned '+r.status);
    const {id,version,accepted,duplicated,quarantined}=await r.json();
    return {id,version,accepted,duplicated,quarantined};
  },{token,path,data,version});
  const source=await post('sources',{code:'COUNT',name:'Population trial',adapter:'operator_v1',
    trust:95,interval_minutes:60});
  const key=(n:number)=>'UNIT-'+String(n).padStart(6,'0');
  const begin=performance.now();
  for(let start=0;start<size;start+=1000){
    checkResources();
    const observed_at=new Date().toISOString();
    const reports=Array.from({length:1000},(_,i)=>({
      source_id:source.id,native_id:key(start+i),business_key:key(start+i),quality:95,observed_at,
      values:{area:i<400?'A':i<750?'B':'C',status:'available',x_m:i%20,y_m:Math.floor(i/20)}
    }));
    const reply=await post('reports',{reports},source.version);
    expect([reply.accepted,reply.duplicated,reply.quarantined]).toEqual([1000,0,0]);
  }
  const loadMs=Math.round(performance.now()-begin);
  const viewer=await browser.newPage();
  viewer.on('pageerror',e=>errors.push(e.name));
  try{
    await records(viewer,'viewer');
    const list=viewer.locator('[data-information-seq]');
    const button=(name:string)=>list.getByRole('button',{name,exact:true});
    const markers=list.locator('.map-point');
    const row=list.locator('.record-row[data-key="'+key(399)+'"]');
    const marker=list.locator('.map-point[data-key="'+key(399)+'"]');
    const areaCounts=async(delta:number)=>{
      await expect(list.locator('h2')).toHaveText(size+' matching records');
      for(const label of ['A · '+(size*.40-delta),'B · '+(size*.35+delta),'C · '+size*.25]){
        await expect(button(label)).toBeVisible();
      }
    };
    await areaCounts(0);
    await expect(markers).toHaveCount(200);
    await button('Next page').press('Enter');
    await expect(list.locator('.info-pager')).toContainText('Page 2 · 200 shown');
    await expect(marker).toBeVisible();
    expect(await list.locator('.record-row').count()).toBeLessThan(200);
    await marker.press('Enter');
    await expect(row).toHaveAttribute('aria-pressed','true');
    await expect(row).toContainText('Row 400 of '+size);
    await expect(row).toBeInViewport();
    const move={reports:[{source_id:source.id,native_id:'MOVE',business_key:key(399),quality:95,
      observed_at:new Date().toISOString(),values:{area:'B',status:'limited',x_m:37,y_m:99}}]};
    const accepted=await post('reports',move,source.version);
    expect([accepted.accepted,accepted.duplicated,accepted.quarantined]).toEqual([1,0,0]);
    await areaCounts(1);
    await expect(list.locator('.info-pager')).toContainText('Page 1 · 200 shown');
    await expect(viewer.getByText(/selected record is outside this page/)).toBeVisible();
    const duplicate=await post('reports',move,source.version);
    expect([duplicate.accepted,duplicate.duplicated,duplicate.quarantined]).toEqual([0,1,0]);
    await areaCounts(1);
    await button('B · '+(size*.35+1)).click();
    await expect(row).toHaveAttribute('aria-pressed','true');
    await expect(marker).toHaveAttribute('aria-pressed','true');
    await expect(marker).toHaveAttribute('data-status','limited');
    await expect(marker).toHaveAttribute('title',/37, 99 m$/);
    await expect(markers).toHaveCount(200);
    const search=viewer.getByRole('region',{name:'Filter live records'});
    await search.getByLabel('Business key').fill(key(size-1));
    await search.getByLabel('Area code').clear();
    await search.getByRole('button',{name:'Apply filters'}).click();
    await expect(list.locator('h2')).toHaveText('1 matching record');
    await expect(markers).toHaveCount(1);
    await expect(markers).toHaveAttribute('data-key',key(size-1));
    await search.getByRole('button',{name:'Clear filters'}).click();
    await areaCounts(1);
    await expect(markers).toHaveCount(200);
    // Time complete HTTP responses through JSON decoding. Keep these separate
    // from commit-to-paint and sustained-write measurements.
    const timings=await viewer.evaluate(async()=>{
      const headers={'X-Generation':new URL(location.href).searchParams.get('generation')!};
      const result=[];
      for(let i=0;i<25;i++){
        const t=performance.now();
        const response=await fetch('/api/v1'+location.pathname+'/snapshot?area=A&limit=200',{headers});
        if(!response.ok)throw Error('Snapshot returned '+response.status);
        const value=await response.json();
        result.push({ms:performance.now()-t,count:value.items.length,total:value.total,
          available:value.counts.available,more:!!value.next_cursor});
      }
      return result;
    });
    const expected=size*.4-1;
    expect(timings.every(v=>v.total===expected&&v.available===expected&&v.count===200&&v.more)).toBe(true);
    const elapsed=timings.map(v=>v.ms).sort((a,b)=>a-b);
    const p95=elapsed[Math.ceil(elapsed.length*.95)-1]!;
    checkResources();
    console.log('Population',JSON.stringify({browser:browser.version(),size,loadMs,minimumDisk,minimumRam,
      moved:[expected,size*.35+1,size*.25],readMs:timings.map(v=>Math.round(v.ms*100)/100),p95}));
    expect(errors).toEqual([]);
    expect(p95).toBeLessThanOrEqual(1000);
  }finally{
    await viewer.close();
  }
});
