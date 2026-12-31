import {test,expect,type Page} from '@playwright/test';
import { openAssignedExercises, openExercisePage } from '../landing';
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {cpus,platform,release,totalmem} from 'node:os';
import {resolve} from 'node:path';

test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_PROFILE_SYNC']!=='1',
  'Opt-in measurements require a disposable local candidate.');
test.use({trace:'off',screenshot:'off',video:'off'});

type Times={delivered?:number;applied?:number;paint?:number;received:number;hidden?:boolean};
type Sample={trial:number;session:number;ingestion:number;processing:number;persistence:number;
  admission:number|null;guard:number|null;sessionCommit:number|null;
  delivery:number|null;application:number|null;frames:number|null;visible:number|null;total:number|null;
  events:number;hidden:boolean};
declare global {
  interface Window { timings:Record<string,Times> }
}

function stats(numbers:number[]) {
  if (!numbers.length) return null;
  const v=numbers.slice().sort((a,b)=>a-b);
  const quantile=(p:number)=>v[Math.max(0,Math.ceil(v.length*p)-1)];
  return {count:v.length,median:(v[Math.floor((v.length-1)/2)]+v[Math.floor(v.length/2)])/2,
    p95:quantile(.95),p99:quantile(.99),maximum:v[v.length-1]};
}

async function instrument(page:Page,user:string) {
  // Read the application's real EventSource. Do not replace its responses or its onmessage.
  await page.addInitScript(()=>{
    window.timings={};
    const now=()=>performance.timeOrigin+performance.now();
    const Native=window.EventSource;
    window.EventSource=class extends Native {
      constructor(url:string|URL,init?:EventSourceInit){
        super(url,init);
        if(!this.url.includes('/information/stream'))return;
        this.addEventListener('message',event=>{
          const body=JSON.parse(event.data);
          if(!body.operation_id)return;
          const sample=window.timings[body.operation_id]??={received:0};
          sample.received++;
          if(sample.delivered!=null)return;
          sample.delivered=now();
          sample.hidden=document.hidden;
          const observer=new MutationObserver(()=>{
            const visible=document.querySelector('[data-information-seq="'+body.seq+'"]');
            const list=visible?.querySelector<HTMLElement>('.record-row[data-key="A-0001"]');
            const marker=visible?.querySelector<HTMLElement>('.map-point[data-key="A-0001"]');
            if(!list || !marker || !list.getClientRects().length || !marker.getClientRects().length ||
               marker.dataset['status']!==list.dataset['status'])return;
            observer.disconnect();
            sample.applied=now();
            requestAnimationFrame(()=>requestAnimationFrame(()=>{
              sample.paint=now();
              sample.hidden ||= document.hidden;
            }));
          });
          observer.observe(document.body,{attributes:true,subtree:true,characterData:true,childList:true});
          setTimeout(()=>observer.disconnect(),12000);
        });
      }
    };
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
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

test('profile actual information intake through visible list and map on five sessions',async({browser})=>{
  test.setTimeout(360_000);
  const users=['planning-planner','north-planner','planning-viewer','planning-reviewer','planning-owner'];
  const contexts=await Promise.all(users.map(()=>browser.newContext({viewport:{width:1440,height:900}})));
  const samples:Sample[]=[];
  const operations:string[]=[];
  const start=new Date().toISOString();
  const built=resolve(process.env['AIMI_E2E_WEB'] || 'dist/aimi/browser','index.html');
  const entryHash=createHash('sha256').update(readFileSync(built)).digest('hex');
  const iterations=Number(process.env['AIMI_PROFILE_SAMPLES']??20);
  expect(Number.isInteger(iterations)&&iterations>=5&&iterations<=500).toBeTruthy();
  const directory=resolve(process.env['AIMI_PROFILE_OUTPUT'] || '../artifacts');
  let completed=false;
  try {
    const pages=await Promise.all(contexts.map(c=>c.newPage()));
    const token=await instrument(pages[0],users[0]);
    for(let i=1;i<pages.length;i++)await instrument(pages[i],users[i]);
    const writer=pages[0];
    const request=async (path:string,data:Record<string,unknown>,version?:number)=>writer.evaluate(async args=>{
      const url=new URL(location.href);
      const headers:Record<string,string>={'Content-Type':'application/json','X-CSRF-Token':args.token,
        'X-Generation':url.searchParams.get('generation')!,'Idempotency-Key':crypto.randomUUID()};
      if(args.version)headers['If-Match']='"'+args.version+'"';
      const body=JSON.stringify(args.data);
      const started=performance.timeOrigin+performance.now();
      const response=await fetch('/api/v1'+url.pathname+'/'+args.path,{method:'POST',headers,body});
      if(!response.ok)throw new Error('Local profile failed '+response.status+' '+(await response.json()).code);
      const cuts=Object.fromEntries((response.headers.get('Server-Timing')??'').split(', ').map(x=>x.split(';dur=')));
      return {started,cuts,commit:Number(response.headers.get('X-Committed-At-Ms')),body:await response.json()};
    },{path,data,version,token});
    const source=await request('sources',{code:'PROFILE',name:'Capacity desk',adapter:'operator_v1',trust:95,interval_minutes:60});
    for(let trial=0;trial<iterations;trial++){
      const status=trial%2?'limited':'available';
      const reply=await request('reports',{reports:[{source_id:source.body.id,native_id:'P-'+trial,
        observed_at:new Date().toISOString(),business_key:'A-0001',quality:95,
        values:{area:'DESK',x_m:10,y_m:20,status}}]},source.body.version);
      expect(reply.body.accepted).toBe(1);
      const op=reply.body.operation_id;
      expect(typeof op).toBe('string');
      expect(operations).not.toContain(op);
      operations.push(op);
      expect(reply.commit).toBeGreaterThan(0);
      for(const stage of ['intake','processing','persistence']){
        expect(Number.isFinite(Number(reply.cuts[stage]))).toBe(true);
      }
      const duration=(key:string)=>{
        const raw=reply.cuts[key];
        if(raw==null)return null;
        const value=Number(raw);
        expect(Number.isFinite(value)&&value>=0).toBe(true);
        return value;
      };
      const breakdown={admission:duration('admission'),guard:duration('guard'),sessionCommit:duration('session')};
      await Promise.all(pages.map(async(page,session)=>{
        await page.waitForFunction(id=>window.timings[id]?.paint!=null,op,{timeout:7000}).catch(()=>undefined);
        const measured=await page.evaluate(id=>window.timings[id],op);
        samples.push({trial,session,...breakdown,ingestion:Number(reply.cuts['intake']),processing:Number(reply.cuts['processing']),
          persistence:Number(reply.cuts['persistence']),delivery:measured?.delivered==null?null:measured.delivered-reply.commit,
          application:measured?.applied==null||measured.delivered==null?null:measured.applied-measured.delivered,
          frames:measured?.paint==null||measured.applied==null?null:measured.paint-measured.applied,
          visible:measured?.paint==null||measured.delivered==null?null:measured.paint-measured.delivered,
          total:measured?.paint==null?null:measured.paint-reply.started,events:measured?.received??0,
          hidden:measured?.hidden??false});
        await expect(page.locator('.record-row[data-key="A-0001"]')).toHaveAttribute('data-status',status);
        await expect(page.locator('.map-point[data-key="A-0001"]')).toHaveAttribute('data-status',status);
      }));
    }
    // Include repeats received after the initial paint, through the last DOM checks.
    // Operation IDs stay inside this test and are never persisted in the report.
    await Promise.all(pages.map(async(page,session)=>{
      const counts=await page.evaluate(ids=>ids.map(id=>window.timings[id]?.received??0),operations);
      for(const sample of samples)if(sample.session===session)sample.events=counts[sample.trial];
    }));
    completed=true;
  } finally {
    const server=['ingestion','processing','persistence','admission','guard','sessionCommit'] as const;
    const stages=[...server,'delivery','application','frames','visible','total'] as const;
    const summary=Object.fromEntries(stages.map(k=>[k,stats(samples.filter(s=>s[k]!=null&&
      (!server.some(stage=>stage===k)||s.session===0)).map(s=>s[k]!))]));
    mkdirSync(directory,{recursive:true});
    const expected=iterations*users.length;
    // Separate slow commits from browser scheduling delays for each paired observation.
    // Missing deliveries, duplicates and hidden windows are never counted as passes.
    const late=samples.filter(s=>s.total!=null && s.total>=100);
    const worst=late.map(s=>{
      const stages={ingestion:s.ingestion,processing:s.processing,persistence:s.persistence,
        delivery:s.delivery??0,application:s.application??0,frames:s.frames??0};
      const longest=Object.entries(stages).sort((a,b)=>b[1]-a[1])[0][0];
      return {trial:s.trial,session:s.session,longest,total:s.total};
    });
    const withinBudget=samples.filter(s=>s.total!=null && s.total>=0 && s.total<100 && s.events===1 && !s.hidden);
    const report={browser:browser.version(),unit:'ms',sessions:users.length,expected,
      start,finished:new Date().toISOString(),indexSha256:entryHash,channel:process.env['AIMI_BROWSER']??browser.browserType().name(),
      logicalCpus:cpus().length,memoryBytes:totalmem(),system:[platform(),release()].join(' '),
      roles:['planner','planner','viewer','reviewer','decision owner'],viewport:[1440,900],
      writes:iterations,hidden:samples.filter(s=>s.hidden).length,
      breakdown:'Admission and guard overlap ingestion and processing. Session commit follows journal commit. Server metrics count each write once.',
      completed,unobserved:expected-samples.length,
      metLatencyTarget:completed && withinBudget.length===expected && samples.length===expected,
      clock:'Same host. Server monotonic stages rebased to request UTC. Browser performance.timeOrigin + now. Two frame callbacks after matching list and map DOM. Includes the first write.',
      missing:samples.filter(s=>s.total==null).length,duplicates:samples.filter(s=>s.events>1).length,
      breaches:late.length,lateObservations:worst,summary,samples};
    writeFileSync(resolve(directory,'information-latency.json'),JSON.stringify(report,null,2)+'\n');
    console.log('Information latency',JSON.stringify(summary),'missing',report.missing,'over budget',report.breaches);
    const cleanup=await Promise.allSettled(contexts.map(c=>c.close()));
    // A failed write or DOM assertion is already propagating. Preserve that
    // error instead of replacing it with the inevitable sample-count error.
    if(completed){
      for(const result of cleanup)if(result.status==='rejected')throw result.reason;
      expect(samples).toHaveLength(expected);
      expect(report.missing).toBe(0);
      expect(report.duplicates).toBe(0);
      expect(report.hidden).toBe(0);
      if(process.env['AIMI_ENFORCE_SYNC']==='1'){
        expect(report.metLatencyTarget,'Every list and map update must be visible in under 100 ms').toBe(true);
      }
    }
  }
});
