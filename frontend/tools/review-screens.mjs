// Build a self-contained local review gallery from disposable Playwright screenshots.
import { chromium } from '@playwright/test';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [output,before,after] = process.argv.slice(2);
if (!output || !before || !after) throw Error('Pass a new gallery directory and the before and after capture directories.');
await mkdir(output,{recursive:false});
const files=new Map();
for(const [version,source] of [['before',before],['after',after]]) {
  await mkdir(join(output,version));
  for(const file of (await readdir(source)).sort()) {
    const hit=/^([a-z0-9-]+)-(\d+)\.png$/.exec(file);
    if(!hit) continue;
    const [_,screen,w]=hit;
    const group=Number(w)<600?'mobile':'desktop';
    const key=screen+' · '+group;
    if(!files.has(key)) files.set(key,{screen,group});
    const target=files.get(key);
    if (target[version]) throw Error('Duplicate '+key+' '+version);
    target[version]=version+'/'+file;
    await copyFile(join(source,file),join(output,version,file));
  }
}
const rows=Array.from(files.entries()).sort(([a],[b])=>a.localeCompare(b));
const css='<style>*{box-sizing:border-box}body{font:15px/1.5 system-ui;margin:0 auto;background:#0a101c;color:#f1f5fc;max-width:1920px;padding:22px}h1,h2{margin:0}h2{font-size:18px;text-transform:capitalize;margin:16px 0}a{color:#53e4cd}nav{display:flex;flex-wrap:wrap;gap:6px 16px}section{border-top:1px solid #34445c;margin:22px auto;scroll-margin-top:12px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}img{display:block;max-width:100%;margin:8px auto;border:1px solid #33465f}figure{margin:0;min-width:0}figcaption{color:#a5b3c9}.sheet{display:grid;gap:14px;grid-template-columns:repeat(3,minmax(0,1fr));padding:14px}.sheet img{max-height:640px;object-fit:contain} @media(max-width:740px){.pair{grid-template-columns:1fr}}</style>';
const head='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Digital Twin visual review</title>'+css;
const image=(file,caption)=>'<figure><figcaption>'+caption+'</figcaption>'+(file?'<a href="'+file+'"><img alt="'+caption+'" src="'+file+'"></a>':'No corresponding capture')+'</figure>';
const body='<h1 id="index">Digital Twin · Visual review</h1><p>Disposable exercise accounts. Select a screenshot for the original size. The archived interface and current build use separate test stores. Times, identifiers and computed results can differ.</p><nav>'+
  rows.map(([name],i)=>'<a href="#s'+i+'">'+name+'</a>').join('')+'</nav>'+
  rows.map(([name,item],i)=>'<section id="s'+i+'"><h2>'+name.replaceAll('-',' ')+' · <a href="#index">Index</a></h2><div class="pair">'+image(item.before,'Earlier build')+image(item.after,'Updated build')+'</div></section>').join('');
await writeFile(join(output,'index.html'),head+'<body>'+body+'</body></html>');
const browser=await chromium.launch({channel:process.env.AIMI_BROWSER||'chrome',headless:true});
try {
  const page=await browser.newPage({viewport:{width:1440,height:800}});
  for(const version of ['before','after']) {
    const images=rows.filter(([,item])=>item[version]);
    for(let i=0;i<images.length;i+=6) {
      const sheet=join(output,version+'-'+(1+i/6));
      await writeFile(sheet+'.html',head+'<body class="sheet">'+images.slice(i,i+6).map(([name,item])=>image(item[version],name)).join('')+'</body></html>');
      await page.goto(pathToFileURL(resolve(sheet+'.html')).href);
      if(!await page.evaluate(()=>Array.from(document.images).every(im=>im.complete && im.naturalWidth>0))) throw Error('Image failed to load.');
      await page.screenshot({path:sheet+'.png',fullPage:true});
    }
    console.log(version,images.length,'captures',new Set(images.map(([,item])=>item.screen)).size,'distinct named views');
  }
} finally { await browser.close(); }
