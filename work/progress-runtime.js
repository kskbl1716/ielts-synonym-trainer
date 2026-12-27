/* Persistence runtime: IndexedDB primary stores + O(1) synchronous delta WAL + BroadcastChannel.
 * - Browser mode (indexedDB present): bulky O(N) progress & custom books live in IndexedDB
 *   ('ielts-trainer-idb-v1'), while localStorage holds only a tiny (<1KB) boot cache and
 *   unflushed O(1) delta WAL entries removed per-seq once each IDB transaction commits.
 * - Legacy localStorage data (guest, :user:*, :journal:*, ielts-custom-books-v1) migrates
 *   idempotently via CRDT merge into IndexedDB; corrupt JSON is preserved untouched.
 * - Node/VM fallback (indexedDB absent or IDB blocked/unavailable): synchronous localStorage journal engine.
 */
let DB_KEY = 'ielts-syn-trainer-v1';
const PROGRESS_GUEST_KEY = DB_KEY;
const progressClone = x => (typeof ProgressState !== 'undefined' && ProgressState.clone) ? ProgressState.clone(x) : JSON.parse(JSON.stringify(x));
// A cloned/opened tab copies sessionStorage, so writer identity must be unique per Document.
const PROGRESS_WRITER = 'tab-' + (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
function defaultState() { return ProgressState.defaults(); }

const hasIDB = (typeof indexedDB !== 'undefined' && indexedDB && typeof indexedDB.open === 'function');
const IDB_NAME = 'ielts-trainer-idb-v1';
const IDB_VERSION = 1;
const IDB_ACTIVE_KEY = 'ielts-idb-active';
const CUSTOM_BOOKS_LS_KEY = 'ielts-custom-books-v1';
const CUSTOM_BOOKS_WAL_KEY = 'ielts-custom-books-wal';
const WIPE_SESSION_FLAG = 'ielts-idb-wipe';
const WAL_INLINE_MAX_CHARS = 2200000;

/* ---------------- Shared Legacy Snapshot Helpers (also used for migration & fallback) ---------------- */
function progressNamespaceSnapshot(key) {
  const raw = localStorage.getItem(key);
  let current = raw ? ProgressState.migrate(JSON.parse(raw)) : ProgressState.migrate(defaultState());
  const prefix = key + ':journal:';
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) keys.push(k);
  }
  keys.sort();
  const journals = [];
  for (const k of keys) {
    const value = localStorage.getItem(k);
    if (value) {
      current = ProgressState.merge(current, JSON.parse(value));
      journals.push([k, value]);
    }
  }
  return { state: current, journals };
}
function progressNamespaceRead(key) {
  if (hasIDB && typeof _idbReadNamespaceSync === 'function') {
    return _idbReadNamespaceSync(key);
  }
  return progressNamespaceSnapshot(key).state;
}
function compactProgressJournals(journals, keepKey) {
  if (typeof localStorage.removeItem !== 'function' || !Array.isArray(journals) || !journals.length) return;
  for (const pair of journals) {
    const k = pair[0], seen = pair[1];
    if (keepKey && k === keepKey) continue;
    try { if (localStorage.getItem(k) === seen) localStorage.removeItem(k); } catch (e) {}
  }
}
function progressBackupLegacy(key) {
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const parsed = JSON.parse(raw);
  if (!parsed._progress && !localStorage.getItem(key + ':legacy-backup')) {
    if (raw.length <= 512 * 1024) {
      localStorage.setItem(key + ':legacy-backup', raw);
    }
  }
}

let state;
let progressSnapshot;
let progressDirtyPending = false;
let progressNamespaceGeneration = 0;

function isProgressViewActive(name) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return true;
  const el = document.getElementById('view-' + name);
  return !el || el.classList.contains('active');
}
function isElemHidden(id) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
  const el = document.getElementById(id);
  return !el || el.classList.contains('hidden');
}
function refreshProgressViews() {
  const always = ['renderHeaderStats', 'applyAppearance', 'applyPracticePrefs', 'scheduleReminder', 'renderRailBook'];
  for (const fn of always) {
    try { if (typeof globalThis[fn] === 'function') globalThis[fn](); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[progress] view refresh failed:', fn, e); }
  }
  if (isProgressViewActive('home') && typeof globalThis.renderHome === 'function') {
    try { globalThis.renderHome(); } catch (e) {}
  }
  if (isProgressViewActive('stats') && typeof globalThis.renderStats === 'function') {
    try { globalThis.renderStats(); } catch (e) {}
  }
  if (isProgressViewActive('settings') && typeof globalThis.renderSettings === 'function') {
    try { globalThis.renderSettings(); } catch (e) {}
  }
  if (isProgressViewActive('learn')) {
    const fn = typeof globalThis.renderLearn === 'function' ? 'renderLearn' : 'renderLearnList';
    try { if (typeof globalThis[fn] === 'function') globalThis[fn](); } catch (e) {}
  }
  if (isProgressViewActive('books')) {
    try { if (typeof globalThis.renderBooksShelf === 'function') globalThis.renderBooksShelf(); } catch (e) {}
    try { if (typeof globalThis.renderBookWordList === 'function') globalThis.renderBookWordList(); } catch (e) {}
  }
  if (isProgressViewActive('flash') && isElemHidden('flash-game') && typeof globalThis.renderFlashSetup === 'function') {
    try { globalThis.renderFlashSetup(); } catch (e) {}
  }
  if (isProgressViewActive('practice') && isElemHidden('practice-game') && typeof globalThis.renderPracticeSetup === 'function') {
    try { globalThis.renderPracticeSetup(); } catch (e) {}
  }
}

let _idbReadNamespaceSync = null;
let _pendingIdbSaves = 0;
// Serialize each namespace's uncommitted writes, retaining original operation IDs.
const pendingDurability = new Map();
let _pendingCustomBooksIdb = false;
let loadState;
let saveState;
let acceptProgressState;
let replaceProgressState;
let switchProgressNamespace;

const _outboxMem = Object.create(null);
const _ackedOutboxIds = Object.create(null);
const _cursorMem = Object.create(null);
const _unflushedOpWal = Object.create(null);
let _outboxOrder = 0;
let _outboxSeq = 0;
const OPWAL_MAX_CHARS = 262144;

function isAuthNamespace(nsKey) {
  return typeof nsKey === 'string' && nsKey.indexOf(':user:') >= 0;
}
function nextOutboxOrder() {
  const floor = Date.now() * 100;
  _outboxOrder = _outboxOrder >= floor ? (_outboxOrder + 1) : floor;
  return _outboxOrder;
}
function makeSyncOp(nsKey, kind, payload) {
  const seq = ++_outboxSeq;
  const order = nextOutboxOrder();
  const opId = PROGRESS_WRITER + '-' + seq;
  // Preserve exact increments across reloads. They are local evidence, not cloud totals.
  let increments;
  if(kind==='delta'){
    increments={};
    const old=progressSnapshot?._progress?.counters || {};
    for(const [k,v] of Object.entries(payload.counters)){
      const prior=old[k];
      if(prior && !ProgressState.sameVal(prior.base.clock,v.base.clock)) continue;
      const delta=(v.writers[PROGRESS_WRITER]||0)-(prior?.writers[PROGRESS_WRITER]||0);
      if(Number.isSafeInteger(delta)&&delta>=0)increments[k]=delta;
    }
  }
  return {
    id: nsKey + '|' + opId,
    ns: nsKey,
    opId,
    order,
    kind,
    ...(increments ? {increments}:{}),
    payload: progressClone(payload),
    createdAt: Date.now()
  };
}
function walIdentity(op) {
  return op && {opId:op.opId, order:op.order, increments:op.increments};
}
function markOpAckedInMem(nsKey, opId) {
  if (!nsKey || !opId) return;
  let set = _ackedOutboxIds[nsKey];
  if (!set) { set = new Set(); _ackedOutboxIds[nsKey] = set; }
  if (set.has(opId)) set.delete(opId);
  while (set.size >= 500) {
    const oldest = set.values().next().value;
    set.delete(oldest);
  }
  set.add(opId);
}
function isOpAcked(nsKey, opId) {
  return !!(_ackedOutboxIds[nsKey] && _ackedOutboxIds[nsKey].has(opId));
}
function recordMemOutboxOp(nsKey, op, supersedePrior) {
  if (!isAuthNamespace(nsKey) || !op) return;
  let map = _outboxMem[nsKey];
  if (!map || supersedePrior) {
    map = new Map();
    _outboxMem[nsKey] = map;
  }
  map.set(op.opId, op);
}
function opWalKeyFor(nsKey, writer) {
  return nsKey + ':opwal:' + writer;
}
function writeOpWalSync(nsKey, op, supersedePrior) {
  if (!isAuthNamespace(nsKey) || !op || typeof localStorage === 'undefined') return false;
  try {
    const key = opWalKeyFor(nsKey, PROGRESS_WRITER);
    const prev = supersedePrior ? [] : (_unflushedOpWal[nsKey] || []).slice();
    prev.push(op);
    const raw = JSON.stringify(prev);
    if (raw.length <= OPWAL_MAX_CHARS) {
      localStorage.setItem(key, raw);
      _unflushedOpWal[nsKey] = prev;
      return true;
    }
    // An oversized replacement is not durable yet. Keep earlier operations recoverable.
  } catch (e) {}
  return false;
}
function removeOpWalIds(nsKey, idSet) {
  if (!isAuthNamespace(nsKey) || !idSet || !idSet.size) return;
  const list = _unflushedOpWal[nsKey];
  if (!list || !list.length) return;
  const remain = list.filter(o => o && !idSet.has(o.opId));
  _unflushedOpWal[nsKey] = remain;
  try {
    const key = opWalKeyFor(nsKey, PROGRESS_WRITER);
    if (remain.length) localStorage.setItem(key, JSON.stringify(remain));
    else localStorage.removeItem(key);
  } catch (e) {}
}
function readAllOpWal(nsKey) {
  const out = [];
  if (typeof localStorage === 'undefined') return out;
  const prefix = nsKey + ':opwal:';
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(prefix)) continue;
    try {
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (const op of arr) {
          if (op && typeof op.opId === 'string' && op.opId && op.payload && typeof op.payload === 'object') {
            if (!Number.isSafeInteger(op.order) || op.order < 0) op.order = nextOutboxOrder();
            out.push({ key: k, raw, op });
          }
        }
      }
    } catch (e) {}
  }
  out.sort((a, b) => (a.op.order - b.op.order) || (a.op.opId < b.op.opId ? -1 : a.op.opId > b.op.opId ? 1 : 0));
  return out;
}
function legacyOutboxKey(nsKey) { return nsKey + ':sync-outbox'; }
function legacyCursorKey(nsKey) { return nsKey + ':cloud-cursor'; }
function legacyLoadOutboxFromLs(nsKey) {
  if (!isAuthNamespace(nsKey)) return [];
  const raw = localStorage.getItem(legacyOutboxKey(nsKey));
  const ops = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(ops)) throw new Error('invalid_local_outbox');
  return ops;
}
function legacySaveOutboxToLs(nsKey, extra, removed, memory = _outboxMem[nsKey]) {
  if (!isAuthNamespace(nsKey)) return;
  const key = legacyOutboxKey(nsKey);
  const ops = new Map();
  for (const op of legacyLoadOutboxFromLs(nsKey)) ops.set(op.opId, op);
  for (const [id, op] of memory || []) ops.set(id, op);
  if (extra) ops.set(extra.opId, extra);
  if (removed) for (const id of removed) ops.delete(id);
  const raw = ops.size ? JSON.stringify(Array.from(ops.values())) : null;
  if (raw === null) localStorage.removeItem(key);
  else localStorage.setItem(key, raw);
  if (localStorage.getItem(key) !== raw) throw new Error('local_outbox_not_saved');
}
function flushLegacyProgress(key) {
  if (key === DB_KEY && progressDirtyPending && !legacySyncSaveState()) throw new Error('local_persistence_failed');
}

// A journal and its outbox cannot be written atomically in localStorage.
// Mark the gap before writing either. A new page can rebuild a missing op
// from the durable snapshot even when its cloud cursor was initialized.
function startLegacyWrite(key) {
  if (!isAuthNamespace(key)) return;
  localStorage.setItem(key + ':pending-sync:' + PROGRESS_WRITER, String(++_outboxSeq));
}
function finishLegacyWrite(key) {
  if (isAuthNamespace(key)) localStorage.removeItem(key + ':pending-sync:' + PROGRESS_WRITER);
}
async function recoverLegacyWrites(key) {
  if (DB_KEY !== key || !isAuthNamespace(key)) return;
  const pending = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(key + ':pending-sync:')) pending.push([k,localStorage.getItem(k)]);
  }
  if (!pending.length) return;
  const snapshot = ProgressState.merge(progressNamespaceSnapshot(key).state, state);
  const op = await globalThis.__ieltsSyncOutbox.enqueue(key, 'bootstrap', snapshot._progress);
  if (!op) throw new Error('local_outbox_not_saved');
  for (const [k,v] of pending) if (localStorage.getItem(k) === v) localStorage.removeItem(k);
}

function legacySyncSaveState() {
  let committed, merged = null, touchedStale = false;
  const journalKey = DB_KEY + ':journal:' + PROGRESS_WRITER;
  try {
    committed = ProgressState.commit(progressSnapshot, state, PROGRESS_WRITER, Date.now());
    const snap = progressNamespaceSnapshot(DB_KEY);
    merged = ProgressState.merge(snap.state, committed);
    const serialized = JSON.stringify(merged);
    startLegacyWrite(DB_KEY);
    try {
      localStorage.setItem(journalKey, serialized);
    } catch (firstErr) {
      const stale = snap.journals.filter(pair => pair[0] !== journalKey);
      if (!stale.length || typeof localStorage.removeItem !== 'function') throw firstErr;
      let dbSaved = false;
      try {
        localStorage.setItem(DB_KEY, serialized);
        dbSaved = localStorage.getItem(DB_KEY) === serialized;
      } catch (dbErr) {
        // Never delete the only durable copy to make space. If new keys are
        // blocked, first consolidate into an existing, unchanged journal slot.
        for (const [k, seen] of stale) {
          if (localStorage.getItem(k) !== seen) continue;
          try {
            localStorage.setItem(k, serialized);
            if (localStorage.getItem(k) !== serialized) continue;
            touchedStale = true;
            compactProgressJournals(stale, k);
            localStorage.setItem(DB_KEY, serialized);
            dbSaved = localStorage.getItem(DB_KEY) === serialized;
            if (dbSaved && localStorage.getItem(k) === serialized) localStorage.removeItem(k);
            break;
          } catch (retryDbErr) { if (touchedStale) break; }
        }
      }
      if (!dbSaved) throw firstErr;
      compactProgressJournals(stale, journalKey);
      try { localStorage.setItem(journalKey, serialized); } catch (retryErr) {}
    }
    if (isAuthNamespace(DB_KEY) && committed && committed._progress) {
      const prevProg = snap.state && snap.state._progress;
      const frag = { version: 1, cells: {}, counters: {} };
      const cCells = committed._progress.cells || {};
      const cCounters = committed._progress.counters || {};
      for (const k of Object.keys(cCells)) {
        if (!prevProg || !prevProg.cells || !ProgressState.sameVal(prevProg.cells[k], cCells[k])) frag.cells[k] = cCells[k];
      }
      for (const k of Object.keys(cCounters)) {
        if (!prevProg || !prevProg.counters || !ProgressState.sameVal(prevProg.counters[k], cCounters[k])) frag.counters[k] = cCounters[k];
      }
      if (Object.keys(frag.cells).length || Object.keys(frag.counters).length) {
        const op = makeSyncOp(DB_KEY, 'delta', frag);
        recordMemOutboxOp(DB_KEY, op, false);
      }
      if (_outboxMem[DB_KEY]?.size) legacySaveOutboxToLs(DB_KEY);
      finishLegacyWrite(DB_KEY);
    }
    state = merged; progressSnapshot = progressClone(merged); progressDirtyPending = false;
    try {
      localStorage.setItem(DB_KEY, serialized);
      if (localStorage.getItem(DB_KEY) === serialized) compactProgressJournals(snap.journals, journalKey);
    } catch (e) {}
    return true;
  } catch (e) {
    if (touchedStale && merged) { state = merged; progressSnapshot = progressClone(merged); }
    else if (committed) { state = committed; progressSnapshot = progressClone(committed); }
    progressDirtyPending = true;
    toast('保存失败：进度暂留本页，请导出备份；请勿刷新或关闭页面');
    return false;
  }
}

function legacyAcceptProgressState(candidate) {
  // An answer may have failed while the remote read was in flight. Persist
  // it and its outbox entry before this merge can clear the dirty flag.
  if (progressDirtyPending && !legacySyncSaveState()) return false;
  try {
    const pending = ProgressState.commit(progressSnapshot, state, PROGRESS_WRITER, Date.now());
    const snap = progressNamespaceSnapshot(DB_KEY);
    const merged = ProgressState.merge(ProgressState.merge(snap.state, pending), ProgressState.migrate(candidate));
    const serialized = JSON.stringify(merged);
    localStorage.setItem(DB_KEY, serialized);
    if (localStorage.getItem(DB_KEY) === serialized) compactProgressJournals(snap.journals);
    state = merged; progressSnapshot = progressClone(merged); progressDirtyPending = false;
    return true;
  } catch (e) { toast('保存失败：浏览器存储不可用，原进度已保留'); return false; }
}

function legacyReplaceProgressState(candidate) {
  try {
    const snap = progressNamespaceSnapshot(DB_KEY);
    // A storage event may not have reached this page yet. Only the visible
    // snapshot was observed by the user initiating the replacement.
    const replacement = ProgressState.commit(progressSnapshot, ProgressState.validate(candidate), PROGRESS_WRITER, Date.now(), { replace: true });
    const restored = ProgressState.merge(snap.state, replacement);
    const serialized = JSON.stringify(restored);
    startLegacyWrite(DB_KEY);
    localStorage.setItem(DB_KEY, serialized);
    if (localStorage.getItem(DB_KEY) === serialized) compactProgressJournals(snap.journals);
    if (isAuthNamespace(DB_KEY) && restored && restored._progress) {
      const op = makeSyncOp(DB_KEY, 'replace', restored._progress);
      recordMemOutboxOp(DB_KEY, op, true);
      // The snapshot is already on disk. Keep it active if only the outbox failed.
      state = restored; progressSnapshot = progressClone(restored);
      try { legacySaveOutboxToLs(DB_KEY); finishLegacyWrite(DB_KEY); }
      catch (_) {
        progressDirtyPending = true;
        toast('导入已保存到本机，待同步记录写入失败。请勿关闭页面，请重试保存');
        return false;
      }
    }
    state = restored; progressSnapshot = progressClone(restored); progressDirtyPending = false;
    return true;
  } catch (e) { toast('导入失败：' + e.message + '，原进度已保留'); return false; }
}

function legacySwitchProgressNamespace(userId) {
  if (progressDirtyPending && !saveState()) return false;
  const key = userId ? PROGRESS_GUEST_KEY + ':user:' + userId : PROGRESS_GUEST_KEY;
  try {
    let next = progressNamespaceSnapshot(key).state;
    try {
      const br = localStorage.getItem(key + ':boot');
      if (br && !localStorage.getItem(key)) next = applyBootFieldsOntoFallback(next, JSON.parse(br));
    } catch (e) {}
    const wal = readWalEntriesFallback(key);
    if (wal.length) next = applyWalEntriesToStateFallback(next, wal);
    if (DB_KEY !== key) progressNamespaceGeneration++;
    DB_KEY = key; state = next; progressSnapshot = progressClone(next); progressDirtyPending = false;
    return true;
  } catch (e) { toast('账号进度读取失败，当前进度已保留'); return false; }
}
function applyBootFieldsOntoFallback(target, bootRaw) {
  if (!bootRaw || typeof bootRaw !== 'object') return target;
  if (typeof bootRaw.goal === 'number') target.goal = bootRaw.goal;
  if (typeof bootRaw.streak === 'number') target.streak = bootRaw.streak;
  if (typeof bootRaw.lastDate === 'string') target.lastDate = bootRaw.lastDate;
  if (bootRaw.daily && typeof bootRaw.daily === 'object' && (!target.daily || !target.daily.date)) target.daily = bootRaw.daily;
  if (Array.isArray(bootRaw.checkins) && (!target.checkins || !target.checkins.length)) target.checkins = bootRaw.checkins.slice();
  if (bootRaw.settings && typeof bootRaw.settings === 'object') target.settings = Object.assign(target.settings || ProgressState.defaults().settings, bootRaw.settings);
  return target;
}
function readWalEntriesFallback(ns) {
  const prefix = ns + ':wal:';
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(prefix)) continue;
    try {
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) parsed.forEach(item => { if (item && typeof item === 'object') out.push({ key: k, raw, entry: item }); });
    } catch (e) {}
  }
  out.sort((a, b) => (a.entry.ts || 0) - (b.entry.ts || 0) || (a.entry.seq || 0) - (b.entry.seq || 0));
  return out;
}
function applyWalEntriesToStateFallback(baseState, walPairs) {
  if (!walPairs || !walPairs.length) return baseState;
  let cur = baseState._progress ? baseState : ProgressState.migrate(baseState);
  let touched = false;
  for (const pair of walPairs) {
    const e = pair.entry;
    if (!e || typeof e !== 'object') continue;
    if (e.kind === 'replace' && e.state) { cur = ProgressState.merge(cur, ProgressState.migrate(e.state)); touched = false; }
    else if (e.kind === 'delta' && e.fragment) { if (!cur._progress) cur = ProgressState.migrate(cur); ProgressState.mergeMetaInto(cur._progress, e.fragment); touched = true; }
  }
  return touched ? ProgressState.materialize(cur._progress) : cur;
}

if (!hasIDB) {
  /* ---------------- Synchronous LocalStorage Fallback (Node VM) ---------------- */
  loadState = function () {
    try {
      const restored = progressNamespaceSnapshot(DB_KEY).state;
      try { progressBackupLegacy(DB_KEY); } catch (e) { toast('旧版进度已读取，但恢复副本保存失败，请导出备份'); }
      return restored;
    } catch (e) {
      toast('本机进度读取失败，原文件已保留，请勿重置数据');
      return null;
    }
  };
  state = loadState() || ProgressState.migrate(defaultState());
  progressSnapshot = progressClone(state);
  saveState = legacySyncSaveState;
  acceptProgressState = legacyAcceptProgressState;
  replaceProgressState = legacyReplaceProgressState;
  switchProgressNamespace = legacySwitchProgressNamespace;
  globalThis.__ieltsSyncOutbox = {
    flush: flushLegacyProgress,
    recover: recoverLegacyWrites,
    list: async (nsKey) => {
      const merged = new Map();
      for (const op of legacyLoadOutboxFromLs(nsKey)) {
        if (op && op.opId && !isOpAcked(nsKey, op.opId)) merged.set(op.opId, op);
      }
      for (const pair of readAllOpWal(nsKey)) {
        if (pair.op && pair.op.opId && !isOpAcked(nsKey, pair.op.opId)) merged.set(pair.op.opId, pair.op);
      }
      if (_outboxMem[nsKey]) {
        for (const [id, op] of _outboxMem[nsKey].entries()) {
          if (!isOpAcked(nsKey, id)) merged.set(id, op);
        }
      }
      return Array.from(merged.values()).sort((a, b) => (a.order - b.order) || (a.opId < b.opId ? -1 : a.opId > b.opId ? 1 : 0));
    },
    enqueue: async (nsKey, kind, payload) => {
      if (!isAuthNamespace(nsKey)) return null;
      const op = makeSyncOp(nsKey, kind, payload);
      legacySaveOutboxToLs(nsKey, op);
      recordMemOutboxOp(nsKey, op, false);
      return op;
    },
    ack: async (nsKey, opIds) => {
      if (!Array.isArray(opIds) || !opIds.length) return;
      legacySaveOutboxToLs(nsKey, null, opIds);
      for (const id of opIds) {
        markOpAckedInMem(nsKey, id);
        if (_outboxMem[nsKey]) _outboxMem[nsKey].delete(id);
      }
      removeOpWalIds(nsKey, new Set(opIds));
    },
    getCursor: async (nsKey) => {
      if (_cursorMem[nsKey]) return { seq: _cursorMem[nsKey].seq || 0, bootstrapped: !!_cursorMem[nsKey].bootstrapped };
      try {
        const raw = localStorage.getItem(legacyCursorKey(nsKey));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Number.isSafeInteger(parsed.seq)) {
            _cursorMem[nsKey] = { seq: parsed.seq, bootstrapped: !!parsed.bootstrapped };
            return _cursorMem[nsKey];
          }
        }
      } catch (e) {}
      return { seq: 0, bootstrapped: false };
    },
    setCursor: async (nsKey, seq, bootstrapped) => {
      const prevSeq = _cursorMem[nsKey] ? (_cursorMem[nsKey].seq || 0) : 0;
      const next = {
        seq: Number.isSafeInteger(seq) && seq >= 0 ? Math.max(prevSeq, seq) : prevSeq,
        bootstrapped: !!bootstrapped || !!(_cursorMem[nsKey] && _cursorMem[nsKey].bootstrapped)
      };
      localStorage.setItem(legacyCursorKey(nsKey), JSON.stringify(next));
      _cursorMem[nsKey] = next;
    }
  };
  if (typeof window !== 'undefined') window.__ieltsSyncOutbox = globalThis.__ieltsSyncOutbox;
  window.addEventListener('storage', function (event) {
    if (event.storageArea !== localStorage || !(event.key === DB_KEY || (event.key && event.key.startsWith(DB_KEY + ':journal:')))) return;
    try {
      const pending = ProgressState.commit(progressSnapshot, state, PROGRESS_WRITER, Date.now());
      const merged = ProgressState.merge(progressNamespaceSnapshot(DB_KEY).state, pending);
      state = merged; progressSnapshot = progressClone(merged);
      refreshProgressViews();
    } catch (e) { toast('另一标签页的进度读取失败，当前进度已保留'); }
  });
} else {
  /* ---------------- Browser IndexedDB + O(1) WAL Engine ---------------- */
  let _pendingIdbWipe = false;
  function clearWipeFlag() {
    try { if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(WIPE_SESSION_FLAG); } catch (e) {}
  }
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(WIPE_SESSION_FLAG) === '1') {
      _pendingIdbWipe = true;
      sessionStorage.removeItem(WIPE_SESSION_FLAG);
    }
    if (typeof Storage !== 'undefined' && Storage.prototype && !Storage.prototype.__ieltsClearWrapped) {
      const origClear = Storage.prototype.clear;
      Storage.prototype.clear = function () {
        origClear.apply(this, arguments);
        try {
          if (this === window.localStorage && typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(WIPE_SESSION_FLAG, '1');
          }
        } catch (e) {}
      };
      Storage.prototype.__ieltsClearWrapped = true;
    }
  } catch (e) {}

  const _nsCache = Object.create(null);
  const _nsLoadPromises = Object.create(null);
  const _replaceEpochs = Object.create(null);
  const _unflushedWal = Object.create(null);
  const _pendingFragByNs = Object.create(null);
  const _wrappedProxies = new WeakSet();
  let _walSeq = 0;
  let _idb = null;
  let _idbUnavailable = false;
  let _customBooksCache = null;
  let _customBooksEpoch = 0;
  let _storageHydrated = false;
  let _resolveStorageReady = null;
  const _storageReadyPromise = new Promise(r => { _resolveStorageReady = r; });

  globalThis.__ieltsStorageHydrated = false;
  globalThis.__ieltsStorageReady = _storageReadyPromise;

  const _bc = (typeof BroadcastChannel === 'function') ? new BroadcastChannel('ielts-trainer-sync-v1') : null;

  function bootKeyFor(ns) { return ns + ':boot'; }
  function walKeyFor(ns, writer) { return ns + ':wal:' + writer; }

  // Once the WAL is durable, a failed preview cache must not veto that write.
  function updateBootAfterWal(ns, value) {
    try { localStorage.setItem(bootKeyFor(ns), value); }
    catch (_) { try { localStorage.removeItem(bootKeyFor(ns)); } catch (_) {} }
  }

  function compactBootPayload(s) {
    return JSON.stringify({
      goal: s.goal || 30,
      streak: s.streak || 0,
      lastDate: s.lastDate || '',
      daily: s.daily || { date: '', count: 0 },
      checkins: Array.isArray(s.checkins) ? s.checkins.slice(-400) : [],
      settings: s.settings || ProgressState.defaults().settings
    });
  }

  function applyBootFieldsOnto(target, bootRaw) {
    if (!bootRaw || typeof bootRaw !== 'object') return target;
    if (typeof bootRaw.goal === 'number') target.goal = bootRaw.goal;
    if (typeof bootRaw.streak === 'number') target.streak = bootRaw.streak;
    if (typeof bootRaw.lastDate === 'string') target.lastDate = bootRaw.lastDate;
    if (bootRaw.daily && typeof bootRaw.daily === 'object' && (!target.daily || !target.daily.date)) {
      target.daily = bootRaw.daily;
    }
    if (Array.isArray(bootRaw.checkins) && (!target.checkins || !target.checkins.length)) {
      target.checkins = bootRaw.checkins.slice();
    }
    if (bootRaw.settings && typeof bootRaw.settings === 'object') {
      target.settings = Object.assign(target.settings || ProgressState.defaults().settings, bootRaw.settings);
    }
    return target;
  }

  function readWalEntries(ns) {
    const prefix = ns + ':wal:';
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      try {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach(item => { if (item && typeof item === 'object') out.push({ key: k, raw, entry: item }); });
        }
      } catch (e) {}
    }
    out.sort((a, b) => (a.entry.ts || 0) - (b.entry.ts || 0) || (a.entry.seq || 0) - (b.entry.seq || 0));
    return out;
  }

  function applyWalEntriesToState(baseState, walPairs) {
    if (!walPairs || !walPairs.length) return baseState;
    let cur = baseState._progress ? baseState : ProgressState.migrate(baseState);
    let touched = false;
    for (const pair of walPairs) {
      const e = pair.entry;
      if (!e || typeof e !== 'object') continue;
      if (e.kind === 'replace' && e.state) {
        cur = ProgressState.merge(cur, ProgressState.migrate(e.state));
        touched = false;
      } else if (e.kind === 'delta' && e.fragment) {
        if (!cur._progress) cur = ProgressState.migrate(cur);
        ProgressState.mergeMetaInto(cur._progress, e.fragment);
        touched = true;
      }
    }
    return touched ? ProgressState.materialize(cur._progress) : cur;
  }

  function installDirtyTracking(ctx) {
    if (!ctx || !ctx.state || typeof Proxy !== 'function') return ctx;
    const s = ctx.state;

    const wrapLeaf = (obj, onMutate) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
      if (_wrappedProxies.has(obj)) return obj;
      const p = new Proxy(obj, {
        set(target, prop, val) {
          target[prop] = val;
          onMutate();
          return true;
        },
        deleteProperty(target, prop) {
          delete target[prop];
          onMutate();
          return true;
        }
      });
      _wrappedProxies.add(p);
      return p;
    };

    const wrapWordMap = (mapObj) => {
      if (!mapObj || typeof mapObj !== 'object') return mapObj;
      if (_wrappedProxies.has(mapObj)) return mapObj;
      for (const w of Object.keys(mapObj)) {
        if (mapObj[w] && typeof mapObj[w] === 'object') {
          mapObj[w] = wrapLeaf(mapObj[w], () => ctx.dirtyWords.add(w));
        }
      }
      const p = new Proxy(mapObj, {
        set(target, prop, val) {
          const w = String(prop);
          target[prop] = (val && typeof val === 'object') ? wrapLeaf(val, () => ctx.dirtyWords.add(w)) : val;
          ctx.dirtyWords.add(w);
          return true;
        },
        deleteProperty(target, prop) {
          delete target[prop];
          ctx.dirtyWords.add(String(prop));
          return true;
        }
      });
      _wrappedProxies.add(p);
      return p;
    };

    const wrapDayMap = (mapObj) => {
      if (!mapObj || typeof mapObj !== 'object') return mapObj;
      if (_wrappedProxies.has(mapObj)) return mapObj;
      for (const d of Object.keys(mapObj)) {
        if (mapObj[d] && typeof mapObj[d] === 'object') {
          mapObj[d] = wrapLeaf(mapObj[d], () => ctx.dirtyDays.add(d));
        }
      }
      const p = new Proxy(mapObj, {
        set(target, prop, val) {
          const d = String(prop);
          target[prop] = (val && typeof val === 'object') ? wrapLeaf(val, () => ctx.dirtyDays.add(d)) : val;
          ctx.dirtyDays.add(d);
          return true;
        },
        deleteProperty(target, prop) {
          delete target[prop];
          ctx.dirtyDays.add(String(prop));
          return true;
        }
      });
      _wrappedProxies.add(p);
      return p;
    };

    const wrapReciteMap = (mapObj) => {
      if (!mapObj || typeof mapObj !== 'object') return mapObj;
      if (_wrappedProxies.has(mapObj)) return mapObj;
      for (const b of Object.keys(mapObj)) {
        if (mapObj[b] && typeof mapObj[b] === 'object') {
          mapObj[b] = wrapLeaf(mapObj[b], () => ctx.dirtyRecite.add(b));
        }
      }
      const p = new Proxy(mapObj, {
        set(target, prop, val) {
          const b = String(prop);
          target[prop] = (val && typeof val === 'object') ? wrapLeaf(val, () => ctx.dirtyRecite.add(b)) : val;
          ctx.dirtyRecite.add(b);
          return true;
        },
        deleteProperty(target, prop) {
          delete target[prop];
          ctx.dirtyRecite.add(String(prop));
          return true;
        }
      });
      _wrappedProxies.add(p);
      return p;
    };

    const wrapList = (arr, kind) => {
      if (!Array.isArray(arr)) return arr;
      if (_wrappedProxies.has(arr)) return arr;
      const p = new Proxy(arr, {
        set(target, prop, val) {
          target[prop] = val;
          ctx.dirtyLists.add(kind);
          return true;
        },
        deleteProperty(target, prop) {
          delete target[prop];
          ctx.dirtyLists.add(kind);
          return true;
        }
      });
      _wrappedProxies.add(p);
      return p;
    };

    s.stats = wrapWordMap(s.stats || {});
    s.review = wrapWordMap(s.review || {});
    s.notebook = wrapWordMap(s.notebook || {});
    s.activity = wrapDayMap(s.activity || {});
    s.dayStats = wrapDayMap(s.dayStats || {});
    if (!s.recite || typeof s.recite !== 'object') s.recite = { books: {} };
    s.recite.books = wrapReciteMap(s.recite.books || {});
    s.settings = wrapLeaf(s.settings || ProgressState.defaults().settings, () => { ctx.dirtyMeta = true; });
    s.wordbook = wrapList(s.wordbook || [], 'wordbook');
    s.starred = wrapList(s.starred || [], 'starred');
    s.checkins = wrapList(s.checkins || [], 'checkins');

    ctx.refs = {
      stats: s.stats,
      review: s.review,
      notebook: s.notebook,
      activity: s.activity,
      dayStats: s.dayStats,
      recite: s.recite,
      reciteBooks: s.recite.books,
      settings: s.settings,
      wordbook: s.wordbook,
      starred: s.starred,
      checkins: s.checkins,
      dailyDate: s.daily ? s.daily.date : '',
      dailyCount: s.daily ? s.daily.count : 0,
      goal: s.goal,
      streak: s.streak,
      lastDate: s.lastDate
    };
    ctx.listSets = {
      wordbook: new Set(s.wordbook),
      starred: new Set(s.starred),
      checkins: new Set(s.checkins)
    };
    return ctx;
  }

  function makeNamespaceContext(nsKey, stateObj) {
    const migrated = (stateObj && stateObj._progress) ? stateObj : ProgressState.migrate(stateObj || defaultState());
    const ctx = {
      nsKey,
      state: migrated,
      flat: ProgressState.flat(migrated),
      maxClock: ProgressState.maxClockOf(migrated._progress),
      dirtyWords: new Set(),
      dirtyDays: new Set(),
      dirtyRecite: new Set(),
      dirtyLists: new Set(),
      dirtyMeta: false,
      refs: {},
      listSets: {}
    };
    installDirtyTracking(ctx);
    _nsCache[nsKey] = ctx;
    return ctx;
  }

  function clearDirtyFlags(ctx) {
    ctx.dirtyWords.clear();
    ctx.dirtyDays.clear();
    ctx.dirtyRecite.clear();
    ctx.dirtyLists.clear();
    ctx.dirtyMeta = false;
    installDirtyTracking(ctx);
  }

  function applyDeltaToStateObj(targetState, frag) {
    if (!targetState._progress) targetState = ProgressState.migrate(targetState);
    const mergedKeys = ProgressState.mergeMetaInto(targetState._progress, frag);
    const wordsToRefresh = new Set();
    const daysToRefresh = new Set();
    const booksToRefresh = new Set();
    let refreshMeta = false;
    const scanKey = (k) => {
      const p = JSON.parse(k);
      if (p[0] === 'stats' || p[0] === 'review' || p[0] === 'notebook') wordsToRefresh.add(p[1]);
      else if (p[0] === 'list' && (p[1] === 'wordbook' || p[1] === 'starred')) wordsToRefresh.add(p[2]);
      else if (p[0] === 'activity' || p[0] === 'dayStats' || p[0] === 'dailyCounts') daysToRefresh.add(p[1]);
      else if (p[0] === 'list' && p[1] === 'checkins') daysToRefresh.add(p[2]);
      else if (p[0] === 'recite' && p[1] === 'books') booksToRefresh.add(p[2]);
      else refreshMeta = true;
    };
    Object.keys(mergedKeys.cells).forEach(scanKey);
    Object.keys(mergedKeys.counters).forEach(scanKey);

    const totalCounter = c => {
      const sum = c.base.value + Object.values(c.writers).reduce((a, b) => a + b, 0);
      if (!Number.isSafeInteger(sum) || sum < 0) throw new Error('counter_overflow');
      return sum;
    };
    const m = targetState._progress;

    for (const w of wordsToRefresh) {
      const seenC = m.counters[JSON.stringify(['stats', w, 'seen'])];
      const corC = m.counters[JSON.stringify(['stats', w, 'correct'])];
      const wrgC = m.counters[JSON.stringify(['stats', w, 'wrong'])];
      if ((seenC && !seenC.base.deleted) || (corC && !corC.base.deleted) || (wrgC && !wrgC.base.deleted)) {
        targetState.stats[w] = {
          seen: (seenC && !seenC.base.deleted) ? totalCounter(seenC) : 0,
          correct: (corC && !corC.base.deleted) ? totalCounter(corC) : 0,
          wrong: (wrgC && !wrgC.base.deleted) ? totalCounter(wrgC) : 0
        };
      } else {
        delete targetState.stats[w];
      }
      const revCell = m.cells[JSON.stringify(['review', w])];
      if (revCell && !revCell.deleted) targetState.review[w] = ProgressState.clone(revCell.value);
      else delete targetState.review[w];

      const nbCnt = m.counters[JSON.stringify(['notebook', w, 'count'])];
      const nbLast = m.cells[JSON.stringify(['notebook', w, 'last'])];
      if ((nbCnt && !nbCnt.base.deleted) || (nbLast && !nbLast.deleted)) {
        targetState.notebook[w] = {
          count: (nbCnt && !nbCnt.base.deleted) ? totalCounter(nbCnt) : 0,
          last: (nbLast && !nbLast.deleted) ? nbLast.value : ''
        };
      } else {
        delete targetState.notebook[w];
      }

      for (const lname of ['wordbook', 'starred']) {
        const cell = m.cells[JSON.stringify(['list', lname, w])];
        const has = !!(cell && !cell.deleted && cell.value === true);
        const arr = targetState[lname];
        const idx = arr.indexOf(w);
        if (has && idx < 0) arr.push(w);
        else if (!has && idx >= 0) arr.splice(idx, 1);
      }
    }

    for (const d of daysToRefresh) {
      const actC = m.counters[JSON.stringify(['activity', d])];
      if (actC && !actC.base.deleted) targetState.activity[d] = totalCounter(actC);
      else delete targetState.activity[d];

      const nC = m.counters[JSON.stringify(['dayStats', d, 'n'])];
      const cC = m.counters[JSON.stringify(['dayStats', d, 'c'])];
      const wC = m.counters[JSON.stringify(['dayStats', d, 'w'])];
      if ((nC && !nC.base.deleted) || (cC && !cC.base.deleted) || (wC && !wC.base.deleted)) {
        targetState.dayStats[d] = {
          n: (nC && !nC.base.deleted) ? totalCounter(nC) : 0,
          c: (cC && !cC.base.deleted) ? totalCounter(cC) : 0,
          w: (wC && !wC.base.deleted) ? totalCounter(wC) : 0
        };
      } else {
        delete targetState.dayStats[d];
      }

      const dc = m.counters[JSON.stringify(['dailyCounts', d])];
      if (dc && !dc.base.deleted && (!targetState.daily || d >= targetState.daily.date)) {
        targetState.daily = { date: d, count: totalCounter(dc) };
      } else if (dc && dc.base.deleted && targetState.daily && targetState.daily.date === d) {
        let bestDate = '';
        let bestCount = 0;
        for (const ck of Object.keys(m.counters)) {
          let cp;
          try { cp = JSON.parse(ck); } catch (e) { continue; }
          if (Array.isArray(cp) && cp[0] === 'dailyCounts' && cp.length === 2) {
            const cr = m.counters[ck];
            if (cr && cr.base && !cr.base.deleted && cp[1] >= bestDate) {
              bestDate = cp[1];
              bestCount = totalCounter(cr);
            }
          }
        }
        targetState.daily = { date: bestDate, count: bestCount };
      }

      const chk = m.cells[JSON.stringify(['list', 'checkins', d])];
      const hasChk = !!(chk && !chk.deleted && chk.value === true);
      const cIdx = targetState.checkins.indexOf(d);
      if (hasChk && cIdx < 0) { targetState.checkins.push(d); targetState.checkins.sort(); }
      else if (!hasChk && cIdx >= 0) targetState.checkins.splice(cIdx, 1);
    }

    for (const b of booksToRefresh) {
      const rC = m.counters[JSON.stringify(['recite', 'books', b, 'rounds'])];
      const cC = m.counters[JSON.stringify(['recite', 'books', b, 'correct'])];
      const wC = m.counters[JSON.stringify(['recite', 'books', b, 'wrong'])];
      const lCell = m.cells[JSON.stringify(['recite', 'books', b, 'last'])];
      if ((rC && !rC.base.deleted) || (cC && !cC.base.deleted) || (wC && !wC.base.deleted) || (lCell && !lCell.deleted)) {
        targetState.recite.books[b] = {
          rounds: (rC && !rC.base.deleted) ? totalCounter(rC) : 0,
          correct: (cC && !cC.base.deleted) ? totalCounter(cC) : 0,
          wrong: (wC && !wC.base.deleted) ? totalCounter(wC) : 0,
          last: (lCell && !lCell.deleted) ? lCell.value : ''
        };
      } else {
        delete targetState.recite.books[b];
      }
    }

    if (refreshMeta) {
      for (const name of ['goal', 'streak', 'lastDate']) {
        const cell = m.cells[JSON.stringify([name])];
        if (cell && !cell.deleted) targetState[name] = cell.value;
      }
      const defSett = ProgressState.defaults().settings;
      for (const sk of Object.keys(defSett)) {
        const cell = m.cells[JSON.stringify(['settings', sk])];
        if (cell && !cell.deleted) targetState.settings[sk] = cell.value;
      }
    }
    return targetState;
  }

  function applyFragmentToCtx(ctx, frag) {
    applyDeltaToStateObj(ctx.state, frag);
    const mc = ctx.maxClock;
    const bump = c => { if (!c) return; if (c[0] > mc[0]) { mc[0] = c[0]; mc[1] = c[1]; } else if (c[0] === mc[0] && c[1] > mc[1]) mc[1] = c[1]; };
    Object.keys(frag.cells || {}).forEach(k => {
      const r = ctx.state._progress.cells[k];
      if (r) { bump(r.clock); if (r.deleted) delete ctx.flat[k]; else ctx.flat[k] = progressClone(r.value); }
    });
    Object.keys(frag.counters || {}).forEach(k => {
      const r = ctx.state._progress.counters[k];
      if (r) {
        bump(r.base && r.base.clock);
        if (r.base && r.base.deleted) delete ctx.flat[k];
        else ctx.flat[k] = r.base.value + Object.values(r.writers).reduce((a, b) => a + b, 0);
      }
    });
    // Preserve any unrelated pending dirty flags; only wrap newly created objects
    installDirtyTracking(ctx);
    ctx.listSets.wordbook = new Set(ctx.state.wordbook || []);
    ctx.listSets.starred = new Set(ctx.state.starred || []);
    ctx.listSets.checkins = new Set(ctx.state.checkins || []);
  }

  function detectAdditionalDirty(ctx) {
    const s = ctx.state;
    const refs = ctx.refs;
    if (!s._progress ||
        s.stats !== refs.stats ||
        s.review !== refs.review ||
        s.notebook !== refs.notebook ||
        s.activity !== refs.activity ||
        s.dayStats !== refs.dayStats ||
        s.recite !== refs.recite ||
        (s.recite && s.recite.books !== refs.reciteBooks)) {
      return 'full_diff';
    }
    if (s.settings !== refs.settings) ctx.dirtyMeta = true;
    if (s.goal !== refs.goal || s.streak !== refs.streak || s.lastDate !== refs.lastDate) ctx.dirtyMeta = true;
    const curDDate = s.daily ? s.daily.date : '';
    const curDCount = s.daily ? s.daily.count : 0;
    if (curDDate !== refs.dailyDate || curDCount !== refs.dailyCount) {
      if (refs.dailyDate) ctx.dirtyDays.add(refs.dailyDate);
      if (curDDate) ctx.dirtyDays.add(curDDate);
      ctx.dirtyMeta = true;
    }
    for (const lname of ['wordbook', 'starred', 'checkins']) {
      if (s[lname] !== refs[lname] || ctx.dirtyLists.has(lname)) {
        const prevSet = ctx.listSets[lname] || new Set();
        const nextArr = Array.isArray(s[lname]) ? s[lname] : [];
        const nextSet = new Set(nextArr);
        for (const item of prevSet) if (!nextSet.has(item)) {
          if (lname === 'checkins') ctx.dirtyDays.add(item); else ctx.dirtyWords.add(item);
        }
        for (const item of nextSet) if (!prevSet.has(item)) {
          if (lname === 'checkins') ctx.dirtyDays.add(item); else ctx.dirtyWords.add(item);
        }
      }
    }
    return 'incremental';
  }

  /* ---------------- IndexedDB Promise & Transaction Helpers ---------------- */
  function openDatabase(timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, arg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(arg);
      };
      const timer = setTimeout(() => {
        done(reject, new Error('indexedDB open timed out'));
      }, timeoutMs);
      let req;
      try {
        req = indexedDB.open(IDB_NAME, IDB_VERSION);
      } catch (err) {
        done(reject, err);
        return;
      }
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'k' });
        if (!db.objectStoreNames.contains('words')) {
          const ws = db.createObjectStore('words', { keyPath: ['ns', 'w'] });
          ws.createIndex('by_ns', 'ns', { unique: false });
        }
        if (!db.objectStoreNames.contains('days')) {
          const ds = db.createObjectStore('days', { keyPath: ['ns', 'd'] });
          ds.createIndex('by_ns', 'ns', { unique: false });
        }
        if (!db.objectStoreNames.contains('recite')) {
          const rs = db.createObjectStore('recite', { keyPath: ['ns', 'b'] });
          rs.createIndex('by_ns', 'ns', { unique: false });
        }
        if (!db.objectStoreNames.contains('custom_books')) {
          db.createObjectStore('custom_books', { keyPath: 'id' });
        }
      };
      req.onsuccess = function () {
        const db = req.result;
        db.onversionchange = function () {
          try { db.close(); } catch (e) {}
          if (_idb === db) _idb = null;
        };
        done(resolve, db);
      };
      req.onerror = function () { done(reject, req.error || new Error('indexedDB open failed')); };
      req.onblocked = function () {
        if (typeof console !== 'undefined' && console.warn) console.warn('[idb] open blocked by another tab');
      };
    });
  }

  function idbReq(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('idb request error'));
    });
  }

  function idbTxDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('idb tx aborted'));
      tx.onerror = () => reject(tx.error || new Error('idb tx error'));
    });
  }

  async function ensureActiveIdb() {
    if (_idbUnavailable) return null;
    if (_idb) return _idb;
    try {
      _idb = await openDatabase(5000);
      return _idb;
    } catch (e) {
      _idbUnavailable = true;
      _idb = null;
      return null;
    }
  }

  function clearStoresInTx(tx) {
    for (const name of ['kv', 'words', 'days', 'recite', 'custom_books']) {
      if (tx.objectStoreNames.contains(name)) tx.objectStore(name).clear();
    }
  }

  function mergeSliceRecords(existingRec, incomingSlice) {
    const out = {
      cells: existingRec && existingRec.cells ? progressClone(existingRec.cells) : {},
      counters: existingRec && existingRec.counters ? progressClone(existingRec.counters) : {}
    };
    ProgressState.mergeMetaInto(out, incomingSlice);
    return out;
  }

  function removeWalSeq(nsKey, targetSeq) {
    const walKey = walKeyFor(nsKey, PROGRESS_WRITER);
    const list = _unflushedWal[nsKey];
    if (!list || !list.length) return;
    const remain = list.filter(item => item.seq !== targetSeq);
    _unflushedWal[nsKey] = remain;
    try {
      if (remain.length) localStorage.setItem(walKey, JSON.stringify(remain));
      else localStorage.removeItem(walKey);
    } catch (e) {}
  }

  function syncOpRange(nsKey) {
    return IDBKeyRange.bound(['sync_op', nsKey], ['sync_op', nsKey, []], false, false);
  }

  // At capacity, keep edits in one merged fragment. Do not allocate any more
  // full snapshots or operation IDs until the writer has recovered.
  const MAX_PENDING_WRITES = 32;
  const MAX_PENDING_SNAPSHOTS = 2;
  // Soft watermark for queued serialized data. Always admit one large edit.
  const QUEUE_CHARS = 16 * 1024 * 1024;
  function atCapacity(key, snapshot = false) {
    const q = pendingDurability.get(key);
    if (!q) return false;
    const limit = q.failed ? 8 : MAX_PENDING_WRITES;
    if (q.writes.length < limit && q.chars < QUEUE_CHARS &&
        (!snapshot || q.writes.filter(item => item.snapshot).length < MAX_PENDING_SNAPSHOTS)) return false;
    if (q.retry) q.retry();
    if (!q.warned) toast('进度仍在等待保存，请勿关闭或刷新页面');
    q.warned = true;
    return true;
  }

  function queueProgressWrite(key, logged, snapshot, chars, write) {
    const q = pendingDurability.get(key) || { writes: [], retry: null, chars: 0 };
    pendingDurability.set(key, q);
    q.chars += chars;
    q.writes.push({ logged, snapshot, chars, write });
    if (q.writes.length > 1) {
      if (q.retry) q.retry();
      return;
    }
    function submit() {
      q.retry = null;
      _pendingIdbSaves++;
      _idbQueue = _idbQueue.then(async () => {
        while (q.writes.length) {
          await q.writes[0].write();
          q.chars -= q.writes[0].chars;
          // Append the coalesced tail to this same flight before releasing its waiters.
          if (q.writes.length === 1 && q.drainFragment && DB_KEY === key && _pendingFragByNs[key]) {
            q.drainFragment = false;
            saveState();
          }
          q.writes.shift();
        }
        pendingDurability.delete(key);
      }).catch(err => {
        q.failed = true;
        q.retry = submit;
        if (DB_KEY === key) progressDirtyPending = true;
        console.warn('[idb] progress write failed:', err);
        toast('本机存储写入异常，请勿关闭或刷新页面');
      }).finally(() => { _pendingIdbSaves--; });
    }
    submit();
  }

  function waitingForCommit(key) {
    const q = pendingDurability.get(key);
    if (!q) return false;
    if (q.retry) q.retry();
    return q.drainFragment || q.writes.some(item => !item.logged);
  }
  globalThis.__ieltsPendingCommit = function () {
    const key = DB_KEY;
    const q = pendingDurability.get(key);
    if (!q || (!q.drainFragment && !q.writes.some(item => !item.logged))) return null;
    return _idbQueue.then(() => DB_KEY === key && !pendingDurability.has(key));
  };

  function requireCommitted(key) {
    if (pendingDurability.has(key) || _pendingFragByNs[key] || (DB_KEY === key && progressDirtyPending)) throw new Error('local_persistence_failed');
  }

  async function flushProgress(key) {
    if (_idbUnavailable) flushLegacyProgress(key);
    const q = pendingDurability.get(key);
    if (q && q.retry) q.retry();
    await _idbQueue;
    if (DB_KEY === key && (progressDirtyPending || _pendingFragByNs[key]) && !pendingDurability.has(key)) {
      if (!saveState()) throw new Error('local_persistence_failed');
      await _idbQueue;
    }
    requireCommitted(key);
  }

  // Read and merge inside the same read/write transaction. A full snapshot
  // contains timestamped deletions. Missing rows may belong to another writer.
  async function mergeStoredProgress(tx, key, meta) {
    const parts = ProgressState.partitionMeta(meta);
    const kv = tx.objectStore('kv');
    const tasks = [];
    function mergeRow(store, id, fields, incoming) {
      tasks.push(idbReq(store.get(id)).then(current => {
        const merged = mergeSliceRecords(current, incoming);
        return idbReq(store.put(Object.assign(fields, merged)));
      }));
    }
    if (Object.keys(parts.kv.cells).length || Object.keys(parts.kv.counters).length) {
      mergeRow(kv, ['meta', key], { k: ['meta', key] }, parts.kv);
    }
    for (const [name, field] of [['words','w'], ['days','d'], ['recite','b']]) {
      const store = tx.objectStore(name);
      for (const id of Object.keys(parts[name])) {
        mergeRow(store, [key, id], { ns: key, [field]: id }, parts[name][id]);
      }
    }
    tasks.push(idbReq(kv.put({ k: ['mig', key], done: true, v: 1 })));
    try { await Promise.all(tasks); }
    catch (err) { try { tx.abort(); } catch (_) {} throw err; }
  }

  function enqueueProgress(key, seq, meta, logged, op, snapshot = false, chars = 0) {
    queueProgressWrite(key, logged, snapshot, chars, async () => {
      const db = await ensureActiveIdb();
      if (!db || _idbUnavailable) {
        const merged = ProgressState.merge(progressNamespaceSnapshot(key).state, _nsCache[key].state);
        const raw = JSON.stringify(merged);
        localStorage.setItem(key, raw);
        if (localStorage.getItem(key) !== raw) throw new Error('local_persistence_failed');
        if (op) legacySaveOutboxToLs(key);
      } else {
        const tx = db.transaction(['kv', 'words', 'days', 'recite'], 'readwrite');
        const done = idbTxDone(tx);
        try {
          if (op && !isOpAcked(key, op.opId)) {
            tx.objectStore('kv').put({ k: ['sync_op', key, op.order, op.opId], op });
          }
          await mergeStoredProgress(tx, key, meta);
          await done;
        } catch (err) {
          try { tx.abort(); } catch (_) {}
          await done.catch(() => {});
          throw err;
        }
        try { localStorage.setItem(IDB_ACTIVE_KEY, '1'); } catch (_) {}
      }
      removeWalSeq(key, seq);
      if (op) removeOpWalIds(key, new Set([op.opId]));
      if (DB_KEY === key && !_pendingFragByNs[key] && !(_unflushedWal[key] || []).length &&
          !(_unflushedOpWal[key] || []).length) progressDirtyPending = false;
    });
  }

  // A durable cursor is shared. A renderer may have missed its peer's broadcast.
  // Only trust sequences read with our snapshot or committed by this renderer.
  const appliedSeq = Object.create(null);
  function loadNamespaceFromIdb(nsKey) {
    const p = _idbQueue.then(async () => {
      const db = await ensureActiveIdb();
      if (!db || _idbUnavailable) return null;
      const rtx = db.transaction(['kv', 'words', 'days', 'recite'], 'readonly');
      const cursorReq = idbReq(rtx.objectStore('kv').get(['cloud_cursor', nsKey]));
      const kvReq = idbReq(rtx.objectStore('kv').get(['meta', nsKey]));
      const wReq = idbReq(rtx.objectStore('words').index('by_ns').getAll(IDBKeyRange.only(nsKey)));
      const dReq = idbReq(rtx.objectStore('days').index('by_ns').getAll(IDBKeyRange.only(nsKey)));
      const rReq = idbReq(rtx.objectStore('recite').index('by_ns').getAll(IDBKeyRange.only(nsKey)));
      const [kv, words, days, recite, cursor] = await Promise.all([kvReq, wReq, dReq, rReq, cursorReq]);
      await idbTxDone(rtx);
      if (!kv && !words.length && !days.length && !recite.length) return null;
      let idbState = ProgressState.assembleMeta(kv, words, days, recite);
      const curCtx = _nsCache[nsKey];
      if (curCtx && curCtx.state && curCtx.state._progress) {
        idbState = ProgressState.merge(idbState, curCtx.state);
      }
      makeNamespaceContext(nsKey, idbState);
      if (cursor && Number.isSafeInteger(cursor.seq)) appliedSeq[nsKey] = Math.max(appliedSeq[nsKey] || 0, cursor.seq);
      if (DB_KEY === nsKey) {
        state = _nsCache[nsKey].state;
        progressSnapshot = progressClone(idbState);
        refreshProgressViews();
      }
      return idbState;
    }).catch(() => null);
    _nsLoadPromises[nsKey] = p;
    return p;
  }
  globalThis.__ieltsWaitNamespaceReady = function (nsKey) {
    const key = nsKey || DB_KEY;
    const p = _nsLoadPromises[key];
    return p ? p.catch(() => null) : Promise.resolve(null);
  };
  if (typeof window !== 'undefined') window.__ieltsWaitNamespaceReady = globalThis.__ieltsWaitNamespaceReady;

  /* ---------------- Boot Hydration & Idempotent Migration ---------------- */
  async function hydrateAndMigrate() {
    try {
      _idb = await openDatabase(5000);
      if (_pendingIdbWipe) {
        const wipeTx = _idb.transaction(['kv', 'words', 'days', 'recite', 'custom_books'], 'readwrite');
        clearStoresInTx(wipeTx);
        await idbTxDone(wipeTx);
        _pendingIdbWipe = false;
      }

      // 1. Read entire existing IDB in one readonly snapshot
      const rtx = _idb.transaction(['kv', 'words', 'days', 'recite', 'custom_books'], 'readonly');
      const [allKv, allWords, allDays, allRecite, allCustom] = await Promise.all([
        idbReq(rtx.objectStore('kv').getAll()),
        idbReq(rtx.objectStore('words').getAll()),
        idbReq(rtx.objectStore('days').getAll()),
        idbReq(rtx.objectStore('recite').getAll()),
        idbReq(rtx.objectStore('custom_books').getAll())
      ]);
      await idbTxDone(rtx);

      const idbByNs = Object.create(null);
      const ensureNsBag = (ns) => {
        if (!idbByNs[ns]) idbByNs[ns] = { kv: null, words: [], days: [], recite: [], migDone: false, hasData: false };
        return idbByNs[ns];
      };
      for (const rec of allKv) {
        if (!rec || !Array.isArray(rec.k)) continue;
        const kind = rec.k[0], ns = rec.k[1];
        if (!ns) continue;
        if (kind === 'sync_op') {
          if (rec.op && rec.op.opId && !isOpAcked(ns, rec.op.opId)) {
            const ord = Number.isSafeInteger(rec.op.order) ? rec.op.order : 0;
            if (ord > _outboxOrder) _outboxOrder = ord;
            recordMemOutboxOp(ns, rec.op, false);
          }
          continue;
        }
        if (kind === 'cloud_cursor') {
          const prevSeq = _cursorMem[ns] ? (_cursorMem[ns].seq || 0) : 0;
          const prevBoot = !!(_cursorMem[ns] && _cursorMem[ns].bootstrapped);
          const dbSeq = Number.isSafeInteger(rec.seq) && rec.seq >= 0 ? rec.seq : 0;
          _cursorMem[ns] = { seq: Math.max(prevSeq, dbSeq), bootstrapped: prevBoot || !!rec.bootstrapped };
          continue;
        }
        const bag = ensureNsBag(ns);
        if (kind === 'meta') { bag.kv = rec; bag.hasData = true; }
        else if (kind === 'mig' && rec.done) { bag.migDone = true; }
      }
      for (const rec of allWords) { if (rec && rec.ns) { const b = ensureNsBag(rec.ns); b.words.push(rec); b.hasData = true; } }
      for (const rec of allDays) { if (rec && rec.ns) { const b = ensureNsBag(rec.ns); b.days.push(rec); b.hasData = true; } }
      for (const rec of allRecite) { if (rec && rec.ns) { const b = ensureNsBag(rec.ns); b.recite.push(rec); b.hasData = true; } }

      // 2. Scan localStorage for legacy namespaces + journals + WALs
      const lsNamespaces = new Set();
      const legacyRemoveKeysByNs = Object.create(null);
      let corruptLegacyDetected = false;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (k === PROGRESS_GUEST_KEY) lsNamespaces.add(PROGRESS_GUEST_KEY);
        else if (k.startsWith(PROGRESS_GUEST_KEY + ':user:')) {
          const rest = k.slice((PROGRESS_GUEST_KEY + ':user:').length);
          const idx = rest.indexOf(':');
          const uid = idx >= 0 ? rest.slice(0, idx) : rest;
          lsNamespaces.add(PROGRESS_GUEST_KEY + ':user:' + uid);
        } else if (k.startsWith(PROGRESS_GUEST_KEY + ':journal:') || k.startsWith(PROGRESS_GUEST_KEY + ':wal:')) {
          lsNamespaces.add(PROGRESS_GUEST_KEY);
        }
      }

      const allNamespaces = new Set([...Object.keys(idbByNs), ...lsNamespaces, ...Object.keys(_nsCache)]);
      const mergedWriteBack = [];
      const legacyBackupRows = [];

      for (const ns of allNamespaces) {
        const bag = idbByNs[ns];
        const epochAtStart = _replaceEpochs[ns] || 0;
        let baseState = (bag && bag.hasData)
          ? ProgressState.assembleMeta(bag.kv, bag.words, bag.days, bag.recite)
          : ProgressState.migrate(defaultState());

        let lsLegacyFound = false;
        const nsRemoveKeys = legacyRemoveKeysByNs[ns] || (legacyRemoveKeysByNs[ns] = []);
        const lsMain = localStorage.getItem(ns);
        if (lsMain) {
          try {
            const parsedMain = JSON.parse(lsMain);
            const migratedMain = ProgressState.migrate(parsedMain);
            if (!parsedMain._progress) legacyBackupRows.push({ ns, raw: lsMain });
            baseState = ProgressState.merge(baseState, migratedMain);
            nsRemoveKeys.push([ns, lsMain]);
            lsLegacyFound = true;
          } catch (e) {
            corruptLegacyDetected = true;
          }
        }
        const jPrefix = ns + ':journal:';
        const jKeys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(jPrefix)) jKeys.push(k);
        }
        jKeys.sort();
        for (const jk of jKeys) {
          const jv = localStorage.getItem(jk);
          if (jv) {
            try {
              const parsedJ = JSON.parse(jv);
              baseState = ProgressState.merge(baseState, parsedJ);
              nsRemoveKeys.push([jk, jv]);
              lsLegacyFound = true;
            } catch (e) {
              corruptLegacyDetected = true;
            }
          }
        }

        const walPairs = readWalEntries(ns);
        if (walPairs.length) {
          baseState = applyWalEntriesToState(baseState, walPairs);
        }
        const opWalPairs = readAllOpWal(ns);
        // Recover the same operation if quota or a crash interrupted the
        // second WAL write. Replaying the original ID is safe after a lost ACK.
        const recorded = new Set(opWalPairs.map(pair => pair.op.opId));
        if (isAuthNamespace(ns)) for (const {entry} of walPairs) {
          const ref = entry.sync;
          if (!ref || !Number.isSafeInteger(ref.order) || typeof ref.opId !== 'string' || recorded.has(ref.opId)) continue;
          const payload = entry.kind === 'delta' ? entry.fragment : entry.state?._progress;
          if (!payload) continue;
          opWalPairs.push({op:{ns,opId:ref.opId,order:ref.order,increments:ref.increments,kind:entry.kind,payload}, key:null});
        }
        const opWalPersist = [];
        for (const pair of opWalPairs) {
          if (!pair.op || !pair.op.opId || isOpAcked(ns, pair.op.opId)) continue;
          const ord = pair.op.order || 0;
          if (ord > _outboxOrder) _outboxOrder = ord;
          recordMemOutboxOp(ns, pair.op, false);
          opWalPersist.push(pair.op);
        }

        const memCtx = _nsCache[ns];
        const memWal = _unflushedWal[ns];
        const memSeqAtStart = _walSeq;
        if (epochAtStart > 0 && memCtx && memCtx.state) {
          baseState = ProgressState.migrate(memCtx.state);
        } else if (Array.isArray(memWal) && memWal.length) {
          baseState = applyWalEntriesToState(baseState, memWal.map(entry => ({ key: '', raw: '', entry })));
        }

        const needIdbWrite = lsLegacyFound || walPairs.length > 0 || (Array.isArray(memWal) && memWal.length > 0) || (bag && !bag.migDone) || (epochAtStart > 0);
        mergedWriteBack.push({ ns, state: baseState, needIdbWrite, walPairs, opWalPairs, opWalPersist, epochAtStart, memSeqAtStart });
      }

      // 3. Migrate & merge custom books (preserving corrupt JSON untouched!)
      let lsCustomRaw = null;
      let lsCustomValid = false;
      let lsCustomWalRaw = null;
      let lsCustomWalValid = false;
      const hadBootCustom = Array.isArray(_customBooksCache) && _customBooksCache.length > 0;
      const customMap = new Map();
      for (const b of (allCustom || [])) {
        if (b && typeof b.id === 'string' && b.id.startsWith('custom-') && Array.isArray(b.entries)) {
          customMap.set(b.id, b);
        }
      }
      try {
        lsCustomRaw = localStorage.getItem(CUSTOM_BOOKS_LS_KEY);
        if (lsCustomRaw) {
          const arr = JSON.parse(lsCustomRaw);
          if (Array.isArray(arr)) {
            lsCustomValid = true;
            arr.forEach(b => {
              if (b && typeof b.id === 'string' && b.id.startsWith('custom-') && Array.isArray(b.entries) && !customMap.has(b.id)) {
                customMap.set(b.id, b);
              }
            });
          } else {
            corruptLegacyDetected = true;
          }
        }
      } catch (e) { corruptLegacyDetected = true; }
      try {
        lsCustomWalRaw = localStorage.getItem(CUSTOM_BOOKS_WAL_KEY);
        if (lsCustomWalRaw) {
          const arr = JSON.parse(lsCustomWalRaw);
          if (Array.isArray(arr)) {
            lsCustomWalValid = true;
            customMap.clear();
            arr.forEach(b => {
              if (b && typeof b.id === 'string' && b.id.startsWith('custom-') && Array.isArray(b.entries)) {
                customMap.set(b.id, b);
              }
            });
          }
        }
      } catch (e) {}
      const customEpochAtStart = _customBooksEpoch;
      if (Array.isArray(_customBooksCache) && customEpochAtStart > 0) {
        customMap.clear();
        _customBooksCache.forEach(b => { if (b && b.id) customMap.set(b.id, b); });
      }
      const mergedCustomList = Array.from(customMap.values());

      // 4. Commit migration + WAL replay atomically into IndexedDB
      const wtx = _idb.transaction(['kv', 'words', 'days', 'recite', 'custom_books'], 'readwrite');
      const kvStore = wtx.objectStore('kv');
      const cbStore = wtx.objectStore('custom_books');

      for (const item of mergedWriteBack) {
        if ((_replaceEpochs[item.ns] || 0) !== item.epochAtStart) continue;
        if (item.opWalPersist && item.opWalPersist.length) {
          for (const op of item.opWalPersist) {
            if (!isOpAcked(item.ns, op.opId)) {
              kvStore.put({ k: ['sync_op', item.ns, op.order, op.opId], op });
            }
          }
        }
        if (!item.needIdbWrite) continue;
        await mergeStoredProgress(wtx, item.ns, item.state._progress);
      }
      for (const lb of legacyBackupRows) {
        kvStore.put({ k: ['legacy_backup', lb.ns], raw: lb.raw });
      }
      if (lsCustomValid || lsCustomWalValid || customEpochAtStart > 0) {
        cbStore.clear();
        for (const b of mergedCustomList) cbStore.put(b);
      }
      await idbTxDone(wtx);

      // 5. Commit succeeded -> hydrate memory caches & safely prune ONLY verified-migrated keys
      for (const item of mergedWriteBack) {
        if ((_replaceEpochs[item.ns] || 0) !== item.epochAtStart) continue;
        // If another saveState/delta ran in memory while IDB tx was committing, merge instead of overwriting
        const curMem = _nsCache[item.ns];
        const finalState = (_walSeq !== item.memSeqAtStart && curMem && curMem.state)
          ? ProgressState.merge(item.state, curMem.state)
          : item.state;
        makeNamespaceContext(item.ns, finalState);
        try {
          if (item.ns === DB_KEY || item.needIdbWrite) {
            localStorage.setItem(bootKeyFor(item.ns), compactBootPayload(finalState));
          }
        } catch (e) {}

        const seenWalKeys = new Set(item.walPairs.map(p => p.key));
        for (const wk of seenWalKeys) {
          const snapRaw = item.walPairs.find(p => p.key === wk).raw;
          try { if (localStorage.getItem(wk) === snapRaw) localStorage.removeItem(wk); } catch (e) {}
        }
        const myWalKey = walKeyFor(item.ns, PROGRESS_WRITER);
        const maxMySeq = Math.max(0, ...item.walPairs.filter(p => p.key === myWalKey && p.entry).map(p => p.entry.seq || 0));
        if (maxMySeq > 0) removeWalSeq(item.ns, maxMySeq);

        if (item.opWalPairs && item.opWalPairs.length) {
          const seenOpWal = new Set(item.opWalPairs.map(p => p.key).filter(Boolean));
          for (const ok of seenOpWal) {
            const snapRaw = item.opWalPairs.find(p => p.key === ok).raw;
            try { if (localStorage.getItem(ok) === snapRaw) localStorage.removeItem(ok); } catch (e) {}
          }
          if (item.opWalPersist && item.opWalPersist.length) {
            removeOpWalIds(item.ns, new Set(item.opWalPersist.map(o => o.opId)));
          }
        }
        const nsRemoveKeys = legacyRemoveKeysByNs[item.ns];
        if (nsRemoveKeys && nsRemoveKeys.length) {
          for (const [lk, seenVal] of nsRemoveKeys) {
            try { if (localStorage.getItem(lk) === seenVal) localStorage.removeItem(lk); } catch (e) {}
          }
        }
      }
      if (lsCustomValid && lsCustomRaw !== null) {
        try { if (localStorage.getItem(CUSTOM_BOOKS_LS_KEY) === lsCustomRaw) localStorage.removeItem(CUSTOM_BOOKS_LS_KEY); } catch (e) {}
      }
      if (lsCustomWalValid && lsCustomWalRaw !== null) {
        try { if (localStorage.getItem(CUSTOM_BOOKS_WAL_KEY) === lsCustomWalRaw) localStorage.removeItem(CUSTOM_BOOKS_WAL_KEY); } catch (e) {}
      }
      if (mergedWriteBack.length || mergedCustomList.length) {
        try { localStorage.setItem(IDB_ACTIVE_KEY, '1'); } catch (e) {}
      }
      if (corruptLegacyDetected) {
        toast('发现损坏的旧版缓存数据，已原样保留，未删除');
      }

      if (_customBooksEpoch === customEpochAtStart) {
        _customBooksCache = mergedCustomList;
      }

      const activeCtx = _nsCache[DB_KEY] || makeNamespaceContext(DB_KEY, defaultState());
      state = activeCtx.state;
      progressSnapshot = progressClone(activeCtx.state);

      _storageHydrated = true;
      globalThis.__ieltsStorageHydrated = true;
      if (typeof globalThis.syncCustomBooks === 'function' && (_customBooksCache.length > 0 || hadBootCustom)) {
        try { globalThis.syncCustomBooks(_customBooksCache); } catch (e) {}
      }
      if (typeof globalThis.applyRoute === 'function' && typeof location !== 'undefined' && /^#\/book\/custom-/.test(location.hash || '')) {
        try { globalThis.applyRoute(); } catch (e) {}
      }
      refreshProgressViews();
      if (_resolveStorageReady) _resolveStorageReady(true);
    } catch (err) {
      if (typeof console !== 'undefined' && console.warn) console.warn('[idb] hydration failed, falling back to localStorage:', err);
      _idbUnavailable = true;
      _idb = null;
      _storageHydrated = true;
      globalThis.__ieltsStorageHydrated = true;
      if (_resolveStorageReady) _resolveStorageReady(false);
    }
  }

  let _idbQueue = hydrateAndMigrate();

  _idbReadNamespaceSync = function (key) {
    if (_nsCache[key] && _nsCache[key].state) {
      return progressClone(_nsCache[key].state);
    }
    let s = progressNamespaceSnapshot(key).state;
    const wal = readWalEntries(key);
    if (wal.length) s = applyWalEntriesToState(s, wal);
    return s;
  };

  loadState = function () {
    try {
      const hasLegacy = !!localStorage.getItem(DB_KEY) || (() => {
        const jp = DB_KEY + ':journal:';
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(jp)) return true;
        }
        return false;
      })();
      let bootParsed = null;
      try {
        const br = localStorage.getItem(bootKeyFor(DB_KEY));
        if (br) bootParsed = JSON.parse(br);
      } catch (e) {}

      let initial;
      if (hasLegacy) {
        initial = progressNamespaceSnapshot(DB_KEY).state;
        try { progressBackupLegacy(DB_KEY); } catch (e) { toast('旧版进度已读取，但恢复副本保存失败，请导出备份'); }
      } else {
        initial = ProgressState.migrate(defaultState());
      }
      const wal = readWalEntries(DB_KEY);
      if (wal.length) initial = applyWalEntriesToState(initial, wal);
      if (!hasLegacy && bootParsed) initial = applyBootFieldsOnto(initial, bootParsed);
      return initial;
    } catch (e) {
      toast('本机进度读取失败，原文件已保留，请勿重置数据');
      return null;
    }
  };

  state = loadState() || ProgressState.migrate(defaultState());
  const bootCtx = makeNamespaceContext(DB_KEY, state);
  state = bootCtx.state;
  progressSnapshot = progressClone(state);

  saveState = function () {
    if (_idbUnavailable) return legacySyncSaveState();
    clearWipeFlag();
    const nsKey = DB_KEY;
    let ctx = _nsCache[nsKey];
    if (!ctx || ctx.state !== state) {
      const prevCtx = ctx;
      if (prevCtx && state && !state._progress) {
        if (atCapacity(nsKey, true)) { progressDirtyPending = true; return false; }
        try {
          const latest = prevCtx.state;
          const committed = ProgressState.commit(latest, ProgressState.validate(state), PROGRESS_WRITER, Date.now(), { replace: true });
          const seq = ++_walSeq;
          const syncOp = isAuthNamespace(nsKey) ? makeSyncOp(nsKey, 'replace', committed._progress) : null;
          const serialized = JSON.stringify(committed);
          const bootStr = compactBootPayload(committed);
          const walKey = walKeyFor(nsKey, PROGRESS_WRITER);
          let hasInlineWal = false;
          if (serialized.length <= WAL_INLINE_MAX_CHARS) {
            const walEntry = { v: 1, seq, ts: Date.now(), kind: 'replace', state: committed, sync:walIdentity(syncOp) };
            const walStr = JSON.stringify([walEntry]);
            localStorage.setItem(walKey, walStr);
            updateBootAfterWal(nsKey, bootStr);
            _unflushedWal[nsKey] = [walEntry];
            hasInlineWal = true;
          } else {
            localStorage.setItem(bootKeyFor(nsKey), bootStr);
            // Keep previous recovery entries until their own transactions commit.
          }
          delete _pendingFragByNs[nsKey];
          _replaceEpochs[nsKey] = (_replaceEpochs[nsKey] || 0) + 1;
          const plainCommitted = progressClone(committed);
          let hasInlineOpWal = true;
          if (syncOp) {
            recordMemOutboxOp(nsKey, syncOp, true);
            hasInlineOpWal = writeOpWalSync(nsKey, syncOp, true);
          }
          const nextCtx = makeNamespaceContext(nsKey, committed);
          state = nextCtx.state;
          progressSnapshot = plainCommitted;
          progressDirtyPending = !hasInlineWal || !hasInlineOpWal;
          if (_bc) _bc.postMessage({ originTab: PROGRESS_WRITER, dbKey: nsKey, kind: 'replace', state: plainCommitted });
          enqueueProgress(nsKey, seq, plainCommitted._progress, hasInlineWal && hasInlineOpWal, syncOp, true, serialized.length);
          return true;
        } catch (e) {
          progressDirtyPending = true;
          toast('保存失败：进度暂留本页，请导出备份；请勿刷新或关闭页面');
          return false;
        }
      }
      // If state was reassigned with _progress (e.g. state = ProgressState.clone(state)), diff against prevCtx
      if (prevCtx) {
        state._progress = prevCtx.state._progress;
        prevCtx.state = state;
        ctx = prevCtx;
      } else {
        ctx = makeNamespaceContext(nsKey, state);
        state = ctx.state;
      }
    }

    const mode = detectAdditionalDirty(ctx);
    let frag = null;
    try {
      if (mode === 'full_diff') {
        const res = ProgressState.commit(ProgressState.migrate(progressSnapshot), state, PROGRESS_WRITER, Date.now());
        const oldFlat = ctx.flat;
        const newFlat = ProgressState.flat(res);
        const dw = new Set(), dd = new Set(), db = new Set();
        let metaChanged = false;
        for (const k of new Set(Object.keys(oldFlat).concat(Object.keys(newFlat)))) {
          if (!ProgressState.sameVal(oldFlat[k], newFlat[k])) {
            const p = JSON.parse(k);
            if (p[0] === 'stats' || p[0] === 'review' || p[0] === 'notebook') dw.add(p[1]);
            else if (p[0] === 'list' && (p[1] === 'wordbook' || p[1] === 'starred')) dw.add(p[2]);
            else if (p[0] === 'activity' || p[0] === 'dayStats' || p[0] === 'dailyCounts') dd.add(p[1]);
            else if (p[0] === 'list' && p[1] === 'checkins') dd.add(p[2]);
            else if (p[0] === 'recite' && p[1] === 'books') db.add(p[2]);
            else metaChanged = true;
          }
        }
        frag = { version: 1, cells: {}, counters: {} };
        Object.keys(res._progress.cells).forEach(k => {
          const p = JSON.parse(k);
          if ((p[0] === 'review' && dw.has(p[1])) || (p[0] === 'notebook' && dw.has(p[1])) ||
              (p[0] === 'list' && (p[1] === 'wordbook' || p[1] === 'starred') && dw.has(p[2])) ||
              (p[0] === 'list' && p[1] === 'checkins' && dd.has(p[2])) ||
              (p[0] === 'recite' && db.has(p[2])) ||
              (metaChanged && (p[0] === 'goal' || p[0] === 'streak' || p[0] === 'lastDate' || p[0] === 'settings'))) {
            frag.cells[k] = res._progress.cells[k];
          }
        });
        Object.keys(res._progress.counters).forEach(k => {
          const p = JSON.parse(k);
          if (((p[0] === 'stats' || p[0] === 'notebook') && dw.has(p[1])) ||
              ((p[0] === 'activity' || p[0] === 'dayStats' || p[0] === 'dailyCounts') && dd.has(p[1])) ||
              (p[0] === 'recite' && db.has(p[2]))) {
            frag.counters[k] = res._progress.counters[k];
          }
        });
        const nextCtx = makeNamespaceContext(nsKey, res);
        state = nextCtx.state;
        ctx = nextCtx;
      } else {
        const scope = {
          words: Array.from(ctx.dirtyWords),
          days: Array.from(ctx.dirtyDays),
          reciteBooks: Array.from(ctx.dirtyRecite),
          meta: ctx.dirtyMeta
        };
        const out = ProgressState.commitDelta(state, ctx.flat, scope, PROGRESS_WRITER, Date.now(), ctx.maxClock);
        if (out.fullRebuild) {
          const nextCtx = makeNamespaceContext(nsKey, out.state);
          state = nextCtx.state;
          ctx = nextCtx;
        }
        frag = out.fragment;
        ctx.flat = out.flat;
        if (out.maxClock) ctx.maxClock = out.maxClock;
        clearDirtyFlags(ctx);
      }

      if (frag && (Object.keys(frag.cells).length > 0 || Object.keys(frag.counters).length > 0)) {
        if (!_pendingFragByNs[nsKey]) _pendingFragByNs[nsKey] = { version: 1, cells: {}, counters: {} };
        ProgressState.mergeMetaInto(_pendingFragByNs[nsKey], frag);
      }
      const commitFrag = _pendingFragByNs[nsKey] || null;
      const hasFrag = !!(commitFrag && (Object.keys(commitFrag.cells).length > 0 || Object.keys(commitFrag.counters).length > 0));
      if (!hasFrag && !progressDirtyPending) {
        return true;
      }

      const seq = ++_walSeq;
      if (atCapacity(nsKey)) {
        progressDirtyPending = true;
        pendingDurability.get(nsKey).drainFragment = true;
        return false;
      }
      const syncOp = hasFrag && isAuthNamespace(nsKey) ? makeSyncOp(nsKey, 'delta', commitFrag) : null;
      const nextWalList = (_unflushedWal[nsKey] || []).slice();
      if (hasFrag) {
        nextWalList.push({ v: 1, seq, ts: Date.now(), kind: 'delta', fragment: commitFrag, sync:walIdentity(syncOp) });
      }
      const walStr = JSON.stringify(nextWalList);
      const bootStr = compactBootPayload(state);
      let hasInlineWal = false;
      if (walStr.length <= WAL_INLINE_MAX_CHARS) {
        localStorage.setItem(walKeyFor(nsKey, PROGRESS_WRITER), walStr);
        updateBootAfterWal(nsKey, bootStr);
        _unflushedWal[nsKey] = nextWalList;
        hasInlineWal = true;
      } else {
        localStorage.setItem(bootKeyFor(nsKey), bootStr);
      }
      delete _pendingFragByNs[nsKey];
      progressSnapshot = progressClone(ctx.state);

      if (hasFrag) {
        let hasInlineOpWal = true;
        if (syncOp) {
          recordMemOutboxOp(nsKey, syncOp, false);
          hasInlineOpWal = writeOpWalSync(nsKey, syncOp, false);
        }
        progressDirtyPending = !hasInlineWal || !hasInlineOpWal;
        if (_bc) _bc.postMessage({ originTab: PROGRESS_WRITER, dbKey: nsKey, kind: 'delta', fragment: commitFrag });
        enqueueProgress(nsKey, seq, commitFrag, hasInlineWal && hasInlineOpWal, syncOp, false, walStr.length);
      } else {
        progressDirtyPending = !hasInlineWal;
        const mergedFrag = { version: 1, cells: {}, counters: {} };
        for (const item of (_unflushedWal[nsKey] || [])) {
          if (item.fragment) ProgressState.mergeMetaInto(mergedFrag, item.fragment);
        }
        if (Object.keys(mergedFrag.cells).length || Object.keys(mergedFrag.counters).length) {
          if (_bc) _bc.postMessage({ originTab: PROGRESS_WRITER, dbKey: nsKey, kind: 'delta', fragment: mergedFrag });
          enqueueProgress(nsKey, seq, mergedFrag, hasInlineWal, null, false, walStr.length);
        }
      }
      return true;
    } catch (e) {
      progressDirtyPending = true;
      toast('保存失败：进度暂留本页，请导出备份；请勿刷新或关闭页面');
      return false;
    }
  };

  acceptProgressState = function (candidate, options) {
    if (_idbUnavailable) return legacyAcceptProgressState(candidate);
    if (_pendingFragByNs[DB_KEY] && !saveState()) return false;
    if (atCapacity(DB_KEY, true)) return false;
    clearWipeFlag();
    const nsKey = DB_KEY;
    try {
      const incoming = ProgressState.migrate(candidate);
      let ctx = _nsCache[nsKey];
      if (!ctx || ctx.state !== state) ctx = makeNamespaceContext(nsKey, state);
      const merged = ProgressState.merge(ctx.state, incoming);
      const seq = ++_walSeq;
      const serialized = JSON.stringify(merged);
      const bootStr = compactBootPayload(merged);
      const walKey = walKeyFor(nsKey, PROGRESS_WRITER);
      let hasInlineWal = false;
      if (serialized.length <= WAL_INLINE_MAX_CHARS) {
        const walEntry = { v: 1, seq, ts: Date.now(), kind: 'replace', state: merged };
        const walStr = JSON.stringify([walEntry]);
        localStorage.setItem(walKey, walStr);
        updateBootAfterWal(nsKey, bootStr);
        _unflushedWal[nsKey] = [walEntry];
        hasInlineWal = true;
      } else {
        localStorage.setItem(bootKeyFor(nsKey), bootStr);
        // Keep previous recovery entries until their own transactions commit.
      }
      delete _pendingFragByNs[nsKey];
      _replaceEpochs[nsKey] = (_replaceEpochs[nsKey] || 0) + 1;
      const plainMerged = progressClone(merged);
      const nextCtx = makeNamespaceContext(nsKey, merged);
      state = nextCtx.state;
      progressSnapshot = plainMerged;
      progressDirtyPending = !hasInlineWal;
      if (_bc) _bc.postMessage({ originTab: PROGRESS_WRITER, dbKey: nsKey, kind: 'replace', fromCloud: !!options?.fromCloud, state: plainMerged });
      enqueueProgress(nsKey, seq, plainMerged._progress, hasInlineWal, null, true, serialized.length);
      return true;
    } catch (e) {
      toast('保存失败：浏览器存储不可用，原进度已保留');
      return false;
    }
  };

  replaceProgressState = function (candidate) {
    if (_idbUnavailable) return legacyReplaceProgressState(candidate);
    if (_pendingFragByNs[DB_KEY] && !saveState()) return false;
    if (atCapacity(DB_KEY, true)) return false;
    clearWipeFlag();
    const nsKey = DB_KEY;
    try {
      const validated = ProgressState.validate(candidate);
      let ctx = _nsCache[nsKey];
      if (!ctx || ctx.state !== state) ctx = makeNamespaceContext(nsKey, state);
      const restored = ProgressState.commit(ctx.state, validated, PROGRESS_WRITER, Date.now(), { replace: true });
      const seq = ++_walSeq;
      const syncOp = isAuthNamespace(nsKey) ? makeSyncOp(nsKey, 'replace', restored._progress) : null;
      const serialized = JSON.stringify(restored);
      const bootStr = compactBootPayload(restored);
      const walKey = walKeyFor(nsKey, PROGRESS_WRITER);
      let hasInlineWal = false;
      if (serialized.length <= WAL_INLINE_MAX_CHARS) {
        const walEntry = { v: 1, seq, ts: Date.now(), kind: 'replace', state: restored, sync:walIdentity(syncOp) };
        const walStr = JSON.stringify([walEntry]);
        localStorage.setItem(walKey, walStr);
        updateBootAfterWal(nsKey, bootStr);
        _unflushedWal[nsKey] = [walEntry];
        hasInlineWal = true;
      } else {
        localStorage.setItem(bootKeyFor(nsKey), bootStr);
        // Keep previous recovery entries until their own transactions commit.
      }
      delete _pendingFragByNs[nsKey];
      _replaceEpochs[nsKey] = (_replaceEpochs[nsKey] || 0) + 1;
      const plainRestored = progressClone(restored);
      let hasInlineOpWal = true;
      if (syncOp) {
        recordMemOutboxOp(nsKey, syncOp, true);
        hasInlineOpWal = writeOpWalSync(nsKey, syncOp, true);
      }
      const nextCtx = makeNamespaceContext(nsKey, restored);
      state = nextCtx.state;
      progressSnapshot = plainRestored;
      progressDirtyPending = !hasInlineWal || !hasInlineOpWal;
      if (_bc) _bc.postMessage({ originTab: PROGRESS_WRITER, dbKey: nsKey, kind: 'replace', state: plainRestored });
      enqueueProgress(nsKey, seq, plainRestored._progress, hasInlineWal && hasInlineOpWal, syncOp, true, serialized.length);
      return true;
    } catch (e) {
      toast('导入失败：' + e.message + '，原进度已保留');
      return false;
    }
  };

  switchProgressNamespace = function (userId) {
    if (waitingForCommit(DB_KEY)) return false;
    if (_idbUnavailable) return legacySwitchProgressNamespace(userId);
    if ((progressDirtyPending || _pendingFragByNs[DB_KEY]) && !saveState()) return false;
    if (waitingForCommit(DB_KEY)) return false;
    const key = userId ? PROGRESS_GUEST_KEY + ':user:' + userId : PROGRESS_GUEST_KEY;
    try {
      let ctx = _nsCache[key];
      if (!ctx) {
        let loaded = progressNamespaceSnapshot(key).state;
        const bootRaw = localStorage.getItem(bootKeyFor(key));
        if (bootRaw && !localStorage.getItem(key)) loaded = applyBootFieldsOnto(loaded, JSON.parse(bootRaw));
        const wal = readWalEntries(key);
        if (wal.length) loaded = applyWalEntriesToState(loaded, wal);
        ctx = makeNamespaceContext(key, loaded);
      }
      if (DB_KEY !== key) progressNamespaceGeneration++;
      DB_KEY = key;
      state = ctx.state;
      progressSnapshot = progressClone(ctx.state);
      progressDirtyPending = false;
      loadNamespaceFromIdb(key);
      return true;
    } catch (e) {
      toast('账号进度读取失败，当前进度已保留');
      return false;
    }
  };

  if (_bc) {
    _bc.onmessage = function (ev) {
      const msg = ev && ev.data;
      if (!msg || msg.originTab === PROGRESS_WRITER) return;
      try {
        if (msg.kind === 'custom_books' && Array.isArray(msg.books)) {
          _customBooksCache = progressClone(msg.books);
          if (typeof globalThis.syncCustomBooks === 'function') globalThis.syncCustomBooks(_customBooksCache);
          return;
        }
        if (msg.kind === 'outbox_ack' && msg.dbKey && Array.isArray(msg.opIds)) {
          const ackSet = new Set(msg.opIds);
          for (const id of ackSet) {
            markOpAckedInMem(msg.dbKey, id);
            if (_outboxMem[msg.dbKey]) _outboxMem[msg.dbKey].delete(id);
          }
          removeOpWalIds(msg.dbKey, ackSet);
          return;
        }
        if (msg.kind === 'cursor_set' && msg.dbKey) {
          const prevSeq = _cursorMem[msg.dbKey] ? (_cursorMem[msg.dbKey].seq || 0) : 0;
          const prevBoot = !!(_cursorMem[msg.dbKey] && _cursorMem[msg.dbKey].bootstrapped);
          const nextSeq = Number.isSafeInteger(msg.seq) && msg.seq >= 0 ? Math.max(prevSeq, msg.seq) : prevSeq;
          _cursorMem[msg.dbKey] = { seq: nextSeq, bootstrapped: prevBoot || !!msg.bootstrapped };
          return;
        }
        if (!msg.dbKey) return;
        if (msg.dbKey !== DB_KEY) {
          if (_nsCache[msg.dbKey]) {
            if (msg.kind === 'replace' && msg.state) {
              const mergedOther = ProgressState.merge(_nsCache[msg.dbKey].state, ProgressState.migrate(msg.state));
              makeNamespaceContext(msg.dbKey, mergedOther);
            } else if (msg.kind === 'delta' && msg.fragment) {
              applyFragmentToCtx(_nsCache[msg.dbKey], msg.fragment);
            }
          }
          return;
        }
        let ctx = _nsCache[DB_KEY];
        if (!ctx) ctx = makeNamespaceContext(DB_KEY, state);
        if (msg.kind === 'replace' && msg.state) {
          const merged = ProgressState.merge(ctx.state, ProgressState.migrate(msg.state));
          const plain = progressClone(merged);
          const nextCtx = makeNamespaceContext(DB_KEY, merged);
          state = nextCtx.state;
          progressSnapshot = plain;
          if (!msg.fromCloud && typeof globalThis.cancelLearningSession === 'function') globalThis.cancelLearningSession();
          refreshProgressViews();
        } else if (msg.kind === 'delta' && msg.fragment) {
          applyFragmentToCtx(ctx, msg.fragment);
          state = ctx.state;
          progressSnapshot = progressClone(ctx.state);
          refreshProgressViews();
        }
      } catch (e) {}
    };
  }

  window.addEventListener('storage', function (event) {
    if (event.storageArea !== localStorage || !event.key) return;
    if (_bc && event.key.startsWith(DB_KEY + ':wal:')) return; // already synced via BroadcastChannel
    if (!(event.key === DB_KEY || event.key.startsWith(DB_KEY + ':journal:') || event.key.startsWith(DB_KEY + ':wal:'))) return;
    if (event.key === walKeyFor(DB_KEY, PROGRESS_WRITER)) return;
    try {
      const wal = readWalEntries(DB_KEY);
      if (wal.length) {
        let ctx = _nsCache[DB_KEY] || makeNamespaceContext(DB_KEY, state);
        for (const pair of wal) {
          if (pair.entry && pair.entry.kind === 'delta' && pair.entry.fragment) {
            applyFragmentToCtx(ctx, pair.entry.fragment);
          } else if (pair.entry && pair.entry.kind === 'replace' && pair.entry.state) {
            const next = ProgressState.merge(ctx.state, ProgressState.migrate(pair.entry.state));
            ctx = makeNamespaceContext(DB_KEY, next);
          }
        }
        state = ctx.state;
        progressSnapshot = progressClone(ctx.state);
        refreshProgressViews();
      }
    } catch (e) { toast('另一标签页的进度读取失败，当前进度已保留'); }
  });

  /* ---------------- Sync Outbox & Cursor Bridge (IDB kv + opWAL) ---------------- */
  globalThis.__ieltsSyncOutbox = {
    flush: flushProgress,
    recover: recoverLegacyWrites,
    list: async (nsKey) => {
      await _idbQueue.catch(() => {});
      const db = await ensureActiveIdb();
      const merged = new Map();
      if (db && !_idbUnavailable) {
        try {
          const rtx = db.transaction(['kv'], 'readonly');
          const recs = await idbReq(rtx.objectStore('kv').getAll(syncOpRange(nsKey)));
          await idbTxDone(rtx);
          for (const rec of recs) {
            if (rec && rec.op && rec.op.opId && !isOpAcked(nsKey, rec.op.opId)) {
              merged.set(rec.op.opId, rec.op);
            }
          }
        } catch (e) { throw new Error('outbox_read_failed', { cause: e }); }
      }
      // A previous session may have saved while IndexedDB was unavailable.
      for (const op of legacyLoadOutboxFromLs(nsKey)) {
        if (op && op.opId && !isOpAcked(nsKey, op.opId)) merged.set(op.opId, op);
      }
      for (const pair of readAllOpWal(nsKey)) {
        if (pair.op && pair.op.opId && !isOpAcked(nsKey, pair.op.opId)) merged.set(pair.op.opId, pair.op);
      }
      if (_outboxMem[nsKey]) {
        for (const [id, op] of _outboxMem[nsKey].entries()) {
          if (!isOpAcked(nsKey, id)) merged.set(id, op);
        }
      }
      return Array.from(merged.values()).sort((a, b) => (a.order - b.order) || (a.opId < b.opId ? -1 : a.opId > b.opId ? 1 : 0));
    },
    enqueue: async (nsKey, kind, payload) => {
      if (!isAuthNamespace(nsKey)) return null;
      const op = makeSyncOp(nsKey, kind, payload);
      // Bootstrap can be rebuilt until setCursor. Do not expose a volatile
      // operation as a durable seed, even to a concurrent list() call.
      const commit = _idbQueue.then(async () => {
        const db = await ensureActiveIdb();
        if (!db || _idbUnavailable) return legacySaveOutboxToLs(nsKey, op);
        const tx = db.transaction(['kv'], 'readwrite');
        tx.objectStore('kv').put({ k: ['sync_op', nsKey, op.order, op.opId], op });
        await idbTxDone(tx);
      });
      _idbQueue = commit.catch(() => {});
      await commit;
      return op;
    },
    ack: async (nsKey, opIds) => {
      if (!Array.isArray(opIds) || !opIds.length) return;
      const ackSet = new Set(opIds);
      const commit = _idbQueue.then(async () => {
        const db = await ensureActiveIdb();
        if (!db || _idbUnavailable) return legacySaveOutboxToLs(nsKey, null, ackSet);
        const tx = db.transaction(['kv'], 'readwrite');
        const store = tx.objectStore('kv');
        const keys = await idbReq(store.getAllKeys(syncOpRange(nsKey)));
        for (const key of keys) if (ackSet.has(key[3])) store.delete(key);
        await idbTxDone(tx);
        if (localStorage.getItem(legacyOutboxKey(nsKey))) legacySaveOutboxToLs(nsKey, null, ackSet, null);
      });
      _idbQueue = commit.catch(() => {});
      await commit;
      for (const id of ackSet) {
        markOpAckedInMem(nsKey, id);
        if (_outboxMem[nsKey]) _outboxMem[nsKey].delete(id);
      }
      removeOpWalIds(nsKey, ackSet);
      if (_bc) {
        try { _bc.postMessage({ originTab: PROGRESS_WRITER, kind: 'outbox_ack', dbKey: nsKey, opIds: Array.from(ackSet) }); } catch (e) {}
      }
    },
    getCursor: async (nsKey) => {
      const visible = cursor => ({
        seq: Math.min(cursor.seq || 0, appliedSeq[nsKey] || 0),
        bootstrapped: !!cursor.bootstrapped
      });
      await _idbQueue.catch(() => {});
      const db = await ensureActiveIdb();
      if (db && !_idbUnavailable) {
        try {
          const rtx = db.transaction(['kv'], 'readonly');
          const rec = await idbReq(rtx.objectStore('kv').get(['cloud_cursor', nsKey]));
          await idbTxDone(rtx);
          if (rec && Number.isSafeInteger(rec.seq)) {
            const memSeq = _cursorMem[nsKey] ? (_cursorMem[nsKey].seq || 0) : 0;
            const memBoot = !!(_cursorMem[nsKey] && _cursorMem[nsKey].bootstrapped);
            _cursorMem[nsKey] = { seq: Math.max(memSeq, rec.seq), bootstrapped: memBoot || !!rec.bootstrapped };
            return visible(_cursorMem[nsKey]);
          }
        } catch (e) { throw new Error('cursor_read_failed', {cause:e}); }
      }
      if (_cursorMem[nsKey]) return visible(_cursorMem[nsKey]);
      try {
        const raw = localStorage.getItem(legacyCursorKey(nsKey));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Number.isSafeInteger(parsed.seq)) {
            _cursorMem[nsKey] = { seq: parsed.seq, bootstrapped: !!parsed.bootstrapped };
            return visible(parsed);
          }
        }
      } catch (e) {}
      return { seq: 0, bootstrapped: false };
    },
    setCursor: async (nsKey, seq, bootstrapped) => {
      const prevSeq = _cursorMem[nsKey] ? (_cursorMem[nsKey].seq || 0) : 0;
      const prevBoot = !!(_cursorMem[nsKey] && _cursorMem[nsKey].bootstrapped);
      const next = {
        seq: Number.isSafeInteger(seq) && seq >= 0 ? Math.max(prevSeq, seq) : prevSeq,
        bootstrapped: !!bootstrapped || prevBoot
      };
      // A failed transaction must never be visible to this tab or its peers.
      const commit = _idbQueue.then(async () => {
        requireCommitted(nsKey);
        if (_cursorMem[nsKey]) {
          next.seq = Math.max(next.seq, _cursorMem[nsKey].seq);
          next.bootstrapped = next.bootstrapped || _cursorMem[nsKey].bootstrapped;
        }
        const db = await ensureActiveIdb();
        if (!db || _idbUnavailable) {
          localStorage.setItem(legacyCursorKey(nsKey), JSON.stringify(next));
        } else {
          const tx = db.transaction(['kv'], 'readwrite');
          const store = tx.objectStore('kv');
          const old = await idbReq(store.get(['cloud_cursor', nsKey]));
          if (old && Number.isSafeInteger(old.seq)) next.seq = Math.max(old.seq, next.seq);
          next.bootstrapped = next.bootstrapped || !!(old && old.bootstrapped);
          store.put({ k: ['cloud_cursor', nsKey], ...next });
          await idbTxDone(tx);
        }
        _cursorMem[nsKey] = next;
        if (Number.isSafeInteger(seq)) appliedSeq[nsKey] = Math.max(appliedSeq[nsKey] || 0, seq);
        if (_bc) {
          try { _bc.postMessage({ originTab: PROGRESS_WRITER, kind: 'cursor_set', dbKey: nsKey, ...next }); } catch (_) {}
        }
      });
      _idbQueue = commit.catch(() => {});
      await commit;
    }
  };
  if (typeof window !== 'undefined') window.__ieltsSyncOutbox = globalThis.__ieltsSyncOutbox;

  /* ---------------- Custom Books IDB Store Bridge ---------------- */
  globalThis.__ieltsCustomBooks = {
    load: function () {
      if (Array.isArray(_customBooksCache)) return _customBooksCache;
      for (const k of [CUSTOM_BOOKS_WAL_KEY, CUSTOM_BOOKS_LS_KEY]) {
        try {
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            _customBooksCache = arr.filter(b => b && typeof b.id === 'string' && b.id.startsWith('custom-') && Array.isArray(b.entries));
            return _customBooksCache;
          }
        } catch (e) {}
      }
      return [];
    },
    save: function (list) {
      clearWipeFlag();
      const clean = Array.isArray(list) ? progressClone(list) : [];
      if (_idbUnavailable) {
        try {
          localStorage.setItem(CUSTOM_BOOKS_LS_KEY, JSON.stringify(clean));
          _customBooksCache = clean;
          if (_bc) _bc.postMessage({ originTab: PROGRESS_WRITER, kind: 'custom_books', books: clean });
          return true;
        } catch (e) {
          toast('浏览器存储空间不足，自定义词书保存失败');
          return false;
        }
      }
      let hasWal = false;
      try {
        const serialized = JSON.stringify(clean);
        if (serialized.length <= WAL_INLINE_MAX_CHARS) {
          localStorage.setItem(CUSTOM_BOOKS_WAL_KEY, serialized);
          hasWal = true;
        } else {
          try { localStorage.removeItem(CUSTOM_BOOKS_WAL_KEY); } catch (e) {}
        }
      } catch (e) {
        toast('浏览器存储空间不足，自定义词书保存失败');
        return false;
      }
      const epoch = ++_customBooksEpoch;
      _customBooksCache = clean;
      if (!hasWal) _pendingCustomBooksIdb = true;
      if (_bc) _bc.postMessage({ originTab: PROGRESS_WRITER, kind: 'custom_books', books: clean });
      _pendingIdbSaves++;
      _idbQueue = _idbQueue.then(async () => {
        const db = await ensureActiveIdb();
        if (!db || _idbUnavailable || _customBooksEpoch !== epoch) return;
        const tx = db.transaction(['custom_books', 'kv'], 'readwrite');
        const cbStore = tx.objectStore('custom_books');
        cbStore.clear();
        for (const b of clean) cbStore.put(b);
        tx.objectStore('kv').put({ k: ['custom_mig'], done: true, v: 1 });
        await idbTxDone(tx);
        if (_customBooksEpoch === epoch) {
          _pendingCustomBooksIdb = false;
          try { localStorage.removeItem(CUSTOM_BOOKS_WAL_KEY); } catch (e) {}
          try { localStorage.removeItem(CUSTOM_BOOKS_LS_KEY); } catch (e) {}
          try { localStorage.setItem(IDB_ACTIVE_KEY, '1'); } catch (e) {}
        }
      }).catch(err => {
        _pendingCustomBooksIdb = true;
        if (typeof console !== 'undefined' && console.warn) console.warn('[idb] custom_books save error:', err);
        toast('自定义词书写入本机数据库失败，请勿关闭页面');
      }).finally(() => {
        _pendingIdbSaves = Math.max(0, _pendingIdbSaves - 1);
      });
      return true;
    }
  };
}

window.addEventListener('beforeunload', function (event) {
  if (pendingDurability.size || progressDirtyPending || _pendingIdbSaves > 0 || _pendingCustomBooksIdb) {
    event.preventDefault();
    event.returnValue = '';
  }
});
