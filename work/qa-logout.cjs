'use strict';
// Run after build. The browser uses real IndexedDB and synthetic auth, without a server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright-core');
const origin = 'http://127.0.0.1:9394';
async function main(){
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {channel:'chrome'});
  try {
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    await page.context().route('**/*', route=>{
      const u = new URL(route.request().url());
      if(u.origin !== origin) return route.abort();
      if(u.pathname === '/') return route.fulfill({path:'outputs/index.html',contentType:'text/html'});
      if(u.pathname === '/auth/v1/settings') return route.fulfill({json:{}});
      if(/^\/assets\/[\w.-]+$/.test(u.pathname) && fs.existsSync('outputs'+u.pathname))
        return route.fulfill({path:'outputs'+u.pathname});
      return route.abort();
    });
    await page.context().addInitScript(()=>{
      window.signOutCalls=0;
      let session=null;
      window.__SUPA_CONFIG__ = {url:location.origin,anon:'synthetic'};
      window.supabase = {createClient:()=>({
        auth:{
          signInWithPassword:()=>new Promise(resolve=>{window.submissions++;window.finishLogin=resolve;}),
          resetPasswordForEmail:()=>new Promise(resolve=>{window.resets++;window.finishForgot=resolve;}),
          signOut:async()=>{signOutCalls++;},getSession:async()=>({data:{session}}),onAuthStateChange(cb){
          window.emitAuth = id=>{
            session=id?{user:{id,email:id+'@example.invalid'}}:null;
            cb(id?'SIGNED_IN':'SIGNED_OUT',session);
          };
        }},
        from(){ const q = {select:()=>q,eq:()=>q,maybeSingle:()=>new Promise(()=>{})}; return q; }
      })};
      window.notices = [];
      // Force the application to reconcile on disk without relying on message delivery.
      if(!location.search.includes('live=1')){
        window.BroadcastChannel=undefined;
        window.addEventListener('storage',e=>e.stopImmediatePropagation(),true);
      }
      window.Notification = class {
        static permission='granted';
        constructor(title, opts){ notices.push(opts.body); }
      };
    });
    async function login(id,tab=page){
      await tab.evaluate(async id=>{
        await window.__ieltsStorageReady;
        emitAuth(id);
        await window.__ieltsWaitNamespaceReady();
      },id);
    }
    await page.goto(origin);
    assert.deepEqual(await page.evaluate(async()=>{
      await window.__ieltsStorageReady;
      const email=document.getElementById('lm-email'),pass=document.getElementById('lm-pass'),msg=document.getElementById('lm-msg');
      email.value='old@example.invalid';pass.value='synthetic';msg.textContent='private';
      emitAuth('form');emitAuth(null);
      return [email.value,pass.value,msg.textContent];
    }),['','','']);
    console.log('PASS login fields and messages cleared across identities');
    assert.deepEqual(await page.evaluate(async()=>{
      window.submissions=window.resets=0;
      const pass=document.getElementById('lm-pass');
      document.getElementById('lm-email').value='test@example.invalid';
      pass.value='synthetic';
      for(let i=0;i<2;i++) pass.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
      finishLogin({error:{message:'cancelled'}});
      await Promise.resolve();
      const button=document.getElementById('lm-forgot');
      button.click();button.click();
      finishForgot({});
      await Promise.resolve();
      return [submissions,resets,button.disabled,document.getElementById('lm-submit').disabled];
    }),[1,1,false,false]);
    console.log('PASS pending login and recovery submissions are not repeated');
    await login('logout-button');
    await page.evaluate(()=>document.getElementById('logout-btn').click());
    await page.waitForFunction(()=>DB_KEY===PROGRESS_GUEST_KEY && !window.__CURRENT_USER_EMAIL__);
    console.log('PASS successful logout clears identity even without SDK callback');
    // Check the bundled SDK with synthetic sessions and an offline transport.
    const sdk=fs.readdirSync('outputs/assets').find(name=>/^supabase[.].*[.]js$/.test(name));
    const probe=await browser.newPage();
    const cloudSource=fs.readFileSync('work/cloud.js','utf8');
    await probe.addScriptTag({content:"var OPS_TABLE='user_progress_ops';"+
      cloudSource.slice(cloudSource.indexOf('function canIncrementalClient'),cloudSource.indexOf('function validateOpPayload'))});
    await probe.addScriptTag({path:'outputs/assets/'+sdk});
    assert(await probe.evaluate(async()=>{
      let pinned=false,calls=0;
      const client=window.supabase.createClient('https://synthetic.invalid','synthetic',{
        accessToken:async()=>'new-session',
        global:{fetch:async(url,opts)=>{
          calls++;
          pinned=new Headers(opts.headers).get('Authorization')==='Bearer original-session';
          return new Response('{}',{headers:{'Content-Type':'application/json'}});
        }}
      });
      if(!canIncrementalClient(client) || calls) return false;
      await client.rpc('push_progress_ops',{p_ops:[]}).setHeader('Authorization','Bearer original-session');
      return pinned && calls===1;
    }));
    await probe.close();
    console.log('PASS bundled SDK keeps the upload bound to its original session');
    // Two documents share the physical DB. A must not depend on receiving B's broadcast.
    const peer=await page.context().newPage();
    peer.on('pageerror',e=>errors.push(e.message));
    await peer.goto(origin);
    await login('missed');
    await login('missed',peer);
    await page.evaluate(async()=>{
      recordAnswer('missed',true);
      await window.__ieltsSyncOutbox.flush(DB_KEY);
      await window.__ieltsSyncOutbox.setCursor(DB_KEY,1,true);
    });
    const position=()=>peer.evaluate(async()=>[
      (await window.__ieltsSyncOutbox.getCursor(DB_KEY)).seq, state.stats.missed?.seen||0
    ]);
    assert.deepEqual(await position(),[0,0]);
    await peer.reload(); await login('missed',peer);
    assert.deepEqual(await position(),[1,1]);
    console.log('PASS a shared cursor never skips rows absent from this tab');
    await login('shared');
    await page.evaluate(async()=>{
      state.stats.shared={seen:10,correct:8,wrong:2};
      saveState();
      await window.__ieltsSyncOutbox.flush(DB_KEY);
    });
    await login('shared',peer);
    await login('shared');
    const abortProgress=()=>page.evaluate(()=>{
      const tx=IDBDatabase.prototype.transaction;
      window.resumeWrites=()=>{IDBDatabase.prototype.transaction=tx;};
      IDBDatabase.prototype.transaction=function(stores,mode,...rest){
        const t=tx.call(this,stores,mode,...rest);
        if(mode==='readwrite' && Array.from(stores).includes('words')) queueMicrotask(()=>t.abort());
        return t;
      };
    });
    await abortProgress();
    await page.evaluate(()=>{
      const snapshot=defaultState();
      for(let i=0;i<1100;i++) snapshot.stats['seed'+i]={seen:2,correct:1,wrong:1};
      snapshot.stats.shared={seen:10,correct:8,wrong:2};
      if(!replaceProgressState(snapshot)) throw Error('snapshot');
      state.stats.shared={seen:11,correct:9,wrong:2};
      saveState();
      emitAuth(null);
    });
    await page.waitForFunction(()=>window.__progressLocked && !_pendingIdbSaves);
    await peer.evaluate(async()=>{
      state.stats.shared={seen:11,correct:8,wrong:3};
      state.wordbook.push('peer-only');
      if(!saveState()) throw Error('peer save');
      await window.__ieltsSyncOutbox.list(DB_KEY);
    });
    await page.evaluate(()=>resumeWrites());
    await page.getByRole('button',{name:/重试本机存储/}).click();
    await page.waitForFunction(()=>!window.__progressLocked && !_pendingIdbSaves);
    await peer.close();
    await page.reload(); await login('shared');
    const merged=await page.evaluate(async()=>{
      const ops=await window.__ieltsSyncOutbox.list(DB_KEY);
      return [state.wordbook.includes('peer-only'),state.stats.shared,state.stats.seed999,
        ops.some(o=>JSON.stringify(o.payload).includes('peer-only')),ops.length===new Set(ops.map(o=>o.opId)).size];
    });
    assert.deepEqual(merged,[true,{seen:12,correct:9,wrong:3},{seen:2,correct:1,wrong:1},true,true]);
    console.log('PASS two tabs: stale snapshot retry, peer outbox and exact counters');

    // Simulate a crash between the progress journal and the outbox write.
    for(const mode of ['answer','replace']){
      const account='wal-'+mode;
      await login(account);
      await abortProgress();
      const id=await page.evaluate(mode=>{
        const set=Storage.prototype.setItem;
        Storage.prototype.setItem=function(k,v){
          if(k.includes(':opwal:'))throw Error('quota');
          return set.call(this,k,v);
        };
        const source=mode==='answer'?state:defaultState();
        source.stats.recovered={seen:1,correct:1,wrong:0};
        if(!(mode==='answer'?saveState():replaceProgressState(source)))throw Error('save failed');
        const journal=Object.keys(localStorage).find(k=>k.startsWith(DB_KEY+':wal:'));
        return JSON.parse(localStorage.getItem(journal))[0].sync.opId;
      },mode);
      await page.waitForFunction(()=>!_pendingIdbSaves);
      await page.reload();await login(account);
      assert.deepEqual(await page.evaluate(async()=>{
        const ob=window.__ieltsSyncOutbox;
        const ops=await ob.list(DB_KEY);
        await ob.ack(DB_KEY,ops.map(o=>o.opId));
        return [state.stats.recovered.seen,ops.map(o=>o.opId)];
      }),[1,[id]]);
      await page.reload();await login(account);
      assert.deepEqual(await page.evaluate(async()=>[state.stats.recovered.seen,
        (await window.__ieltsSyncOutbox.list(DB_KEY)).length]),[1,0]);
    }
    console.log('PASS partial WAL recovery preserves the original ID after reload');

    await login('bootstrap');
    assert.deepEqual(await page.evaluate(async()=>{
      const ob=window.__ieltsSyncOutbox,put=IDBObjectStore.prototype.put,set=Storage.prototype.setItem;
      let failed=false;
      try{
        Storage.prototype.setItem=function(k,v){
          if(k.includes(':opwal:'))throw Error('quota');
          return set.call(this,k,v);
        };
        IDBObjectStore.prototype.put=function(row,...args){
          const r=put.call(this,row,...args);
          if(row.k?.[0]==='sync_op') queueMicrotask(()=>this.transaction.abort());
          return r;
        };
        await ob.enqueue(DB_KEY,'bootstrap',state._progress);
        await ob.setCursor(DB_KEY,9,true);
      }catch{failed=true;}
      finally{IDBObjectStore.prototype.put=put;Storage.prototype.setItem=set;}
      const before=[failed,(await ob.getCursor(DB_KEY)).bootstrapped,(await ob.list(DB_KEY)).length];
      const op=await ob.enqueue(DB_KEY,'bootstrap',state._progress);
      const del=IDBObjectStore.prototype.delete;
      let rejected=false;
      try{
        IDBObjectStore.prototype.delete=function(key){
          const r=del.call(this,key);
          if(key[0]==='sync_op')queueMicrotask(()=>this.transaction.abort());
          return r;
        };
        await ob.ack(DB_KEY,[op.opId]);
      }catch{rejected=true;}finally{IDBObjectStore.prototype.delete=del;}
      const left=(await ob.list(DB_KEY)).length;
      await ob.ack(DB_KEY,[op.opId]);
      return [...before,rejected,left,(await ob.list(DB_KEY)).length];
    }),[true,false,0,true,1,0]);
    console.log('PASS bootstrap and acknowledgement wait for durable storage');

    await login('cursor');
    await abortProgress();
    const checkCursor=()=>page.evaluate(async()=>{
      const ob=window.__ieltsSyncOutbox;
      try { await ob.setCursor(DB_KEY,120,true); } catch {}
      return (await ob.getCursor(DB_KEY)).seq;
    });
    await page.evaluate(()=>{
      const incoming=defaultState();
      incoming.wordbook.push('pulled');
      if(!acceptProgressState(incoming)) throw Error('accept');
    });
    assert.equal(await checkCursor(),0);
    await page.evaluate(()=>resumeWrites());
    await page.evaluate(async()=>{await window.__ieltsSyncOutbox.flush(DB_KEY);});
    await page.evaluate(()=>{
      const put=IDBObjectStore.prototype.put;
      window.resumeCursor=()=>{IDBObjectStore.prototype.put=put;};
      IDBObjectStore.prototype.put=function(row,...rest){
        const request=put.call(this,row,...rest);
        if(row.k?.[0]==='cloud_cursor') queueMicrotask(()=>this.transaction.abort());
        return request;
      };
    });
    assert.equal(await checkCursor(),0);
    await page.evaluate(()=>resumeCursor());
    assert.equal(await checkCursor(),120);
    await page.reload(); await login('cursor');
    assert.deepEqual(await page.evaluate(async()=>[state.wordbook.includes('pulled'),
      (await window.__ieltsSyncOutbox.getCursor(DB_KEY)).seq]),[true,120]);
    console.log('PASS progress and cursor transactions abort independently');
    // A late response must never repopulate a different user's feedback panel.
    await login('private-user');
    await page.evaluate(()=>{
      switchView('settings');
      document.querySelector('#fb-content').value='old feedback';
      document.querySelector('#fb-contact').value='contact@example.invalid';
      const original=window.fetch;
      let sent=0;
      window.fetch=(_,options)=>{
        if(++sent>1 || options.body.has('登录账号')) throw Error('unexpected feedback data');
        return new Promise((_,reject)=>{window.failFeedback=()=>reject(Error('offline'));});
      };
      submitFeedback();
      submitFeedback();
      if(sent!==1) throw Error('duplicate feedback');
      window.fetch=original;
      document.getElementById('res-wrong').textContent='previous results';
      document.getElementById('flash-back').textContent='previous flash';
      switchView('books');
      openBookDetail(BOOKS[0].id);
      if(!document.querySelector('.book-detail-cover .bk-foot')) throw Error('missing book cover');
      emitAuth(null);
      switchView('settings');
      if(document.getElementById('res-wrong').textContent || document.getElementById('flash-back').textContent)
        throw Error('stale exercise');
      failFeedback();
    });
    await page.waitForTimeout(20);
    assert.deepEqual(await page.evaluate(()=>[
      document.querySelector('#fb-content').value,document.querySelector('#fb-contact').value,
      document.querySelector('#fb-status').textContent,!!document.querySelector('#fb-status a'),
      !!document.querySelector('.book-detail-cover'),document.querySelector('#books-detail').textContent
    ]),['','','',false,false,'']);
    console.log('PASS old book details and late feedback removed');

    await login('late-action');
    assert.deepEqual(await page.evaluate(async()=>{
      switchView('settings');
      let finish;
      Notification.requestPermission=()=>new Promise(resolve=>{finish=resolve;});
      document.querySelector('#set-remind [data-v="on"]').click();
      const Original=FileReader;
      let reader;
      window.FileReader=class { readAsText(){reader=this;} };
      const input=document.getElementById('custom-book-file');
      const files=new DataTransfer();
      files.items.add(new File(['w,c\nlate,测试'],'late.csv'));
      input.files=files.files;
      input.dispatchEvent(new Event('change'));
      window.FileReader=Original;
      emitAuth(null);
      finish('granted');
      reader.result='w,c\nlate,测试';
      await reader.onload();
      await window.__ieltsWaitNamespaceReady();
      return [sett().remindOn,loadCustomBooks().some(b=>b.name==='late')];
    }),[false,false]);
    console.log('PASS late reminder and custom import callbacks stop at logout');
    await login('old');
    await page.evaluate(()=>{
      state.wordbook.push('old-only');
      const set=Storage.prototype.setItem;
      window.restore=()=>{Storage.prototype.setItem=set;};
      Storage.prototype.setItem=()=>{throw Error('quota');};
      saveState();
      emitAuth('new');
    });
    assert.deepEqual(await page.evaluate(()=>[signOutCalls,window.__progressLocked,window.__CURRENT_USER_EMAIL__]),[0,true,'']);
    await page.evaluate(()=>restore());
    await page.getByRole('button',{name:/重试本机存储/}).click();
    await page.waitForFunction(()=>!window.__progressLocked);
    assert.deepEqual(await page.evaluate(()=>[DB_KEY.endsWith(':user:new'),signOutCalls,state.wordbook.includes('old-only')]),[true,0,false]);
    await page.reload(); await login('old');
    assert(await page.evaluate(()=>state.wordbook.includes('old-only')));
    console.log('PASS failed A to B switch preserves both accounts');

    await login('snapshot-limit');
    await abortProgress();
    assert.deepEqual(await page.evaluate(()=>{
      const results=[];
      for(let i=1;i<=5;i++){
        const snapshot=defaultState();
        snapshot.wordbook=['snapshot'+i];
        results.push(replaceProgressState(snapshot));
      }
      return results;
    }),[true,true,false,false,false]);
    await page.waitForFunction(()=>!_pendingIdbSaves);
    await page.evaluate(async()=>{resumeWrites();await window.__ieltsSyncOutbox.flush(DB_KEY);});
    await page.reload();await login('snapshot-limit');
    assert.deepEqual(await page.evaluate(()=>state.wordbook),['snapshot2']);
    console.log('PASS snapshot limit preserves last accepted replacement');

    await login('burst');
    await abortProgress();
    await page.evaluate(()=>{state.stats.burst={seen:1,correct:1,wrong:0};saveState();});
    await page.waitForFunction(()=>!_pendingIdbSaves);
    const peak=await page.evaluate(()=>{
      let peak=0;
      for(let i=1;i<100;i++){
        state.stats.burst.seen++;
        state.stats.burst.correct++;
        saveState();
        peak=Math.max(peak,pendingDurability.get(DB_KEY).writes.length);
      }
      return peak;
    });
    assert(peak>0 && peak<=8);
    await page.waitForFunction(()=>!_pendingIdbSaves);
    await page.evaluate(async()=>{
      resumeWrites();
      await window.__ieltsSyncOutbox.flush(DB_KEY);
    });
    await page.reload(); await login('burst');
    assert.deepEqual(await page.evaluate(()=>state.stats.burst),{seen:100,correct:100,wrong:0});
    console.log('PASS bounded queue and recovery of 100 edits');
    await login('A');
    const baseline = await page.evaluate(()=>{
      state.settings.remindOn=true;
      const timer=window.setTimeout;
      window.setTimeout=(fn,ms)=>{ window.fireOldReminder=fn; return timer(fn,ms); };
      scheduleReminder();
      window.setTimeout=timer;
      state.wordbook.push('private');
      openWordDetail('private');
      if(!document.querySelector('#wm-wb').textContent.includes('已在生词本')) throw Error('missing private detail');
      for(const id of ['dp-body','bdp-body','cmd-list']){
        const el=document.getElementById(id);
        if(el) el.textContent='private';
      }
      const set=Storage.prototype.setItem;
      window.restoreStorage=()=>{Storage.prototype.setItem=set;};
      Storage.prototype.setItem=function(){throw Error('quota');};
      const saved=saveState();
      emitAuth(null);
      fireOldReminder();
      window.downloads=0;
      HTMLAnchorElement.prototype.click=()=>{downloads++;};
      window.open=()=>{downloads++;return null;};
      exportProgress(); exportImage(); exportPDF();
      return {saved,downloads,locked:!!window.__progressLocked,notifications:notices.length,
        modal:!document.querySelector('#word-modal').classList.contains('hidden')};
    });
    assert.deepEqual(baseline,{saved:false,downloads:0,locked:true,notifications:0,modal:false});
    const retry=page.getByRole('button',{name:/重试本机存储/});
    await retry.click(); await retry.click();
    assert.equal(await page.evaluate(()=>state.wordbook.includes('private')),true);
    await page.evaluate(()=>restoreStorage());
    await retry.click();
    await retry.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[state.wordbook.includes('private'),
      document.querySelector('#wm-wb').textContent,document.querySelector('#wm-body').textContent]),[false,'','']);
    assert(await page.evaluate(()=>['dp-body','bdp-body','cmd-list'].every(id=>
      !document.getElementById(id)?.textContent.includes('private'))));
    await page.evaluate(()=>fireOldReminder());
    assert.equal(await page.evaluate(()=>notices.length),0);
    await login('B');
    assert.equal(await page.evaluate(()=>state.wordbook.includes('private')),false);
    await page.reload(); await login('A');
    assert.equal(await page.evaluate(()=>state.wordbook.includes('private')),true);
    // Exceed both WAL limits. Abort actual read/write transactions twice,
    // then restore the backend and check all counters after a fresh page load.
    for(const kind of ['delta','replace']){
      const result = await page.evaluate(kind=>{
        const tx = IDBDatabase.prototype.transaction;
        window.aborts = 0;
        window.allowWrites = ()=>{ IDBDatabase.prototype.transaction = tx; };
        IDBDatabase.prototype.transaction = function(stores,mode,...args){
          const t = tx.call(this,stores,mode,...args);
          if(mode==='readwrite' && Array.from(stores).includes('words')){
            queueMicrotask(()=>{ t.abort(); aborts++; });
          }
          return t;
        };
        const data = kind==='replace' ? defaultState() : state;
        for(let i=0;i<8000;i++) data.stats[kind+i]={seen:10,correct:7,wrong:3};
        const accepted = kind==='replace' ? replaceProgressState(data) : saveState();
        state.wordbook.push(kind+'-tail');
        if(!saveState()) throw Error('failed to queue later edit');
        const size = JSON.stringify(state).length;
        emitAuth(null);
        return {accepted,size,locked:window.__progressLocked,owner:DB_KEY};
      },kind);
      assert(result.accepted && result.size>2200000 && result.locked && result.owner.endsWith(':user:A'),JSON.stringify(result));
      await page.waitForFunction(()=>aborts===1 && !_pendingIdbSaves);
      await retry.evaluate(button=>{button.click();button.click();button.click();});
      await page.waitForFunction(()=>aborts===2 && !_pendingIdbSaves);
      assert(await page.evaluate(()=>window.__progressLocked && DB_KEY.endsWith(':user:A') &&
        !window.dispatchEvent(new Event('beforeunload',{cancelable:true}))));
      await page.evaluate(()=>allowWrites());
      await retry.click();
      await page.waitForFunction(()=>!_pendingIdbSaves);
      await retry.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>Object.keys(state.stats).length),0);
      await page.reload(); await login('A');
      assert(await page.evaluate(kind=>state.wordbook.filter(w=>w===kind+'-tail').length===1,kind));
      assert(await page.evaluate(kind=>Array.from({length:8000},(_,i)=>state.stats[kind+i])
        .every(x=>x && x.seen===10 && x.correct===7 && x.wrong===3),kind));
      console.log('PASS '+kind+' transaction aborts and recovery of 8000 records');
    }
    // Also exercise native BroadcastChannel delivery. Increment existing counters
    // from both pages, pause and resume one writer, and reopen the DB twice.
    const live=await context.newPage();
    await live.goto(origin+'/?live=1');
    await page.goto(origin+'/?live=1');
    await login('live');
    await login('live',live);
    await page.evaluate(async()=>{
      state.stats.repeat={seen:10,correct:10,wrong:0};
      saveState();
      await window.__ieltsSyncOutbox.flush(DB_KEY);
    });
    await live.waitForFunction(()=>state.stats.repeat?.seen===10);
    await abortProgress();
    await page.evaluate(()=>{
      state.stats.repeat.seen++; state.stats.repeat.wrong++; saveState();
    });
    await page.waitForFunction(()=>!_pendingIdbSaves);
    await live.waitForFunction(()=>state.stats.repeat?.seen===11);
    await live.evaluate(async()=>{
      state.stats.repeat.seen++; state.stats.repeat.correct++; saveState();
      await window.__ieltsSyncOutbox.flush(DB_KEY);
    });
    await page.waitForFunction(()=>state.stats.repeat?.seen===12);
    await page.evaluate(async()=>{
      resumeWrites();
      await Promise.all([1,2,3].map(()=>window.__ieltsSyncOutbox.flush(DB_KEY)));
    });
    await live.close();
    for(let n=0;n<2;n++){
      await page.reload(); await login('live');
      assert.deepEqual(await page.evaluate(()=>state.stats.repeat),{seen:12,correct:11,wrong:1});
    }
    await page.evaluate(async()=>{
      if(!replaceProgressState(defaultState())) throw Error('reset rejected');
      await window.__ieltsSyncOutbox.flush(DB_KEY);
    });
    await page.reload(); await login('live');
    assert.equal(await page.evaluate(()=>Object.keys(state.stats).length),0);
    console.log('PASS live tabs, same-word increments, retry, second reload and explicit reset');
    assert.deepEqual(errors,[]);
    console.log('PASS logout, reminder, quota retries, guest/B isolation and A reload');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
