'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateCanonicalLexicon } = require('./lexicon-schema.js');
const { buildLexiconPayloads } = require('./lexicon-build-core.js');

const WORK_DIR = __dirname;
const ROOT = path.resolve(WORK_DIR, '..');
const fromRoot = (...p) => path.join(ROOT, ...p);
const fromWork = (...p) => path.join(WORK_DIR, ...p);
const readText = (p) => fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

const LEX_DIR = fromWork('lexicon');
const WORDS_PATH = path.join(LEX_DIR, 'words.json');
const BOOKS_PATH = path.join(LEX_DIR, 'books.json');
const DICT_PATH = path.join(LEX_DIR, 'dict.json');
const META_PATH = path.join(LEX_DIR, 'meta.json');

const OUT = fromRoot('outputs', 'index.html');
const SRC = fromWork('template.html');
if (!fs.existsSync(SRC)) throw new Error('Missing required build template: ' + SRC);

function sortedSupaIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(n => /^supabase\.[a-f0-9]+\.js$/.test(n))
    .sort()
    .map(n => path.join(dir, n));
}

const SDK_SOURCE = [fromWork('supabase.js'), fromRoot('supabase.js')]
  .concat(sortedSupaIn(fromRoot('outputs', 'assets')), sortedSupaIn(fromRoot('assets')))
  .find(p => fs.existsSync(p));
if (!SDK_SOURCE) throw new Error('Missing local Supabase SDK in work/supabase.js or assets/supabase.*.js');

const CSS_MARK = '/* ===== v2: 单词详情弹窗 / 备份 ===== */';
const HTML_MARK = '<!-- ============ 单词详情弹窗 v2 ============ -->';
const JS_MARK = '/* ================= v2: 单词详情弹窗 ================= */';
const UTIL_ANCHOR = '/* ===UTIL=== */';

/* 保守压缩：去行首/行尾空白 + 折叠空行（不动 JS 注释/字符串/正则，避免误删字面量） */
function minify(src) {
  return src.split('\n').map(l => l.trim()).join('\n').replace(/\n{2,}/g, '\n');
}
function minifyCss(src) {
  src = src.replace(/\/\*[\s\S]*?\*\//g, '');
  return src.split('\n').map(l => l.trim()).join('\n').replace(/\n{2,}/g, '\n');
}

function safeInlineJson(value) {
  const json = JSON.stringify(value).replace(/</g, '\\u003c');
  if (/<\/script/i.test(json)) throw new Error('inline JSON contains unsafe script closing sequence');
  return json;
}

/* ---------- 1. 读取并校验全部输入（不破坏现有 outputs） ---------- */
const all = JSON.parse(readText(WORDS_PATH));
const BOOKS = JSON.parse(readText(BOOKS_PATH));
const DICT = JSON.parse(readText(DICT_PATH));
const META = JSON.parse(readText(META_PATH));
const reviewedPath = fromWork('new-oriental-reviewed.json');
const reviewedPairsCount = fs.existsSync(reviewedPath)
  ? JSON.parse(readText(reviewedPath)).pairs.length
  : undefined;

const { bookCounts: bc, zoneCount: zc } = validateCanonicalLexicon({
  words: all,
  books: BOOKS,
  dict: DICT,
  meta: META,
  reviewedPairsCount
});
console.log('canonical lexicon loaded | total:', all.length, '| books:', BOOKS.length, '| zones:', JSON.stringify(zc));
console.log('book counts:', JSON.stringify(bc));

const sdkBuf = fs.readFileSync(SDK_SOURCE);
const wordNetLicenseText = readText(fromWork('licenses', 'WordNet-3.0-LICENSE.txt'));
const progressJS = ['progress-state.js', 'progress-runtime.js', 'lexicon-runtime.js']
  .map(name => minify(readText(fromWork(name))))
  .join('\n');
if (/<\/script/i.test(progressJS)) throw new Error('progress helper contains script close tag');

const minifiedCss = minifyCss(readText(fromWork('features.css'))).trim();
const modalHtml = readText(fromWork('modal.html'));
const js = minify(readText(fromWork('features.js')));
if (/<\/script/i.test(js)) throw new Error('features.js contains script close tag!');
let jsAll = JS_MARK + '\n' + js;
const cloudPath = fromWork('cloud.js');
if (fs.existsSync(cloudPath)) {
  const cloud = minify(readText(cloudPath));
  if (/<\/script/i.test(cloud)) throw new Error('cloud.js contains script close tag!');
  jsAll += '\n' + cloud;
}
const swTplPath = fromWork('sw.js');
const swTpl = fs.existsSync(swTplPath) ? readText(swTplPath) : null;

let html = readText(SRC);

/* ---------- 2. 清理上一次注入（幂等） ---------- */
const cut = (from, to, keepTo) => {
  const i = html.indexOf(from);
  if (i < 0) return false;
  let s = i;
  while (s > 0 && ' \t\r\n'.includes(html[s - 1])) s--;
  const j = to === null ? html.length : html.indexOf(to, i + from.length);
  if (j < 0) throw new Error('anchor missing: ' + to);
  html = html.slice(0, s) + (keepTo ? html.slice(j) : html.slice(j + to.length));
  return true;
};
while (cut(JS_MARK, '</script>', true)) {}
while (cut(HTML_MARK, '</main>', true)) {}
while (cut('const BOOKS = ', UTIL_ANCHOR, true)) {}
while (cut('const DICT = {', UTIL_ANCHOR, true)) {}

const WORDS_START = '/*===WORDS_START===*/';
const WORDS_END = '/*===WORDS_END===*/';
let wordsIns = -1;
const oldMark = html.indexOf(WORDS_START);
if (oldMark >= 0) {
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

/* ---------- 3. 在临时目录构建分片，全部验证通过后再切换 outputs/assets ---------- */
const ASSETS_DIR = fromRoot('outputs', 'assets');
const STAGING_DIR = fromRoot('outputs', '.assets-staging-' + process.pid);
fs.rmSync(STAGING_DIR, { recursive: true, force: true });
fs.mkdirSync(STAGING_DIR, { recursive: true });

try {
  const { lexiconMeta, assets } = buildLexiconPayloads({
    words: all,
    books: BOOKS,
    dict: DICT,
    reviewedCount: META.reviewedSynonymsCount,
    wordNetLicenseText,
    sdkBuf,
    assetsDir: STAGING_DIR
  });

  const metaDecl = WORDS_START + '\nconst LEXICON_META = ' + safeInlineJson(lexiconMeta) +
    ';\nif (typeof window !== \'undefined\') window.LEXICON_META = LEXICON_META;\nconst WORDS = [];\n' + WORDS_END;
  html = html.slice(0, wordsIns) + metaDecl + html.slice(wordsIns);
  console.log('shards built:', Object.keys(assets.bookShardMeta).length, '| total words:', all.length, '| lex-index gzKB:', lexiconMeta.assets.indexGzKB);

  if (!html.includes(UTIL_ANCHOR)) throw new Error('UTIL anchor not found');
  const lightBooks = BOOKS.map(b => {
    const copy = Object.assign({}, b);
    if (copy.units) {
      copy.unitCount = copy.units.length;
      delete copy.units;
    }
    return copy;
  });
  const booksConst = '\n\nconst BOOKS = ' + safeInlineJson(lightBooks) + ';\n\n' + UTIL_ANCHOR;
  html = html.replace(UTIL_ANCHOR, () => booksConst);
  const dictConst = '\n\nconst DICT = {};\n\n' + UTIL_ANCHOR;
  html = html.replace(UTIL_ANCHOR, () => dictConst);

  const persistenceStart = html.indexOf('/* ================= 数据持久化 ================= */');
  const persistenceEnd = html.indexOf('function wordStat(', persistenceStart);
  if (persistenceStart < 0 || persistenceEnd < 0) throw new Error('Persistence anchors missing');
  html = html.slice(0, persistenceStart) + '/* ================= 数据持久化 ================= */\n' + progressJS + '\n' + html.slice(persistenceEnd);

  const styleBlocks = [];
  {
    const re = /<style[^>]*>([\s\S]*?)<\/style>/g;
    let mm;
    while ((mm = re.exec(html))) styleBlocks.push(mm[1]);
    html = html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  }
  let baseCss = styleBlocks.filter(s => !s.includes('/*===BOOT===*/')).join('\n').replace(/\/\*===FULL===\*\//g, '');
  const cssStart = baseCss.indexOf('/*@CSS_START@*/');
  if (cssStart >= 0) {
    const cssEnd = baseCss.indexOf('/*@CSS_END@*/', cssStart);
    baseCss = baseCss.slice(0, cssStart) + (cssEnd >= 0 ? baseCss.slice(cssEnd + 13) : '');
  }
  const markAt = baseCss.indexOf(CSS_MARK);
  if (markAt >= 0) baseCss = baseCss.slice(0, markAt);
  const fullCss = baseCss.trim() + '\n/*@CSS_START@*/\n' + minifiedCss + '\n/*@CSS_END@*/';
  const bootStyle = '<style>/*===BOOT===*/html,body{margin:0}.view{display:none}.view.active{display:block}.modal-mask.hidden{display:none}</style>';
  const headEnd = html.indexOf('</head>');
  if (headEnd < 0) throw new Error('</head> not found');
  html = html.slice(0, headEnd) + bootStyle + html.slice(headEnd);
  const bodyEnd = html.lastIndexOf('</body>');
  if (bodyEnd < 0) throw new Error('</body> not found');
  html = html.slice(0, bodyEnd) + '<style>/*===FULL===*/' + fullCss + '</style>' + html.slice(bodyEnd);

  const mainEnd = html.lastIndexOf('</main>');
  if (mainEnd < 0) throw new Error('main end not found');
  html = html.slice(0, mainEnd) + modalHtml + html.slice(mainEnd);

  const scriptEnd = html.lastIndexOf('</script>');
  if (scriptEnd < 0) throw new Error('script end not found');
  html = html.slice(0, scriptEnd) + '\n' + jsAll + '\n' + html.slice(scriptEnd);

  const staticFiles = [
    ['manifest.webmanifest', false],
    ['icon.svg', true],
    ['daily.json', true],
    ['_headers', true]
  ];
  const stagedCopies = [];
  for (const [name, textNorm] of staticFiles) {
    const srcFile = fromWork(name);
    const outFile = fromRoot('outputs', name);
    if (fs.existsSync(srcFile)) {
      stagedCopies.push({ outFile, buf: textNorm ? Buffer.from(readText(srcFile), 'utf8') : fs.readFileSync(srcFile) });
    } else if (fs.existsSync(outFile)) {
      stagedCopies.push({ outFile, buf: null });
    }
  }
  for (const name of ['robots.txt', 'sitemap.xml']) {
    const srcFile = fromRoot(name);
    const outFile = fromRoot('outputs', name);
    if (fs.existsSync(srcFile)) {
      stagedCopies.push({ outFile, buf: fs.readFileSync(srcFile) });
    }
  }

  let swSrc = null;
  if (swTpl !== null) {
    const coreAssets = ['./', './index.html', './manifest.webmanifest', './icon.svg'];
    const assetNames = fs.readdirSync(STAGING_DIR).sort();
    const assetUrls = assetNames.map(n => './assets/' + n);
    const hasher = crypto.createHash('sha256').update(html).update(swTpl);
    for (const name of ['manifest.webmanifest', 'icon.svg']) {
      const item = stagedCopies.find(c => c.outFile.endsWith(name) && c.buf);
      if (item) hasher.update(item.buf);
    }
    for (const name of assetNames) {
      hasher.update(name);
      hasher.update(fs.readFileSync(path.join(STAGING_DIR, name)));
    }
    const hash = hasher.digest('hex').slice(0, 12);
    swSrc = swTpl
      .replace('__CORE_ASSETS__', () => JSON.stringify(coreAssets))
      .replace('__ASSET_URLS__', () => JSON.stringify(assetUrls))
      .replace('__CACHE_HASH__', () => hash);
    new Function(swSrc);
  }

  // 验证所有渲染产物合法后再原子替换 outputs/assets 并落盘
  const BACKUP_DIR = fromRoot('outputs', '.assets-bak-' + process.pid);
  fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
  let movedOldAssets = false;
  try {
    if (fs.existsSync(ASSETS_DIR)) {
      fs.renameSync(ASSETS_DIR, BACKUP_DIR);
      movedOldAssets = true;
    }
    fs.renameSync(STAGING_DIR, ASSETS_DIR);
    if (movedOldAssets) fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
  } catch (swapErr) {
    if (movedOldAssets && !fs.existsSync(ASSETS_DIR) && fs.existsSync(BACKUP_DIR)) {
      try { fs.renameSync(BACKUP_DIR, ASSETS_DIR); } catch (restoreErr) {}
    }
    throw swapErr;
  }
  for (const stale of [fromRoot('outputs', 'words.js'), fromRoot('outputs', 'supabase.js')]) {
    if (fs.existsSync(stale)) fs.unlinkSync(stale);
  }
  for (const { outFile, buf } of stagedCopies) {
    if (buf === null) fs.unlinkSync(outFile);
    else fs.writeFileSync(outFile, buf);
  }
  fs.writeFileSync(OUT, html, 'utf8');
  if (swSrc !== null) fs.writeFileSync(fromRoot('outputs', 'sw.js'), swSrc, 'utf8');
  console.log('build OK, size:', Buffer.byteLength(html));
} catch (err) {
  fs.rmSync(STAGING_DIR, { recursive: true, force: true });
  throw err;
}
