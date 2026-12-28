'use strict';
/* 一键 QA：语法校验 + 词数断言 + 构建幂等 + 根目录产物一致性 + e2e 核心回归
   用法：
     node work/qa-all.js               # 默认：若已启动 9223 调试浏览器则跑 e2e，否则提示并退出 1
     node work/qa-all.js --node-only   # 只跑无浏览器依赖的静态/构建/单测门禁（CI 用）
     node work/qa-all.js --auto-browser # 自动拉起独立无头 Chrome 跑 CDP E2E（若装有 playwright 则一并运行） */
const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RAW_ARGS = process.argv.slice(2);
const KNOWN_FLAGS = new Set(['--node-only', '--auto-browser']);
for (const a of RAW_ARGS) {
  if (!KNOWN_FLAGS.has(a)) {
    console.error('Unknown flag:', a, '(supported: --node-only, --auto-browser)');
    process.exit(2);
  }
}
const ARGS = new Set(RAW_ARGS);
const NODE_ONLY = ARGS.has('--node-only') || process.env.QA_NODE_ONLY === '1';
const AUTO_BROWSER = ARGS.has('--auto-browser') || process.env.QA_AUTO_BROWSER === '1';
if (NODE_ONLY && AUTO_BROWSER) {
  console.error('Conflicting modes: cannot combine --node-only and --auto-browser');
  process.exit(2);
}

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'outputs', 'index.html');
const ASSETS_DIR = path.join(ROOT, 'outputs', 'assets');
const { loadLexiconMeta, reconstructWordsFromShards } = require('./qa-lexicon-loader.js');
const results = [];
const T = (name, ok, detail) => results.push([!!ok, name + (detail ? ' — ' + detail : '')]);

/* 1. 主脚本语法校验 */
function checkSyntax(){
  const html = fs.readFileSync(OUT, 'utf8');
  const scripts = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m; while ((m = re.exec(html))) scripts.push(m[1]);
  const main = scripts[scripts.length - 1];
  try { new Function(main); T('主脚本语法', true, scripts.length + ' 段内联脚本'); }
  catch (e) { T('主脚本语法', false, e.message); }
}

/* 2. 分片词库、内容哈希与首屏按需边界断言 */
function checkWords(){
  let meta = null, html = '';
  try {
    const loaded = loadLexiconMeta(ROOT);
    html = loaded.html;
    meta = loaded.meta;
  } catch (e) {
    T('词库清单与分片', false, e.message);
    return;
  }
  const recon = reconstructWordsFromShards(ROOT);
  const count = recon.words.length;
  T('词库分片完整重建 >= 7869', count >= 7869 && count === meta.total, 'count=' + count + ', shards=' + Object.keys(meta.assets.books).length);
  const noSyncWords = !html.includes('<script src="words.js">') && !fs.existsSync(path.join(ROOT, 'outputs', 'words.js'));
  const noEagerSupa = !html.includes('<script defer src="supabase.js">') && !fs.existsSync(path.join(ROOT, 'outputs', 'supabase.js'));
  T('首屏去阻塞脚本', noSyncWords && noEagerSupa, '无同步 words.js / 无首屏 supabase.js');
  const idxPath = path.join(ROOT, 'outputs', meta.assets.indexUrl.replace(/^\.\//, ''));
  const dictPath = path.join(ROOT, 'outputs', meta.assets.dictUrl.replace(/^\.\//, ''));
  const supaPath = path.join(ROOT, 'outputs', meta.assets.supabaseUrl.replace(/^\.\//, ''));
  let assetsOk = fs.existsSync(idxPath) && fs.existsSync(dictPath) && fs.existsSync(supaPath);
  if (assetsOk) {
    const idxData = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    assetsOk = Array.isArray(idxData.rows) && idxData.rows.length === count;
    try { new Function(fs.readFileSync(supaPath, 'utf8')); } catch { assetsOk = false; }
  }
  T('按需资源与索引有效', assetsOk, meta.assets.indexUrl + ' + ' + meta.assets.supabaseUrl);
  T('构建模板严格模式保留', /<script>\s*'use strict';/.test(html), 'use strict 已保留');
}

/* 2.1 发布脚本与根目录产物一致性（含 outputs/assets ⇄ assets/） */
function checkReleaseArtifacts(){
  const src = fs.readFileSync(path.join(ROOT, 'work', 'release.js'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  const buildSrc = fs.readFileSync(path.join(ROOT, 'work', 'build.js'), 'utf8');
  const noFallback = !buildSrc.includes("fs.existsSync('work/template.html') ? 'work/template.html' : OUT");
  T('移除 build 产物回退', noFallback, noFallback ? '仅从 work/template.html 构建' : '仍存在回退分支');
  const files = ['index.html', 'sw.js', 'manifest.webmanifest', 'icon.svg', 'daily.json'];
  const missing = files.filter((name) => !src.includes("'" + name + "'"))
    .concat(!src.includes("fs.cpSync('outputs/assets', 'assets'") ? ['assets'] : []);
  const missingPages = ['index.html', 'sw.js', 'assets'].filter((name) => !pages.includes(name));
  T('发布白名单与同步配置', missing.length === 0 && missingPages.length === 0, (missing.length || missingPages.length) ? ('缺少=' + missing.concat(missingPages).join(',')) : 'index.html + sw.js + assets/');
  const headersMatch = fs.readFileSync(path.join(ROOT, 'work', '_headers')).equals(fs.readFileSync(path.join(ROOT, 'outputs', '_headers')));
  T('Cloudflare _headers 与构建源一致', headersMatch, headersMatch ? 'work/_headers === outputs/_headers' : 'outputs/_headers 已漂移');
  const swPath = path.join(ROOT, 'outputs', 'sw.js');
  try {
    const swSrc = fs.readFileSync(swPath, 'utf8');
    new Function(swSrc);
    T('Service Worker 语法与版本哈希', !swSrc.includes('__CACHE_HASH__') && !swSrc.includes('__CORE_ASSETS__') && !swSrc.includes('__ASSET_URLS__'), 'sw.js 就绪');
  } catch (e) {
    T('Service Worker 语法与版本哈希', false, e.message);
  }
  const syncedFiles = ['index.html', 'sw.js', 'daily.json', 'icon.svg', 'manifest.webmanifest', 'robots.txt', 'sitemap.xml'];
  const drifted = syncedFiles.filter((name) => {
    const a = path.join(ROOT, name);
    const b = path.join(ROOT, 'outputs', name);
    return !fs.existsSync(a) || !fs.existsSync(b) || !fs.readFileSync(a).equals(fs.readFileSync(b));
  });
  const rootAssetsDir = path.join(ROOT, 'assets');
  const outAssetList = fs.existsSync(ASSETS_DIR) ? fs.readdirSync(ASSETS_DIR).sort() : [];
  const rootAssetList = fs.existsSync(rootAssetsDir) ? fs.readdirSync(rootAssetsDir).sort() : [];
  if (JSON.stringify(outAssetList) !== JSON.stringify(rootAssetList)) {
    drifted.push('assets/*(file-list)');
  } else {
    for (const f of outAssetList) {
      if (!fs.readFileSync(path.join(ASSETS_DIR, f)).equals(fs.readFileSync(path.join(rootAssetsDir, f)))) {
        drifted.push('assets/' + f);
      }
    }
  }
  const staleRoot = ['words.js', 'supabase.js'].filter(f => fs.existsSync(path.join(ROOT, f)));
  T('根目录与 outputs 产物一致性', drifted.length === 0 && staleRoot.length === 0,
    drifted.length || staleRoot.length ? ('差异=' + drifted.concat(staleRoot).join(',')) : (syncedFiles.length + ' 文件 + ' + outAssetList.length + ' 分片一致'));
}

/* 3. 构建幂等（连续两次 build 字节一致 = 不双注入） */
function snapDir(dir) {
  if (!fs.existsSync(dir)) return null;
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    out[name] = fs.readFileSync(path.join(dir, name));
  }
  return out;
}
function eqDirs(a, b) {
  if (!a || !b) return false;
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  if (JSON.stringify(ka) !== JSON.stringify(kb)) return false;
  return ka.every(k => a[k].equals(b[k]));
}
function checkBuildIdempotent(){
  const managed = ['index.html', 'sw.js', 'manifest.webmanifest', 'icon.svg', 'daily.json', '_headers', 'robots.txt', 'sitemap.xml'];
  const snapshots = managed.map((name) => {
    const p = path.join(ROOT, 'outputs', name);
    return { name, path: p, buf: fs.existsSync(p) ? fs.readFileSync(p) : null };
  });
  const beforeAssets = snapDir(ASSETS_DIR);
  const beforeAll = snapshots.map(s => s.buf);
  try {
    execSync('node work/build.js', { cwd: ROOT, stdio: 'inherit' });
    const onceAll = snapshots.map(s => fs.existsSync(s.path) ? fs.readFileSync(s.path) : null);
    const onceAssets = snapDir(ASSETS_DIR);
    execSync('node work/build.js', { cwd: ROOT, stdio: 'inherit' });
    const twiceAll = snapshots.map(s => fs.existsSync(s.path) ? fs.readFileSync(s.path) : null);
    const twiceAssets = snapDir(ASSETS_DIR);
    const idempotentOk = onceAll.every((b, idx) => b !== null && twiceAll[idx] !== null && b.equals(twiceAll[idx])) && eqDirs(onceAssets, twiceAssets);
    const upToDateOk = onceAll.every((b, idx) => beforeAll[idx] !== null && b !== null && b.equals(beforeAll[idx])) && eqDirs(onceAssets, beforeAssets);
    T('构建幂等', idempotentOk, '两次 build 字节一致（' + managed.length + ' 文件 + ' + Object.keys(onceAssets).length + ' assets）');
    T('产物最新', upToDateOk, 'build 后与源一致（' + managed.length + ' 文件 + assets）');
  } catch (e) {
    T('构建', false, e.message);
  } finally {
    for (const snap of snapshots) {
      if (snap.buf !== null) fs.writeFileSync(snap.path, snap.buf);
      else if (fs.existsSync(snap.path)) fs.unlinkSync(snap.path);
    }
    fs.rmSync(ASSETS_DIR, { recursive: true, force: true });
    if (beforeAssets) {
      fs.mkdirSync(ASSETS_DIR, { recursive: true });
      for (const [k, v] of Object.entries(beforeAssets)) fs.writeFileSync(path.join(ASSETS_DIR, k), v);
    }
  }
}

/* 4. e2e 核心回归（需本地服务器 + Edge CDP） */
function e2eReady(){
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:9223/json', (r) => { resolve(true); r.resume(); });
    req.on('error', () => resolve(false));
    req.setTimeout(2000, () => { req.destroy(); resolve(false); });
  });
}
function runE2E(){
  const suite = ['e2e-v11-srs', 'e2e-v10-m2', 'e2e-v10-m3', 'e2e-v10-m4', 'e2e-sentence-speech', 'e2e-audit-fixes', 'e2e-idb-migration', 'e2e-sharding-lazy', 'e2e-incremental-sync'];
  let pass = 0, fail = 0;
  for (const s of suite){
    try {
      execSync('node work/' + s + '.js', { cwd: ROOT, stdio: 'inherit', timeout: 120000 });
      pass++; T('e2e:' + s, true, '通过');
    } catch (e) {
      fail++;
      const why = e.status === null ? 'killed/timeout' : 'exit ' + e.status;
      T('e2e:' + s, false, why);
    }
  }
  if (fail === 0) T('e2e 汇总', true, pass + ' 套全绿');
}

function canResolvePlaywright() {
  try { require.resolve('playwright'); return true; } catch { return false; }
}
function runPlaywrightSuites() {
  const suites = [
    'qa-cloud-browser.cjs',
    'qa-logout.cjs',
    'e2e-progress-reliability.js',
    'e2e-learning-reliability.js',
    'e2e-match-reliability.js',
    'e2e-new-oriental.js',
    'e2e-content-fix.js',
  ];
  const qaOut = fs.mkdtempSync(path.join(os.tmpdir(), 'ielts-pw-out-'));
  let pass = 0, fail = 0;
  try {
    for (const s of suites) {
      try {
        execSync('node work/' + s, {
          cwd: ROOT,
          stdio: 'inherit',
          timeout: 120000,
          env: { ...process.env, QA_OUTPUT: qaOut },
        });
        pass++;
        T('pw:' + s, true, '通过');
      } catch (e) {
        fail++;
        const why = e.status === null ? 'killed/timeout' : 'exit ' + e.status;
        T('pw:' + s, false, why);
      }
    }
  } finally {
    try { fs.rmSync(qaOut, { recursive: true, force: true }); } catch {}
  }
  if (fail === 0) T('pw 汇总', true, pass + ' 套全绿');
}

(async () => {
  checkSyntax();
  checkWords();
  try { execSync('node work/qa-lexicon-parity.js', {cwd:ROOT,stdio:'inherit'}); T('规范化词库与旧产物对拍',true); }
  catch(e) { T('规范化词库与旧产物对拍',false,e.message); }
  try { execSync('node work/qa-content.js', {cwd:ROOT,stdio:'inherit'}); T('全词库出题约束',true); }
  catch(e) { T('全词库出题约束',false,e.message); }
  try { execSync('node work/qa-new-oriental.js', {cwd:ROOT,stdio:'inherit'}); T('新东方词书与旧词兼容',true); }
  catch(e) { T('新东方词书与旧词兼容',false,e.message); }
  try { execSync('node work/qa-answer-transaction.js', {cwd:ROOT,stdio:'inherit'}); T('答题事务与配额失败保护',true); }
  catch(e) { T('答题事务与配额失败保护',false,e.message); }
  try { execSync('node work/qa-cloud.js', {cwd:ROOT,stdio:'inherit'}); T('云同步与CAS回归',true); }
  catch(e) { T('云同步与CAS回归',false,e.message); }
  try { execSync('node work/qa-cloud-incremental.js', {cwd:ROOT,stdio:'inherit'}); T('增量云同步与Outbox回归',true); }
  catch(e) { T('增量云同步与Outbox回归',false,e.message); }
  try { execSync('node work/qa-progress-state.js', {cwd:ROOT,stdio:'inherit'}); T('进度状态CRDT内核',true); }
  catch(e) { T('进度状态CRDT内核',false,e.message); }
  try { execSync('node work/qa-idb-migration.js', {cwd:ROOT,stdio:'inherit'}); T('增量CRDT与分区 roundtrip',true); }
  catch(e) { T('增量CRDT与分区 roundtrip',false,e.message); }
  try { execSync('node work/qa-audit-fixes.js', {cwd:ROOT,stdio:'inherit'}); T('对抗式审查回归测试',true); }
  catch(e) { T('对抗式审查回归测试',false,e.message); }
  try { execSync('node work/sync-logs.js', {cwd:ROOT,stdio:'inherit'}); T('页面版本与更新记录',true); }
  catch(e) { T('页面版本与更新记录',false,e.message); }
  checkReleaseArtifacts();
  checkBuildIdempotent();
  if (NODE_ONLY) {
    T('e2e 环境', true, '--node-only 模式已跳过浏览器 E2E');
  } else if (await e2eReady()) {
    runE2E();
    if (canResolvePlaywright()) runPlaywrightSuites();
  } else if (AUTO_BROWSER) {
    try {
      execSync('node work/run-cdp-e2e.js', { cwd: ROOT, stdio: 'inherit', timeout: 600000 });
      T('cdp-e2e 汇总', true, '独立无头 Chrome 9 套全绿');
    } catch (e) {
      T('cdp-e2e 汇总', false, e.status === null ? 'killed/timeout' : 'exit ' + e.status);
    }
    if (canResolvePlaywright()) {
      runPlaywrightSuites();
    } else {
      T('pw 环境', true, '本机未安装 playwright，已跳过 7 套 Playwright 用例（CI 会完整运行）');
    }
  } else {
    T('e2e 环境', false, '未检测到 CDP 9223，跳过 e2e（可改跑 node work/qa-all.js --auto-browser 或 --node-only）');
  }
  /* 汇总 */
  let fail = 0;
  console.log('==== 一键 QA (' + results.length + ' 项) ====');
  for (const [ok, msg] of results){ console.log((ok ? 'OK  ' : 'FAIL') + '| ' + msg); if (!ok) fail++; }
  console.log('==== FAILS: ' + fail + ' ====');
  process.exit(fail ? 1 : 0);
})();
