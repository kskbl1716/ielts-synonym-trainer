// Real built runtime + cloud IIFE. Only the Supabase transport/auth boundary is mocked.
const fs=require('fs'),path=require('path'),assert=require('assert');
const {chromium}=require('playwright');
const origin='http://127.0.0.1:9394';
async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext();const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await context.addInitScript(()=>{
    const base=()=>({stats:{},daily:{date:'',count:0},streak:0,lastDate:'',wordbook:[]});
    if(!localStorage.getItem('cloud-qa-seeded')){localStorage.setItem('ielts-syn-trainer-v1',JSON.stringify({...base(),wordbook:['guest-only']}));localStorage.setItem('cloud-qa-seeded','1');}
    const clone=x=>JSON.parse(JSON.stringify(x));let authCallback=()=>{};
    const mock={rows:{A:{data:{...base(),wordbook:['A-only']},updated_at:'2026-10-25T00:00:00.000Z'},B:{data:base(),updated_at:'2026-10-25T00:00:00.000Z'}},reads:[],writes:[],holdA:false,releaseA:null,
      emit(id){authCallback(id?'SIGNED_IN':'SIGNED_OUT',id?{user:{id,email:id+'@example.invalid'}}:null);}};
    window.__cloudMock=mock;window.__SUPA_CONFIG__={url:location.origin,anon:'synthetic-public-config'};
    window.supabase={createClient:()=>({auth:{onAuthStateChange(cb){authCallback=cb;},getSession:()=>Promise.resolve({data:{session:null}})},from:()=>{
      const request={kind:'read'};const q={select(){return q;},eq(k,v){request[k]=v;return q;},
        async maybeSingle(){mock.reads.push(clone(request));if(request.user_id==='A'&&mock.holdA){const snapshot=clone(mock.rows.A);await new Promise(resolve=>mock.releaseA=resolve);return {data:snapshot,error:null};}return {data:mock.rows[request.user_id]?clone(mock.rows[request.user_id]):null,error:null};},
        update(payload){request.kind='update';request.payload=clone(payload);return q;},insert(payload){request.kind='insert';request.payload=clone(payload);request.user_id=payload.user_id;return q;},
        then(resolve,reject){return Promise.resolve().then(()=>{mock.writes.push(clone(request));const old=mock.rows[request.user_id];
          if(request.kind==='insert'&&old)return {error:{code:'23505'}};
          if(request.kind==='update'&&(!old||old.updated_at!==request.updated_at))return {data:[],error:null};
          mock.rows[request.user_id]=clone(request.payload);return {data:[{updated_at:request.payload.updated_at}],error:null};}).then(resolve,reject);}
      };return q;
    }})};
  });
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
    if(url.pathname==='/supabase.js')return route.fulfill({contentType:'text/javascript',body:'/* synthetic SDK injected before application startup */'});
    if(url.pathname==='/auth/v1/settings')return route.fulfill({contentType:'application/json',body:'{}'});
    if(url.pathname.startsWith('/assets/')){const rel=url.pathname.slice(1);const assetsRoot=path.resolve('outputs','assets');const target=path.resolve('outputs',rel);if(!target.startsWith(assetsRoot+path.sep)||!fs.existsSync(target))return route.abort();return route.fulfill({body:fs.readFileSync(target),contentType:rel.endsWith('.js')?'text/javascript':rel.endsWith('.json')?'application/json':'text/plain'});}
    const file=url.pathname==='/'?'index.html':url.pathname.slice(1);if(!['index.html','favicon.svg','robots.txt'].includes(file))return route.abort();
    const target=path.resolve('outputs',file);if(!fs.existsSync(target))return route.abort();
    return route.fulfill({body:fs.readFileSync(target),contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':'image/svg+xml'});
  });
  const checks=[];
  try{
    await page.goto(origin+'/#/settings');await page.waitForFunction(()=>window.__ieltsStorageHydrated===true&&typeof switchProgressNamespace==='function'&&typeof acceptProgressState==='function'&&window.__cloudMock);
    assert.deepEqual(await page.evaluate(()=>state.wordbook),['guest-only']);
    await page.evaluate(()=>window.__cloudMock.emit('A'));
    await page.waitForFunction(()=>window.__cloudMock.writes.some(r=>r.user_id==='A'));
    assert.deepEqual(await page.evaluate(()=>state.wordbook),['A-only']);
    assert.equal(await page.evaluate(()=>DB_KEY),'ielts-syn-trainer-v1:user:A');
    checks.push('real runtime switches to isolated account namespace, excluding legacy guest');
    await page.evaluate(()=>window.__cloudMock.emit(null));assert.deepEqual(await page.evaluate(()=>state.wordbook),['guest-only']);
    checks.push('logout restores unchanged legacy guest data');
    await page.evaluate(()=>window.__cloudMock.emit('B'));await page.waitForFunction(()=>window.__cloudMock.writes.some(r=>r.user_id==='B'));
    assert.deepEqual(await page.evaluate(()=>state.wordbook),[]);
    assert.equal(await page.evaluate(()=>progressNamespaceRead('ielts-syn-trainer-v1:user:B').wordbook.includes('A-only')),false);
    checks.push('real A→guest→empty B contains no A or guest progress');
    await page.evaluate(()=>{state.wordbook.push('B-saved');saveState();});
    await page.waitForFunction(()=>window.__cloudMock.rows.B.data.wordbook.includes('B-saved'));
    await page.evaluate(()=>window.__cloudMock.emit(null));await page.evaluate(()=>window.__cloudMock.emit('B'));
    assert.deepEqual(await page.evaluate(()=>state.wordbook),['B-saved']);
    checks.push('real saveState commits metadata, syncs, and survives namespace reload');
    await page.evaluate(()=>{window.__cloudMock.holdA=true;window.__cloudMock.emit('A');});
    await page.waitForFunction(()=>typeof window.__cloudMock.releaseA==='function');
    await page.evaluate(()=>window.__cloudMock.emit('B'));await page.waitForFunction(()=>document.getElementById('user-email').textContent.includes('B@example.invalid'));
    await page.evaluate(()=>window.__cloudMock.releaseA());
    await page.waitForFunction(()=>document.getElementById('cloud-card').textContent.includes('上次同步'));
    assert.deepEqual(await page.evaluate(()=>state.wordbook),['B-saved']);
    assert.equal(await page.evaluate(()=>window.__cloudMock.rows.B.data.wordbook.includes('A-only')),false);
    checks.push('real cloud IIFE discards held A read after B login');
    await page.reload();await page.waitForFunction(()=>window.__ieltsStorageHydrated===true&&typeof switchProgressNamespace==='function'&&window.__cloudMock);
    assert.deepEqual(await page.evaluate(()=>state.wordbook),['guest-only']);
    await page.evaluate(()=>window.__cloudMock.emit('B'));assert.deepEqual(await page.evaluate(()=>state.wordbook),['B-saved']);
    await page.waitForFunction(()=>window.__cloudMock.rows.B.data.wordbook.includes('B-saved'));
    checks.push('full page reload restores guest and subsequently persisted B namespace without cross-account merge');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({passed:checks.length,checks,pageErrors:errors,networkRequests:0,realAccounts:0,runtime:'actual built index.html + ProgressState + namespace/save/accept; SDK transport only mocked'},null,2));
  }finally{await context.close();await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
