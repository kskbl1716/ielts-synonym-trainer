'use strict';
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{chromium}=require('playwright'),P=require('./progress-state.js');
const root=path.resolve(__dirname,'..'),out=process.env.QA_OUTPUT||path.resolve(root,'../../outputs/ielts-live-audit/fixes/import');fs.mkdirSync(out,{recursive:true});
const origin='http://progress-audit.local',key='ielts-syn-trainer-v1';
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});const checks=[],errors=[];const pass=s=>{checks.push(s);console.log('PASS '+s)};
async function setup(seed){const c=await browser.newContext({timezoneId:'America/New_York',viewport:{width:1280,height:1000},acceptDownloads:true});await c.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(u.pathname.startsWith('/assets/')){const ar=path.resolve(root,'outputs','assets'),tp=path.resolve(root,'outputs',u.pathname.slice(1));if(!tp.startsWith(ar+path.sep)||!fs.existsSync(tp))return r.abort();return r.fulfill({body:fs.readFileSync(tp),contentType:tp.endsWith('.js')?'text/javascript':tp.endsWith('.json')?'application/json':'text/plain'});}const file=u.pathname==='/'?'index.html':null;return file?r.fulfill({body:fs.readFileSync(path.join(root,'outputs',file)),contentType:'text/html'}):r.abort()});await c.addInitScript(({key,seed})=>{localStorage.setItem('ielts-onboard-v1','1');if(seed&&!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed));},{key,seed});const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(origin);await p.waitForFunction(()=>window.__ieltsStorageHydrated===true&&typeof state==='object'&&typeof importProgress==='function');return {c,p};}
async function readyReload(p){await p.reload();await p.waitForFunction(()=>window.__ieltsStorageHydrated===true);}
async function openSettings(p){await p.locator('.tab[data-view="stats"]').click();await p.locator('.subtab[data-view="settings"]').click();await p.locator('.set-tab[data-set-tab="data"]').click();}
async function imp(p,raw){await openSettings(p);p.once('dialog',d=>d.accept());await p.locator('#set-import-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(typeof raw==='string'?raw:JSON.stringify(raw))});await p.waitForFunction(()=>/导入/.test(document.querySelector('#toast').textContent));}
try{
// A committed recovery log is authoritative even if the optional boot cache is full.
{
  const {c,p}=await setup();
  const result=await p.evaluate(async()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k.endsWith(':boot'))throw Error('boot cache full');
      set.call(this,k,v);
    };
    const ok=replaceProgressState({...defaultState(),wordbook:['thesis']});
    Storage.prototype.setItem=set;
    await window.__ieltsSyncOutbox.flush(DB_KEY);
    return [ok,state.wordbook.slice()];
  });
  await readyReload(p);
  const disk=await p.evaluate(()=>state.wordbook.slice());
  assert.deepEqual([...result,disk],[true,['thesis'],['thesis']]);
  pass('boot cache failure preserves one consistent replacement before and after reload');
  await c.close();
}
{
  const {c,p}=await setup();
  const scores=await p.evaluate(()=>{
    for(const [w,input] of [['blood pressure','bloodpressure'],['café','caf'],['air conditioning',' AIR   conditioning '],['thesis','the1sis']]){
      prac={type:'dict',score:0,answered:false,wrongs:[]};
      renderDict({w,c:'释义',s:[],k:w,e:w});
      document.querySelector('#dict-input').value=input;
      document.querySelector('#dict-check').click();
      checkDict();
    }
    return [state.dayStats[todayStr()],state.wordbook.slice()];
  });
  assert.deepEqual(scores,[{n:4,c:1,w:3},['blood pressure','café','thesis']]);
  await readyReload(p);
  assert.deepEqual(await p.evaluate(()=>state.dayStats[todayStr()]),scores[0]);
  pass('dictation preserves word boundaries, accent and digits, and scores once');
  await c.close();
}
{
  const {c,p}=await setup();
  await p.evaluate(()=>{ recordAnswer('original',true); });
  p.once('dialog',d=>d.dismiss());
  await p.locator('#import-file').setInputFiles({name:'cancel.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(P.defaults()))});
  await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('取消'));
  await readyReload(p);
  assert.equal(await p.evaluate(()=>state.stats.original.seen),1);
  pass('cancel import preserves current records');
  await c.close();
}
for(const id of ['set-reset','reset-all']){
  const {c,p}=await setup();
  const retained=await p.evaluate(async id=>{
    window.confirm=()=>true;
    let release;
    window.__ieltsStorageReady=new Promise(resolve=>{ release=resolve; });
    document.getElementById(id).click();
    if(!switchProgressNamespace('other'))throw Error('switch failed');
    recordAnswer('other',true);
    release();
    await new Promise(resolve=>setTimeout(resolve,50));
    await window.__ieltsSyncOutbox.flush(DB_KEY);
    return state.stats.other?.seen;
  },id);
  assert.equal(retained,1);
  pass(id+' cannot reset a different account after waiting for storage');
  await c.close();
}
{
  const {c,p}=await setup();
  assert.equal(await p.evaluate(()=>{
    const actual=Date;
    try{
      window.Date=class extends actual {
        constructor(...args){super(...(args.length ? args : ['2026-11-01T23:30:00-05:00']));}
      };
      state.checkins=['2026-10-31','2026-11-01'];
      return checkinStreak();
    }finally{window.Date=actual;}
  }),2);
  pass('consecutive check-ins count calendar days across a 25-hour day');
  await c.close();
}
{
  const {c,p}=await setup();
  assert.deepEqual(await p.evaluate(()=>{
    const csv=Array.from({length:5001},(_,i)=>'word'+i+',测试').join('\n');
    return [importCustomBook('large.csv',csv),importCustomBook('long.csv','x'.repeat(10001)+',测试'),loadCustomBooks().length];
  }),[false,false,0]);
  pass('oversize custom books are rejected without a silent partial import');
  await c.close();
}
// Existing legacy records get an untouched recovery copy before first new write.
{const legacy=P.defaults();legacy.stats.thesis={seen:9,correct:8,wrong:1};legacy.wordbook=['thesis'];const {c,p}=await setup(legacy);assert.deepEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k+':legacy-backup')),key),legacy);const before=await p.evaluate(()=>JSON.stringify(state));await imp(p,{wordbook:[],stats:{thesis:null},daily:{date:'',count:0}});assert.equal(await p.evaluate(()=>JSON.stringify(state)),before);assert((await p.locator('#toast').textContent()).includes('导入失败'));await readyReload(p);assert.equal(await p.evaluate(()=>state.stats.thesis.seen),9);pass('legacy recovery copy; invalid nested backup cannot overwrite existing records');await c.close();}
// Invalid metadata cannot bypass clean-looking top-level state validation.
{const {c,p}=await setup();const before=await p.evaluate(()=>JSON.stringify(state));const bad=P.migrate(P.defaults());bad._progress.cells['["review","thesis"]']={value:null,clock:[100,0,'x']};await imp(p,bad);assert.equal(await p.evaluate(()=>JSON.stringify(state)),before);pass('malformed sync metadata rejected without changing memory or durable progress');await c.close();}
// Entire import stays atomic when the single primary write fails.
{const {c,p}=await setup();await p.evaluate(()=>{recordAnswer('thesis',true);window.__set=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Quota exceeded','QuotaExceededError')};});const before=await p.evaluate(()=>JSON.stringify(state));const imported=P.defaults();imported.stats.delve={seen:2,correct:2,wrong:0};await imp(p,imported);assert.equal(await p.evaluate(()=>JSON.stringify(state)),before);assert(!(await p.locator('#toast').textContent()).includes('成功'));await p.evaluate(()=>Storage.prototype.setItem=window.__set);await readyReload(p);assert.equal(await p.evaluate(()=>state.stats.thesis.seen),1);assert.equal(await p.evaluate(()=>state.stats.delve),undefined);pass('quota failure during import keeps previous state and never reports success');await c.close();}
// Normal metadata export/import, lawful font extremes, prototype word, apply settings now.
{const {c,p}=await setup();await p.evaluate(()=>{recordAnswer('prototype',true);state.starred=['prototype'];state.settings.theme='light';state.settings.font='xl';saveState();refreshProgressViews();});await openSettings(p);const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#set-export').click()]);const file=path.join(out,'synthetic-progress-backup.json');await d.saveAs(file);const backup=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(backup.stats.prototype.seen,1);assert(backup._progress);await p.evaluate(()=>{replaceProgressState(defaultState());refreshProgressViews();});await imp(p,backup);assert.equal(await p.evaluate(()=>state.stats.prototype.seen),1);assert.deepEqual(await p.evaluate(()=>state.starred),['prototype']);assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'light');assert.equal(await p.evaluate(()=>document.documentElement.dataset.font),'xl');await readyReload(p);assert.equal(await p.evaluate(()=>state.stats.prototype.seen),1);pass('real export/import preserves metadata, prototype word and applies light/xl immediately');await c.close();}
// Both renderers begin with the same snapshot and independently answer in parallel.
{const {c,p}=await setup();const q=await c.newPage();await q.goto(origin);await q.waitForFunction(()=>window.__ieltsStorageHydrated===true);assert.notEqual(await p.evaluate(()=>PROGRESS_WRITER),await q.evaluate(()=>PROGRESS_WRITER));await Promise.all([p.evaluate(()=>{for(let i=0;i<8;i++)recordAnswer('thesis',true);recordAnswer('delve',true);}),q.evaluate(()=>{for(let i=0;i<8;i++)recordAnswer('thesis',true);recordAnswer('regent',false);})]);await Promise.all([readyReload(p),readyReload(q)]);for(const page of [p,q]){await page.waitForFunction(()=>state.stats.thesis&&state.stats.thesis.seen===16);assert.equal(await page.evaluate(()=>state.stats.delve.seen),1);assert.equal(await page.evaluate(()=>state.stats.regent.wrong),1);assert.equal(await page.evaluate(()=>state.daily.count),18);assert.equal(await page.evaluate(()=>state.dayStats[todayStr()].n),18);}pass('two real pages: simultaneous same/different-word answers retain all 18 events after reload');await c.close();}
// opener copies sessionStorage: that must never duplicate the writer/journal identity.
{const {c,p}=await setup();await p.evaluate(()=>sessionStorage.setItem('copied-marker','copied'));const [q]=await Promise.all([p.waitForEvent('popup'),p.evaluate(()=>window.open('/','_blank'))]);await q.waitForLoadState();await q.waitForFunction(()=>window.__ieltsStorageHydrated===true&&typeof state==='object');assert.equal(await q.evaluate(()=>sessionStorage.getItem('copied-marker')),'copied');assert.notEqual(await p.evaluate(()=>PROGRESS_WRITER),await q.evaluate(()=>PROGRESS_WRITER));await Promise.all([p.evaluate(()=>recordAnswer('prototype',true)),q.evaluate(()=>recordAnswer('prototype',true))]);await readyReload(p);await p.waitForFunction(()=>state.stats.prototype&&state.stats.prototype.seen===2);pass('window.open with cloned sessionStorage still has unique writers and retains both answers');await c.close();}
// Quota during answer retains the complete event for export and retries exactly once.
{const {c,p}=await setup();await p.evaluate(()=>{window.__set=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Quota exceeded','QuotaExceededError')};recordAnswer('prototype',false);});assert.equal(await p.evaluate(()=>state.stats.prototype.wrong),1);assert.equal(await p.evaluate(()=>state.review.prototype.lapses),1);assert.equal(await p.evaluate(()=>state.dayStats[todayStr()].n),1);assert.equal(await p.evaluate(()=>progressDirtyPending),true);assert.equal(await p.evaluate(()=>switchProgressNamespace('blocked-user')),false);await p.evaluate(()=>{Storage.prototype.setItem=window.__set;if(!saveState())throw Error('retry failed')});await readyReload(p);assert.equal(await p.evaluate(()=>state.stats.prototype.wrong),1);assert.equal(await p.evaluate(()=>state.dayStats[todayStr()].n),1);pass('quota answer retains a complete pending event; retry saves once and reload preserves it');await c.close();}
// Namespace and delayed file boundaries: no data from A can be imported into B.
{const {c,p}=await setup();const candidate=P.defaults();candidate.stats.thesis={seen:2,correct:2,wrong:0};await p.evaluate(raw=>{window.__reader=FileReader;window.FileReader=class{readAsText(){window.__pending=this;}};importProgress(new File([raw],'a.json'));switchProgressNamespace('B');window.__pending.result=raw;window.__pending.onload();},JSON.stringify(candidate));assert.equal(await p.evaluate(()=>state.stats.thesis),undefined);assert((await p.locator('#toast').textContent()).includes('账号已切换'));await p.evaluate(()=>{FileReader=window.__reader;recordAnswer('regent',true);switchProgressNamespace(null)});assert.equal(await p.evaluate(()=>state.stats.regent),undefined);await p.evaluate(()=>switchProgressNamespace('B'));assert.equal(await p.evaluate(()=>state.stats.regent.seen),1);pass('delayed file read cancels across account changes; namespaces remain isolated');await c.close();}
assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'progress-results.json'),JSON.stringify({checks,errors,checksCount:checks.length},null,2));console.log(JSON.stringify({checks:checks.length,errors}));
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
