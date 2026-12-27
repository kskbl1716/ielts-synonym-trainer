'use strict';
/* Incremental sync state-machine, outbox WAL & SQL contract tests. No real HTTP. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('node:assert/strict');
const P = require('./progress-state.js');

const ROOT = path.resolve(__dirname, '..');
const clone = x => JSON.parse(JSON.stringify(x));
const runtimeSrc = fs.readFileSync(path.join(__dirname, 'progress-runtime.js'), 'utf8');
const cloudSrcOriginal = fs.readFileSync(path.join(__dirname, 'cloud.js'), 'utf8');
const cloudSrc = cloudSrcOriginal.replace(
  '  init();\n})();',
  '  window.cloudTest={onAuth,pushNow,loadFromCloud,initAuth,get:()=>({generation,dirty,loadingCloud,retryCount,user:sessionUser,mode:incrementalMode}),};\n})();'
);
assert.notEqual(cloudSrc, cloudSrcOriginal, 'cloudTest hook failed');

const tick = () => new Promise(r => setImmediate(r));
function deferred() { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; }

function makeLocalStorage(seedObj) {
  const map = new Map(Object.entries(seedObj || {}));
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    _raw: map
  };
}

function createIncrementalServer(seed) {
  const legacyRows = new Map(Object.entries((seed && seed.legacy) || {}).map(([id, data]) => [
    id, { data: clone(data), updated_at: '2026-12-01T00:00:00.000Z' }
  ]));
  const opsByUser = new Map();
  if (seed && seed.ops) {
    for (const [uid, arr] of Object.entries(seed.ops)) {
      opsByUser.set(uid, arr.map(o => clone(o)));
    }
  }
  return {
    legacyRows,
    opsByUser,
    requests: [],
    gate: null,
    fail: false,
    denyOps: false,
    schemaMissingOps: false,
    malformedOpNext: false,
    pushDropAfterCommit: false,
    activeUser: null,
    createClient(uidBox) {
      const srv = this;
      return {
        auth: {
          getSession: async () => ({data:{session:uidBox.current ? {
            user:{id:uidBox.current},access_token:'test-'+uidBox.current
          } : null}}),
          onAuthStateChange: () => {}
        },
        rpc: (fnName, params) => ({setHeader: async (header,value) => {
          assert.equal(header,'Authorization');
          assert.equal(value,'Bearer test-'+uidBox.current);
          const uid=uidBox.current;
          srv.requests.push({ kind: 'rpc', fnName, params: clone(params), userId: uidBox.current });
          if (srv.gate) await srv.gate({ kind: 'rpc', fnName, userId: uidBox.current, params });
          if (srv.fail) return { error: { code: 'NETWORK', message: 'Failed to fetch' } };
          if (srv.schemaMissingOps) return { error: { code: 'PGRST202', message: 'Could not find the function public.' + fnName + ' in the schema cache' } };
          if (srv.denyOps) return { error: { code: '42501', message: 'permission denied' } };
          if (fnName !== 'push_progress_ops') return { error: { code: 'PGRST202', message: 'unknown rpc' } };
          if (!uid) return { error: { code: '42501', message: 'not_authenticated' } };
          const list = srv.opsByUser.get(uid) || [];
          let headSeq = list.length ? list[list.length - 1].seq : 0;
          let minNew = null, maxNew = null;
          const acked = [];
          const pOps = (params && params.p_ops) || [];
          for (const item of pOps) {
            const existing = list.find(x => x.op_id === item.op_id);
            if (existing) {
              acked.push(item.op_id);
              continue;
            }
            headSeq++;
            list.push({
              seq: headSeq,
              op_id: item.op_id,
              kind: item.kind,
              payload: clone(item.payload),
              created_at: '2026-12-13T10:00:00.000Z'
            });
            if (minNew === null) minNew = headSeq;
            maxNew = headSeq;
            acked.push(item.op_id);
          }
          srv.opsByUser.set(uid, list);
          if (srv.pushDropAfterCommit) {
            srv.pushDropAfterCommit = false;
            return { error: { code: 'NETWORK', message: 'network drop after commit' } };
          }
          return { data: { head_seq: headSeq, min_new_seq: minNew, max_new_seq: maxNew, acked }, error: null };
        }}),
        from: (table) => {
          const req = { kind: 'read', table, filters: {}, _gt: null, _limit: 1000, _orderAsc: true };
          const runQuery = async () => {
            const uid = req.filters.user_id || uidBox.current;
            srv.requests.push(clone({ ...req, userId: uid }));
            if (srv.gate) await srv.gate({ ...req, userId: uid });
            if (srv.fail) return { error: { code: 'NETWORK', message: 'Failed to fetch' } };
            if (table === 'user_progress_ops') {
              if (srv.schemaMissingOps) {
                return { error: { code: 'PGRST205', message: "Could not find the table 'public.user_progress_ops' in the schema cache" } };
              }
              if (srv.denyOps) return { error: { code: '42501', message: 'permission denied' } };
              if (srv.malformedOpNext) {
                srv.malformedOpNext = false;
                return { data: [{ seq: 1, op_id: 'bad-op', kind: 'delta', payload: { cells: { '["bad"]': { value: 1, clock: [1, 0, 'x'] } }, counters: {} } }], error: null };
              }
              const list = (srv.opsByUser.get(uid) || []).filter(r =>
                req._gt === null || r.seq > req._gt);
              list.sort((a, b) => req._orderAsc ? (a.seq - b.seq) : (b.seq - a.seq));
              return { data: clone(list.slice(0, Math.min(req._limit, srv.rowLimit || Infinity))), error: null };
            }
            // legacy user_data
            const row = srv.legacyRows.get(uid);
            if (req.kind === 'read') return { data: row ? clone(row) : null, error: null };
            if (srv.denyOps) return { error: { code: '42501' } };
            if (req.kind === 'insert') {
              if (row) return { error: { code: '23505' } };
              srv.legacyRows.set(uid, clone(req.payload));
              return { data: [{ updated_at: req.payload.updated_at }], error: null };
            }
            if (!row || row.updated_at !== req.filters.updated_at) return { data: [], error: null };
            srv.legacyRows.set(uid, clone(req.payload));
            return { data: [{ updated_at: req.payload.updated_at }], error: null };
          };
          const q = {
            select() { return q; },
            eq(k, v) { req.filters[k] = v; return q; },
            gt(k, v) { if (k === 'seq') req._gt = v; return q; },
            order(_k, o) { req._orderAsc = !(o && o.ascending === false); return q; },
            limit(n) { req._limit = n; return q; },
            maybeSingle() { return runQuery(); },
            update(payload) { req.kind = 'update'; req.payload = clone(payload); return q; },
            insert(payload) { req.kind = 'insert'; req.payload = clone(payload); return q; },
            then(res, rej) { return runQuery().then(res, rej); }
          };
          return { select:q.select, update:q.update, insert:q.insert };
        }
      };
    }
  };
}

function createHarness(srv, lsSeed) {
  const ls = makeLocalStorage(lsSeed);
  const uidBox = { current: null };
  const listeners = new Map();
  const timers = new Map();
  let nextTimerId = 0;
  const notices = [];
  const client = srv.createClient(uidBox);

  const win = {
    __SUPA_CONFIG__: { url: 'https://synthetic.invalid', anon: 'mock',syncProtocol:srv.v2?2:1 },
    supabase: { createClient: () => client },
    addEventListener(n, f) { listeners.set(n, f); },
    ProgressState: P
  };
  const ctx = {
    window: win,
    globalThis: null, crypto:require('node:crypto').webcrypto, TextEncoder,
    document: { hidden: false, getElementById: () => null, querySelector: () => null, addEventListener(n, f) { listeners.set(n, f); } },
    localStorage: ls,
    ProgressState: P,
    toast: (m) => notices.push(m),
    console: { log() {}, warn() {}, error() {} },
    setTimeout(f, delay) { const id = ++nextTimerId; timers.set(id, { f, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fetch: () => { throw Error('HTTP forbidden'); },
    cancelLearningSession() {},
    Math, Date, JSON, Array, Object, Set, Map, String, Number, Boolean, Error, Promise, RegExp, parseInt, parseFloat, isNaN
  };
  ctx.globalThis = ctx;
  ctx.window.window = ctx.window;

  vm.createContext(ctx);
  vm.runInContext(runtimeSrc, ctx);
  // Expose runtime bindings to cloud IIFE inside ctx
  vm.runInContext(`
    if (typeof window.__ieltsSyncOutbox === 'undefined' && typeof globalThis.__ieltsSyncOutbox !== 'undefined') {
      window.__ieltsSyncOutbox = globalThis.__ieltsSyncOutbox;
    }
    var __progressBindings = { callSaveState: () => saveState(), callReplaceProgressState: (c) => replaceProgressState(c), getState: () => state, setState: (v) => { state = v; } };
  `, ctx);
  vm.runInContext(cloudSrc, ctx);

  return {
    get state() { return ctx.__progressBindings.getState(); },
    ctx,
    ls,
    win,
    notices,
    timers,
    a: win.cloudTest,
    auth(id) {
      uidBox.current = id || null;
      win.cloudTest.onAuth(id ? 'SIGNED_IN' : 'SIGNED_OUT', id ? { user: { id, email: id + '@example.invalid' } } : null);
    },
    sync() { return win.cloudTest.loadFromCloud(); },
    edit(fn) {
      fn(ctx.__progressBindings.getState());
      return ctx.__progressBindings.callSaveState();
    },
    replace(candidate) {
      const ok = ctx.__progressBindings.callReplaceProgressState(candidate);
      if (ok && typeof ctx.window.__ieltsProgressImported === 'function') ctx.window.__ieltsProgressImported();
      return ok;
    },
    async fireOnline() {
      const fn = listeners.get('online');
      if (fn) { fn(); await tick(); }
    },
    clearTimers() { timers.clear(); }
  };
}

const checks = [];
async function check(name, fn) { await fn(); checks.push(name); }

async function main() {
  // 1. SQL schema contract verification
  await check('1-sql-migration-contract-complete', async () => {
    const sql = fs.readFileSync(path.join(ROOT, 'work', 'supabase-incremental-sync.sql'), 'utf8');
    assert(sql.includes('CREATE TABLE IF NOT EXISTS public.user_sync_state'));
    assert(sql.includes('CREATE TABLE IF NOT EXISTS public.user_progress_ops'));
    assert(sql.includes('CONSTRAINT user_progress_ops_uid_op_key UNIQUE (user_id, op_id)'));
    assert(sql.includes('CONSTRAINT user_progress_ops_uid_seq_key UNIQUE (user_id, seq)'));
    assert(sql.includes('CREATE OR REPLACE FUNCTION public.push_progress_ops(p_ops JSONB)'));
    assert(sql.includes('SECURITY DEFINER'));
    assert(sql.includes('REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_progress_ops FROM PUBLIC, anon, authenticated'));
    assert(sql.includes('REVOKE ALL ON FUNCTION public.push_progress_ops(JSONB) FROM PUBLIC, anon'));
    assert(sql.includes('octet_length(v_payload::text) <= 4194304') || sql.includes('v_payload_bytes > 4194304'));
    assert(sql.includes('pg_advisory_xact_lock'));
    assert(sql.includes('auth.uid() = user_id'));
  });

  // 2. Concurrent offline increments on SAME word & payload stays compact delta
  await check('2-dual-offline-same-word-and-small-delta-payload', async () => {
    const seedStats = {};
    for (let i = 0; i < 400; i++) seedStats['word_' + i] = { seen: 3, correct: 2, wrong: 1 };
    seedStats.delve = { seen: 10, correct: 10, wrong: 0 };
    const baseline = P.migrate({ ...P.defaults(), stats: seedStats });
    const srv = createIncrementalServer({
      ops: {
        A: [{ seq: 1, op_id: 'seed-1', kind: 'bootstrap', payload: baseline._progress, created_at: '2026-12-01T00:00:00.000Z' }]
      }
    });
    const devA = createHarness(srv);
    const devB = createHarness(srv);
    devA.auth('A'); devB.auth('A');
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);

    devA.edit(s => { s.stats.delve.seen++; s.stats.delve.correct++; s.wordbook.push('alpha'); });
    devB.edit(s => { s.stats.delve.seen++; s.stats.delve.correct++; s.wordbook.push('beta'); });
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);
    assert.equal(await devA.sync(), true);

    assert.equal(devA.state.stats.delve.seen, 12);
    assert.equal(devA.state.stats.delve.correct, 12);
    assert.equal(devB.state.stats.delve.seen, 12);
    assert(devA.state.wordbook.includes('alpha') && devA.state.wordbook.includes('beta'));
    assert(devB.state.wordbook.includes('alpha') && devB.state.wordbook.includes('beta'));

    const rpcs = srv.requests.filter(r => r.kind === 'rpc');
    assert.equal(rpcs.length, 2);
    for (const r of rpcs) {
      assert.equal(r.params.p_ops[0].kind, 'delta');
      assert(JSON.stringify(r.params.p_ops[0]).length < 2500, 'delta op payload too large: ' + JSON.stringify(r.params.p_ops[0]).length);
    }
  });

  // 3. Idempotent retry after post-commit network drop
  await check('3-idempotent-op-retry-on-post-commit-drop', async () => {
    const srv = createIncrementalServer();
    const dev = createHarness(srv);
    dev.auth('A');
    assert.equal(await dev.sync(), true);

    dev.edit(s => { s.stats.delve = { seen: 1, correct: 1, wrong: 0 }; });
    srv.pushDropAfterCommit = true;
    assert.equal(await dev.sync(), false);
    assert.equal(dev.a.get().dirty, true);
    assert.equal(srv.opsByUser.get('A').length, 1);
    const pendingBeforeRetry = await dev.ctx.window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:A');
    assert.equal(pendingBeforeRetry.length, 1);

    // Retry succeeds via pull ack or idempotent push without incrementing seen twice
    assert.equal(await dev.sync(), true);
    assert.equal(dev.state.stats.delve.seen, 1);
    assert.equal(srv.opsByUser.get('A').length, 1);
    const pendingAfter = await dev.ctx.window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:A');
    assert.equal(pendingAfter.length, 0);
  });

  await check('SDK-select-before-filter-drains-v6-snapshot-and-offline-edit',async()=>{
    const srv=createIncrementalServer(), d=createHarness(srv);
    d.auth('A');
    const pending=()=>d.ctx.window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:A');
    d.edit(s=>{s.stats.delve={seen:1,correct:1,wrong:0};});
    srv.legacyRows.set('A',{data:clone(d.state),updated_at:new Date().toISOString()});
    d.edit(s=>{s.stats.delve.seen++;s.stats.delve.wrong++;});
    const before=await pending();
    assert.equal(before.length,2);
    srv.pushDropAfterCommit=true;
    assert.equal(await d.sync(),false);
    assert.equal(d.a.get().mode,'ops');
    const retained=await pending();
    assert(before.every(o=>retained.some(r=>r.opId===o.opId)));
    assert.equal(await d.sync(),true);
    assert.equal((await pending()).length,0);
    const fresh=createHarness(srv);fresh.auth('A');
    assert.equal(await fresh.sync(),true);
    assert.equal(fresh.state.stats.delve.seen,2);
    assert.equal(fresh.state.stats.delve.correct,1);
    assert.equal(fresh.state.stats.delve.wrong,1);
  });

  await check('legacy-CAS-only-ack-covered-edits',async()=>{
    const srv=createIncrementalServer(), d=createHarness(srv);
    srv.schemaMissingOps=true;
    d.auth('A');
    const pending=()=>d.ctx.window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:A');
    d.edit(s=>{s.stats.delve={seen:1,correct:1,wrong:0};});
    srv.gate=async r=>{
      if(r.kind==='insert') d.edit(s=>{s.stats.delve.seen++;s.stats.delve.correct++;});
      if(r.kind==='update') throw Error('offline');
    };
    assert.equal(await d.sync(),false);
    assert.equal(srv.legacyRows.get('A').data.stats.delve.seen,1);
    assert.equal((await pending()).length,1);
    srv.gate=null;
    assert.equal(await d.sync(),true);
    assert.equal((await pending()).length,0);
    assert.equal(srv.legacyRows.get('A').data.stats.delve.seen,2);
  });

  // 4. Interleaved concurrent push detects min_new_seq gap and pulls skipped op
  await check('4-concurrent-push-interleaving-never-skips-seq', async () => {
    const srv = createIncrementalServer();
    const devA = createHarness(srv);
    const devB = createHarness(srv);
    devA.auth('A'); devB.auth('A');
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);

    devA.edit(s => { s.wordbook.push('fromA'); });
    devB.edit(s => { s.wordbook.push('fromB'); });

    const gate = deferred();
    let blockedOnce = false;
    srv.gate = async (r) => {
      if (r.kind === 'rpc' && !blockedOnce) { blockedOnce = true; await gate.promise; }
    };
    const pA = devA.sync();
    await tick();
    // Wait until A passes pull and blocks right at RPC, then B pushes ahead of A!
    assert.equal(await devB.sync(), true);
    gate.resolve();
    assert.equal(await pA, true);

    assert(devA.state.wordbook.includes('fromA') && devA.state.wordbook.includes('fromB'));
    const curA = await devA.ctx.window.__ieltsSyncOutbox.getCursor('ielts-syn-trainer-v1:user:A');
    assert.equal(curA.seq, 2);
  });

  // 5. Same-timestamp >200 ops pagination boundary pulls all pages without drop
  await check('5-pagination-over-200-same-timestamp-ops', async () => {
    const ops = [];
    let prev = P.migrate(P.defaults());
    for (let i = 1; i <= 250; i++) {
      const next = P.clone(prev);
      next.wordbook.push('pw_' + i);
      const out = P.commitDelta(next, P.flat(prev), { words: ['pw_' + i] }, 'seed-dev', 1700000000000 + i);
      ops.push({ seq: i, op_id: 'bulk-' + i, kind: 'delta', payload: out.fragment, created_at: '2026-12-13T00:00:00.000Z' });
      prev = out.state;
    }
    const srv = createIncrementalServer({ ops: { A: ops } });
    const dev = createHarness(srv);
    dev.auth('A');
    assert.equal(await dev.sync(), true);
    assert.equal(dev.state.wordbook.length, 250);
    assert(dev.state.wordbook.includes('pw_1') && dev.state.wordbook.includes('pw_200') && dev.state.wordbook.includes('pw_250'));
    const cur = await dev.ctx.window.__ieltsSyncOutbox.getCursor('ielts-syn-trainer-v1:user:A');
    assert.equal(cur.seq, 250);
  });

  // 6. Offline deletions, reset to default, and backup restore lowering counts
  await check('6-offline-deletions-resets-and-backup-restore', async () => {
    const init = P.migrate({
      ...P.defaults(),
      wordbook: ['keep', 'remove_me'],
      goal: 60,
      stats: { delve: { seen: 20, correct: 15, wrong: 5 } },
      settings: { ...P.defaults().settings, theme: 'light' }
    });
    const srv = createIncrementalServer({
      ops: { A: [{ seq: 1, op_id: 'init-1', kind: 'bootstrap', payload: init._progress, created_at: '2026-12-13T00:00:00.000Z' }] }
    });
    const devA = createHarness(srv);
    const devB = createHarness(srv);
    devA.auth('A'); devB.auth('A');
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);

    // Offline delete + setting reset on A while B has stale pre-restore answer
    srv.fail = true;
    devA.edit(s => {
      s.wordbook = s.wordbook.filter(w => w !== 'remove_me');
      s.goal = 30;
      s.settings.theme = 'dark';
    });
    assert.equal(await devA.sync(), false);
    srv.fail = false;
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);
    assert(!devB.state.wordbook.includes('remove_me'));
    assert.equal(devB.state.goal, 30);
    assert.equal(devB.state.settings.theme, 'dark');

    // Now B is offline with an unpushed old answer; A restores a lower backup count (seen: 5)
    srv.fail = true;
    devB.edit(s => { s.stats.delve.seen++; s.stats.delve.correct++; });
    srv.fail = false;
    assert.equal(devA.replace({ stats: { delve: { seen: 5, correct: 5, wrong: 0 } }, daily: { date: '', count: 0 }, wordbook: ['keep'] }), true);
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);
    assert.equal(await devA.sync(), true);
    // B's stale pre-restore increment cannot resurrect 20 -> converges cleanly to 5
    assert.equal(devB.state.stats.delve.seen, 5);
    assert.equal(devA.state.stats.delve.seen, 5);

    // Post-restore increment converges normally (5 + 1 = 6)
    devB.edit(s => { s.stats.delve.seen++; s.stats.delve.correct++; });
    assert.equal(await devB.sync(), true);
    assert.equal(await devA.sync(), true);
    assert.equal(devA.state.stats.delve.seen, 6);
  });

  // 7. Zero-loss bootstrap from legacy user_data & pre-upgrade offline user namespace
  await check('7-legacy-user-data-and-preupgrade-bootstrap', async () => {
    const legacyCloud = { ...P.defaults(), wordbook: ['from-legacy-cloud'], stats: { lucid: { seen: 4, correct: 4, wrong: 0 } } };
    const preUpgradeLocal = P.migrate({ ...P.defaults(), wordbook: ['preupgrade-local'] });
    const srv = createIncrementalServer({ legacy: { A: legacyCloud } });
    const devA = createHarness(srv, { 'ielts-syn-trainer-v1:user:A': JSON.stringify(preUpgradeLocal) });
    devA.auth('A');
    assert.equal(await devA.sync(), true);
    assert(devA.state.wordbook.includes('from-legacy-cloud'));
    assert(devA.state.wordbook.includes('preupgrade-local'));
    assert(srv.opsByUser.get('A').length >= 1);

    const devB = createHarness(srv);
    devB.auth('A');
    assert.equal(await devB.sync(), true);
    assert(devB.state.wordbook.includes('from-legacy-cloud'));
    assert(devB.state.wordbook.includes('preupgrade-local'));
  });

  // 8. Missing user_progress_ops table falls back cleanly to legacy CAS; 42501 / malformed fail closed
  await check('8-schema-missing-fallback-and-security-fail-closed', async () => {
    const fallbackSrv = createIncrementalServer({ legacy: { A: { ...P.defaults(), wordbook: ['cas-seed'] } } });
    fallbackSrv.schemaMissingOps = true;
    const hFallback = createHarness(fallbackSrv);
    hFallback.auth('A');
    assert.equal(await hFallback.sync(), true);
    assert.equal(hFallback.a.get().mode, 'legacy');
    assert(hFallback.state.wordbook.includes('cas-seed'));
    hFallback.edit(s => { s.wordbook.push('cas-edit'); });
    assert.equal(await hFallback.sync(), true);
    assert(fallbackSrv.legacyRows.get('A').data.wordbook.includes('cas-edit'));

    assert.equal((await hFallback.ctx.window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:A')).length,0);

    // Permission denied must NEVER fallback to user_data and must retain outbox ops
    const deniedSrv = createIncrementalServer();
    deniedSrv.denyOps = true;
    const hDenied = createHarness(deniedSrv);
    hDenied.auth('A');
    hDenied.edit(s => { s.wordbook.push('keep-pending'); });
    assert.equal(await hDenied.sync(), false);
    assert.notEqual(hDenied.a.get().mode, 'legacy');
    const pendingDenied = await hDenied.ctx.window.__ieltsSyncOutbox.list('ielts-syn-trainer-v1:user:A');
    assert.equal(pendingDenied.length, 1);

    // Malformed op fails closed without advancing cursor
    const badSrv = createIncrementalServer();
    badSrv.malformedOpNext = true;
    const hBad = createHarness(badSrv);
    hBad.auth('A');
    assert.equal(await hBad.sync(), false);
    const curBad = await hBad.ctx.window.__ieltsSyncOutbox.getCursor('ielts-syn-trainer-v1:user:A');
    assert.equal(curBad.seq, 0);
  });

  // 9. Account switch A -> guest -> B isolates outbox, cursor & late async response
  await check('9-account-switch-isolates-outbox-and-late-response', async () => {
    const srv = createIncrementalServer({
      ops: {
        A: [{ seq: 1, op_id: 'a-1', kind: 'bootstrap', payload: P.migrate({ ...P.defaults(), wordbook: ['only-A'] })._progress, created_at: '2026-12-13T00:00:00.000Z' }],
        B: [{ seq: 1, op_id: 'b-1', kind: 'bootstrap', payload: P.migrate({ ...P.defaults(), wordbook: ['only-B'] })._progress, created_at: '2026-12-13T00:00:00.000Z' }]
      }
    });
    const gate = deferred();
    let held = false;
    srv.gate = async (r) => {
      if (r.table === 'user_progress_ops' && r.userId === 'A' && !held) { held = true; await gate.promise; }
    };
    const h = createHarness(srv, { 'ielts-syn-trainer-v1': JSON.stringify({ ...P.defaults(), wordbook: ['guest-keep'] }) });
    h.auth('A');
    const pendingA = h.sync();
    await tick();
    h.auth(null);
    assert(h.state.wordbook.includes('guest-keep'));
    h.auth('B');
    assert.equal(await h.sync(), true);
    gate.resolve();
    await pendingA;
    assert(h.state.wordbook.includes('only-B'));
    assert(!h.state.wordbook.includes('only-A'));
    assert(!h.state.wordbook.includes('guest-keep'));
    assert.equal((srv.opsByUser.get('B') || []).some(o => JSON.stringify(o).includes('only-A')), false);
  });

  // 10. Reload recovery via persisted localStorage opWal & cursor before sync
  await check('10-outbox-survives-simulated-reload-before-online', async () => {
    const srv = createIncrementalServer();
    srv.fail = true;
    const dev1 = createHarness(srv);
    dev1.auth('A');
    dev1.edit(s => { s.wordbook.push('offline-unsynced'); s.stats.vital = { seen: 2, correct: 2, wrong: 0 }; });
    assert.equal(await dev1.sync(), false);

    // Boot fresh runtime instance inheriting localStorage state (like browser reload)
    const snapshotLs = Object.fromEntries(dev1.ls._raw.entries());
    srv.fail = false;
    const dev2 = createHarness(srv, snapshotLs);
    dev2.auth('A');
    assert(dev2.state.wordbook.includes('offline-unsynced'));
    assert.equal(await dev2.sync(), true);
    assert(srv.opsByUser.get('A').length >= 1);

    const dev3 = createHarness(srv);
    dev3.auth('A');
    assert.equal(await dev3.sync(), true);
    assert(dev3.state.wordbook.includes('offline-unsynced'));
    assert.equal(dev3.state.stats.vital.seen, 2);
  });

  // 11. Reset to defaultState via replaceProgressState blocks remote pre-reset resurrection
  await check('11-reset-default-emits-replace-and-blocks-resurrection', async () => {
    const srv = createIncrementalServer();
    const devA = createHarness(srv);
    const devB = createHarness(srv);
    devA.auth('A'); devB.auth('A');
    devA.edit(s => { s.goal = 50; s.stats.delve = { seen: 8, correct: 8, wrong: 0 }; s.wordbook.push('w1'); });
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);

    // Offline B modifies goal to 80; A resets cleanly to defaults strictly later before coming back online
    srv.fail = true;
    devB.edit(s => { s.goal = 80; });
    srv.fail = false;
    const realDateNow = Date.now;
    const laterNow = realDateNow() + 1000;
    devA.ctx.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [laterNow])); }
      static now() { return laterNow; }
    };
    assert.equal(devA.replace(P.defaults()), true);
    assert.equal(await devA.sync(), true);
    assert.equal(await devB.sync(), true);
    assert.equal(devB.state.goal, 30);
    assert.deepEqual(devB.state.wordbook, []);
    assert.equal(devB.state.stats.delve, undefined);
  });

  // 12. Partial RPC ack stays dirty; malformed payload rejected; post-ops transient schema err does not downgrade; >200 pending pushes
  await check('12-partial-ack-malformed-payload-no-downgrade-and-multichunk-push', async () => {
    // Partial ack must fail closed and retain dirty + un-acked op
    const srvPartial = createIncrementalServer();
    const origCreate = srvPartial.createClient.bind(srvPartial);
    srvPartial.createClient = (uidBox) => {
      const c = origCreate(uidBox);
      const origRpc = c.rpc;
      c.rpc = (fn, params) => ({setHeader:async (...args) => {
        const res = await origRpc(fn, params).setHeader(...args);
        if (res && res.data && Array.isArray(res.data.acked)) res.data.acked = [];
        return res;
      }});
      return c;
    };
    const hPartial = createHarness(srvPartial);
    hPartial.auth('A');
    hPartial.edit(s => { s.wordbook.push('partial-keep'); });
    assert.equal(await hPartial.sync(), false);
    assert.equal(hPartial.a.get().dirty, true);

    // Malformed op payloads (missing cells/counters, bad version, unexpected top key) fail closed
    for (const badPayload of [
      {},
      { version: 2, cells: {}, counters: {} },
      { cells: null, counters: {} },
      { version: 1, cells: {}, counters: {}, evil: 1 }
    ]) {
      const badSrv = createIncrementalServer({
        ops: { A: [{ seq: 1, op_id: 'bad', kind: 'delta', payload: badPayload, created_at: '2026-12-13T00:00:00.000Z' }] }
      });
      const hBad = createHarness(badSrv);
      hBad.auth('A');
      assert.equal(await hBad.sync(), false);
    }

    // Transient RPC schema error AFTER user_progress_ops succeeded must NOT fallback to legacy user_data
    const splitSrv = createIncrementalServer({ legacy: { A: { ...P.defaults(), wordbook: ['legacy-only'] } } });
    const hSplit = createHarness(splitSrv);
    hSplit.auth('A');
    assert.equal(await hSplit.sync(), true);
    assert.equal(hSplit.a.get().mode, 'ops');
    splitSrv.schemaMissingOps = true;
    hSplit.edit(s => { s.wordbook.push('never-legacy'); });
    assert.equal(await hSplit.sync(), false);
    assert.equal(hSplit.a.get().mode, 'ops');
    assert.equal(splitSrv.legacyRows.get('A').data.wordbook.includes('never-legacy'), false);

    // 250 local pending ops drained cleanly in 2 chunks (200 + 50)
    const bulkSrv = createIncrementalServer();
    const hBulk = createHarness(bulkSrv);
    hBulk.auth('A');
    for (let i = 1; i <= 250; i++) {
      hBulk.edit(s => { s.wordbook.push('bk_' + i); });
    }
    const outbox = hBulk.ctx.window.__ieltsSyncOutbox;
    assert.equal((await outbox.list('ielts-syn-trainer-v1:user:A')).length, 250);
    assert.equal(await hBulk.sync(), true);
    assert.equal(bulkSrv.opsByUser.get('A').length, 250);
    assert.equal((await outbox.list('ielts-syn-trainer-v1:user:A')).length, 0);
  });

  // 13. Fresh device ignores legacy user_data once ops already contains bootstrap/replace (no ghost resurrection)
  await check('13-legacy-user-data-ignored-after-ops-replace', async () => {
    const legacyState = P.migrate({ ...P.defaults(), wordbook: ['ghost-legacy'] });
    const resetState = P.commit(legacyState, P.defaults(), 'dev-1', 2000000005000, { replace: true });
    const srv = createIncrementalServer({
      legacy: { A: legacyState },
      ops: {
        A: [
          { seq: 1, op_id: 'boot-1', kind: 'bootstrap', payload: legacyState._progress, created_at: '2026-12-13T00:00:00.000Z' },
          { seq: 2, op_id: 'rep-2', kind: 'replace', payload: resetState._progress, created_at: '2026-12-13T00:01:00.000Z' }
        ]
      }
    });
    const freshDev = createHarness(srv);
    freshDev.auth('A');
    assert.equal(await freshDev.sync(), true);
    assert.deepEqual(freshDev.state.wordbook, []);
  });

  await check('14-failed-progress-commit-blocks-ack-and-cursor-until-replay',async()=>{
    const seed=P.migrate({...P.defaults(),stats:{delve:{seen:4,correct:3,wrong:1}}});
    const srv=createIncrementalServer({ops:{A:[{seq:1,op_id:'first',kind:'bootstrap',payload:seed._progress}]}});
    const dev=createHarness(srv);
    dev.auth('A');
    const ob=dev.win.__ieltsSyncOutbox,ack=ob.ack,key='ielts-syn-trainer-v1:user:A';
    let acknowledgements=0;
    ob.ack=async (...args)=>{acknowledgements++;return ack(...args);};
    ob.flush=async()=>{if(dev.state.stats.delve) throw Error('transaction aborted');};
    assert.equal(await dev.sync(),false);
    assert.equal(acknowledgements,0);
    assert.equal((await ob.getCursor(key)).seq,0);
    ob.flush=async()=>{};
    assert.equal(await dev.sync(),true);
    assert.equal(dev.state.stats.delve.seen,4);
    assert.equal((await ob.getCursor(key)).seq,1);
    assert.equal(acknowledgements,1);
  });

  await check('15-atomic-large-replace-retry-and-followup',async()=>{
    const srv=createIncrementalServer(), dev=createHarness(srv);
    const key='ielts-syn-trainer-v1:user:A', ob=dev.win.__ieltsSyncOutbox;
    dev.auth('A');
    const snapshot=P.defaults();
    for(let i=0;i<8000;i++) snapshot.stats['词汇'+i+'字'.repeat(20)]={seen:5,correct:3,wrong:2};
    assert(dev.replace(snapshot));
    const parent=(await ob.list(key))[0];
    assert(Buffer.byteLength(JSON.stringify(parent.payload))>4194304);
    srv.pushDropAfterCommit=true;
    assert.equal(await dev.sync(),false);
    assert((await ob.list(key)).some(op=>op.opId===parent.opId));
    const first=srv.opsByUser.get('A')[0].op_id;
    assert.notEqual(first,parent.opId);
    const rows=srv.opsByUser.get('A');
    assert.equal(rows.at(-1).op_id,parent.opId);
    assert.equal(srv.requests.filter(r=>r.kind==='rpc').length,1);
    dev.edit(s=>{s.wordbook.push('later');});
    assert.equal(await dev.sync(),true);
    assert.equal((await ob.list(key)).length,0);
    const calls=srv.requests.filter(r=>r.kind==='rpc');
    assert(!calls.slice(1).some(r=>r.params.p_ops.some(o=>o.op_id===first)));
    for(const call of calls){
      let bytes=0;
      for(const op of call.params.p_ops){
        const size=Buffer.byteLength(JSON.stringify(op.payload).replace(/[:,]/g,'$& '));
        assert(size<=4194304);bytes+=size;
      }
      assert(bytes<=8388608);
    }
    const reader=createHarness(srv);reader.auth('A');
    assert.equal(await reader.sync(),true);
    assert.deepEqual(clone(reader.state.stats),snapshot.stats);
    assert(reader.state.wordbook.includes('later'));
  });

  await check('16-bootstrap-storage-failure-does-not-confirm-cursor',async()=>{
    const key='ielts-syn-trainer-v1:user:A',srv=createIncrementalServer();
    const dev=createHarness(srv,{[key]:JSON.stringify({...P.defaults(),wordbook:['preupgrade']})});
    dev.auth('A');
    const ob=dev.win.__ieltsSyncOutbox,set=dev.ls.setItem;
    dev.ls.setItem=function(k,v){if(k.endsWith(':sync-outbox'))throw Error('quota');return set.call(this,k,v);};
    assert.equal(await dev.sync(),false);
    assert.equal((await ob.getCursor(key)).bootstrapped,false);
    assert.equal((await ob.list(key)).length,0);
    dev.ls.setItem=set;
    assert.equal(await dev.sync(),true);
    assert.equal(srv.opsByUser.get('A').length,1);
  });

  await check('17-legacy-replace-merges-unseen-same-word-journal',async()=>{
    const key='ielts-syn-trainer-v1:user:A',base=P.migrate({...P.defaults(),stats:{word:{seen:10,correct:8,wrong:2}}});
    const dev=createHarness(createIncrementalServer(),{[key]:JSON.stringify(base)});
    dev.auth('A');
    const next=clone(base);next.stats.word.seen++;next.stats.word.wrong++;
    dev.ls.setItem(key+':journal:peer',JSON.stringify(P.commit(base,next,'peer',10)));
    assert(dev.replace(base));
    assert.deepEqual(clone(dev.state.stats.word),next.stats.word);
    assert.equal(await dev.sync(),true);
    assert.deepEqual(clone(dev.state.stats.word),next.stats.word);
  });

  await check('18-gap-and-ack-abort-retain-sync-state',async()=>{
    const key='ielts-syn-trainer-v1:user:A', srv=createIncrementalServer();
    const dev=createHarness(srv);dev.auth('A');
    const ob=dev.win.__ieltsSyncOutbox;
    srv.opsByUser.set('A',[{seq:2,op_id:'gap',kind:'delta',payload:P.migrate(P.defaults())._progress}]);
    assert.equal(await dev.sync(),false);
    assert.equal((await ob.getCursor(key)).seq,0);
    srv.opsByUser.set('A',[]);
    dev.edit(s=>{s.stats.x={seen:1,correct:1,wrong:0};});
    const ack=ob.ack;
    ob.ack=async()=>{throw Error('abort');};
    assert.equal(await dev.sync(),false);
    assert.equal((await ob.getCursor(key)).seq,0);
    assert.equal(dev.ls.getItem('ielts-lastsync:user:A'),null);
    assert.equal((await ob.list(key)).length,1);
    ob.ack=ack;
    assert.equal(await dev.sync(),true);
    assert.equal(dev.state.stats.x.seen,1);
    assert.equal(srv.opsByUser.get('A').length,1);
  });

  await check('19-indivisible-entry-retained-without-starving-later-edits',async()=>{
    const key='ielts-syn-trainer-v1:user:A',srv=createIncrementalServer();
    const dev=createHarness(srv);dev.auth('A');
    assert.equal(await dev.sync(),true);
    function attachCard(device){
      const card={innerHTML:''};
      device.ctx.document.getElementById=id=>id==='cloud-card'?card:null;
      return card;
    }
    const card=attachCard(dev);
    const ob=dev.win.__ieltsSyncOutbox;
    const counter={base:{clock:[1,0,'x'],value:1},writers:{['x'.repeat(4194304)]:1}};
    const huge=await ob.enqueue(key,'delta',{version:1,cells:{},counters:{'["stats","huge","seen"]':counter}});
    dev.edit(s=>{s.wordbook.push('small');});
    assert.equal(await dev.sync(),false);
    const pending=await ob.list(key);
    assert.equal(pending.length,1);
    assert.equal(pending[0].opId,huge.opId);
    assert.equal(srv.opsByUser.get('A').length,1);
    assert(JSON.stringify(srv.opsByUser.get('A')[0].payload).includes('small'));
    const warning=/超过云端单次保存上限/;
    assert.match(card.innerHTML,warning);
    dev.auth(null);assert.doesNotMatch(card.innerHTML,warning);
    dev.auth('B');assert.doesNotMatch(card.innerHTML,warning);
    const reopened=createHarness(srv,Object.fromEntries(dev.ls._raw));
    const restored=attachCard(reopened);
    reopened.auth('A');assert.match(restored.innerHTML,warning);
    srv.fail=true;assert.equal(await reopened.sync(),false);
    assert.match(restored.innerHTML,warning);
    srv.fail=false;
    // Simulate the operation having been acknowledged by a second tab.
    await reopened.win.__ieltsSyncOutbox.ack(key,[huge.opId]);
    assert(await reopened.sync());assert.doesNotMatch(restored.innerHTML,warning);
  });

  await check('20-durable-local-edit-with-failed-outbox-survives-reload',async()=>{
    for(const mode of ['answer','replace']){
      const srv=createIncrementalServer(),dev=createHarness(srv);
      dev.auth('A');assert(await dev.sync());
      const set=dev.ls.setItem;
      dev.ls.setItem=function(k,v){
        if(k.endsWith(':sync-outbox'))throw Error('quota');
        return set.call(this,k,v);
      };
      const stats={word:{seen:1,correct:1,wrong:0}};
      assert.equal(mode==='answer'?dev.edit(s=>{s.stats=stats;}):dev.replace({...P.defaults(),stats}),false);
      const disk={};
      for(let i=0;i<dev.ls.length;i++){const k=dev.ls.key(i);disk[k]=dev.ls.getItem(k);}
      const restarted=createHarness(srv,disk);restarted.auth('A');
      assert.equal(restarted.state.stats.word.seen,1);
      srv.pushDropAfterCommit=true;
      assert.equal(await restarted.sync(),false);
      assert(await restarted.sync());
      const reader=createHarness(srv);reader.auth('A');assert(await reader.sync());
      assert.deepEqual(clone(reader.state.stats),stats);
      assert.equal(srv.opsByUser.get('A').length,1);
    }
  });

  await check('21-session-switch-during-upload-cannot-write-to-next-user',async()=>{
    const srv=createIncrementalServer(),dev=createHarness(srv);
    dev.auth('A');assert(await dev.sync());
    dev.edit(s=>s.wordbook.push('only-a'));
    srv.gate=async req=>{if(req.kind==='rpc')dev.auth('B');};
    assert.equal(await dev.sync(),false);
    assert(!srv.opsByUser.get('B')?.length);
    srv.gate=null;
    assert(await dev.sync());
    assert(!dev.state.wordbook.includes('only-a'));
    dev.auth('A');assert(await dev.sync());
    assert.equal(srv.opsByUser.get('A').length,1);
  });

  await check('22-quota-does-not-delete-the-last-durable-journal',async()=>{
    const key='ielts-syn-trainer-v1:user:A:journal:peer';
    const raw=JSON.stringify({...P.defaults(),wordbook:['saved']});
    const dev=createHarness(createIncrementalServer(),{[key]:raw});
    dev.auth('A');
    const set=dev.ls.setItem;
    dev.ls.setItem=function(k,v){
      if(!k.includes(':pending-sync:'))throw Error('quota');
      set.call(this,k,v);
    };
    assert.equal(dev.edit(s=>s.wordbook.push('new')),false);
    assert.equal(dev.ls.getItem(key),raw);
    dev.ls.setItem=set;
    assert(await dev.sync());
    assert.deepEqual(clone(dev.state.wordbook).sort(),['new','saved']);
  });

  await check('23-failed-local-write-during-pull-is-retried-exactly-once',async()=>{
    for(const persistFailure of [false,true]){
      const srv=createIncrementalServer(),dev=createHarness(srv),peer=createHarness(srv);
      dev.auth('A');assert(await dev.sync());
      peer.auth('A');peer.edit(s=>s.wordbook.push('peer'));assert(await peer.sync());
      const set=dev.ls.setItem;
      let failed=false;
      srv.gate=async req=>{
        if(failed || req.table!=='user_progress_ops')return;
        dev.ls.setItem=()=>{throw Error('quota');};
        failed=dev.edit(s=>{s.stats.word={seen:1,correct:1,wrong:0};})===false;
        if(!persistFailure)dev.ls.setItem=set;
      };
      const first=await dev.sync();
      assert(failed);
      if(persistFailure){
        assert.equal(first,false);
        assert.equal((await dev.win.__ieltsSyncOutbox.getCursor('ielts-syn-trainer-v1:user:A')).seq,0);
      }
      dev.ls.setItem=set;srv.gate=null;
      assert(await dev.sync());assert(await dev.sync());
      assert(dev.state.wordbook.includes('peer'));
      const reader=createHarness(srv);reader.auth('A');assert(await reader.sync());
      assert.deepEqual(reader.state.stats.word,{seen:1,correct:1,wrong:0});
      assert.equal(srv.opsByUser.get('A').length,2);
    }
  });

  await check('24-server-page-cap-does-not-truncate-sync',async()=>{
    const srv=createIncrementalServer({ops:{A:[1,2,3].map(seq=>({
      seq,op_id:'cap-'+seq,kind:seq===1?'bootstrap':'delta',
      payload:P.migrate({...P.defaults(),wordbook:['page-'+seq]})._progress
    }))}});
    srv.rowLimit=1;
    const dev=createHarness(srv);dev.auth('A');
    assert(await dev.sync());
    assert.deepEqual(clone(dev.state.wordbook),['page-1','page-2','page-3']);
    assert.equal((await dev.win.__ieltsSyncOutbox.getCursor('ielts-syn-trainer-v1:user:A')).seq,3);
  });

  await check('25-peer-queue-is-applied-before-cursor-advances',async()=>{
    const srv=createIncrementalServer();
    const dev=createHarness(srv);dev.auth('A');assert(await dev.sync());
    const key='ielts-syn-trainer-v1:user:A';
    const snapshot=P.migrate({...P.defaults(),stats:{peer:{seen:1,correct:1,wrong:0}}});
    const ob=dev.win.__ieltsSyncOutbox;
    const list=ob.list;
    const peer={opId:'peer-1',kind:'delta',payload:snapshot._progress,order:1};
    ob.list=async key=>srv.opsByUser.get('A')?.length ? list(key) : [peer];
    assert(await dev.sync());
    assert.equal(dev.state.stats.peer?.seen,1);
    assert(await dev.sync());
    assert.equal(dev.state.stats.peer.seen,1);
  });

  await check('26-deltas-alone-do-not-replace-legacy-bootstrap',async()=>{
    const srv=createIncrementalServer({
      legacy:{A:{...P.defaults(),stats:{old:{seen:3,correct:2,wrong:1}}}},
      ops:{A:[{seq:1,kind:'delta',op_id:'initial',payload:{version:1,cells:{},counters:{}}}]}
    });
    const dev=createHarness(srv);dev.auth('A');assert(await dev.sync());
    assert.equal(srv.opsByUser.get('A').filter(op=>op.kind==='bootstrap').length,1);
    srv.legacyRows.clear();
    const reader=createHarness(srv);reader.auth('A');assert(await reader.sync());
    assert.equal(reader.state.stats.old.seen,3);
  });

  function v2(){
    const server=createIncrementalServer(), factory=server.createClient;
    server.v2=true;
    server.epoch='first';
    server.createClient=box=>{
      const c=factory.call(server,box), rpc=c.rpc;
      c.rpc=(name,p)=>({setHeader:async(k,value)=>{
        assert.equal(name,'sync_progress_v2');
        assert.equal(value,'Bearer test-'+box.current);
        assert.equal(p.p_version,2);
        const rows=server.opsByUser.get(box.current)||[],head=rows.at(-1)?.seq||0;
        if(p.p_action==='status')return {data:{epoch:server.epoch,head:server.head??head}};
        assert.equal(p.p_epoch,server.epoch);
        if(p.p_action==='pull')return {data:server.empty?[]:clone(rows.filter(o=>o.seq>p.p_after))};
        if(p.p_action==='segments')return server.segment(p.p_after);
        if(p.p_action==='known')return {data:rows.filter(o=>p.p_ops.includes(o.op_id)).map(o=>o.op_id)};
        assert.equal(p.p_action,'push');
        assert.equal(p.p_after,head);
        return rpc('push_progress_ops',p).setHeader(k,value);
      }});
      return c;
    };
    return server;
  }
  const keyV2='ielts-syn-trainer-v1:user:A';
  await check('v2-segment-integrity-retry-and-rollback',async()=>{
    const s=v2(),d=createHarness(s);d.auth('A');
    d.edit(x=>{x.stats.local={seen:1,correct:1,wrong:0};});
    const meta=P.migrate({...P.defaults(),stats:{past:{seen:4,wrong:1,correct:3}}})._progress;
    s.opsByUser.set('A',[{seq:1001,op_id:'tail',kind:'delta',payload:{cells:{},counters:{}}}]);
    const offsets=[];
    let bad=true;
    s.segment=after=>{
      offsets.push(after);
      const body=JSON.stringify({d:{},cells:after?{}:meta.cells,
        counters:after?Object.fromEntries(Object.entries(meta.counters).map(([k,v])=>[k,[{},v.base]])):{}});
      const sha=bad&&after?'invalid':require('node:crypto').createHash('sha256').update(body).digest('hex');
      return {data:[{lo:after+1,hi:after+500,sha,body}]};
    };
    assert.equal(await d.sync(),false);
    const out=d.win.__ieltsSyncOutbox;
    assert.equal((await out.getCursor(keyV2)).seq,0);
    assert.equal((await out.list(keyV2)).length,1);
    bad=false;s.pushDropAfterCommit=true;
    assert.equal(await d.sync(),false);assert(await d.sync());
    assert.deepEqual(offsets,[0,500,500]);
    assert.equal(d.state.stats.past.seen,4);assert.equal(d.state.stats.local.seen,1);
    s.head=1;assert.equal(await d.sync(),false);
    delete s.head;s.epoch='restored';s.empty=true;assert.equal(await d.sync(),false);
    s.empty=false;assert(await d.sync());assert.deepEqual(offsets,[0,500,500,0,500]);
    assert.equal(d.state.stats.local.seen,1);assert.equal((await out.list(keyV2)).length,0);
  });
  await check('v2-reset-conflict-retains-only-offline-increments',async()=>{
    const s=v2(),phone=createHarness(s),desktop=createHarness(s);
    phone.auth('A');desktop.auth('A');assert(await phone.sync());
    phone.edit(x=>{x.stats.old={seen:1,correct:1,wrong:0};});assert(await phone.sync());assert(await desktop.sync());
    desktop.replace(P.defaults());assert(await desktop.sync());
    for(let i=0;i<2;i++)phone.edit(x=>{x.stats.old.seen++;x.stats.old.wrong++;});
    phone.win.confirm=()=>false;assert.equal(await phone.sync(),false);
    assert.equal((await phone.win.__ieltsSyncOutbox.list(keyV2)).length,2);
    phone.win.confirm=()=>true;s.pushDropAfterCommit=true;assert.equal(await phone.sync(),false);
    assert(await phone.sync());assert(await desktop.sync());
    for(const d of [phone,desktop])assert.deepEqual(clone(d.state.stats.old),{seen:2,correct:0,wrong:2});
  });
  await check('v2-upgrade-only-sends-missing-local-fields',async()=>{
    const s=v2(),snapshot=P.migrate({...P.defaults(),lastDate:'2026-01-01',streak:3,stats:{past:{seen:4,correct:4,wrong:0}}});
    s.opsByUser.set('A',[{seq:1,op_id:'past',kind:'bootstrap',payload:snapshot._progress}]);
    const d=createHarness(s,{[keyV2]:JSON.stringify({...P.defaults(),wordbook:['entry']})});
    d.auth('A');assert(await d.sync());assert(await d.sync());
    assert.equal(d.state.lastDate,'2026-01-01');assert.equal(d.state.streak,3);
    const rows=s.opsByUser.get('A');assert.equal(rows.length,2);
    assert.equal(Object.keys(rows[1].payload.counters).length,0);
    assert.equal(Object.keys(rows[1].payload.cells).length,1);
  });
  console.log('PASS qa-cloud-incremental ' + JSON.stringify({ passed: checks.length, checks }));
}

main().catch(e => { console.error(e); process.exitCode = 1; });
