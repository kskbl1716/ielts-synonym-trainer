'use strict';
/**
 * Phase 2A IndexedDB 真实浏览器迁移与可靠性回归（CDP 9223，localhost:8000）
 * 覆盖：
 *   1. 同源自动无损迁移（旧版快照 + journal + 多账号命名空间 + 自定义词书）
 *   2. 迁移中断恢复（IDB 已部分写入但未标记完成、localStorage 仍存旧数据时不丢不重）
 *   3. 重复迁移幂等性（不会重复累加计数或重复写入自定义词书）
 *   4. 5,000 词 + 200 词自定义词书连续答题不触发 QuotaExceededError，localStorage 保持极小体积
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

class CDP {
  constructor(url) { this.ws = new WebSocket(url); this.id = 2000; this.pending = new Map(); }
  async open() {
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = ev => {
      const o = JSON.parse(ev.data);
      if (o.id && this.pending.has(o.id)) { this.pending.get(o.id)(o); this.pending.delete(o.id); }
    };
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise(res => { this.pending.set(id, res); this.ws.send(JSON.stringify({ id, method, params: params || {} })); });
  }
  async eval(expr, timeoutMs = 25000) {
    const id = ++this.id;
    const res = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP eval timeout after ' + timeoutMs + 'ms: ' + String(expr).replace(/\s+/g, ' ').slice(0, 80)));
      }, timeoutMs);
      this.pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      this.ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
    });
    const r = res.result || {};
    if (r.exceptionDetails) return '__EXC__ ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (e) {} }
}

async function reloadAndWaitReady(cdp) {
  const token = 'reload-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  await cdp.eval(`window.__ieltsReloadToken = ${JSON.stringify(token)}; true`).catch(() => {});
  await cdp.eval('location.reload(); true').catch(() => {});
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const ok = await cdp.eval(
        `typeof window !== "undefined" && window.__ieltsReloadToken !== ${JSON.stringify(token)} && document.readyState === "complete" && window.__ieltsStorageHydrated === true && typeof lexiconTotalCount === "function" && lexiconTotalCount() >= 7869`,
        5000
      );
      if (ok === true) {
        await cdp.eval('typeof ensureAllLexicon === "function" ? ensureAllLexicon() : null', 15000);
        const fullOk = await cdp.eval('typeof WORDS !== "undefined" && WORDS.length >= 7869', 5000);
        if (fullOk === true) return;
      }
    } catch (e) {
      // Transient execution-context teardown during navigation reload; retry until deadline.
    }
    await wait(100);
  }
  throw new Error('Timed out waiting for __ieltsStorageHydrated after reload');
}

(async () => {
  const page = await getPage();
  if (!page) throw new Error('no page on localhost:8000');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*://cdn.jsdelivr.net/*', '*jsdelivr*', '*supabase.co/*', '*hm.baidu.com*', '*iciba.com*'] });

  const checks = [];
  try {
    // 0. Clean slate
    await cdp.eval('localStorage.clear(); true');
    await reloadAndWaitReady(cdp);
    await cdp.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");

    // 1. Same-origin automatic migration: legacy guest + journal + user account + custom book
    await cdp.eval(`(() => {
      const legacy = {
        stats: {},
        daily: { date: '2026-12-08', count: 5 },
        streak: 3,
        lastDate: '2026-12-08',
        wordbook: ['thesis'],
        starred: ['thesis'],
        goal: 40,
        settings: { voice: 'uk', rate: 0.9, theme: 'light', font: 'l', pCount: 15, pDir: 'forward', book: 'all', pHint: 'c', layout: 'auto', remindOn: false, remindTime: '20:00', voiceName: '' },
        review: {},
        notebook: {},
        activity: { '2026-12-08': 5 },
        dayStats: { '2026-12-08': { n: 5, c: 4, w: 1 } }
      };
      for (let i = 0; i < 40; i++) {
        const w = WORDS[i].w;
        legacy.stats[w] = { seen: 2, correct: 2, wrong: 0 };
        legacy.review[w] = { int: 3, next: '2026-12-11', lapses: 0, last: '2026-12-08' };
      }
      legacy.stats.thesis = { seen: 3, correct: 2, wrong: 1 };
      const journal = ProgressState.commit(ProgressState.migrate(legacy), (() => {
        const x = JSON.parse(JSON.stringify(legacy));
        x.stats.thesis.seen = 4; x.stats.thesis.correct = 3;
        x.daily.count = 6; x.activity['2026-12-08'] = 6; x.dayStats['2026-12-08'].n = 6; x.dayStats['2026-12-08'].c = 5;
        return x;
      })(), 'legacy-tab-1', 1796730000000);
      const acc1 = {
        stats: { delve: { seen: 7, correct: 6, wrong: 1 } },
        daily: { date: '2026-12-08', count: 7 },
        wordbook: ['delve']
      };
      const customBooks = [{
        id: 'custom-mig-01',
        name: '迁移测试词书',
        desc: 'Migration test book',
        icon: '📥',
        entries: [
          { w: 'migword1', c: '迁移词一', s: ['migword2'], e: 'Migword1 sample.', k: 'migword1', p: '/m1/', pos: 'n.', d: 'desc1', z: 'l', lv: '2' },
          { w: 'migword2', c: '迁移词二', s: [], e: '', k: '', p: '/m2/', pos: 'n.', d: '', z: 'l', lv: '2' }
        ]
      }];
      localStorage.clear();
      localStorage.setItem('ielts-onboard-v1', '1');
      localStorage.setItem('ielts-syn-trainer-v1', JSON.stringify(legacy));
      localStorage.setItem('ielts-syn-trainer-v1:journal:legacy-tab-1', JSON.stringify(journal));
      localStorage.setItem('ielts-syn-trainer-v1:user:acc1', JSON.stringify(acc1));
      localStorage.setItem('ielts-custom-books-v1', JSON.stringify(customBooks));
      return true;
    })()`);

    await reloadAndWaitReady(cdp);

    const migRes = await cdp.eval(`(async () => {
      const hasLegacyKey = !!localStorage.getItem('ielts-syn-trainer-v1');
      const hasAccKey = !!localStorage.getItem('ielts-syn-trainer-v1:user:acc1');
      const hasCustomKey = !!localStorage.getItem('ielts-custom-books-v1');
      const idbActive = localStorage.getItem('ielts-idb-active');
      let lsTotalChars = 0;
      let lsNonBackupChars = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const len = k.length + (localStorage.getItem(k) || '').length;
        lsTotalChars += len;
        if (!k.endsWith(':legacy-backup')) lsNonBackupChars += len;
      }
      const thesisSeen = state.stats.thesis ? state.stats.thesis.seen : -1;
      const statsCount = Object.keys(state.stats || {}).length;
      const customHydrated = !!(WORDS_BY_W['migword1'] && BOOKS.some(b => b.id === 'custom-mig-01'));
      const accOk = switchProgressNamespace('acc1') && state.stats.delve && state.stats.delve.seen === 7 && state.wordbook.includes('delve');
      switchProgressNamespace(null);
      return { hasLegacyKey, hasAccKey, hasCustomKey, idbActive, lsTotalChars, lsNonBackupChars, thesisSeen, statsCount, customHydrated, accOk, theme: state.settings.theme };
    })()`);
    assert.equal(migRes.hasLegacyKey, false, 'Legacy main key should be removed after IDB migration');
    assert.equal(migRes.hasAccKey, false, 'Legacy user key should be removed after IDB migration');
    assert.equal(migRes.hasCustomKey, false, 'Legacy custom books key should be removed after IDB migration');
    assert.equal(migRes.idbActive, '1');
    assert(migRes.lsNonBackupChars < 2048, 'Expected compact non-backup localStorage < 2KB, got ' + migRes.lsNonBackupChars);
    assert.equal(migRes.thesisSeen, 4, 'Journal increment must merge onto legacy state');
    assert(migRes.statsCount >= 40);
    assert.equal(migRes.customHydrated, true, 'Custom book must hydrate into WORDS & BOOKS');
    assert.equal(migRes.accOk, true, 'User account namespace must migrate into IDB');
    assert.equal(migRes.theme, 'light');
    checks.push('1-same-origin-auto-migration');

    // Second reload purely from IndexedDB (no legacy keys in localStorage)
    await reloadAndWaitReady(cdp);
    const postReload = await cdp.eval(`({
      thesisSeen: state.stats.thesis ? state.stats.thesis.seen : -1,
      customPresent: !!(WORDS_BY_W['migword1'] && BOOKS.some(b => b.id === 'custom-mig-01')),
      goal: state.goal
    })`);
    assert.equal(postReload.thesisSeen, 4);
    assert.equal(postReload.customPresent, true);
    assert.equal(postReload.goal, 40);
    checks.push('2-idb-only-reload-persistence');

    // 2. Interrupted migration simulation: delete ['mig', ns] marker in IDB & re-seed localStorage snapshot (as if crash happened before cleanup)
    await cdp.eval(`(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('ielts-trainer-idb-v1', 1);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction(['kv'], 'readwrite');
      tx.objectStore('kv').delete(['mig', 'ielts-syn-trainer-v1']);
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
      db.close();
      // Re-plant the same pre-migration legacy snapshot (without touching sessionStorage wipe flag)
      const legacyDup = {
        stats: { thesis: { seen: 3, correct: 2, wrong: 1 } },
        daily: { date: '2026-12-08', count: 5 },
        wordbook: ['thesis']
      };
      localStorage.setItem('ielts-syn-trainer-v1', JSON.stringify(legacyDup));
      return true;
    })()`);
    await reloadAndWaitReady(cdp);
    const interruptedRes = await cdp.eval(`({
      thesisSeen: state.stats.thesis ? state.stats.thesis.seen : -1,
      dailyCount: state.daily ? state.daily.count : -1,
      lsCleared: !localStorage.getItem('ielts-syn-trainer-v1')
    })`);
    assert.equal(interruptedRes.thesisSeen, 4, 'Interrupted migration must not double-count or lose journal increment');
    assert.equal(interruptedRes.dailyCount, 6);
    assert.equal(interruptedRes.lsCleared, true);
    checks.push('3-interrupted-migration-idempotent');

    // 3. Repeated migration simulation: re-plant exact migrated JSON + custom book and reload
    await cdp.eval(`(() => {
      localStorage.setItem('ielts-syn-trainer-v1', JSON.stringify(state));
      localStorage.setItem('ielts-custom-books-v1', JSON.stringify([{
        id: 'custom-mig-01', name: '迁移测试词书', desc: 'Migration test book', icon: '📥',
        entries: [{ w: 'migword1', c: '迁移词一', s: ['migword2'], e: 'Migword1 sample.', k: 'migword1', p: '/m1/', pos: 'n.', d: 'desc1', z: 'l', lv: '2' }]
      }]));
      return true;
    })()`);
    await reloadAndWaitReady(cdp);
    const repeatRes = await cdp.eval(`({
      thesisSeen: state.stats.thesis ? state.stats.thesis.seen : -1,
      customBooksCount: BOOKS.filter(b => b.id === 'custom-mig-01').length,
      lsClean: !localStorage.getItem('ielts-syn-trainer-v1') && !localStorage.getItem('ielts-custom-books-v1')
    })`);
    assert.equal(repeatRes.thesisSeen, 4, 'Repeated migration must never double-count');
    assert.equal(repeatRes.customBooksCount, 1, 'Repeated migration must not duplicate custom books');
    assert.equal(repeatRes.lsClean, true);
    checks.push('4-repeated-migration-idempotent');

    // 4. 5,000-word + 200-word custom book quota-free persistence & O(1) save latency
    await cdp.eval('localStorage.clear(); true');
    await reloadAndWaitReady(cdp);
    const stressRes = await cdp.eval(`(async () => {
      const s = ProgressState.defaults();
      s.starred = []; s.review = {}; s.notebook = {}; s.activity = {}; s.dayStats = {}; s.recite = { books: {} };
      for (let i = 0; i < 5000; i++) {
        const w = WORDS[i].w;
        s.stats[w] = { seen: 3, correct: 2, wrong: 1 };
        s.review[w] = { int: 7, next: '2026-12-15', lapses: 1, last: '2026-12-08' };
        if (i % 4 === 0) { s.wordbook.push(w); s.notebook[w] = { count: 1, last: '2026-12-08' }; }
        if (i % 10 === 0) s.starred.push(w);
      }
      const cb = [{
        id: 'custom-stress-200',
        name: '压测200词',
        desc: 'stress',
        icon: '📥',
        entries: Array.from({ length: 200 }, (_, i) => ({
          w: 'stressw' + i, c: '压测词' + i, s: [], e: 'Example ' + i, k: 'stressw' + i, p: '-', pos: 'n.', d: 'Def ' + i, z: 'l', lv: '2'
        }))
      }];
      const okReplace = replaceProgressState(s);
      const okCustom = saveCustomBooks(cb);
      if (!okReplace || !okCustom) return { okReplace, okCustom };
      const times = [];
      let savesOk = 0;
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        if (recordAnswer(WORDS[i].w, true)) savesOk++;
        times.push(+(performance.now() - t0).toFixed(2));
      }
      // Wait for async IDB queue to drain (5,000 put operations + 200 custom words + 10 deltas)
      const drainDl = Date.now() + 10000;
      const hasPendingWal = () => !!localStorage.getItem('ielts-custom-books-wal') || Object.keys(localStorage).some(k => k.includes(':wal:'));
      while ((progressDirtyPending || hasPendingWal()) && Date.now() < drainDl) await new Promise(r => setTimeout(r, 40));
      await new Promise(r => setTimeout(r, 100));
      let lsChars = 0;
      const lsKeys = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const len = k.length + (localStorage.getItem(k) || '').length;
        lsChars += len;
        lsKeys[k] = len;
      }
      return {
        okReplace, okCustom, savesOk, progressDirtyPending,
        maxSaveMs: Math.max(...times),
        lsChars,
        lsKeys,
        word0Seen: state.stats[WORDS[0].w].seen
      };
    })()`);
    assert.equal(stressRes.okReplace, true);
    assert.equal(stressRes.okCustom, true);
    assert.equal(stressRes.savesOk, 10, 'All 10 answers at 5,000 words must save cleanly');
    assert.equal(stressRes.progressDirtyPending, false);
    assert(stressRes.lsChars < 5000, 'Expected localStorage < 5KB after IDB flush, got ' + stressRes.lsChars + ' ' + JSON.stringify(stressRes.lsKeys));
    await reloadAndWaitReady(cdp);
    const stressReload = await cdp.eval(`({
      statsCount: Object.keys(state.stats || {}).length,
      word0Seen: state.stats[WORDS[0].w] ? state.stats[WORDS[0].w].seen : -1,
      hasCustom200: !!(WORDS_BY_W['stressw199'] && BOOKS.some(b => b.id === 'custom-stress-200'))
    })`);
    assert.equal(stressReload.statsCount, 5000);
    assert.equal(stressReload.word0Seen, 4);
    assert.equal(stressReload.hasCustom200, true);
    checks.push('5-5000-words-quota-free-idb-persist (maxSaveMs=' + stressRes.maxSaveMs + ', lsChars=' + stressRes.lsChars + ')');

    // 6. Trailing list item removal (toggleStar on last element) + reload persistence
    const starRes = await cdp.eval(`(async () => {
      const target = state.starred[state.starred.length - 1];
      const beforeLen = state.starred.length;
      toggleStar(target);
      await new Promise(r => setTimeout(r, 300));
      return { target, beforeLen, afterLen: state.starred.length, stillHas: state.starred.includes(target) };
    })()`);
    assert.equal(starRes.stillHas, false);
    assert.equal(starRes.afterLen, starRes.beforeLen - 1);
    await reloadAndWaitReady(cdp);
    const starReload = await cdp.eval(`({
      len: state.starred.length,
      hasTarget: state.starred.includes(${JSON.stringify(starRes.target)})
    })`);
    assert.equal(starReload.len, starRes.beforeLen - 1);
    assert.equal(starReload.hasTarget, false, 'Trailing toggleStar removal must persist after reload');
    checks.push('6-trailing-toggleStar-removal-persists');

    // 7. exportProgress() works cleanly from IDB-backed state
    const exportRes = await cdp.eval(`(async () => {
      let exportedText = '';
      const origCreate = URL.createObjectURL;
      const origRevoke = URL.revokeObjectURL;
      const origClick = HTMLAnchorElement.prototype.click;
      let blobRef = null;
      URL.createObjectURL = function(b) { blobRef = b; return 'blob:test-export'; };
      URL.revokeObjectURL = function() {};
      HTMLAnchorElement.prototype.click = function() {};
      try {
        exportProgress();
        if (blobRef && typeof blobRef.text === 'function') exportedText = await blobRef.text();
      } finally {
        URL.createObjectURL = origCreate;
        URL.revokeObjectURL = origRevoke;
        HTMLAnchorElement.prototype.click = origClick;
      }
      const parsed = JSON.parse(exportedText);
      const v = ProgressState.validate(parsed);
      return { valid: !!(v && v.stats), statsCount: Object.keys(v.stats || {}).length, starredLen: (v.starred || []).length };
    })()`);
    assert.equal(exportRes.valid, true);
    assert.equal(exportRes.statsCount, 5000);
    assert.equal(exportRes.starredLen, starRes.beforeLen - 1);
    checks.push('7-exportProgress-from-idb');

    // 8. Reset 5,000-word state & delete all custom books persist cleanly across reload
    const resetRes = await cdp.eval(`(async () => {
      state = defaultState();
      const okState = saveState();
      const okCustom = saveCustomBooks([]);
      const dl = Date.now() + 8000;
      while (progressDirtyPending && Date.now() < dl) await new Promise(r => setTimeout(r, 40));
      await new Promise(r => setTimeout(r, 150));
      return { okState, okCustom, pending: progressDirtyPending };
    })()`);
    assert.equal(resetRes.okState, true);
    assert.equal(resetRes.okCustom, true);
    assert.equal(resetRes.pending, false, '5000-word reset IDB replace must complete cleanly');
    await reloadAndWaitReady(cdp);
    const resetReload = await cdp.eval(`({
      statsCount: Object.keys(state.stats || {}).length,
      starredLen: (state.starred || []).length,
      wordbookLen: (state.wordbook || []).length,
      hasCustom200: BOOKS.some(b => b.id === 'custom-stress-200') || !!WORDS_BY_W['stressw199']
    })`);
    assert.equal(resetReload.statsCount, 0, 'Reset stats must stay empty after reload');
    assert.equal(resetReload.starredLen, 0);
    assert.equal(resetReload.wordbookLen, 0);
    assert.equal(resetReload.hasCustom200, false, 'Deleted custom books must stay deleted after reload');
    checks.push('8-reset-5000-and-delete-custom-books');

    // 9. Corrupt localStorage JSON must remain untouched (never silently deleted)
    await cdp.eval("localStorage.setItem('ielts-syn-trainer-v1', '{broken-json'); true");
    await reloadAndWaitReady(cdp);
    const corruptRaw = await cdp.eval("localStorage.getItem('ielts-syn-trainer-v1')");
    assert.equal(corruptRaw, '{broken-json', 'Corrupt localStorage JSON must be preserved untouched');
    await cdp.eval("localStorage.removeItem('ielts-syn-trainer-v1'); true");
    checks.push('9-corrupt-localStorage-preserved');

    // 10. Cross-tab BroadcastChannel live progress delta & custom book sync
    const resp2 = await fetch(BASE + '/json/new?http://localhost:8000/', { method: 'PUT' });
    const page2 = await resp2.json();
    const cdp2 = new CDP(page2.webSocketDebuggerUrl);
    try {
      await cdp2.open();
      await cdp2.send('Network.enable');
      await cdp2.send('Network.setBlockedURLs', { urls: ['*://cdn.jsdelivr.net/*', '*jsdelivr*', '*supabase.co/*', '*hm.baidu.com*', '*iciba.com*'] });
      const dead2 = Date.now() + 20000;
      while (Date.now() < dead2) {
        const hyd2 = await cdp2.eval('typeof window !== "undefined" && window.__ieltsStorageHydrated === true && typeof ensureAllLexicon === "function"', 5000).catch(() => false);
        if (hyd2 === true) {
          await cdp2.eval('ensureAllLexicon()', 15000);
          const ready2 = await cdp2.eval('typeof WORDS !== "undefined" && WORDS.length >= 7869', 5000).catch(() => false);
          if (ready2 === true) break;
        }
        await wait(100);
      }
      await cdp2.eval("window.__errs=[]; window.addEventListener('error', e => window.__errs.push(String(e.message))); true");
      const bcWord = await cdp.eval('WORDS[1].w');
      const sendOk = await cdp.eval(`(() => {
        const ok1 = recordAnswer(${JSON.stringify(bcWord)}, true);
        const ok2 = saveCustomBooks([{
          id: 'custom-bc-sync',
          name: '跨标签同步测试',
          desc: 'bc',
          icon: '📘',
          entries: [{ w: 'bcsyncword', c: '同步词', s: [], e: 'Example bc', k: 'bcsyncword', p: '-', pos: 'n.', d: 'Def bc', z: 'l', lv: '2' }]
        }]);
        return ok1 && ok2;
      })()`);
      assert.equal(sendOk, true);
      let synced = null;
      const syncDeadline = Date.now() + 6000;
      while (Date.now() < syncDeadline) {
        synced = await cdp2.eval(`({
          seen: state.stats[${JSON.stringify(bcWord)}] ? state.stats[${JSON.stringify(bcWord)}].seen : 0,
          hasBook: BOOKS.some(b => b.id === 'custom-bc-sync'),
          hasWord: !!WORDS_BY_W['bcsyncword']
        })`);
        if (synced && synced.seen >= 1 && synced.hasBook && synced.hasWord) break;
        await wait(100);
      }
      assert(synced && synced.seen >= 1, 'Tab 2 must receive live progress delta via BroadcastChannel: ' + JSON.stringify(synced));
      assert.equal(synced.hasBook, true, 'Tab 2 must receive custom book update via BroadcastChannel');
      assert.equal(synced.hasWord, true, 'Tab 2 WORDS_BY_W must reflect synced custom book');
      const errs2 = await cdp2.eval('window.__errs || []');
      assert.deepEqual(errs2, [], 'Unexpected errors in Tab 2: ' + JSON.stringify(errs2));
      checks.push('10-cross-tab-broadcast-progress-and-custom-books');
    } finally {
      cdp2.close();
      try { await fetch(BASE + '/json/close/' + page2.id); } catch (e) {}
    }

    const errs = await cdp.eval('window.__errs || []');
    assert.deepEqual(errs, [], 'Unexpected runtime errors: ' + JSON.stringify(errs));

    // Clean up test DB state
    await cdp.eval(`(async () => {
      localStorage.clear();
      saveCustomBooks([]);
      state = defaultState();
      saveState();
      const dl = Date.now() + 8000;
      while (progressDirtyPending && Date.now() < dl) await new Promise(r => setTimeout(r, 40));
      await new Promise(r => setTimeout(r, 150));
      return true;
    })()`);
    await reloadAndWaitReady(cdp);
    console.log('PASS e2e-idb-migration ' + JSON.stringify({ passed: checks.length, checks }));
  } finally {
    cdp.close();
  }
})().catch(err => {
  console.error('FAIL e2e-idb-migration:', err && err.stack ? err.stack : err);
  process.exit(1);
});
