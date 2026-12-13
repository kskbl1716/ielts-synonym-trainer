'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Compile the canonical lexicon (words, books, dict, reviewedCount) from the
 * historical per-batch JS/JSON scripts. Kept isolated for legacy export and
 * build parity verification.
 */
function compileLegacyLexicon(opts) {
  const quiet = Boolean(opts && opts.quiet);
  const log = quiet ? () => {} : (...a) => console.log(...a);
  const workDir = __dirname;

  const { DICT, NEW } = require('./dict-data.js');
  const { V4NEW } = require('./v4-words.js');
  const { V5NEW } = require('./v5-words.js');
  const { V6NEW } = require('./v6-words.js');
  const { V7NEW } = require('./v7-words.js');
  const { V8NEW } = require('./v8-words.js');
  const { assignLv } = require('./lv-assign.js');
  const { ROOTDATA } = require('./rootdata.js');
  const { V10CHART_ADD } = require('./v10-chart-add.js');
  const { CHART_WORDS } = require('./v10-chart-words.js');
  const { V10PART2_ADD } = require('./v10-part2-add.js');
  const { PART2_WORDS } = require('./v10-part2-words.js');
  const { V10PHRASAL } = require('./v10-phrasal-words.js');
  const { V12_TASK2_ADD, TASK2_TAG_WORDS, TASK2_UNITS } = require('./v12-task2-add.js');
  const { V12_BAND9_ADD } = require('./v12-band9-add.js');
  const { V12_PHRASAL_ADD } = require('./v12-phrasal-add.js');
  const { V12_READING_ADD, READING_TAG_WORDS, READING_UNITS } = require('./v12-reading-add.js');
  const { V12_LISTEN_OX_ADD } = require('./v12-listening-oxford-add.js');
  const { SYNNOTE } = require('./synnote.js');
  const NEW_ORIENTAL = require('./new-oriental-ielts.json');
  const reviewedCount = JSON.parse(fs.readFileSync(path.join(workDir, 'new-oriental-reviewed.json'), 'utf8')).pairs.length;

  const BOOKS = [
    {id:'default',   name:'内置词库',     desc:'网站原有全部词',         icon:'📖', zone:'both', source:'自有',                          license:'自有',           words:2274},
    {id:'jianqiao',  name:'真题高频',     desc:'剑桥 4-19 真题高频词',    icon:'📚', zone:'both', source:'chunsi-w/ielts-vocab-cloudflare', license:'MIT',            words:450},
    {id:'listening', name:'听力拼写',     desc:'听力填空高频答案与场景词', icon:'🎧', zone:'l',    source:'yuqingsong71/IELTS-listening-vocabulary + Section 1-4 场景扩充', license:'公开仓库（无 LICENSE）· 事实性词表 + 本站原创加工', words:876},
    {id:'zhenjing',  name:'雅思真经',     desc:'雅思真经核心词汇',        icon:'📗', zone:'both', source:'hefengxian/ielts-vocabulary',      license:'MIT',            words:938},
    {id:'awl',       name:'学术词汇 AWL', desc:'学术词汇表（Coxhead）',   icon:'🎓', zone:'both', source:'Coxhead，惠灵顿维多利亚大学',      license:'开放教育免费使用', words:570},
    {id:'band9',     name:'Band 9 高分表达', desc:'高分替换表达',         icon:'🏅', zone:'both', source:'learning-zone/ielts-materials',    license:'MIT',            words:154},
    {id:'oxford',    name:'牛津基础词',   desc:'牛津核心基础与实用词（含 1300+ 高频词）', icon:'🇬🇧', zone:'both', source:'OUP Oxford 3000 + 高频实用扩充', license:'需署名 + 非商用', words:1352},
    {id:'nawl',      name:'NAWL 学术新词', desc:'非 AWL 的高频学术词',        icon:'🔬', zone:'both', source:'NAWL（Browne, Culligan & Phillips, newgeneralservicelist.org）', license:'开放学术词表（需署名）', words:950},
    {id:'spoken',    name:'口语话题词',     desc:'雅思口语 Part1-3 话题词汇',  icon:'🗣️', zone:'l',    source:'本工具链按雅思口语高频话题汇编',   license:'自有',           words:227},
    {id:'camb',      name:'剑桥18-20话题词', desc:'剑桥 18-20 真题高频话题词',  icon:'📕', zone:'both', source:'本工具链按剑桥 18-20 高频话题汇编（非抓取原文）', license:'自有', words:200},
    {id:'chart',     name:'写作图表词',     desc:'雅思写作 Task1 图表描述语言', icon:'📈', zone:'w',    source:'本工具链按 Task1 图表语言汇编',     license:'自有',           words:302},
    {id:'task2',     name:'写作大作文 Task 2', desc:'Task 2 高分论证与话题表达（5 大单元）', icon:'✍️', zone:'w', source:'本工具链按 Task 2 议论文功能与话题汇编', license:'自有', words:208, units: TASK2_UNITS},
    {id:'reading',   name:'阅读高频主题与改写', desc:'生态/地质/生物/考古阅读词与同义改写（5 大单元）', icon:'🔎', zone:'both', source:'本工具链按雅思阅读高频学科与改写汇编', license:'自有', words:122, units: READING_UNITS},
    {id:'part2',     name:'口语 Part2 专题', desc:'人物/地点/物品/经历/事件/活动', icon:'🗂️', zone:'l',    source:'本工具链按口语 Part2 六大话题汇编', license:'自有',           words:344},
    {id:'phrasal',   name:'学术短语动词',   desc:'雅思高频学术短语动词',       icon:'🔗', zone:'both', source:'本工具链按学术短语动词汇编',       license:'自有',           words:208},
    {id:'new-oriental-ielts',name:'新东方雅思词汇（乱序版）',desc:'词根＋联想记忆法 · 原书 50 个 Word List',icon:'📘',zone:'both',source:'用户提供的原书目录 · WordCatcher v0.16.0 词表',license:'学习内容保留原来源条款',words:3540,units: NEW_ORIENTAL.units}
  ];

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

  function extractEntries(src) {
    const out = []; let cur = '', depth = 0, inStr = false, esc = false;
    for (const ch of src) {
      if (inStr) {
        cur += ch;
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === "'") inStr = false;
        continue;
      }
      if (ch === "'") { inStr = true; cur += ch; continue; }
      if (ch === '{') { if (depth === 0) cur = ''; depth++; cur += ch; continue; }
      if (ch === '}') { depth--; cur += ch; if (depth === 0) { out.push(cur); cur = ''; } continue; }
      if (depth === 0) continue;
      cur += ch;
    }
    return out;
  }

  const appSrc = fs.readFileSync(path.join(workDir, 'app.js'), 'utf8');
  const appStart = appSrc.indexOf('const WORDS = [');
  const appEnd = appSrc.indexOf('];', appStart);
  const entries = extractEntries(appSrc.slice(appSrc.indexOf('[', appStart) + 1, appEnd));
  if (entries.length !== 173) throw new Error('expected 173 original entries, got ' + entries.length);
  const K_FIX = Object.assign(Object.create(null), { suggest: 'points to', agree: 'in favour of' });
  const existing = entries.map(l => {
    const obj = eval('(' + l.trim().replace(/,\s*$/, '') + ')');
    if (!Object.hasOwn(DICT, obj.w)) throw new Error('missing DICT for existing word: ' + obj.w);
    obj.p = DICT[obj.w][0]; obj.pos = DICT[obj.w][1]; obj.d = DICT[obj.w][2];
    obj.z = 'l';
    if (Object.hasOwn(K_FIX, obj.w)) obj.k = K_FIX[obj.w];
    return obj;
  });

  const cloneEntry = (w) => ({
    ...w,
    s: Array.isArray(w.s) ? w.s.slice() : [],
    b: Array.isArray(w.b) ? w.b.slice() : undefined
  });

  const all = existing
    .concat(NEW.map(w => Object.assign(cloneEntry(w), { z: w.z || 'l' })))
    .concat(V4NEW.map(cloneEntry), V5NEW.map(cloneEntry), V6NEW.map(cloneEntry), V7NEW.map(cloneEntry), V8NEW.map(cloneEntry))
    .concat(V10LISTEN.map(cloneEntry), V10JQ.map(cloneEntry), V10ZJ.map(cloneEntry), V10AWL.map(cloneEntry), V10B9.map(cloneEntry), V10OX.map(cloneEntry), V10NAWL.map(cloneEntry))
    .concat(V10SPOKEN_ADD.map(cloneEntry), V10CAMB_ADD.map(cloneEntry), V10CHART_ADD.map(cloneEntry), V10PART2_ADD.map(cloneEntry), V10PHRASAL.map(cloneEntry));

  const orientalHeads = new Set(NEW_ORIENTAL.units.flatMap(u => u.words));
  all.forEach(w => {
    if (orientalHeads.has(w.w)) {
      if (!Array.isArray(w.b) || !w.b.length) w.b = ['default'];
      if (!w.b.includes('new-oriental-ielts')) w.b.push('new-oriental-ielts');
    }
  });
  all.push(...NEW_ORIENTAL.entries.map(w => ({ ...cloneEntry(w), b: w.b.slice() })));
  all.push(...[...V12_TASK2_ADD, ...V12_BAND9_ADD, ...V12_PHRASAL_ADD, ...V12_READING_ADD, ...V12_LISTEN_OX_ADD].map(cloneEntry));

  const BOOK_IDS = new Set(BOOKS.map(b => b.id));
  const seen = new Set();
  all.forEach(w => {
    if (seen.has(w.w)) throw new Error('duplicate word: ' + w.w);
    seen.add(w.w);
    if (!Array.isArray(w.b) || !w.b.length) w.b = ['default'];
    w.b.forEach(id => { if (!BOOK_IDS.has(id)) throw new Error('bad book id ' + id + ' for ' + w.w); });
  });

  const tagBook = (wordList, bookId, label) => {
    const set = new Set(wordList);
    let tagged = 0;
    all.forEach(w => { if (set.has(w.w) && !w.b.includes(bookId)) { w.b.push(bookId); tagged++; } });
    if (label) log(label + ' tagged onto existing words:', tagged);
    return tagged;
  };
  tagBook(AWL_WORDS, 'awl', 'AWL');
  tagBook(BAND9_WORDS, 'band9', 'band9');
  tagBook(NAWL_WORDS, 'nawl', 'NAWL');
  tagBook(SPOKEN_WORDS, 'spoken', 'SPOKEN');
  tagBook(CAMB_WORDS, 'camb', 'CAMB');
  tagBook(CHART_WORDS, 'chart', 'CHART');
  tagBook(PART2_WORDS, 'part2', 'PART2');
  tagBook(TASK2_TAG_WORDS, 'task2', 'TASK2');
  tagBook(READING_TAG_WORDS, 'reading', 'READING');

  let oxTagged = 0;
  for (let i = 6533; i < Math.min(7869, all.length); i++) {
    const w = all[i];
    if ((String(w.lv) === '1' || String(w.lv) === '2') && !w.b.includes('oxford')) {
      w.b.push('oxford'); oxTagged++;
    }
  }
  log('OXFORD tagged onto lv1/2 core words:', oxTagged);

  assignLv(all);

  const normalizedWords = all.map(w => {
    const d = Object.hasOwn(ROOTDATA, w.w) ? ROOTDATA[w.w] : null;
    const rt = d ? d.rt : '';
    const af = d ? d.af : '';
    const mn = d ? d.mn : '';
    const note = Object.hasOwn(SYNNOTE, w.w) ? SYNNOTE[w.w].note : (w.note || '');
    return {
      t: w.t,
      w: w.w,
      s: Array.isArray(w.s) ? w.s.slice() : [],
      c: w.c,
      e: w.e || '',
      k: w.k || '',
      p: w.p,
      pos: w.pos,
      d: w.d || '',
      z: w.z,
      lv: String(w.lv),
      b: w.b.slice(),
      rt: rt || '',
      af: af || '',
      mn: mn || '',
      note: note || ''
    };
  });

  return { words: normalizedWords, books: BOOKS, dict: DICT, reviewedCount };
}

module.exports = { compileLegacyLexicon };
