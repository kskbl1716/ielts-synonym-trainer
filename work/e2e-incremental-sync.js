'use strict';
/**
 * Stage 3B 增量云同步（真实 Chromium IndexedDB Outbox + WAL + CRDT）端到端回归（CDP 9223）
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
  constructor(url) { this.ws = new WebSocket(url); this.id = 4000; this.pending = new Map(); this.listeners = new Map(); }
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
  on(m, fn) { if (!this.listeners.has(m)) this.listeners.set(m, []); this.listeners.get(m).push(fn); }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result ? r.result.value : undefined;
  }
  async navigate(url) {
    await this.send('Page.navigate', { url });
    for (let i = 0; i < 60; i++) {
      const ok = await this.eval(`document.readyState==='complete' && !!window.__ieltsStorageHydrated`).catch(() => false);
      if (ok) { await this.eval(`window.__ieltsStorageReady`); return; }
      await wait(120);
    }
    throw new Error('navigate ready timeout');
  }
  close() { try { this.ws.close(); } catch {} }
}

const PRELOAD_MOCK_SCRIPT = `
(() => {
  const SS_KEY = '__cdp_inc_mock_v1';
  const loadMock = () => {
    try { return JSON.parse(sessionStorage.getItem(SS_KEY) || 'null') || { offline: false, session: null, legacy: null, ops: [], pushPayloads: [] }; }
    catch (e) { return { offline: false, session: null, legacy: null, ops: [], pushPayloads: [] }; }
  };
  const saveMock = (m) => { sessionStorage.setItem(SS_KEY, JSON.stringify(m)); };
  window.__cdpCloudMock = {
    reset(cfg) { saveMock(Object.assign({ offline: false, session: null, legacy: null, ops: [], pushPayloads: [] }, cfg || {})); },
    get() { return loadMock(); },
    setOffline(off) { const m = loadMock(); m.offline = !!off; saveMock(m); },
    pushServerOp(op) {
      const m = loadMock();
      const nextSeq = m.ops.length ? m.ops[m.ops.length - 1].seq + 1 : 1;
      m.ops.push(Object.assign({}, op, { seq: nextSeq }));
      saveMock(m);
      return nextSeq;
    }
  };
  window.__SUPA_CONFIG__ = { url: 'https://synthetic-cloud.invalid', anon: 'mock-anon' };
  const authListeners = [];
  window.supabase = {
    createClient() {
      return {
        auth: {
          onAuthStateChange(fn) { authListeners.push(fn); },
          getSession() { return Promise.resolve({ data: { session: loadMock().session } }); },
          signInWithPassword() { return Promise.resolve({ data: { session: loadMock().session }, error: null }); },
          signOut() { const m = loadMock(); m.session = null; saveMock(m); authListeners.forEach(fn => fn('SIGNED_OUT', null)); return Promise.resolve({}); }
        },
        rpc(fnName, params) {
          // Match the SDK builder and require the verified session on each push.
          return { async setHeader(name, value) {
            const m = loadMock();
            if (!m.session || !m.session.access_token || name !== 'Authorization' ||
                value !== 'Bearer ' + m.session.access_token) {
              throw new Error('Missing or mismatched upload session');
            }
            if (m.offline) return { error: { code: 'NETWORK', message: 'Failed to fetch' } };
            if (fnName !== 'push_progress_ops') return { error: { code: 'PGRST202', message: 'unknown rpc' } };
            let head = m.ops.length ? m.ops[m.ops.length - 1].seq : 0;
            let minNew = null, maxNew = null;
            const acked = [];
            for (const item of ((params && params.p_ops) || [])) {
              m.pushPayloads.push(item);
              const dup = m.ops.find(x => x.op_id === item.op_id);
              if (dup) { acked.push(item.op_id); continue; }
              head++;
              m.ops.push({ seq: head, op_id: item.op_id, kind: item.kind, payload: item.payload, created_at: '2026-12-13T10:00:00.000Z' });
              if (minNew === null) minNew = head;
              maxNew = head;
              acked.push(item.op_id);
            }
            saveMock(m);
            return { data: { head_seq: head, min_new_seq: minNew, max_new_seq: maxNew, acked }, error: null };
          } };
        },
        from(table) {
          const req = { table, kind: 'read', userId: null, gtSeq: null, limit: 1000, asc: true };
          const run = async () => {
            const m = loadMock();
            if (m.offline) return { error: { code: 'NETWORK', message: 'Failed to fetch' } };
            if (table === 'user_progress_ops') {
              if (req.userId && m.session && m.session.user && req.userId !== m.session.user.id) return { data: [], error: null };
              const rows = m.ops.filter(r => req.gtSeq === null ? true : r.seq > req.gtSeq).slice();
              rows.sort((a, b) => req.asc ? (a.seq - b.seq) : (b.seq - a.seq));
              return { data: rows.slice(0, req.limit), error: null };
            }
            return { data: m.legacy ? { data: m.legacy, updated_at: '2026-12-01T00:00:00.000Z' } : null, error: null };
          };
          const q = {
            select() { return q; },
            eq(k, v) { if (k === 'user_id') req.userId = v; return q; },
            gt(k, v) { if (k === 'seq') req.gtSeq = v; return q; },
            order(_k, o) { req.asc = !(o && o.ascending === false); return q; },
            limit(n) { req.limit = n; return q; },
            maybeSingle() { return run(); },
            then(res, rej) { return run().then(res, rej); }
          };
          return { select: q.select };
        }
      };
    }
  };
})();
`;

async function waitUntilSynced(cdp, targetSeq) {
  for (let i = 0; i < 60; i++) {
    const res = await cdp.eval(`(async () => {
      const ns = 'ielts-syn-trainer-v1:user:u-inc-1';
      const cur = await window.__ieltsSyncOutbox.getCursor(ns);
      const outbox = await window.__ieltsSyncOutbox.list(ns);
      const cardTxt = (document.getElementById('cloud-card') || {}).textContent || '';
      const loading = cardTxt.includes('正在同步');
      return { seq: cur.seq, bootstrapped: cur.bootstrapped, pending: outbox.length, loading };
    })()`);
    if (res.bootstrapped && res.seq >= targetSeq && res.pending === 0 && !res.loading) return res;
    await wait(120);
  }
  throw new Error('Timed out waiting for incremental sync seq >= ' + targetSeq);
}

(async () => {
  const page = await getPage();
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.open();

  let preloadId = null;
  try {
  const errors = [];
  cdp.on('Runtime.exceptionThrown', p => errors.push(p.exceptionDetails?.text || 'exception'));
  cdp.on('Page.javascriptDialogOpening', async () => {
    await cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });

  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://synthetic-cloud.invalid/*' }] });
  cdp.on('Fetch.requestPaused', async ({ requestId }) => {
    await cdp.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'content-type', value: 'application/json' }],
      body: Buffer.from('{"external":{"email":true}}').toString('base64')
    }).catch(() => {});
  });

  // Wipe IDB cleanly first before installing mock preload
  await cdp.navigate('http://localhost:8000/');
  await cdp.eval(`(async () => {
    localStorage.clear(); sessionStorage.clear();
    await new Promise(res => { const r = indexedDB.deleteDatabase('ielts-trainer-idb-v1'); r.onsuccess = r.onerror = r.onblocked = () => res(); });
    return true;
  })()`);

  const addRes = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: PRELOAD_MOCK_SCRIPT });
  preloadId = addRes && addRes.identifier;

  // Seed legacy user_data before boot with active session
  await cdp.navigate('http://localhost:8000/');
  await cdp.eval(`(() => {
    window.__cdpCloudMock.reset({
      session: { access_token: 'synthetic-session', user: { id: 'u-inc-1', email: 'u1@example.invalid' } },
      legacy: {
        stats: { delve: { seen: 3, correct: 3, wrong: 0 } },
        daily: { date: '2026-12-13', count: 3 },
        wordbook: ['legacy-web'],
        settings: ProgressState.defaults().settings
      }
    });
    return true;
  })()`);

  const checks = [];

  // Check 1: Reboot -> auto-bootstraps legacy user_data into user_progress_ops & persists cursor in IDB
  await cdp.navigate('http://localhost:8000/');
  const sync1 = await waitUntilSynced(cdp, 1);
  const c1 = await cdp.eval(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('ielts-trainer-idb-v1', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const tx = db.transaction(['kv'], 'readonly');
    const cur = await new Promise(res => { const r = tx.objectStore('kv').get(['cloud_cursor', 'ielts-syn-trainer-v1:user:u-inc-1']); r.onsuccess = () => res(r.result); });
    db.close();
    const mock = window.__cdpCloudMock.get();
    return {
      hasLegacy: state.wordbook.includes('legacy-web'),
      seen: state.stats.delve ? state.stats.delve.seen : -1,
      idbSeq: cur ? cur.seq : -1,
      bootstrapped: !!(cur && cur.bootstrapped),
      opsCount: mock.ops.length,
      firstKind: mock.ops[0] ? mock.ops[0].kind : null
    };
  })()`);
  assert.equal(c1.hasLegacy, true);
  assert.equal(c1.seen, 3);
  assert.equal(c1.idbSeq, 1);
  assert.equal(c1.bootstrapped, true);
  assert.equal(c1.opsCount, 1);
  assert.equal(c1.firstKind, 'bootstrap');
  assert.equal(sync1.pending, 0);
  checks.push('1-idb-legacy-seed-and-cursor-persist');

  // Check 2: Immediate offline save -> verify synchronous opWAL before IDB commits & survives immediate Chrome reload
  const immediateOpWal = await cdp.eval(`(async () => {
    window.__cdpCloudMock.setOffline(true);
    await ensureBookLoaded('default');
    state.stats.delve.seen++;
    state.stats.delve.correct++;
    if (!state.wordbook.includes('delve')) state.wordbook.push('delve');
    saveState();
    return Object.keys(localStorage).some(k => k.startsWith('ielts-syn-trainer-v1:user:u-inc-1:opwal:'));
  })()`);
  assert.equal(immediateOpWal, true, 'Expected synchronous opWAL entry before IDB commit');

  await cdp.navigate('http://localhost:8000/');
  const c2 = await cdp.eval(`(async () => {
    const pending = await window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:u-inc-1');
    return {
      seen: state.stats.delve ? state.stats.delve.seen : -1,
      hasDelve: state.wordbook.includes('delve'),
      pendingCount: pending.length,
      firstKind: pending[0] ? pending[0].kind : null
    };
  })()`);
  assert.equal(c2.seen, 4);
  assert.equal(c2.hasDelve, true);
  assert(c2.pendingCount >= 1 && c2.firstKind === 'delta', 'Pending delta outbox must survive Chrome reload');
  checks.push('2-offline-answers-outbox-survives-reload');

  // Check 3: Second offline device pushes seq=2 (+1 delve, remove 'legacy-web') -> come online -> click #cc-sync -> converges to 5
  await cdp.eval(`(async () => {
    const otherBase = ProgressState.migrate({
      stats: { delve: { seen: 3, correct: 3, wrong: 0 } },
      daily: { date: '2026-12-13', count: 3 },
      wordbook: ['legacy-web']
    });
    const nextState = ProgressState.clone(otherBase);
    nextState.stats.delve.seen++;
    nextState.stats.delve.correct++;
    nextState.wordbook = [];
    const committed = ProgressState.commit(otherBase, nextState, 'other-dev', Date.now() + 5000);
    window.__cdpCloudMock.pushServerOp({
      op_id: 'other-op-2',
      kind: 'delta',
      payload: committed._progress,
      created_at: '2026-12-13T10:05:00.000Z'
    });
    window.__cdpCloudMock.setOffline(false);
    if (typeof switchView === 'function') switchView('settings');
    const dataTab = document.querySelector('[data-set-tab="data"]');
    if (dataTab) dataTab.click();
    const syncBtn = document.getElementById('cc-sync');
    if (!syncBtn) throw new Error('missing #cc-sync button');
    syncBtn.click();
    return true;
  })()`);
  await waitUntilSynced(cdp, 3);
  const c3 = await cdp.eval(`(async () => {
    const mock = window.__cdpCloudMock.get();
    const deltaPush = mock.pushPayloads.find(p => p.kind === 'delta');
    return {
      seen: state.stats.delve ? state.stats.delve.seen : -1,
      hasLegacy: state.wordbook.includes('legacy-web'),
      hasDelve: state.wordbook.includes('delve'),
      opsCount: mock.ops.length,
      deltaSize: deltaPush ? JSON.stringify(deltaPush).length : -1
    };
  })()`);
  assert.equal(c3.seen, 5, 'Concurrent offline device + local IDB outbox must sum cleanly to 5');
  assert.equal(c3.hasLegacy, false, 'Remote deletion must survive convergence');
  assert.equal(c3.hasDelve, true);
  assert.equal(c3.opsCount, 3);
  assert(c3.deltaSize > 0 && c3.deltaSize < 3000, 'Expected compact delta payload, got ' + c3.deltaSize);
  checks.push('3-online-flushes-small-delta-and-merges-second-device');

  // Check 4: Real UI #set-reset emits 'replace' op, drains outbox, and persists empty state after reload
  await cdp.eval(`(() => {
    const resetBtn = document.getElementById('set-reset');
    if (!resetBtn) throw new Error('missing #set-reset button');
    resetBtn.click();
    return true;
  })()`);
  await waitUntilSynced(cdp, 4);
  await cdp.navigate('http://localhost:8000/');
  const c4 = await cdp.eval(`(async () => {
    const outbox = await window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:u-inc-1');
    const mock = window.__cdpCloudMock.get();
    return {
      hasDelve: !!(state.stats && state.stats.delve),
      wordbook: state.wordbook.slice(),
      pending: outbox.length,
      lastOpKind: mock.ops.length ? mock.ops[mock.ops.length - 1].kind : null
    };
  })()`);
  assert.equal(c4.hasDelve, false);
  assert.deepEqual(c4.wordbook, []);
  assert.equal(c4.pending, 0);
  assert.equal(c4.lastOpKind, 'replace');
  checks.push('4-ui-reset-replace-op-syncs-and-converges');

  assert.deepEqual(errors, [], 'Unexpected browser errors: ' + JSON.stringify(errors));
  console.log('PASS e2e-incremental-sync ' + JSON.stringify({ passed: checks.length, checks }));
  } finally {
    if (preloadId) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: preloadId }).catch(() => {});
    await cdp.send('Fetch.disable').catch(() => {});
    await cdp.eval(`(async () => {
      localStorage.clear(); sessionStorage.clear();
      await new Promise(res => { const r = indexedDB.deleteDatabase('ielts-trainer-idb-v1'); r.onsuccess = r.onerror = r.onblocked = () => res(); });
      return true;
    })()`).catch(() => {});
    cdp.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
