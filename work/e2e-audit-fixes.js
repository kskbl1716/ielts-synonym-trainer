'use strict';
/* Phase A/B/C 与体验补丁浏览器端到端回归（CDP 9223，localhost:8000） */
const fs = require('fs');
const path = require('path');
const BASE = 'http://127.0.0.1:9223';
const wait = ms => new Promise(r => setTimeout(r, ms));

async function getPage(){
  let list = await (await fetch(BASE + '/json')).json();
  let page = list.find(p => p.type === 'page' && /localhost:8000|127\.0\.0\.1:8000/.test(p.url));
  if(!page){
    await fetch(BASE + '/json/new?http://localhost:8000/', { method: 'PUT' });
    await wait(1500);
    list = await (await fetch(BASE + '/json')).json();
    page = list.find(p => p.type === 'page' && /localhost:8000|127\.0\.0\.1:8000/.test(p.url));
  }
  return page;
}
class CDP {
  constructor(url){ this.ws = new WebSocket(url); this.id = 1000; this.pending = new Map(); }
  async open(){ await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; }); this.ws.onmessage = ev => { const o = JSON.parse(ev.data); if(o.id && this.pending.has(o.id)){ this.pending.get(o.id)(o); this.pending.delete(o.id); } }; }
  send(method, params){ const id = ++this.id; return new Promise(res => { this.pending.set(id, res); this.ws.send(JSON.stringify({ id, method, params: params || {} })); }); }
  async eval(expr){ const res = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); const r = res.result || {}; if(r.exceptionDetails) return '__EXC__ ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text); return r.result.value; }
  close(){ try{ this.ws.close(); }catch(e){} }
}

(async () => {
  const page = await getPage();
  if(!page) throw new Error('no page on localhost:8000');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*://cdn.jsdelivr.net/*', '*jsdelivr*', '*supabase.co/*'] });
  const mock = fs.readFileSync(path.join(__dirname, 'mock-supa.js'), 'utf8');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: mock });
  await cdp.eval("localStorage.clear(); location.hash='#/home'; location.reload(); true");
  await wait(2200);
  await cdp.eval("(()=>{ const sk=document.getElementById('ob-skip'); if(sk) sk.click(); window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true })()");

  const results = [];
  const T = (name, ok, detail) => results.push([ok ? 'OK  ' : 'FAIL', name + ' — ' + detail]);

  /* 1. 懒渲染验证 + 按需切屏 */
  const lazy = await cdp.eval(`(()=>{
    const initLearn = document.querySelectorAll('#learn-list .word-card').length;
    const initFlash = document.querySelectorAll('#flash-topics .chip').length;
    const initPrac = document.querySelectorAll('#p-topics .chip').length;
    switchView('learn'); const afterLearn = document.querySelectorAll('#learn-list .word-card').length;
    switchView('flash'); const afterFlash = document.querySelectorAll('#flash-topics .chip').length;
    switchView('practice'); const afterPrac = document.querySelectorAll('#p-topics .chip').length;
    return {initLearn, initFlash, initPrac, afterLearn, afterFlash, afterPrac};
  })()`);
  T('a1-lazy-boot', lazy && lazy.initLearn===0 && lazy.initFlash===0 && lazy.initPrac===0 && lazy.afterLearn>0 && lazy.afterFlash>0 && lazy.afterPrac>0, JSON.stringify(lazy));

  /* 2. 防抖搜索验证（#book-search） */
  await cdp.eval("(()=>{ location.hash='#/book/new-oriental-ielts'; applyRoute(); })()");
  await wait(300);
  await cdp.eval("(()=>{ const el=document.getElementById('book-search'); el.value='zzznotfoundzzz'; el.dispatchEvent(new Event('input',{bubbles:true})); true })()");
  const syncCount = await cdp.eval("document.querySelectorAll('#book-word-list .book-word-item').length");
  await wait(240);
  const debouncedCount = await cdp.eval("document.querySelectorAll('#book-word-list .book-word-item').length");
  await cdp.eval("(()=>{ const el=document.getElementById('book-search'); el.value=''; el.dispatchEvent(new Event('input',{bubbles:true})); true })()");
  await wait(240);
  const restoredCount = await cdp.eval("document.querySelectorAll('#book-word-list .book-word-item').length");
  T('a2-debounced-search', syncCount>0 && debouncedCount===0 && restoredCount>0, `sync=${syncCount}, after240ms=${debouncedCount}, restored=${restoredCount}`);

  /* 3. 20 词分批复习与“继续下一组” */
  const batchRes = await cdp.eval(`(()=>{
    state=defaultState(); saveState();
    const rv=reviewStore(), t=todayStr();
    WORDS.slice(0,25).forEach(w=>{ rv[w.w]={int:3,next:t,lapses:0,last:t}; });
    saveState(); switchView('home');
    document.getElementById('home-review-btn').click();
    const firstBatchLen = flash && flash.list ? flash.list.length : 0;
    for(let i=0;i<20;i++) document.getElementById('flash-yes').click();
    const againBtn = document.getElementById('flash-again');
    const againText = againBtn ? againBtn.textContent.trim() : '';
    const msgText = (document.getElementById('flash-end-msg')||{}).textContent || '';
    if(againBtn) againBtn.click();
    const secondBatchLen = flash && flash.list ? flash.list.length : 0;
    return {firstBatchLen, againText, msgText, secondBatchLen};
  })()`);
  T('b1-chunked-review-20', batchRes && batchRes.firstBatchLen===20 && batchRes.againText.includes('继续下一组') && batchRes.againText.includes('5') && batchRes.secondBatchLen===5, JSON.stringify(batchRes));

  /* 4. 闪卡与背诵 🤔 模糊（按钮 + 快捷键 f / 2） */
  const fuzzyFlash = await cdp.eval(`(()=>{
    state=defaultState(); saveState();
    const w=WORDS[0].w;
    state.review[w]={int:8,next:todayStr(),lapses:0,last:todayStr()};
    saveState(); switchView('flash');
    reviewMode=true; startFlash(); reviewMode=false;
    const hasBtn=!!document.getElementById('flash-fuzzy');
    const idx0 = flash.list[0].w;
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'f',bubbles:true}));
    const afterInt=state.review[idx0]?state.review[idx0].int:-1;
    return {hasBtn, afterInt, nextIdx:flash.idx, fuzzyCount:flash.fuzzy};
  })()`);
  T('b2-flash-fuzzy-srs', fuzzyFlash && fuzzyFlash.hasBtn && fuzzyFlash.afterInt===4 && fuzzyFlash.nextIdx===1 && fuzzyFlash.fuzzyCount===1, JSON.stringify(fuzzyFlash));

  const fuzzyRecite = await cdp.eval(`(()=>{
    state=defaultState(); saveState();
    switchView('books'); openBookDetail('default');
    document.getElementById('book-recite-btn').click();
    document.getElementById('br-start').click();
    const firstW=recite.pool[0].w;
    const hasBtn=!!document.getElementById('br-fuzzy');
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'2',bubbles:true}));
    const inRep=recite.rep.some(x=>x.w===firstW);
    document.getElementById('br-exit').click();
    return {hasBtn, inRep, repLen:recite.rep.length};
  })()`);
  T('b3-recite-fuzzy-requeue', fuzzyRecite && fuzzyRecite.hasBtn && fuzzyRecite.inRep, JSON.stringify(fuzzyRecite));

  /* 5. #res-again 再练一组 与 pHint 切换 */
  const pracCheck = await cdp.eval(`(()=>{
    switchView('practice'); pType='word2cn'; pCount=3;
    const chipOff=document.querySelector('#p-hints .chip[data-v="off"]');
    if(chipOff) chipOff.click();
    startPractice(false);
    const hintCountOff=document.querySelectorAll('#quiz-body .q-hint').length;
    endPractice();
    const resAgain=document.getElementById('res-again');
    if(resAgain) resAgain.click();
    const restarted=!!(prac && prac.queue && prac.queue.length>0 && !document.getElementById('practice-game').classList.contains('hidden'));
    const chipC=document.querySelector('#p-hints .chip[data-v="c"]');
    if(chipC) chipC.click();
    quitPractice();
    return {hintCountOff, restarted};
  })()`);
  T('c1-resagain-and-phint', pracCheck && pracCheck.hintCountOff===0 && pracCheck.restarted, JSON.stringify(pracCheck));

  /* 6. Service Worker 实际注册验证（http://localhost:8000/） */
  const swCheck = await cdp.eval(`(async ()=>{
    if(!('serviceWorker' in navigator)) return {supported:false};
    const reg = await navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'});
    await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    return {supported:true, active:!!reg.active, scope:reg.scope, caches:keys};
  })()`);
  T('a3-sw-live-registration', swCheck && swCheck.supported && swCheck.active && Array.isArray(swCheck.caches) && swCheck.caches.some(k=>k.startsWith('ielts-trainer-')), JSON.stringify(swCheck));

  const errs = await cdp.eval("window.__errs || []");
  T('z1-no-errors', Array.isArray(errs) && errs.length===0, JSON.stringify(errs));

  console.log('==== E2E Audit Fixes Phase A/B/C (' + results.length + ' 项) ====');
  let fail = 0;
  for (const [st, msg] of results){ console.log(st + ' | ' + msg); if (st.trim() === 'FAIL') fail++; }
  console.log('==== FAILS: ' + fail + ' ====');
  cdp.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR:', e.message); process.exit(2); });
