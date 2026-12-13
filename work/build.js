'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { DICT, NEW } = require('./dict-data.js');
const { V4NEW } = require('./v4-words.js');
const { V5NEW } = require('./v5-words.js');
const { V6NEW } = require('./v6-words.js');
const { V7NEW } = require('./v7-words.js');
const { V8NEW } = require('./v8-words.js');
const { BOOKS } = require('./books.js');
const { assignLv } = require('./lv-assign.js');
const { ROOTDATA } = require('./rootdata.js');
const { V10CHART_ADD } = require('./v10-chart-add.js');
const { CHART_WORDS } = require('./v10-chart-words.js');
const { V10PART2_ADD } = require('./v10-part2-add.js');
const { PART2_WORDS } = require('./v10-part2-words.js');
const { V10PHRASAL } = require('./v10-phrasal-words.js');
const { V12_TASK2_ADD, TASK2_TAG_WORDS } = require('./v12-task2-add.js');
const { V12_BAND9_ADD } = require('./v12-band9-add.js');
const { V12_PHRASAL_ADD } = require('./v12-phrasal-add.js');
const { V12_READING_ADD, READING_TAG_WORDS } = require('./v12-reading-add.js');
const { V12_LISTEN_OX_ADD } = require('./v12-listening-oxford-add.js');
const { SYNNOTE } = require('./synnote.js');
const NEW_ORIENTAL = require('./new-oriental-ielts.json');
const V10LISTEN = [].concat(
  require('./v10-listening-a1.js').V10LIST_A1,
  require('./v10-listening-a2.js').V10LIST_A2,
  require('./v10-listening-a3.js').V10LIST_A3,
  require('./v10-listening-a4.js').V10LIST_A4,
  require('./v10-listening-a5.js').V10LIST_A5,
  require('./v10-listening-a6.js').V10LIST_A6,
  require('./v10-listening-b1.js').V10LIST_B1,
  require('./v10-listening-b2.js').V10LIST_B2,
  require('./v10-listening-b3.js').V10LIST_B3,
  require('./v10-listening-b4.js').V10LIST_B4,
  require('./v10-listening-b5.js').V10LIST_B5
);
const V10JQ = [].concat(
  require('./v10-jianqiao-c1.js').V10JQ_C1,
  require('./v10-jianqiao-c2.js').V10JQ_C2,
  require('./v10-jianqiao-c3.js').V10JQ_C3,
  require('./v10-jianqiao-c4.js').V10JQ_C4,
  require('./v10-jianqiao-c5.js').V10JQ_C5,
  require('./v10-jianqiao-c6.js').V10JQ_C6
);
const V10ZJ = [].concat(
  require('./v10-zhenjing-d1.js').V10ZJ_D1,
  require('./v10-zhenjing-d2.js').V10ZJ_D2,
  require('./v10-zhenjing-d3.js').V10ZJ_D3,
  require('./v10-zhenjing-d4.js').V10ZJ_D4,
  require('./v10-zhenjing-d5.js').V10ZJ_D5,
  require('./v10-zhenjing-d6.js').V10ZJ_D6,
  require('./v10-zhenjing-e1.js').V10ZJ_E1,
  require('./v10-zhenjing-e2.js').V10ZJ_E2,
  require('./v10-zhenjing-e3.js').V10ZJ_E3,
  require('./v10-zhenjing-e4.js').V10ZJ_E4,
  require('./v10-zhenjing-e5.js').V10ZJ_E5,
  require('./v10-zhenjing-e6.js').V10ZJ_E6,
  require('./v10-zhenjing-e7.js').V10ZJ_E7
);
const { V10AWL } = require('./v10-awl-f1.js');
const { AWL_WORDS } = require('./v10-awl-words.js');
const { V10B9 } = require('./v10-band9-h1.js');
const { BAND9_WORDS } = require('./v10-band9-words.js');
const V10NAWL = [].concat(
  require('./v10-nawl-a1.js').V10NAWL_A1,
  require('./v10-nawl-a2.js').V10NAWL_A2,
  require('./v10-nawl-a3.js').V10NAWL_A3,
  require('./v10-nawl-a4.js').V10NAWL_A4
);
const { NAWL_WORDS } = require('./v10-nawl-words.js');
const { V10SPOKEN_ADD } = require('./v10-spoken-add.js');
const { SPOKEN_WORDS } = require('./v10-spoken-words.js');
const { V10CAMB_ADD } = require('./v10-camb-add.js');
const { CAMB_WORDS } = require('./v10-camb-words.js');
const V10OX = [].concat(
  require('./v10-oxford-j1.js').V10OX_J1,
  require('./v10-oxford-j2.js').V10OX_J2,
  require('./v10-oxford-j3.js').V10OX_J3,
  require('./v10-oxford-j4.js').V10OX_J4,
  require('./v10-oxford-j5.js').V10OX_J5,
  require('./v10-oxford-j6.js').V10OX_J6,
  require('./v10-oxford-j7.js').V10OX_J7,
  require('./v10-oxford-k1.js').V10OX_K1,
  require('./v10-oxford-k2.js').V10OX_K2,
  require('./v10-oxford-k3.js').V10OX_K3,
  require('./v10-oxford-k4.js').V10OX_K4,
  require('./v10-oxford-k5.js').V10OX_K5,
  require('./v10-oxford-k6.js').V10OX_K6,
  require('./v10-oxford-k7.js').V10OX_K7
);
const BOOK_IDS = new Set(BOOKS.map(b => b.id));
const OUT = 'outputs/index.html';
const SRC = 'work/template.html';
if (!fs.existsSync(SRC)) throw new Error('Missing required build template: ' + SRC);
// 公开仓库已包含固定的 SDK 副本；优先使用开发副本，否则复用已提交的源码/资源副本。
const SDK_SOURCE = ['work/supabase.js', 'supabase.js'].find(p => fs.existsSync(p))
  || (fs.existsSync('outputs/assets') && fs.readdirSync('outputs/assets').filter(n => /^supabase\.[a-f0-9]+\.js$/.test(n)).map(n => path.join('outputs/assets', n))[0])
  || (fs.existsSync('assets') && fs.readdirSync('assets').filter(n => /^supabase\.[a-f0-9]+\.js$/.test(n)).map(n => path.join('assets', n))[0]);
if (!SDK_SOURCE) throw new Error('Missing local Supabase SDK; restore work/supabase.js before building');
const CSS_MARK = '/* ===== v2: 单词详情弹窗 / 备份 ===== */';
const HTML_MARK = '<!-- ============ 单词详情弹窗 v2 ============ -->';
const JS_MARK = '/* ================= v2: 单词详情弹窗 ================= */';
const UTIL_ANCHOR = '/* ===UTIL=== */';
/* 保守压缩：去块注释 + 去行首/行尾空白 + 折叠空行（不动变量名、不动 // 注释、不合并行） */
function minify(src){
  src = src.replace(/\/\*[\s\S]*?\*\//g, '');
  src = src.split('\n').map(l => l.trim()).join('\n').replace(/\n{2,}/g, '\n');
  return src;
}
let html = fs.readFileSync(SRC, 'utf8');

/* ---------- 0. 清理上一次注入（幂等） ---------- */
const cut = (from, to, keepTo) => {
  const i = html.indexOf(from);
  if (i < 0) return false;
  /* 向前跳过标记前的空白/换行，避免重复 build 时空白累积 */
  let s = i;
  while (s > 0 && ' \t\r\n'.includes(html[s-1])) s--;
  const j = to === null ? html.length : html.indexOf(to, i + from.length);
  if (j < 0) throw new Error('anchor missing: ' + to);
  html = html.slice(0, s) + (keepTo ? html.slice(j) : html.slice(j + to.length));
  return true;
};
while (cut(JS_MARK, '</script>', true)) {}
while (cut(HTML_MARK, '</main>', true)) {}
while (cut('const BOOKS = ', UTIL_ANCHOR, true)) {}
while (cut('const DICT = {', UTIL_ANCHOR, true)) {}

/* ---------- 1. 提取并合并词库 ---------- */
/* 词库块用标记包裹，保证幂等重建（元组序列化后不再依赖 'const WORDS = ['） */
const WORDS_START = '/*===WORDS_START===*/';
const WORDS_END = '/*===WORDS_END===*/';
let wordsIns = -1;
const oldMark = html.indexOf(WORDS_START);
if (oldMark >= 0){
  const oldEnd = html.indexOf(WORDS_END, oldMark);
  if (oldEnd < 0) throw new Error('WORDS_END anchor missing');
  wordsIns = oldMark;
  html = html.slice(0, oldMark) + html.slice(oldEnd + WORDS_END.length);
} else {
  const arrStart = html.indexOf('const WORDS = [');
  if (arrStart < 0) throw new Error('WORDS block not found');
  const arrEnd = html.indexOf('];', arrStart);
  if (arrEnd < 0) throw new Error('WORDS array end not found');
  wordsIns = arrStart;
  html = html.slice(0, arrStart) + html.slice(arrEnd + 2);
}
function extractEntries(src){
  const out = []; let cur = '', depth = 0, inStr = false, esc = false;
  for (const ch of src){
    if (inStr){
      cur += ch;
      if (esc){ esc = false; continue; }
      if (ch === '\\'){ esc = true; continue; }
      if (ch === "'"){ inStr = false; }
      continue;
    }
    if (ch === "'"){ inStr = true; cur += ch; continue; }
    if (ch === '{'){ if (depth === 0) cur = ''; depth++; cur += ch; continue; }
    if (ch === '}'){ depth--; cur += ch; if (depth === 0){ out.push(cur); cur = ''; } continue; }
    if (depth === 0) continue;
    cur += ch;
  }
  return out;
}
// 原始词库从 app.js（旧版页面 JS 快照）提取，保证例句/关键词完整
const appSrc = fs.readFileSync('work/app.js', 'utf8');
const appStart = appSrc.indexOf('const WORDS = [');
const appEnd = appSrc.indexOf('];', appStart);
const entries = extractEntries(appSrc.slice(appSrc.indexOf('[', appStart) + 1, appEnd));
console.log('existing entries extracted from app.js:', entries.length);
if (entries.length !== 173) throw new Error('expected 173 original entries, got ' + entries.length);
const K_FIX = { suggest: 'points to', agree: 'in favour of' };
const existing = entries.map(l => {
  const obj = eval('(' + l.trim().replace(/,\s*$/, '') + ')');
  if (!DICT[obj.w]) throw new Error('missing DICT for existing word: ' + obj.w);
  obj.p = DICT[obj.w][0]; obj.pos = DICT[obj.w][1]; obj.d = DICT[obj.w][2];
  obj.z = 'l';
  if (K_FIX[obj.w]) obj.k = K_FIX[obj.w];
  return obj;
});
const all = existing.concat(NEW.map(w => Object.assign({}, w, { z: w.z || 'l' }))).concat(V4NEW).concat(V5NEW).concat(V6NEW).concat(V7NEW).concat(V8NEW).concat(V10LISTEN).concat(V10JQ).concat(V10ZJ).concat(V10AWL).concat(V10B9).concat(V10OX).concat(V10NAWL).concat(V10SPOKEN_ADD).concat(V10CAMB_ADD).concat(V10CHART_ADD).concat(V10PART2_ADD).concat(V10PHRASAL);
// 新词只追加；已有词只增加词书归属，保持原词条标识和内容。
const orientalHeads = new Set(NEW_ORIENTAL.units.flatMap(u=>u.words));
all.forEach(w=>{ if(orientalHeads.has(w.w)){ if(!Array.isArray(w.b))w.b=['default']; w.b=[...w.b,'new-oriental-ielts']; } });
all.push(...NEW_ORIENTAL.entries.map(w=>({...w,b:w.b.slice()})));
all.push(...V12_TASK2_ADD, ...V12_BAND9_ADD, ...V12_PHRASAL_ADD, ...V12_READING_ADD, ...V12_LISTEN_OX_ADD);
const seen = new Set();
all.forEach(w => {
  if (seen.has(w.w)) throw new Error('duplicate word: ' + w.w);
  seen.add(w.w);
  if (!Array.isArray(w.b) || !w.b.length) w.b = ['default']; // 老词默认归入「内置词库」
  w.b.forEach(id => { if (!BOOK_IDS.has(id)) throw new Error('bad book id ' + id + ' for ' + w.w); });
  ['t','w','c','p','pos','z'].forEach(f => { if (w[f] === undefined || w[f] === '') throw new Error('missing field ' + f + ' for ' + w.w); });
  ['e','k','d'].forEach(f=>{ if(typeof w[f]!=='string')throw new Error('bad optional field '+f+' for '+w.w); });
  if (w.z !== 'l' && w.z !== 'w') throw new Error('bad zone for ' + w.w);
  if (!Array.isArray(w.s) || (!w.s.length && !w.b.includes('new-oriental-ielts'))) throw new Error('bad synonyms for ' + w.w);
});
const zc = all.reduce((a,w)=>{ a[w.z]=(a[w.z]||0)+1; return a; }, {});
console.log('existing:', existing.length, '| new:', NEW.length, '| v4new:', V4NEW.length, '| total:', all.length, '| zones:', JSON.stringify(zc));

/* ---------- 1.4 AWL / band9 一词多书标记 ---------- */
/* AWL 570 词表中已在词库的词（老词/其他批次）补 b:['awl']，使 awl 词书 = 完整 570 词 */
const awlSet = new Set(AWL_WORDS);
let awlTagged = 0;
all.forEach(w => { if (awlSet.has(w.w) && !w.b.includes('awl')){ w.b.push('awl'); awlTagged++; } });
console.log('AWL tagged onto existing words:', awlTagged);
/* band9 高分表达词表中已在词库的词补 b:['band9'] */
const band9Set = new Set(BAND9_WORDS);
let band9Tagged = 0;
all.forEach(w => { if (band9Set.has(w.w) && !w.b.includes('band9')){ w.b.push('band9'); band9Tagged++; } });
console.log('band9 tagged onto existing words:', band9Tagged);
/* NAWL 963 词表中已在词库的词补 b:['nawl']，使 nawl 词书 = 完整 963 学术词 */
const nawlSet = new Set(NAWL_WORDS);
let nawlTagged = 0;
all.forEach(w => { if (nawlSet.has(w.w) && !w.b.includes('nawl')){ w.b.push('nawl'); nawlTagged++; } });
console.log('NAWL tagged onto existing words:', nawlTagged);
/* 口语话题词表中已在词库的词补 b:['spoken'] */
const spokenSet = new Set(SPOKEN_WORDS);
let spokenTagged = 0;
all.forEach(w => { if (spokenSet.has(w.w) && !w.b.includes('spoken')){ w.b.push('spoken'); spokenTagged++; } });
console.log('SPOKEN tagged onto existing words:', spokenTagged);
/* 剑桥 18-20 话题词表中已在词库的词补 b:['camb'] */
const cambSet = new Set(CAMB_WORDS);
let cambTagged = 0;
all.forEach(w => { if (cambSet.has(w.w) && !w.b.includes('camb')){ w.b.push('camb'); cambTagged++; } });
console.log('CAMB tagged onto existing words:', cambTagged);
/* chart 图表词表中已在词库的词补 b:['chart'] */
const chartSet = new Set(CHART_WORDS);
let chartTagged = 0;
all.forEach(w => { if (chartSet.has(w.w) && !w.b.includes('chart')){ w.b.push('chart'); chartTagged++; } });
console.log('CHART tagged onto existing words:', chartTagged);
/* part2 口语专题词表中已在词库的词补 b:['part2'] */
const part2Set = new Set(PART2_WORDS);
let part2Tagged = 0;
all.forEach(w => { if (part2Set.has(w.w) && !w.b.includes('part2')){ w.b.push('part2'); part2Tagged++; } });
console.log('PART2 tagged onto existing words:', part2Tagged);
const task2Set = new Set(TASK2_TAG_WORDS);
let task2Tagged = 0;
all.forEach(w => { if (task2Set.has(w.w) && !w.b.includes('task2')){ w.b.push('task2'); task2Tagged++; } });
console.log('TASK2 tagged onto existing words:', task2Tagged);
const readingSet = new Set(READING_TAG_WORDS);
let readingTagged = 0;
all.forEach(w => { if (readingSet.has(w.w) && !w.b.includes('reading')){ w.b.push('reading'); readingTagged++; } });
console.log('READING tagged onto existing words:', readingTagged);
/* 牛津基础核心词扩充：仅对 6533..7869 新东方 lv=1/2 核心词追加 oxford 标签，不触动 0..6533 基线哈希 */
let oxTagged = 0;
for (let i = 6533; i < Math.min(7869, all.length); i++) {
  const w = all[i];
  if ((String(w.lv) === '1' || String(w.lv) === '2') && !w.b.includes('oxford')) {
    w.b.push('oxford'); oxTagged++;
  }
}
console.log('OXFORD tagged onto lv1/2 core words:', oxTagged);

/* ---------- 1.45 难度自动分级（lv：1基础 2进阶 3高级） ---------- */
/* 在词书 tagging 之后跑，使 awl/band9 锚点生效；不修改词源文件 */
assignLv(all);

/* ---------- 1.46 词根词缀（P3）：查表注入 rt/af/mn，缺省空串（可选字段） ---------- */
all.forEach(w => {
  const d = ROOTDATA[w.w];
  w.rt = d ? d.rt : '';
  w.af = d ? d.af : '';
  w.mn = d ? d.mn : '';
});
/* ---------- 1.47 近义词辨析 note（P4）：查表注入，缺省空串（可选字段） ---------- */
all.forEach(w => { w.note = SYNNOTE[w.w] ? SYNNOTE[w.w].note : (w.note||''); });

/* ---------- 1.5 词书校验 ---------- */
const bc = {};
all.forEach(w => { w.b.forEach(id => { bc[id] = (bc[id]||0)+1; }); });
if ((bc['default']||0) < 2274) throw new Error('default book must cover 2274 words, got ' + (bc['default']||0));
BOOKS.forEach(b => {
  const act = bc[b.id] || 0;
  if (act !== b.words) console.log('WARN book ' + b.id + ': declared ' + b.words + ' words, actual ' + act + '（一词多书/分批接入，仅提示）');
  if (Array.isArray(b.units)) {
    const uWords = new Set(b.units.flatMap(u => u.words));
    if (uWords.size !== act) throw new Error('book ' + b.id + ' units cover ' + uWords.size + ' words, expected ' + act);
  }
});
console.log('book counts:', JSON.stringify(bc));

/* ---------- 2. 构建内容哈希词库分片与按需资源 ---------- */
function jsStr(s){ return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '').replace(/\n/g, '\\n') + "'"; }
const WORDS_K = ['t','w','s','c','e','k','p','pos','d','z','lv','b','rt','af','mn','note'];
function toTuple(o){
  const fields = [o.t, o.w, o.s, o.c, o.e, o.k, o.p, o.pos, o.d, o.z, String(o.lv), o.b, (o.rt||''), (o.af||''), (o.mn||''), (o.note||'')];
  let last = fields.length - 1;
  while (last > 11 && fields[last] === '') last--;
  return fields.slice(0, last + 1);
}
const ASSETS_DIR = 'outputs/assets';
// Buffer the SDK BEFORE cleaning outputs/assets in case SDK_SOURCE pointed into outputs/assets on rebuild
const sdkBuf = fs.readFileSync(SDK_SOURCE);
fs.rmSync(ASSETS_DIR, { recursive: true, force: true });
fs.mkdirSync(ASSETS_DIR, { recursive: true });
for (const stale of ['outputs/words.js', 'outputs/supabase.js']) {
  if (fs.existsSync(stale)) fs.unlinkSync(stale);
}
function writeHashedAsset(prefix, ext, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
  const name = prefix + '.' + hash + ext;
  fs.writeFileSync(path.join(ASSETS_DIR, name), buf);
  const gzBytes = zlib.gzipSync(buf, { level: 9 }).length;
  return { name, url: './assets/' + name, hash, rawBytes: buf.length, gzBytes };
}

const reviewedCount = JSON.parse(fs.readFileSync('work/new-oriental-reviewed.json','utf8')).pairs.length;
const contentNotices = 'New Oriental book membership: WordCatcher v0.16.0 compiled catalog (2026-09-19 import); original source terms retained.\n' +
  'New word difficulty ranks derived from hermitdave/FrequencyWords content/2018/en/en_50k.txt; content CC-BY-SA-4.0: https://creativecommons.org/licenses/by-sa/4.0/ . Existing word levels retained.\n' +
  reviewedCount + ' new synonym relations checked against Princeton WordNet 3.0; authored examples and sense restrictions: work/new-oriental-reviewed.json .\n' +
  fs.readFileSync('work/licenses/WordNet-3.0-LICENSE.txt','utf8');
const noticeAsset = writeHashedAsset('notices', '.txt', contentNotices);
const supabaseAsset = writeHashedAsset('supabase', '.js', sdkBuf);
const dictAsset = writeHashedAsset('dict', '.json', JSON.stringify(DICT));

const TOPIC_IDS = ['core','edu','work','travel','health','env','living','academic','shopping','feelings'];
const topicIdxMap = Object.fromEntries(TOPIC_IDS.map((id, i) => [id, i]));
const bookIdxMap = Object.fromEntries(BOOKS.map((b, i) => [b.id, i]));
const lvCount = { '1': 0, '2': 0, '3': 0 };
const topicCount = {};
const rootMap = {};
let rootTotal = 0;
const lexRows = all.map(w => {
  const lvKey = String(w.lv);
  if (lvCount[lvKey] !== undefined) lvCount[lvKey]++;
  if (w.t) topicCount[w.t] = (topicCount[w.t] || 0) + 1;
  if (w.rt) { rootTotal++; rootMap[w.rt] = (rootMap[w.rt] || 0) + 1; }
  return [
    w.w,
    topicIdxMap[w.t] !== undefined ? topicIdxMap[w.t] : 0,
    w.z === 'l' ? 0 : 1,
    Number(w.lv) || 2,
    w.b.reduce((m, id) => m | (1 << bookIdxMap[id]), 0),
    w.rt || '',
    (w.s && w.s.length) ? 1 : 0
  ];
});
const topRoots = Object.entries(rootMap).sort((a, b) => b[1] - a[1]).slice(0, 20);
const lexIndexAsset = writeHashedAsset('lex-index', '.json', JSON.stringify({
  version: 1,
  topics: TOPIC_IDS,
  books: BOOKS.map(b => b.id),
  rows: lexRows
}));

const bookShardMeta = {};
BOOKS.forEach(b => {
  const entries = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].b.includes(b.id)) entries.push([i, toTuple(all[i])]);
  }
  const shardPayload = {
    id: b.id,
    units: b.units || null,
    entries
  };
  const asset = writeHashedAsset('book-' + b.id, '.json', JSON.stringify(shardPayload));
  bookShardMeta[b.id] = {
    url: asset.url,
    hash: asset.hash,
    words: entries.length,
    rawBytes: asset.rawBytes,
    gzKB: +(asset.gzBytes / 1024).toFixed(1)
  };
});

// Deterministic rotating daily pool of lv=3 words (~3.5KB gz) so Home renders without loading shards
const advWords = all.filter(w => String(w.lv) === '3');
const dailyStep = Math.max(1, Math.floor(advWords.length / 60));
const dailyPool = [];
for (let i = 0; i < advWords.length && dailyPool.length < 60; i += dailyStep) {
  const w = advWords[i];
  dailyPool.push({ w: w.w, s: (w.s || []).slice(0, 3), c: w.c, e: w.e, lv: w.lv });
}

const lexiconMeta = {
  version: 1,
  total: all.length,
  keys: WORDS_K,
  zoneCount: zc,
  lvCount,
  topicCount,
  rootTotal,
  rootChips: topRoots,
  bookCounts: bc,
  dailyPool,
  noticesUrl: noticeAsset.url,
  assets: {
    indexUrl: lexIndexAsset.url,
    indexGzKB: +(lexIndexAsset.gzBytes / 1024).toFixed(1),
    dictUrl: dictAsset.url,
    supabaseUrl: supabaseAsset.url,
    books: bookShardMeta
  }
};
const metaDecl = WORDS_START + '\nconst LEXICON_META = ' + JSON.stringify(lexiconMeta) + ';\nif (typeof window !== \'undefined\') window.LEXICON_META = LEXICON_META;\nconst WORDS = [];\n' + WORDS_END;
html = html.slice(0, wordsIns) + metaDecl + html.slice(wordsIns);
console.log('shards built:', Object.keys(bookShardMeta).length, '| total words:', all.length, '| lex-index gzKB:', lexiconMeta.assets.indexGzKB);

/* ---------- 3. 注入轻量 BOOKS 目录 + 空 DICT 占位 ---------- */
if (!html.includes(UTIL_ANCHOR)) throw new Error('UTIL anchor not found');
const lightBooks = BOOKS.map(b => {
  const copy = Object.assign({}, b);
  if (copy.units) {
    copy.unitCount = copy.units.length;
    delete copy.units;
  }
  return copy;
});
const booksConst = '\n\nconst BOOKS = ' + JSON.stringify(lightBooks) + ';\n\n' + UTIL_ANCHOR;
html = html.replace(UTIL_ANCHOR, booksConst);
const dictConst = '\n\nconst DICT = {};\n\n' + UTIL_ANCHOR;
html = html.replace(UTIL_ANCHOR, dictConst);

/* State helpers and lexicon loader must execute before the first loadState/renderHome. */
const persistenceStart = html.indexOf('/* ================= 数据持久化 ================= */');
const persistenceEnd = html.indexOf('function wordStat(', persistenceStart);
if (persistenceStart < 0 || persistenceEnd < 0) throw new Error('Persistence anchors missing');
const progressJS = ['work/progress-state.js', 'work/progress-runtime.js', 'work/lexicon-runtime.js']
  .map(p => minify(fs.readFileSync(p, 'utf8')))
  .join('\n');
if (progressJS.includes('</script')) throw new Error('progress helper contains script close tag');
html = html.slice(0,persistenceStart) + '/* ================= 数据持久化 ================= */\n' + progressJS + '\n' + html.slice(persistenceEnd);

/* ---------- 4. 注入 CSS（SEO：<style> 整体移到 body 末尾，head 只留 ~1KB 引导样式） ---------- */
const styleBlocks = [];
{
  const re = /<style[^>]*>([\s\S]*?)<\/style>/g;
  let mm;
  while ((mm = re.exec(html))) styleBlocks.push(mm[1]);
  html = html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
}
let baseCss = styleBlocks.filter(s => !s.includes('/*===BOOT===*/')).join('\n').replace(/\/\*===FULL===\*\//g, '');
/* 去掉上一次注入的 features.css（CSS_START .. CSS_END 标记之间），保证幂等 */
const cssStart = baseCss.indexOf('/*@CSS_START@*/');
if (cssStart >= 0){
  const cssEnd = baseCss.indexOf('/*@CSS_END@*/', cssStart);
  baseCss = baseCss.slice(0, cssStart) + (cssEnd >= 0 ? baseCss.slice(cssEnd + 13) : '');
}
/* 兼容旧格式：base 里若还残留 CSS_MARK 注释（旧 features.css 头部），只保留其前部分 */
const markAt = baseCss.indexOf(CSS_MARK);
if (markAt >= 0) baseCss = baseCss.slice(0, markAt);
const minifiedCss = minify(fs.readFileSync('work/features.css', 'utf8').replace(/^﻿/, '')).trim();
const fullCss = baseCss.trim() + '\n/*@CSS_START@*/\n' + minifiedCss + '\n/*@CSS_END@*/';
const bootStyle = '<style>/*===BOOT===*/html,body{margin:0}.view{display:none}.view.active{display:block}.modal-mask.hidden{display:none}</style>';
const headEnd = html.indexOf('</head>');
if (headEnd < 0) throw new Error('</head> not found');
html = html.slice(0, headEnd) + bootStyle + html.slice(headEnd);
const bodyEnd = html.lastIndexOf('</body>');
if (bodyEnd < 0) throw new Error('</body> not found');
html = html.slice(0, bodyEnd) + '<style>/*===FULL===*/' + fullCss + '</style>' + html.slice(bodyEnd);

/* ---------- 5. 注入弹窗 HTML ---------- */
const mainEnd = html.lastIndexOf('</main>');
if (mainEnd < 0) throw new Error('main end not found');
html = html.slice(0, mainEnd) + fs.readFileSync('work/modal.html', 'utf8') + html.slice(mainEnd);

/* ---------- 6. 注入 JS ---------- */
const scriptEnd = html.lastIndexOf('</script>');
if (scriptEnd < 0) throw new Error('script end not found');
const js = minify(fs.readFileSync('work/features.js', 'utf8'));
if (js.includes('</script')) throw new Error('features.js contains script close tag!');
/* 补回 JS_MARK 标记头：minify 会剥掉 features.js 首行注释，这里重新注入，保证下次构建能幂等裁剪 */
let jsAll = JS_MARK + '\n' + js;
if (fs.existsSync('work/cloud.js')){
  const cloud = minify(fs.readFileSync('work/cloud.js', 'utf8'));
  if (cloud.includes('</script')) throw new Error('cloud.js contains script close tag!');
  jsAll += '\n' + cloud;
}
html = html.slice(0, scriptEnd) + '\n' + jsAll + '\n' + html.slice(scriptEnd);

/* ---------- 7. 静态资源落盘 + 写回 ---------- */
if (fs.existsSync('work/manifest.webmanifest')) fs.copyFileSync('work/manifest.webmanifest', 'outputs/manifest.webmanifest');
if (fs.existsSync('work/icon.svg')) fs.copyFileSync('work/icon.svg', 'outputs/icon.svg');
if (fs.existsSync('work/daily.json')) fs.copyFileSync('work/daily.json', 'outputs/daily.json');
if (fs.existsSync('work/_headers')) fs.copyFileSync('work/_headers', 'outputs/_headers');
fs.writeFileSync(OUT, html, 'utf8');
if (fs.existsSync('work/sw.js')) {
  const swTpl = fs.readFileSync('work/sw.js', 'utf8');
  const coreAssets = ['./', './index.html', './manifest.webmanifest', './icon.svg'];
  const assetNames = fs.readdirSync(ASSETS_DIR).sort();
  const assetUrls = assetNames.map(n => './assets/' + n);
  const hasher = crypto.createHash('sha256').update(html).update(swTpl);
  for (const extra of ['outputs/manifest.webmanifest', 'outputs/icon.svg']) {
    if (fs.existsSync(extra)) hasher.update(fs.readFileSync(extra));
  }
  for (const name of assetNames) {
    hasher.update(name);
    hasher.update(fs.readFileSync(path.join(ASSETS_DIR, name)));
  }
  const hash = hasher.digest('hex').slice(0, 12);
  const swSrc = swTpl
    .replace('__CORE_ASSETS__', JSON.stringify(coreAssets))
    .replace('__ASSET_URLS__', JSON.stringify(assetUrls))
    .replace('__CACHE_HASH__', hash);
  fs.writeFileSync('outputs/sw.js', swSrc, 'utf8');
}
console.log('build OK, size:', Buffer.byteLength(html));
