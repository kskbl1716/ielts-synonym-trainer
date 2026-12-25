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
  await cdp.eval("typeof ensureAllLexicon==='function' && ensureAllLexicon()");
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

  /* 5. #res-again 再练一组 与 pHint 切换（使用实际渲染 .q-hint 的 mcq 题型） */
  const pracCheck = await cdp.eval(`(()=>{
    switchView('practice'); pType='mcq'; pCount=3;
    const chipOff=document.querySelector('#p-hints .chip[data-v="off"]');
    if(chipOff) chipOff.click();
    startPractice(false);
    const hintCountOff=document.querySelectorAll('#quiz-body .q-hint').length;
    endPractice();
    const resAgain=document.getElementById('res-again');
    if(resAgain) resAgain.click();
    const restarted=!!(prac && prac.queue && prac.queue.length>0 && !document.getElementById('practice-game').classList.contains('hidden'));
    quitPractice();
    const chipC=document.querySelector('#p-hints .chip[data-v="c"]');
    if(chipC) chipC.click();
    startPractice(false);
    const hintCountOn=document.querySelectorAll('#quiz-body .q-hint').length;
    quitPractice();
    return {hintCountOff, hintCountOn, restarted};
  })()`);
  T('c1-resagain-and-phint', pracCheck && pracCheck.hintCountOff===0 && pracCheck.hintCountOn===1 && pracCheck.restarted, JSON.stringify(pracCheck));

  /* 6. Service Worker 实际注册验证（http://localhost:8000/） */
  const swCheck = await cdp.eval(`(async ()=>{
    if(!('serviceWorker' in navigator)) return {supported:false};
    const reg = await navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'});
    await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    return {supported:true, active:!!reg.active, scope:reg.scope, caches:keys};
  })()`);
  T('a3-sw-live-registration', swCheck && swCheck.supported && swCheck.active && Array.isArray(swCheck.caches) && swCheck.caches.some(k=>k.startsWith('ielts-trainer-')), JSON.stringify(swCheck));

  /* 7. 本地自定义词书导入、刷新持久化、边界防护与删除清理 */
  const customImport = await cdp.eval(`(()=>{
    const baseWords = WORDS.length, baseBooks = BOOKS.length;
    const csv = "\\uFEFFw,c,s,e\\r\\nimportant,重要的重复词,crucial,It is crucial.\\r\\n\\"zxycustomword\\",\\"自定义,测试词\\",customsyn,\\"The customsyn sample, works.\\"\\r\\n__proto__,恶意键,bad,bad example\\r\\n<img src=x onerror=alert(1)>,XSS测试,,";
    const okCsv = importCustomBook('My Test Deck.csv', csv);
    const okJson = importCustomBook('json-deck.json', JSON.stringify({name:'JSON测试书',desc:'JSON导入',entries:[{w:'zxyjsononly',c:'无同义词纯中文释义'}]}));
    const afterWords = WORDS.length, afterBooks = BOOKS.length;
    const addedCsv = BOOKS.find(b=>b._custom && b.name==='My Test Deck');
    const addedJson = BOOKS.find(b=>b._custom && b.name==='JSON测试书');
    if(addedCsv) saveSett({book: addedCsv.id});
    return {
      okCsv, okJson, baseWords, afterWords, baseBooks, afterBooks,
      csvId: addedCsv ? addedCsv.id : '', jsonId: addedJson ? addedJson.id : '',
      protoBlocked: !('__proto__' in WORDS_BY_W) || WORDS_BY_W['__proto__'] === undefined,
      noSynUsableWord2cn: !!(WORDS_BY_W['zxyjsononly'] && practiceEntryUsable(WORDS_BY_W['zxyjsononly'], 'word2cn') && !practiceEntryUsable(WORDS_BY_W['zxyjsononly'], 'syn'))
    };
  })()`);
  await cdp.eval("location.reload(); true");
  await wait(2200);
  await cdp.eval("typeof ensureAllLexicon==='function' && ensureAllLexicon()");
  await cdp.eval("(()=>{ window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true })()");
  const customPersistAndClean = await cdp.eval(`((ids)=>{
    switchView('books');
    const cardRendered = !!(ids.csvId && document.querySelector('#books-shelf .book-card[data-book="'+ids.csvId+'"]'));
    const hasAfterReload = !!(WORDS_BY_W['zxycustomword'] && WORDS_BY_W['zxycustomword'].c==='自定义,测试词' && WORDS_BY_W['zxyjsononly']);
    const impTagged = !!(WORDS_BY_W['important'] && ids.csvId && WORDS_BY_W['important'].b.includes(ids.csvId));
    window.confirm = () => true;
    if(ids.csvId) removeCustomBook(ids.csvId);
    if(ids.jsonId) removeCustomBook(ids.jsonId);
    const settResetOk = sett().book === 'all' && learnBook === 'all';
    const cleanWords = WORDS.length, cleanBooks = BOOKS.length;
    const customRemoved = WORDS_BY_W['zxycustomword'] === undefined && WORDS_BY_W['zxyjsononly'] === undefined;
    const impUntagged = !!(WORDS_BY_W['important'] && ids.csvId && !WORDS_BY_W['important'].b.includes(ids.csvId));
    return {cardRendered, hasAfterReload, impTagged, settResetOk, cleanWords, cleanBooks, customRemoved, impUntagged};
  })(${JSON.stringify({csvId: customImport.csvId, jsonId: customImport.jsonId})})`);
  T('d1-custom-book-import-delete',
    customImport && customImport.okCsv && customImport.okJson &&
    customImport.afterWords === customImport.baseWords + 3 &&
    customImport.afterBooks === customImport.baseBooks + 2 &&
    customImport.protoBlocked && customImport.noSynUsableWord2cn &&
    customPersistAndClean && customPersistAndClean.cardRendered && customPersistAndClean.hasAfterReload &&
    customPersistAndClean.impTagged && customPersistAndClean.settResetOk &&
    customPersistAndClean.cleanWords === customImport.baseWords &&
    customPersistAndClean.cleanBooks === customImport.baseBooks &&
    customPersistAndClean.customRemoved && customPersistAndClean.impUntagged,
    JSON.stringify({customImport, customPersistAndClean}));

  /* 8. 手机端底部导航、16px防放大、44px热区、滑动手势（含纵向防误触）与 PWA 资源 */
  let mobileUx = null;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  try {
    await wait(250);
    mobileUx = await cdp.eval(`(async ()=>{
      saveSett({ layout: 'auto' });
      applyAppearance();
      const tabs = document.querySelector('.tabs');
      const tabRect = tabs.getBoundingClientRect();
      const tabStyle = getComputedStyle(tabs);
      const toastBottom = parseFloat(getComputedStyle(document.getElementById('toast')).bottom);
      const allTabsFit = Array.from(document.querySelectorAll('.tabs .tab')).every(t => {
        const r = t.getBoundingClientRect();
        return r.left >= 0 && r.right <= 391 && r.height >= 44;
      });
      switchView('learn');
      const searchFont = parseFloat(getComputedStyle(document.getElementById('learn-search')).fontSize);
      switchView('flash');
      document.getElementById('flash-start').click();
      const fc = document.getElementById('flash-card');
      const swipe = (x1, y1, x2, y2) => {
        const tStart = new Touch({ identifier: 1, target: fc, clientX: x1, clientY: y1 });
        const tMid = new Touch({ identifier: 1, target: fc, clientX: Math.round((x1+x2)/2), clientY: Math.round((y1+y2)/2) });
        const tEnd = new Touch({ identifier: 1, target: fc, clientX: x2, clientY: y2 });
        fc.dispatchEvent(new TouchEvent('touchstart', { touches: [tStart], changedTouches: [tStart], bubbles: true }));
        fc.dispatchEvent(new TouchEvent('touchmove', { touches: [tMid], changedTouches: [tMid], bubbles: true }));
        fc.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [tEnd], bubbles: true }));
      };
      const idx0 = flash.idx, ok0 = flash.known, no0 = flash.unknown;
      swipe(200, 320, 200, 210);
      const idxAfterVert = flash.idx;
      swipe(80, 300, 210, 305);
      const idxAfterRight = flash.idx, okAfterRight = flash.known;
      swipe(210, 300, 80, 305);
      const idxAfterLeft = flash.idx, noAfterLeft = flash.unknown;
      const gestureHintVis = getComputedStyle(document.querySelector('.mobile-gesture-hint')).display !== 'none';
      const shortcutHintHidden = getComputedStyle(document.querySelector('#flash-game .shortcut-hint')).display === 'none';
      const manRes = await fetch('./manifest.webmanifest');
      const iconRes = await fetch('./icon.svg');
      return {
        layout: document.documentElement.dataset.layout,
        tabsPos: tabStyle.position, tabsBottom: Math.round(tabRect.bottom), toastBottom,
        allTabsFit, searchFont,
        idx0, idxAfterVert, idxAfterRight, ok0, okAfterRight, idxAfterLeft, no0, noAfterLeft,
        gestureHintVis, shortcutHintHidden,
        manifestOk: manRes.ok, iconOk: iconRes.ok
      };
    })()`);
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
  }
  T('m1-mobile-ux',
    mobileUx && mobileUx.layout === 'mobile' && mobileUx.tabsPos === 'fixed' &&
    mobileUx.tabsBottom >= 840 && mobileUx.toastBottom >= 70 && mobileUx.allTabsFit && mobileUx.searchFont >= 16 &&
    mobileUx.idxAfterVert === mobileUx.idx0 &&
    mobileUx.idxAfterRight === mobileUx.idx0 + 1 && mobileUx.okAfterRight === mobileUx.ok0 + 1 &&
    mobileUx.idxAfterLeft === mobileUx.idxAfterRight + 1 && mobileUx.noAfterLeft === mobileUx.no0 + 1 &&
    mobileUx.gestureHintVis && mobileUx.shortcutHintHidden &&
    mobileUx.manifestOk && mobileUx.iconOk,
    JSON.stringify(mobileUx));

  /* 9. 桌面端学术纸墨左侧边栏、⌘K 防误触、专注态收放与侧栏词书进度卡验证 */
  const desktopRail = await cdp.eval(`(async ()=>{
    saveSett({ layout: 'desktop' });
    applyAppearance();
    switchView('home');
    const rail = document.getElementById('app-rail');
    const content = document.querySelector('.app-content');
    const tabs = document.querySelector('.tabs');
    const rs = getComputedStyle(rail);
    const cs = getComputedStyle(content);
    const ts = getComputedStyle(tabs);
    const railBook = document.getElementById('rail-book');
    const tabCount = document.querySelectorAll('.tabs .tab').length;
    const defaultDark = document.documentElement.dataset.theme === 'dark';
    const subnavHiddenOnHome = document.getElementById('view-subnav').classList.contains('hidden');
    const homeHasCtaGrid = !!document.getElementById('home-cta-grid') && !document.getElementById('home-books');
    openWordDetail('important');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    const blockedByModal = document.getElementById('view-home').classList.contains('active');
    document.getElementById('wm-close').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    const cpMask = document.getElementById('cmd-palette');
    const paletteOpenedInPlace = !!cpMask && !cpMask.classList.contains('hidden') && document.getElementById('view-home').classList.contains('active');
    if(typeof closeCmdPalette === 'function') closeCmdPalette(false);
    switchView('learn');
    const switchedToLearn = paletteOpenedInPlace && document.getElementById('view-learn').classList.contains('active');
    const subnavShownOnLearn = !document.getElementById('view-subnav').classList.contains('hidden') &&
      document.querySelector('.tab[data-view="books"]').classList.contains('active') &&
      document.querySelector('.subtab[data-view="learn"]').classList.contains('active');
    const moreFilterHiddenInit = document.getElementById('learn-more-filters').classList.contains('hidden');
    document.getElementById('learn-filter-toggle').click();
    const moreFilterExpanded = !document.getElementById('learn-more-filters').classList.contains('hidden');
    document.getElementById('learn-filter-toggle').click();
    await new Promise(r=>setTimeout(r, 60));
    const searchInp = document.getElementById('learn-search');
    if(searchInp) searchInp.blur();
    if(railBook) railBook.click();
    const railHash = location.hash;
    const subnavHiddenInDetail = document.body.classList.contains('in-book-detail') && getComputedStyle(document.getElementById('view-subnav')).display === 'none';
    switchView('flash');
    startFlash(true);
    const inFocusDuringFlash = document.body.classList.contains('in-focus') && getComputedStyle(rail).display === 'none';
    document.getElementById('flash-quit').click();
    const quitFlashRestored = !document.body.classList.contains('in-focus') && getComputedStyle(rail).display !== 'none';
    startFlash(true);
    flash.idx = flash.list.length - 1;
    document.getElementById('flash-yes').click();
    const clearedAfterEnd = !document.body.classList.contains('in-focus') && getComputedStyle(rail).display !== 'none';
    document.getElementById('flash-end-back').click();
    switchView('settings');
    document.querySelector('.set-tab[data-set-tab="data"]').click();
    const setTabSwitched = !document.getElementById('set-export').closest('.panel').classList.contains('hidden') &&
      document.getElementById('set-theme').closest('.panel').classList.contains('hidden');
    document.querySelector('.set-tab[data-set-tab="appear"]').click();
    // 回归校验：词书背诵态点一级导航退回书架时必须退出 in-focus 且恢复 #view-subnav
    location.hash = '#/book/default';
    applyRoute();
    const recBtn = document.getElementById('book-recite-btn');
    if(recBtn) recBtn.click();
    const brStart = document.getElementById('br-start');
    if(brStart) brStart.click();
    const inFocusRecite = document.body.classList.contains('in-focus');
    location.hash = '#/books';
    applyRoute();
    const reciteExitClean = !document.body.classList.contains('in-focus') && !document.body.classList.contains('in-book-detail') && !document.getElementById('view-subnav').classList.contains('hidden');
    // 回归校验：#nav-due-badge 空隐藏、有到期词显示
    const badgeBefore = document.getElementById('nav-due-badge').classList.contains('hidden');
    state.review = state.review || {};
    state.review['important'] = { int: 1, next: todayStr(), lapses: 0, last: todayStr() };
    renderRailBook();
    const badgeAfter = !document.getElementById('nav-due-badge').classList.contains('hidden') && Number(document.getElementById('nav-due-badge').textContent) >= 1;
    delete state.review['important'];
    renderRailBook();
    saveSett({ layout: 'auto' });
    applyAppearance();
    return {
      railPos: rs.position,
      railWidth: Math.round(rail.getBoundingClientRect().width),
      contentML: parseFloat(cs.marginLeft),
      tabsDir: ts.flexDirection,
      tabCount, defaultDark, subnavHiddenOnHome, homeHasCtaGrid, subnavShownOnLearn,
      moreFilterHiddenInit, moreFilterExpanded, subnavHiddenInDetail, setTabSwitched,
      hasRailBook: !!(railBook && railBook.tagName==='BUTTON' && !railBook.classList.contains('hidden')),
      blockedByModal, switchedToLearn,
      railBookDeepLink: railHash.startsWith('#/book/'),
      inFocusDuringFlash, quitFlashRestored, clearedAfterEnd,
      inFocusRecite, reciteExitClean, badgeBefore, badgeAfter
    };
  })()`);
  T('d2-desktop-editorial-rail',
    desktopRail && desktopRail.railPos === 'fixed' && desktopRail.railWidth >= 200 &&
    desktopRail.contentML >= 200 && desktopRail.tabsDir === 'column' &&
    desktopRail.tabCount === 4 && desktopRail.defaultDark && desktopRail.subnavHiddenOnHome && desktopRail.homeHasCtaGrid && desktopRail.subnavShownOnLearn &&
    desktopRail.moreFilterHiddenInit && desktopRail.moreFilterExpanded && desktopRail.subnavHiddenInDetail && desktopRail.setTabSwitched &&
    desktopRail.hasRailBook && desktopRail.blockedByModal && desktopRail.switchedToLearn &&
    desktopRail.railBookDeepLink && desktopRail.inFocusDuringFlash && desktopRail.quitFlashRestored && desktopRail.clearedAfterEnd &&
    desktopRail.inFocusRecite && desktopRail.reciteExitClean && desktopRail.badgeAfter,
    JSON.stringify(desktopRail));

  /* 10. 首页每日一句（daily.json + 右侧 2:1 配图结构、原声点击与兜底） */
  const dailyHero = await cdp.eval(`(async ()=>{
    switchView('home');
    const res = await fetch('./daily.json');
    const data = res.ok ? await res.json() : null;
    for(let i=0;i<15;i++){
      const cur = document.getElementById('hq-en') ? document.getElementById('hq-en').textContent : '';
      if(data && cur.includes(data.content)) break;
      await new Promise(r=>setTimeout(r, 100));
    }
    const en = document.getElementById('hq-en') ? document.getElementById('hq-en').textContent : '';
    const cn = document.getElementById('hq-cn') ? document.getElementById('hq-cn').textContent : '';
    const img = document.getElementById('home-hero-img');
    const streakEl = document.getElementById('home-streak');
    const dailyEl = document.getElementById('home-daily');
    const spk = document.getElementById('hq-speak');
    if(spk) spk.click();
    return {
      jsonOk: !!(data && data.content && data.note),
      matchedQuote: !!(data && en.includes(data.content) && cn.includes(data.note)),
      imgSrc: img ? img.getAttribute('src') : '',
      statsIntact: !!(streakEl && dailyEl)
    };
  })()`);
  T('d3-daily-quote-hero', dailyHero && dailyHero.jsonOk && dailyHero.matchedQuote && dailyHero.statsIntact && /^https:\/\/(staticedu-wps-cache\.iciba\.com|cdn\.iciba\.com)\//.test(dailyHero.imgSrc || ''), JSON.stringify(dailyHero));

  const errs = await cdp.eval("window.__errs || []");
  T('z1-no-errors', Array.isArray(errs) && errs.length===0, JSON.stringify(errs));

  console.log('==== E2E Audit Fixes Phase A/B/C (' + results.length + ' 项) ====');
  let fail = 0;
  for (const [st, msg] of results){ console.log(st + ' | ' + msg); if (st.trim() === 'FAIL') fail++; }
  console.log('==== FAILS: ' + fail + ' ====');
  cdp.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR:', e.message); process.exit(2); });
