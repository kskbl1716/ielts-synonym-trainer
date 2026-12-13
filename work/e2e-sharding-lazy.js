'use strict';
/**
 * Phase 2B 按需分片、离线词书清晰度与 Supabase SDK 延迟加载端到端回归（CDP 9223，localhost:8000）
 */
const assert = require('node:assert/strict');
const BASE = 'http://127.0.0.1:9223';
const wait = ms => new Promise(r => setTimeout(r, ms));

async function getPage() {
  let list = await (await fetch(BASE + '/json')).json();
  let page = list.find(p => p.type === 'page' && /localhost:8000|127\.0\.0\.1:8000/.test(p.url));
  if (!page) {
    await fetch(BASE + '/json/new?http://localhost:8000/', { method: 'PUT' });
    await wait(1500);
    list = await (await fetch(BASE + '/json')).json();
    page = list.find(p => p.type === 'page' && /localhost:8000|127\.0\.0\.1:8000/.test(p.url));
  }
  return page;
}

let _browserCdp = null;
let _swSessions = [];
async function setBrowserOffline(pageCdp, offline) {
  const cond = offline
    ? { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }
    : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
  await pageCdp.send('Network.emulateNetworkConditions', cond);
  if (!_browserCdp) {
    const ver = await (await fetch(BASE + '/json/version')).json();
    _browserCdp = new CDP(ver.webSocketDebuggerUrl);
    await _browserCdp.open();
  }
  if (!offline) {
    for (const sid of _swSessions) {
      await _browserCdp.sendToSession(sid, 'Network.emulateNetworkConditions', cond).catch(() => {});
      await _browserCdp.send('Target.detachFromTarget', { sessionId: sid }).catch(() => {});
    }
    _swSessions = [];
    return;
  }
  const { targetInfos } = await _browserCdp.send('Target.getTargets');
  for (const t of (targetInfos || [])) {
    if (t.type === 'service_worker' && /localhost:8000|127\.0\.0\.1:8000/.test(t.url || '')) {
      const { sessionId } = await _browserCdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      await _browserCdp.sendToSession(sessionId, 'Network.enable', {});
      await _browserCdp.sendToSession(sessionId, 'Network.emulateNetworkConditions', cond);
      _swSessions.push(sessionId);
    }
  }
}

class CDP {
  constructor(url) { this.ws = new WebSocket(url); this.id = 3000; this.pending = new Map(); this.listeners = new Map(); }
  async open() {
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = ev => {
      const o = JSON.parse(ev.data);
      if (o.id && this.pending.has(o.id)) {
        const { res, rej } = this.pending.get(o.id);
        this.pending.delete(o.id);
        if (o.error) rej(new Error(o.error.message || JSON.stringify(o.error)));
        else res(o.result);
      } else if (o.method && this.listeners.has(o.method)) {
        for (const fn of this.listeners.get(o.method)) fn(o.params || {});
      }
    };
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params: params || {} })); });
  }
  sendToSession(sessionId, method, params) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, sessionId, method, params: params || {} })); });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
    return r && r.result ? r.result.value : undefined;
  }
  close() { try { this.ws.close(); } catch (e) {} }
}

async function waitUntil(fn, timeoutMs = 15000, msg = 'timeout') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await wait(80);
  }
  throw new Error('Timed out: ' + msg);
}

(async () => {
  const page = await getPage();
  if (!page) throw new Error('no page on localhost:8000');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*://cdn.jsdelivr.net/*', '*jsdelivr*', '*supabase.co/*', '*hm.baidu.com*', '*iciba.com*'] });

  const requestedUrls = [];
  cdp.on('Network.requestWillBeSent', p => {
    if (p && p.request && p.request.url) requestedUrls.push(p.request.url);
  });

  const checks = [];
  try {
    // 0. Wipe localStorage, caches & SW registrations so we measure a genuine cold start
    await cdp.eval(`(async () => {
      localStorage.clear();
      localStorage.setItem('ielts-onboard-v1', '1');
      if ('caches' in window) {
        const ks = await caches.keys();
        await Promise.all(ks.map(k => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
      }
      return true;
    })()`);

    requestedUrls.length = 0;
    await cdp.eval("location.hash = '#/home'; location.reload(); true");
    await waitUntil(() => cdp.eval('window.__ieltsStorageHydrated === true && typeof renderHome === "function" && typeof lexiconTotalCount === "function"'), 15000, 'cold home ready');
    await wait(300);
    await cdp.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");

    // 1. Cold boot on #/home transfers 0 shards, 0 lex-index, 0 supabase SDK
    const coldAssetReqs = requestedUrls.filter(u => /\/assets\/(book-|lex-index\.|dict\.|supabase\.)/.test(u));
    assert.deepEqual(coldAssetReqs, [], 'Cold boot on #/home must not eagerly download shards, index, or supabase: ' + JSON.stringify(coldAssetReqs));
    const coldHome = await cdp.eval(`({
      wordsLoaded: WORDS.length,
      lexTotal: lexiconTotalCount(),
      homeHeroText: (document.getElementById('home-hero') || {}).textContent,
      dailyWord: (document.querySelector('#home-daily-word .d-word') || {}).textContent,
      hasSupa: typeof window.supabase !== 'undefined',
      loginText: (document.getElementById('login-btn') || {}).textContent
    })`);
    assert.equal(coldHome.wordsLoaded, 0, 'Cold boot must keep WORDS.length at 0');
    assert(coldHome.lexTotal >= 7869, 'Manifest total must still reflect full lexicon');
    assert((coldHome.homeHeroText || '').includes('今日目标'), 'Home hero must render cleanly on cold boot');
    assert(coldHome.dailyWord && coldHome.dailyWord.length > 0, 'Daily word must render without loading full shards');
    assert.equal(coldHome.hasSupa, false, 'Guest cold boot must not load Supabase SDK');
    assert((coldHome.loginText || '').includes('登录'), 'Topbar login button must be immediately interactive');
    checks.push('1-cold-home-zero-shards-zero-sdk');

    // Wait for SW registration & control before offline tests
    await cdp.eval(`(async () => {
      if (!('serviceWorker' in navigator)) return false;
      await navigator.serviceWorker.ready;
      return true;
    })()`);
    const hasCtrl = await cdp.eval('!!(navigator.serviceWorker && navigator.serviceWorker.controller)');
    if (!hasCtrl) {
      await cdp.eval("location.hash = '#/home'; location.reload(); true");
      await waitUntil(() => cdp.eval('window.__ieltsStorageHydrated === true && !!(navigator.serviceWorker && navigator.serviceWorker.controller)'), 15000, 'sw controller');
      await cdp.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");
    }

    // 2. Opening #/book/band9 downloads ONLY book-band9 shard
    requestedUrls.length = 0;
    await cdp.eval("location.hash = '#/book/band9'; true");
    await waitUntil(() => cdp.eval("document.querySelectorAll('#book-word-list .book-word-item').length >= 100"), 15000, 'band9 items');
    const band9Reqs = requestedUrls.filter(u => /\/assets\//.test(u));
    assert(band9Reqs.some(u => /\/assets\/book-band9\.[a-f0-9]+\.json/.test(u)), 'Expected book-band9 shard request: ' + JSON.stringify(band9Reqs));
    assert(!band9Reqs.some(u => /\/assets\/book-(default|new-oriental-ielts|reading)\./.test(u)), 'Unexpected unrelated shards fetched: ' + JSON.stringify(band9Reqs));
    assert(!band9Reqs.some(u => /\/assets\/supabase\./.test(u)), 'Supabase must not load on book open');
    const shardStates = await cdp.eval("({ band9: isBookShardLoaded('band9'), reading: isBookShardLoaded('reading') })");
    assert.equal(shardStates.band9, true);
    assert.equal(shardStates.reading, false);
    checks.push('2-per-book-single-shard-fetch');

    // 3. Bookshelf clearly distinguishes cached (band9) vs uncached (reading)
    await cdp.eval("location.hash = '#/books'; true");
    const badges = await waitUntil(async () => {
      const b = await cdp.eval(`(() => {
        const b9 = document.querySelector('#books-shelf .book-card[data-book="band9"] [data-offline-badge]');
        const rd = document.querySelector('#books-shelf .book-card[data-book="reading"] [data-offline-badge]');
        const sum = document.getElementById('books-offline-summary');
        if (!b9 || !rd || !sum || !sum.textContent.includes('/')) return null;
        return { b9: b9.textContent, rd: rd.textContent, sum: sum.textContent };
      })()`);
      return (b && b.b9.includes('已可离线') && b.rd.includes('按需加载')) ? b : null;
    }, 10000, 'offline bookshelf badges');
    assert(badges.b9.includes('已可离线'));
    assert(badges.rd.includes('按需加载'));
    checks.push('3-bookshelf-offline-badges-accurate');

    // 4. Genuine offline boundary: cached band9 works; uncached reading displays clear Chinese prompt; download-all unlocks all offline
    await setBrowserOffline(cdp, true);
    await cdp.eval("location.hash = '#/book/band9'; true");
    await waitUntil(() => cdp.eval("document.querySelectorAll('#book-word-list .book-word-item').length >= 100"), 10000, 'offline cached band9');
    await cdp.eval("location.hash = '#/book/reading'; true");
    const offlineNotice = await waitUntil(() => cdp.eval("(() => { const wl = document.getElementById('book-word-list'); const rb = document.getElementById('book-retry-load'); return (wl && rb && wl.textContent.includes('当前处于离线状态')) ? wl.textContent : null; })()"), 10000, 'offline uncached notice');
    assert(offlineNotice.includes('尚未缓存'));

    await setBrowserOffline(cdp, false);
    await cdp.eval("location.hash = '#/books'; true");
    await waitUntil(() => cdp.eval("!!document.getElementById('books-offline-all')"), 10000, 'books offline-all btn');
    await cdp.eval("document.getElementById('books-offline-all').click(); true");
    await waitUntil(async () => {
      const st = await cdp.eval("(typeof getOfflineBookStatus === 'function') ? getOfflineBookStatus() : null");
      return st && st.cachedCount === st.totalCount && st.totalCount >= 16;
    }, 25000, 'download all 16 books offline');

    await setBrowserOffline(cdp, true);
    await cdp.eval("location.hash = '#/book/reading'; true");
    await waitUntil(() => cdp.eval("document.querySelectorAll('#book-word-list .book-word-item').length >= 100"), 10000, 'offline cached reading after download-all');
    await setBrowserOffline(cdp, false);
    checks.push('4-offline-boundary-and-download-all');

    // 5. Lazy Supabase SDK loads ONLY on explicit login action
    await cdp.eval("location.hash = '#/home'; location.reload(); true");
    await waitUntil(() => cdp.eval('window.__ieltsStorageHydrated === true && typeof renderHome === "function"'), 15000, 'reload for lazy sdk');
    await wait(200);
    await cdp.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");
    assert.equal(await cdp.eval("typeof window.supabase === 'undefined'"), true);
    requestedUrls.length = 0;
    await cdp.eval("document.getElementById('login-btn').click(); true");
    await waitUntil(() => cdp.eval("typeof window.supabase === 'object' && typeof window.supabase.createClient === 'function' && !document.getElementById('login-modal').classList.contains('hidden')"), 10000, 'lazy supabase login modal');
    assert(requestedUrls.some(u => /\/assets\/supabase\.[a-f0-9]+\.js/.test(u)), 'Clicking login must fetch hashed supabase SDK');
    await cdp.eval("document.getElementById('lm-close').click(); true");
    checks.push('5-lazy-supabase-sdk-on-login');

    // 6. P0/P1 regression: offline Home due review & Stats with deleted custom word never loop or print 'undefined'
    await cdp.eval(`(async () => {
      await caches.delete('ielts-assets-v1');
      location.hash = '#/home';
      location.reload();
      return true;
    })()`);
    await waitUntil(() => cdp.eval('window.__ieltsStorageHydrated === true && typeof renderHome === "function"'), 15000, 'reload for offline loop check');
    await wait(150);
    await cdp.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");
    await setBrowserOffline(cdp, true);
    requestedUrls.length = 0;
    await cdp.eval(`(() => {
      const t = todayStr();
      state = defaultState();
      state.review = { delve: { int: 1, next: t, lapses: 0, last: t } };
      state.wordbook = ['deletedcustomxyz'];
      state.notebook = { deletedcustomxyz: { count: 2, last: t } };
      saveState();
      renderHome();
      return true;
    })()`);
    await wait(600);
    const homeReqsCount = requestedUrls.filter(u => /\/assets\//.test(u)).length;
    assert(homeReqsCount <= 3, 'Offline renderHomeReview must not infinite-loop fetches, got ' + homeReqsCount);
    const homeRevTxt = await cdp.eval("(document.getElementById('home-review') || {}).textContent || ''");
    assert(homeRevTxt.includes('离线未缓存'), 'Offline #home-review must show offline hint: ' + homeRevTxt);

    requestedUrls.length = 0;
    await cdp.eval("switchView('stats'); true");
    await wait(600);
    const statsReqsCount = requestedUrls.filter(u => /\/assets\//.test(u)).length;
    assert(statsReqsCount <= 3, 'Offline renderStats with deleted custom word must not infinite-loop fetches, got ' + statsReqsCount);
    const reportTxt = await cdp.eval("(document.getElementById('report-panel') || {}).textContent || ''");
    assert(!reportTxt.includes('undefined'), 'Report panel must never render undefined weak topic: ' + reportTxt);
    await setBrowserOffline(cdp, false);
    checks.push('6-no-infinite-loop-offline-home-stats');

    // 7. P1 regression: openWordDetail after DICT preloaded still loads shard; recordAnswer handles Object.prototype keys safely
    await cdp.eval("localStorage.clear(); localStorage.setItem('ielts-onboard-v1','1'); location.hash='#/home'; location.reload(); true");
    await waitUntil(() => cdp.eval('window.__ieltsStorageHydrated === true && typeof ensureDictLoaded === "function"'), 15000, 'reload for dict+proto');
    await cdp.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");
    const modalPre = await cdp.eval(`(async () => {
      await ensureDictLoaded();
      return { hasDict: !!(DICT && DICT.suggest), hasWord: !!WORDS_BY_W.suggest };
    })()`);
    assert.equal(modalPre.hasDict, true);
    assert.equal(modalPre.hasWord, false);
    await cdp.eval("openWordDetail('suggest'); true");
    const hydratedModal = await waitUntil(() => cdp.eval("(() => { const cn = document.querySelector('#wm-body .wm-cn'); const sy = document.querySelector('#wm-body .wm-syns'); return (cn && sy) ? { cn: cn.textContent, hasSy: sy.children.length > 0 } : null; })()"), 10000, 'openWordDetail hydrate after DICT');
    assert(hydratedModal.cn.length > 0 && hydratedModal.hasSy);
    await cdp.eval("document.getElementById('wm-close').click(); true");

    const protoSafe = await cdp.eval(`(() => {
      const ok1 = recordAnswer('toString', false);
      const ok2 = saveState();
      return { ok1, ok2, revType: typeof state.review.toString, nbCount: state.notebook.toString ? state.notebook.toString.count : -1 };
    })()`);
    assert.equal(protoSafe.ok1, true);
    assert.equal(protoSafe.ok2, true);
    assert.equal(protoSafe.revType, 'object');
    assert.equal(protoSafe.nbCount, 1);
    checks.push('7-openWordDetail-after-dict-and-prototype-key-safety');

    // 8. P1 regression: rapid multiple clicks on #login-btn load supabase once cleanly
    await cdp.eval("localStorage.clear(); localStorage.setItem('ielts-onboard-v1','1'); location.hash='#/home'; location.reload(); true");
    await waitUntil(() => cdp.eval('window.__ieltsStorageHydrated === true && typeof renderHome === "function"'), 15000, 'reload for multi-click login');
    await wait(150);
    await cdp.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");
    requestedUrls.length = 0;
    await cdp.eval("document.getElementById('login-btn').click(); document.getElementById('login-btn').click(); document.getElementById('login-btn').click(); true");
    await waitUntil(() => cdp.eval("typeof window.supabase === 'object' && !document.getElementById('login-modal').classList.contains('hidden')"), 10000, 'multi-click login modal');
    const supaReqs = requestedUrls.filter(u => /\/assets\/supabase\.[a-f0-9]+\.js/.test(u));
    assert.equal(supaReqs.length, 1, 'Expected exactly 1 supabase script request, got ' + supaReqs.length);
    await cdp.eval("document.getElementById('lm-close').click(); true");
    checks.push('8-idempotent-multi-click-login-sdk');

    const errs = await cdp.eval('window.__errs || []');
    assert.deepEqual(errs, [], 'Unexpected runtime errors: ' + JSON.stringify(errs));

    await cdp.eval("localStorage.clear(); true");
    console.log('PASS e2e-sharding-lazy ' + JSON.stringify({ passed: checks.length, checks }));
  } finally {
    await setBrowserOffline(cdp, false).catch(() => {});
    if (_browserCdp) _browserCdp.close();
    cdp.close();
  }
})().catch(err => {
  console.error('FAIL e2e-sharding-lazy:', err && err.stack ? err.stack : err);
  process.exit(1);
});
