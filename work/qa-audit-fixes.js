'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const ProgressState = require('./progress-state.js');

async function main() {
  const {matchesBuild,emptyAnonymousRead}=require('./check-site');
  assert(!matchesBuild('build-a','build-b'));
  assert(emptyAnonymousRead({status:200,body:'[]'}));
  for(const body of ['null','{}','bad','[{}]']) assert(!emptyAnonymousRead({status:200,body}));
  assert(!emptyAnonymousRead({status:503,body:'[]'}));
/* 1. P0-2: Counter resurrection after reset merges additively across devices */
{
  const base = ProgressState.migrate({
    ...ProgressState.defaults(),
    stats: { thesis: { seen: 5, correct: 4, wrong: 1 } }
  });
  const resetEpoch = ProgressState.commit(base, ProgressState.defaults(), 'resetter', 1000);
  assert.equal(resetEpoch.stats.thesis, undefined, 'reset should clear thesis');

  // Pre-reset legacy state must still be wiped by reset epoch
  const legacy = ProgressState.migrate({
    ...ProgressState.defaults(),
    stats: { thesis: { seen: 5, correct: 4, wrong: 1 } }
  });
  assert.equal(ProgressState.merge(legacy, resetEpoch).stats.thesis, undefined, 'reset epoch must beat legacy');

  // Device A & Device B both receive resetEpoch and answer thesis independently
  const devAInput = JSON.parse(JSON.stringify(resetEpoch));
  devAInput.stats.thesis = { seen: 1, correct: 1, wrong: 0 };
  const devA = ProgressState.commit(resetEpoch, devAInput, 'devA', 2000);

  const devBInput = JSON.parse(JSON.stringify(resetEpoch));
  devBInput.stats.thesis = { seen: 1, correct: 0, wrong: 1 };
  const devB = ProgressState.commit(resetEpoch, devBInput, 'devB', 3000);

  const mergedAB = ProgressState.merge(devA, devB);
  assert.deepEqual(mergedAB.stats.thesis, { seen: 2, correct: 1, wrong: 1 }, 'multi-device answers after reset must add');

  // Resurrected counter must beat same-epoch untouched tombstone in either order
  assert.deepEqual(ProgressState.merge(devA, resetEpoch).stats.thesis, { seen: 1, correct: 1, wrong: 0 });
  assert.deepEqual(ProgressState.merge(resetEpoch, devA).stats.thesis, { seen: 1, correct: 1, wrong: 0 });
}

/* 2. P0-3: Partial _progress.counters groups must not crash materialize() */
{
  const partial = {
    stats: { thesis: { seen: 1, correct: 1, wrong: 0 } },
    daily: { date: '2026-10-25', count: 1 },
    wordbook: [],
    _progress: {
      version: 1,
      cells: {},
      counters: {
        '["stats","thesis","seen"]': { base: { value: 1, clock: [100, 0, 'w'] }, writers: {} },
        '["dayStats","2026-10-25","n"]': { base: { value: 1, clock: [100, 0, 'w'] }, writers: {} },
        '["notebook","thesis","count"]': { base: { value: 1, clock: [100, 0, 'w'] }, writers: {} },
        '["recite","books","default","rounds"]': { base: { value: 1, clock: [100, 0, 'w'] }, writers: {} }
      }
    }
  };
  const v = ProgressState.validate(partial);
  const m = ProgressState.migrate(v);
  assert.deepEqual(m.stats.thesis, { seen: 1, correct: 0, wrong: 0 });
  assert.deepEqual(m.dayStats['2026-10-25'], { n: 1, c: 0, w: 0 });
  assert.deepEqual(m.notebook.thesis, { count: 1, last: '' });
  assert.deepEqual(m.recite.books.default, { rounds: 1, correct: 0, wrong: 0, last: '' });
}

/* 3. P0-1: Journal compaction prevents unbounded localStorage bloat & heals quota overflow */
{
  const store = new Map();
  let simulateQuota = false;
  let quotaThrows = 0;
  const MAX_ENTRIES = 10;
  // Seed 10 stale dead journals from previous tabs (at quota ceiling!)
  for (let i = 0; i < 10; i++) {
    const s = ProgressState.migrate({
      ...ProgressState.defaults(),
      wordbook: ['stale-' + i]
    });
    store.set('ielts-syn-trainer-v1:journal:old-' + i, JSON.stringify(s));
  }
  const ls = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      if (simulateQuota && !store.has(k) && store.size >= MAX_ENTRIES) {
        quotaThrows++;
        throw new Error('QuotaExceededError');
      }
      store.set(k, String(v));
    },
    removeItem: k => store.delete(k),
    get length() { return store.size; },
    key: i => [...store.keys()][i]
  };
  const ctx = vm.createContext({
    ProgressState, Date, JSON, Math,
    crypto: { randomUUID: () => 'live-tab' },
    localStorage: ls,
    window: { addEventListener() {} },
    toast() {},
    console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'progress-runtime.js'), 'utf8'), ctx);
  simulateQuota = true;
  vm.runInContext("state.wordbook.push('fresh-word');", ctx);
  const ok = vm.runInContext('saveState()', ctx);
  assert.equal(ok, true, 'saveState must compact stale journals and recover from quota pressure');
  assert(quotaThrows >= 1, 'test must genuinely hit QuotaExceededError and recover');
  const remainingJournals = [...store.keys()].filter(k => k.includes(':journal:'));
  assert.deepEqual(remainingJournals, ['ielts-syn-trainer-v1:journal:tab-live-tab']);
  const readBack = JSON.parse(store.get('ielts-syn-trainer-v1'));
  assert.equal(readBack.wordbook.length, 11);
  assert(readBack.wordbook.includes('fresh-word'));
}

/* 4. P1: cloud.js probeCloud HTTP status + renderCloudCard listeners when cloudUp===false */
{
  const original = fs.readFileSync(path.join(__dirname, 'cloud.js'), 'utf8');
  const source = original.replace(
    '  init();\n})();',
    '  window.__cloudTest = { probeCloud, renderCloudCard, refreshProgressUI, getCloudUp: () => cloudUp };\n})();'
  );
  assert.notEqual(source, original);
  const fakeBtn = {
    listeners: {},
    addEventListener(ev, fn) { this.listeners[ev] = fn; },
    click() { if (this.listeners.click) this.listeners.click(); }
  };
  const card = {
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = v;
      // Re-parsing innerHTML resets buttons just like real DOM!
      fakeBtn.listeners = {};
    }
  };
  let nextResponse = { ok: false, status: 503 };
  let shelfRefreshed = false;
  let prefsCalled = false;
  const win = {
    __SUPA_CONFIG__: { url: 'https://synthetic.invalid', anon: 'anon' },
    supabase: { createClient: () => ({ auth: { getSession: () => Promise.resolve({ data: { session: null } }), onAuthStateChange() {} } }) },
    addEventListener() {}
  };
  const ctx = vm.createContext({
    window: win,
    document: {
      readyState: 'complete',
      hidden: false,
      querySelector: () => null,
      getElementById: id => (id === 'cloud-card' ? card : (id === 'cc-login' ? fakeBtn : null)),
      addEventListener() {}
    },
    localStorage: { getItem: () => null, setItem() {} },
    fetch: () => Promise.resolve(nextResponse),
    setTimeout, clearTimeout,
    toast() {},
    console,
    prac: { type: 'mcq' },
    applyPracticePrefs: () => { prefsCalled = true; },
    renderBooksShelf: () => { shelfRefreshed = true; },
    renderBooks: () => { throw new Error('must not call nonexistent renderBooks'); }
  });
  vm.runInContext(source, ctx);
  await (async () => {
    await new Promise(r => win.__cloudTest.probeCloud(r));
    assert.equal(win.__cloudTest.getCloudUp(), false, 'HTTP 503 must mark cloudUp=false');
    win.__cloudTest.renderCloudCard();
    assert(card.innerHTML.includes('云端当前不可达'));
    assert.equal(typeof fakeBtn.listeners.click, 'function', '#cc-login listener must survive cloudUp===false render');
    nextResponse = { ok: true, status: 200 };
    await new Promise(r => win.__cloudTest.probeCloud(r));
    assert.equal(win.__cloudTest.getCloudUp(), true, 'HTTP 200 must mark cloudUp=true');
    win.__cloudTest.refreshProgressUI();
    assert.equal(shelfRefreshed, true, 'refreshProgressUI must call renderBooksShelf');
    assert.equal(prefsCalled, false, 'refreshProgressUI must not clobber prefs while prac is active');
  })();
}

/* 5. Built HTML/CSS/Features static & functional assertions */
{
  const html = fs.readFileSync(path.join(ROOT, 'outputs', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'features.css'), 'utf8');
  const { reconstructWordsFromShards } = require('./qa-lexicon-loader.js');
  const words = 'const WORDS=' + JSON.stringify(reconstructWordsFromShards(ROOT).words) + ';';
  const features = fs.readFileSync(path.join(__dirname, 'features.js'), 'utf8');

  // @media (max-width:640px) must wrap mobile rules
  assert(/@media\s*\(max-width:640px\)\{\s*\.flash-card\{height:280px\}/.test(html), 'missing @media (max-width:640px){ wrapper');
  // #toast z-index must exceed .modal-mask (999)
  assert(/#toast\{[^}]*z-index:1100/.test(html), '#toast z-index must be 1100');
  // features.css typo fixed
  assert(!css.includes('.html[data-layout="mobile"]'), 'typo .html[data-layout="mobile"] remains');
  assert(css.includes('#book-search') && css.includes('#fb-contact'), 'missing #book-search / #fb-contact styles');
  // escapeHtml non-string safety
  const escCtx = vm.createContext({});
  const escLine = html.match(/function escapeHtml\(s\)\{[^\n]+\}/)[0];
  vm.runInContext(escLine, escCtx);
  assert.equal(escCtx.escapeHtml(null), '');
  assert.equal(escCtx.escapeHtml(123), '123');
  assert.equal(escCtx.escapeHtml('<a>'), '&lt;a&gt;');

  // makeSynQuestion reverse uses headword distractors ('words')
  const helpers = features.slice(features.indexOf('function practiceKey('), features.indexOf('function renderSyn('));
  const shuffleFn = html.slice(html.indexOf('function shuffle('), html.indexOf('function todayStr('));
  const synCtx = vm.createContext({});
  vm.runInContext(words + '\n' + shuffleFn + '\n' + helpers, synCtx, { timeout: 5000 });
  const revQ = vm.runInContext("makeSynQuestion(WORDS.find(w=>w.w==='thesis'), false, 'dissertation')", synCtx);
  const headSet = new Set(vm.runInContext('WORDS.map(w=>w.w)', synCtx));
  assert(revQ.opts.every(o => headSet.has(o)), 'reverse syn distractors must be headwords');
}

/* 6. Phase B: Fuzzy tier & chunked dueWords priority */
{
  const html = fs.readFileSync(path.join(ROOT, 'outputs', 'index.html'), 'utf8');
  const features = fs.readFileSync(path.join(__dirname, 'features.js'), 'utf8');
  const store = new Map();
  const FixedDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-12-05T12:00:00'])); }
    static now() { return new Date('2026-12-05T12:00:00').getTime(); }
  };
  const ctx = vm.createContext({
    ProgressState, Date: FixedDate, JSON, Math, Object, Array, Set,
    WORDS_BY_W: { thesis: { w: 'thesis' }, w1: { w: 'w1' }, w2: { w: 'w2' }, w3: { w: 'w3' } },
    crypto: { randomUUID: () => 'phase-b-test' },
    localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k), get length() { return store.size; }, key: i => [...store.keys()][i] },
    window: { addEventListener() {} },
    toast() {}, console,
    todayStr: () => '2026-12-05',
    ydayStr: () => '2026-12-04',
    renderHeaderStats() {}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'progress-runtime.js'), 'utf8'), ctx);
  const recBaseStart = html.indexOf('function recordAnswer(w, ok){');
  const recBaseEnd = html.indexOf('function renderHeaderStats(){', recBaseStart);
  vm.runInContext('function wordStat(w){return state.stats[w]||{seen:0,correct:0,wrong:0};}\n' + html.slice(recBaseStart, recBaseEnd), ctx);
  const srsStart = features.indexOf('function reviewStore(){');
  const srsEnd = features.indexOf('function wrongWords(){', srsStart);
  vm.runInContext(features.slice(srsStart, srsEnd), ctx);
  vm.runInContext("state.review.thesis = { int: 15, next: '2026-12-05', lapses: 0, last: '2026-11-20' };", ctx);
  vm.runInContext("recordAnswer('thesis', false, { fuzzy: true });", ctx);
  const st = JSON.parse(JSON.stringify(vm.runInContext('state', ctx)));
  assert.equal(st.review.thesis.int, 7, 'fuzzy should halve interval from 15 to 7');
  assert.equal(st.review.thesis.lapses, 0, 'fuzzy must not increment lapses');
  assert.equal(st.notebook.thesis, undefined, 'fuzzy must not pollute wrong notebook');
  assert.doesNotThrow(() => ProgressState.validate(st), 'fuzzy review state must pass ProgressState.validate');
  vm.runInContext("state.review.w1 = { int: 1, next: '2026-12-05', lapses: 1, last: '2026-12-04' }; state.review.w2 = { int: 1, next: '2026-12-05', lapses: 4, last: '2026-12-04' }; state.review.w3 = { int: 1, next: '2026-12-03', lapses: 0, last: '2026-12-02' };", ctx);
  const due = JSON.parse(JSON.stringify(vm.runInContext('dueWords()', ctx)));
  assert.deepEqual(due, ['w3', 'w2', 'w1'], 'dueWords must prioritize earliest overdue date then higher lapses');
  assert(html.includes('id="flash-fuzzy"') && features.includes('id="br-fuzzy"'), 'flashcard and recite must include fuzzy buttons');
}

/* 7. Phase C: Fast structural clone / sameVal + clean template.html & consolidated wrappers */
{
  const sample = ProgressState.migrate({
    ...ProgressState.defaults(),
    stats: { thesis: { seen: 3, correct: 2, wrong: 1 } },
    wordbook: ['thesis'],
    review: { thesis: { int: 3, next: '2026-12-08', lapses: 1, last: '2026-12-05' } }
  });
  const cloned = ProgressState.clone(sample);
  assert.deepEqual(cloned, sample);
  assert.equal(ProgressState.sameVal(cloned, sample), true);
  cloned.review.thesis.int = 7;
  assert.equal(sample.review.thesis.int, 3, 'ProgressState.clone must deep copy nested objects');
  assert.equal(ProgressState.sameVal(cloned, sample), false);

  const tpl = fs.readFileSync(path.join(ROOT, 'work', 'template.html'), 'utf8');
  assert(tpl.includes('const WORDS = [];'), 'work/template.html must contain clean base placeholder');
  assert(!tpl.includes('/*@CSS_START@*/'), 'work/template.html must not contain built features.css');

  const features = fs.readFileSync(path.join(__dirname, 'features.js'), 'utf8');
  for (const fn of ['renderLearn', 'learnPool', 'renderStats', 'renderSettings', 'switchView', 'startFlash', 'renderHome', 'practicePool', 'renderPracticeSetup', 'renderFlashSetup']) {
    const count = (features.match(new RegExp('\\b' + fn + '\\s*=\\s*function', 'g')) || []).length;
    assert.equal(count, 1, fn + ' should have exactly 1 override in features.js, got ' + count);
  }
}

console.log('PASS qa-audit-fixes');
}
main().catch(e => { console.error(e); process.exit(1); });
