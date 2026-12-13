'use strict';
/**
 * 可复现性能、启动与本地存储压力基线脚本（零第三方 npm 依赖）
 * 使用临时本地静态服务器 + 独立临时配置目录的无头 Chrome (CDP)，采集：
 *   1. 静态产物体积与字节构成（raw / gzip）
 *   2. 冷启动 / 热启动（SW）/ 离线启动 / CDP 模拟 Slow-4G 启动指标（含独立上下文计量与真实 wire bytes）
 *   3. 视图切换与词库搜索交互耗时
 *   4. 真实浏览器 localStorage 在 N=100/1500/3000/5000 词（含 200 词自定义词书）下的保存耗时与配额阈值
 *   5. 双标签页同词并发答题不变量核验
 *
 * 用法：
 *   node work/bench-baseline.js
 *   node work/bench-baseline.js --json work/baselines/latest.json --md work/baselines/latest.md
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const { spawn, execFileSync } = require('child_process');

const ProgressState = require('./progress-state.js');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = fs.realpathSync(path.join(ROOT, 'outputs'));
const BLOCKED_EXTERNAL_URLS = ['*hm.baidu.com*', '*supabase.co*', '*iciba.com*', '*jsdelivr*'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
};

function parseArgs(argv) {
  let jsonOut = '';
  let mdOut = '';
  let skipSlow4g = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json' && argv[i + 1]) jsonOut = path.resolve(argv[++i]);
    else if (argv[i] === '--md' && argv[i + 1]) mdOut = path.resolve(argv[++i]);
    else if (argv[i] === '--skip-slow4g') skipSlow4g = true;
  }
  return { jsonOut, mdOut, skipSlow4g };
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.EDGE_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  for (const cmd of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    try {
      const resolved = execFileSync('which', [cmd], { encoding: 'utf8' }).trim();
      if (resolved && fs.existsSync(resolved)) return resolved;
    } catch {}
  }
  throw new Error('No Chrome/Chromium/Edge binary found. Set CHROME_BIN to the browser executable.');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const port = addr && addr.port;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

function createStaticServer() {
  const gzipCache = new Map();
  return http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(reqPath);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const candidate = path.resolve(OUT_DIR, relPath);
    if (!candidate.startsWith(OUT_DIR + path.sep) && candidate !== OUT_DIR) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    let resolved;
    try {
      resolved = fs.realpathSync(candidate);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    if (!resolved.startsWith(OUT_DIR + path.sep) && resolved !== OUT_DIR) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (fs.statSync(resolved).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const ct = MIME_TYPES[ext] || 'application/octet-stream';
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    const compressible = ['.html', '.js', '.css', '.json', '.svg', '.webmanifest'].includes(ext);
    if (compressible && /\bgzip\b/i.test(acceptEnc)) {
      let gz = gzipCache.get(resolved);
      if (!gz) {
        gz = zlib.gzipSync(fs.readFileSync(resolved), { level: 6 });
        gzipCache.set(resolved, gz);
      }
      res.writeHead(200, {
        'Content-Type': ct,
        'Content-Encoding': 'gzip',
        'Content-Length': gz.length,
        'Vary': 'Accept-Encoding',
        'Cache-Control': 'no-cache',
      });
      res.end(gz);
      return;
    }
    res.writeHead(200, {
      'Content-Type': ct,
      'Vary': 'Accept-Encoding',
      'Cache-Control': 'no-cache',
    });
    const stream = fs.createReadStream(resolved);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  });
}

function killProcessTree(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  try {
    if (process.platform !== 'win32' && proc.pid) {
      process.kill(-proc.pid, 'SIGKILL');
      return;
    }
  } catch {}
  try { proc.kill('SIGKILL'); } catch {}
}

function waitForExit(proc, timeoutMs = 1500) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, timeoutMs);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    this.wireRequests = new Map();
  }
  async open() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onclose = () => this._rejectAll(new Error('CDP WebSocket closed unexpectedly'));
    this.ws.onerror = () => this._rejectAll(new Error('CDP WebSocket error'));
    this.ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this._trackNetwork(msg.method, msg.params || {});
        if (this.listeners.has(msg.method)) {
          const cbs = this.listeners.get(msg.method).slice();
          for (const cb of cbs) cb(msg.params || {});
        }
      }
    };
  }
  _trackNetwork(method, params) {
    if (method === 'Network.responseReceived') {
      const r = params.response || {};
      this.wireRequests.set(params.requestId, {
        fromSW: !!r.fromServiceWorker,
        fromDiskCache: !!r.fromDiskCache,
        fromPrefetchCache: !!r.fromPrefetchCache,
        encodedDataLength: 0,
      });
    } else if (method === 'Network.loadingFinished') {
      const rec = this.wireRequests.get(params.requestId) || { fromSW: false, fromDiskCache: false, fromPrefetchCache: false };
      rec.encodedDataLength = params.encodedDataLength || 0;
      this.wireRequests.set(params.requestId, rec);
    }
  }
  resetWireBytes() {
    this.wireRequests.clear();
  }
  getWireBytes() {
    let total = 0;
    for (const rec of this.wireRequests.values()) {
      if (!rec.fromSW && !rec.fromDiskCache && !rec.fromPrefetchCache) {
        total += rec.encodedDataLength || 0;
      }
    }
    return total;
  }
  _rejectAll(err) {
    if (this.closed) return;
    for (const [, { reject }] of this.pending) reject(err);
    this.pending.clear();
  }
  onceEvent(method, timeoutMs = 45000) {
    let fn = null;
    let timer = null;
    const promise = new Promise((resolve, reject) => {
      const arr = this.listeners.get(method) || [];
      timer = setTimeout(() => {
        const cur = this.listeners.get(method) || [];
        this.listeners.set(method, cur.filter((x) => x !== fn));
        reject(new Error(`Timed out waiting for CDP event ${method}`));
      }, timeoutMs);
      fn = (params) => {
        clearTimeout(timer);
        const cur = this.listeners.get(method) || [];
        this.listeners.set(method, cur.filter((x) => x !== fn));
        resolve(params);
      };
      arr.push(fn);
      this.listeners.set(method, arr);
    });
    promise.cancel = () => {
      clearTimeout(timer);
      if (fn) {
        const cur = this.listeners.get(method) || [];
        this.listeners.set(method, cur.filter((x) => x !== fn));
      }
    };
    return promise;
  }
  send(method, params = {}) {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP WebSocket not open (${method})`));
    }
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
  }
  async eval(expression, awaitPromise = true) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res && res.exceptionDetails) {
      const msg = res.exceptionDetails.exception
        ? res.exceptionDetails.exception.description
        : res.exceptionDetails.text;
      throw new Error('Eval exception: ' + msg);
    }
    return res && res.result ? res.result.value : undefined;
  }
  close() {
    this.closed = true;
    this._rejectAll(new Error('CDPClient closed'));
    try { this.ws && this.ws.close(); } catch {}
  }
}

async function preparePageSession(client, errScript) {
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Network.enable');
  await client.send('Performance.enable');
  await client.send('Network.setBlockedURLs', { urls: BLOCKED_EXTERNAL_URLS });
  if (errScript) {
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: errScript });
  }
}

async function waitAppHydrated(client, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await client.eval(
        '(() => { const n = performance.getEntriesByType("navigation")[0]; return document.readyState === "complete" && !!n && n.loadEventEnd > 0 && typeof lexiconTotalCount === "function" && lexiconTotalCount() >= 7869 && typeof recordAnswer === "function" && (typeof window.__ieltsStorageHydrated === "undefined" || window.__ieltsStorageHydrated === true); })()'
      );
      if (ok === true) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for app hydration');
}

async function navigateAndWait(client, url, timeoutMs = 45000) {
  client.resetWireBytes();
  const loaded = client.onceEvent('Page.loadEventFired', timeoutMs);
  try {
    await client.send('Page.navigate', { url });
    await loaded;
  } catch (err) {
    loaded.cancel();
    throw err;
  }
  await waitAppHydrated(client, timeoutMs);
}

async function reloadAndWait(client, ignoreCache = false, timeoutMs = 45000) {
  client.resetWireBytes();
  const loaded = client.onceEvent('Page.loadEventFired', timeoutMs);
  try {
    await client.send('Page.reload', { ignoreCache });
    await loaded;
  } catch (err) {
    loaded.cancel();
    throw err;
  }
  await waitAppHydrated(client, timeoutMs);
}

const activeSessions = new Set();

async function launchIsolatedChrome(browserBin, errScript) {
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ielts-bench-chrome-'));
  let closing = false;
  const procState = { failed: false, reason: '', stderr: '' };

  const proc = spawn(browserBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--window-size=1280,900',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], {
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: process.platform !== 'win32',
  });
  proc.stderr.on('data', (d) => {
    if (procState.stderr.length < 4096) procState.stderr += d.toString('utf8');
  });
  proc.once('error', (err) => {
    procState.failed = true;
    procState.reason = `spawn error: ${err.message}`;
  });
  proc.once('exit', (code, signal) => {
    if (!closing) {
      procState.failed = true;
      procState.reason = `exit=${code}, signal=${signal}`;
    }
  });

  const session = {
    cdpPort,
    client: null,
    closeSync: () => {
      closing = true;
      if (session.client) session.client.close();
      killProcessTree(proc);
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
      activeSessions.delete(session);
    },
    close: async () => {
      closing = true;
      if (session.client) session.client.close();
      killProcessTree(proc);
      await waitForExit(proc, 1500);
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
      activeSessions.delete(session);
    },
  };
  activeSessions.add(session);

  let wsUrl = '';
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (procState.failed) {
      await session.close();
      throw new Error(`Headless Chrome failed (${procState.reason}): ${procState.stderr.trim()}`);
    }
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!wsUrl) {
    await session.close();
    throw new Error('Timed out starting headless Chrome CDP');
  }

  try {
    const client = new CDPClient(wsUrl);
    await client.open();
    session.client = client;
    await preparePageSession(client, errScript);
    return session;
  } catch (err) {
    await session.close();
    throw err;
  }
}

function measureAssets() {
  const coreFiles = ['index.html', 'sw.js', 'daily.json', 'icon.svg', 'manifest.webmanifest'];
  const items = {};
  let totalRaw = 0;
  let totalGzip = 0;
  for (const name of coreFiles) {
    const p = path.join(OUT_DIR, name);
    const buf = fs.readFileSync(p);
    const gz = zlib.gzipSync(buf, { level: 9 });
    items[name] = { rawBytes: buf.length, gzipBytes: gz.length };
    if (name === 'index.html') {
      totalRaw += buf.length;
      totalGzip += gz.length;
    }
  }
  const assetsDir = path.join(OUT_DIR, 'assets');
  if (fs.existsSync(assetsDir)) {
    const shards = { rawBytes: 0, gzipBytes: 0 };
    for (const f of fs.readdirSync(assetsDir).sort()) {
      const buf = fs.readFileSync(path.join(assetsDir, f));
      const gz = zlib.gzipSync(buf, { level: 9 });
      if (/^(lex-index|dict|supabase)\./.test(f)) {
        const label = 'assets/' + f.split('.')[0] + (f.endsWith('.js') ? '.js' : '.json');
        items[label] = { rawBytes: buf.length, gzipBytes: gz.length };
      } else if (/^book-/.test(f)) {
        shards.rawBytes += buf.length;
        shards.gzipBytes += gz.length;
      }
    }
    items['assets/book-*.json (16 shards total, lazy)'] = shards;
  }
  const html = fs.readFileSync(path.join(OUT_DIR, 'index.html'), 'utf8');
  const styleBytes = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .reduce((sum, m) => sum + Buffer.byteLength(m[1], 'utf8'), 0);
  const inlineScriptBytes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .reduce((sum, m) => sum + Buffer.byteLength(m[1], 'utf8'), 0);
  return {
    files: items,
    coldPathCoreRawBytes: totalRaw,
    coldPathCoreGzipBytes: totalGzip,
    indexHtmlStyleBytes: styleBytes,
    indexHtmlInlineScriptBytes: inlineScriptBytes,
  };
}

async function waitSwController(client, timeoutMs = 15000) {
  return client.eval(`(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false, active: false };
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, rej) => setTimeout(() => rej(new Error('sw_timeout')), ${timeoutMs}))
      ]);
      return { supported: true, active: !!(reg && reg.active), controller: !!navigator.serviceWorker.controller };
    } catch (e) {
      return { supported: true, active: false, error: e.message };
    }
  })()`);
}

async function collectPageMetrics(client) {
  const perf = await client.send('Performance.getMetrics');
  const mMap = Object.fromEntries(perf.metrics.map((m) => [m.name, m.value]));
  const wireTransferBytes = client.getWireBytes();
  const page = await client.eval(`(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const paints = Object.fromEntries(performance.getEntriesByType('paint').map(p => [p.name, Math.round(p.startTime)]));
    return {
      firstPaintMs: paints['first-paint'] ?? null,
      firstContentfulPaintMs: paints['first-contentful-paint'] ?? null,
      domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
      domNodes: document.querySelectorAll('*').length,
      wordsLoaded: typeof WORDS !== 'undefined' ? WORDS.length : 0,
      lexiconTotal: typeof lexiconTotalCount === 'function' ? lexiconTotalCount() : (typeof WORDS !== 'undefined' ? WORDS.length : 0),
      swControlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
      pageErrors: window.__benchErrors || [],
    };
  })()`);
  return {
    ...page,
    wireTransferBytes,
    cdp: {
      layoutCount: mMap.LayoutCount ?? 0,
      recalcStyleCount: mMap.RecalcStyleCount ?? 0,
      scriptDurationMs: Math.round((mMap.ScriptDuration || 0) * 1000),
      layoutDurationMs: Math.round((mMap.LayoutDuration || 0) * 1000),
      recalcStyleDurationMs: Math.round((mMap.RecalcStyleDuration || 0) * 1000),
      nodesCreated: mMap.Nodes ?? 0,
      jsEventListeners: mMap.JSEventListeners ?? 0,
      jsHeapUsedMB: +((mMap.JSHeapUsedSize || 0) / 1048576).toFixed(2),
    },
  };
}

async function runBootMatrix(browserBin, origin, skipSlow4g) {
  const errScript = 'window.__benchErrors=[];window.addEventListener("error",e=>window.__benchErrors.push(String(e.message)));window.addEventListener("unhandledrejection",e=>window.__benchErrors.push(String(e.reason)));';
  const session = await launchIsolatedChrome(browserBin, errScript);
  const results = {};
  try {
    await navigateAndWait(session.client, origin + '/');
    await new Promise((r) => setTimeout(r, 400));
    const swStatus = await waitSwController(session.client);
    results.coldLocal = await collectPageMetrics(session.client);
    results.swInstall = swStatus;
    assert.equal(results.coldLocal.pageErrors.length, 0, 'Cold boot had page errors');

    // Warm reload (SW active + cache)
    await reloadAndWait(session.client, false);
    await new Promise((r) => setTimeout(r, 400));
    results.warmReload = await collectPageMetrics(session.client);
    assert.equal(results.warmReload.pageErrors.length, 0, 'Warm reload had page errors');

    // Offline reload via CDP network offline emulation
    await session.client.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });
    await reloadAndWait(session.client, false);
    await new Promise((r) => setTimeout(r, 400));
    results.offlineBoot = await collectPageMetrics(session.client);
    assert.equal(results.offlineBoot.lexiconTotal >= 7869, true, 'Offline boot failed to load lexicon manifest');
    assert.equal(results.offlineBoot.wireTransferBytes, 0, 'Offline boot must transfer 0 wire bytes');
    assert.equal(results.offlineBoot.pageErrors.length, 0, 'Offline boot had page errors');

    // Restore online for UI interaction measurements
    await session.client.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await session.client.eval('(() => { const sk = document.getElementById("ob-skip"); if (sk) sk.click(); })()');
    results.uiInteractions = await session.client.eval(`(async () => {
      const out = {};
      if (typeof ensureAllLexicon === 'function') {
        const th0 = performance.now();
        await ensureAllLexicon();
        out.coldAllLexiconHydrateMs = +(performance.now() - th0).toFixed(2);
      }
      function measure(name, fn) {
        const t0 = performance.now();
        fn();
        const t1 = performance.now();
        out[name] = { wallMs: +(t1 - t0).toFixed(2), domNodes: document.querySelectorAll('*').length };
      }
      measure('switchLearn', () => switchView('learn'));
      const inp = document.getElementById('learn-search');
      if (inp) {
        const t0 = performance.now();
        inp.value = 'alleviate';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 260));
        out.searchAlleviate = {
          wallWithDebounceMs: +(performance.now() - t0).toFixed(2),
          matchedCards: document.querySelectorAll('#learn-list .word-card').length,
          domNodes: document.querySelectorAll('*').length
        };
        inp.value = '';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 260));
      }
      measure('switchFlash', () => switchView('flash'));
      measure('switchPractice', () => switchView('practice'));
      measure('switchStats', () => switchView('stats'));
      measure('switchSettings', () => switchView('settings'));
      measure('switchHome', () => switchView('home'));
      return out;
    })()`);
  } finally {
    await session.close();
  }

  if (!skipSlow4g) {
    const slowSession = await launchIsolatedChrome(browserBin, errScript);
    try {
      await slowSession.client.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: Math.floor((1600 * 1024) / 8),
        uploadThroughput: Math.floor((750 * 1024) / 8),
      });
      await navigateAndWait(slowSession.client, origin + '/', 60000);
      await new Promise((r) => setTimeout(r, 300));
      results.coldSlow4gSynthetic = await collectPageMetrics(slowSession.client);
      assert.equal(results.coldSlow4gSynthetic.pageErrors.length, 0, 'Slow-4G boot had page errors');
    } finally {
      await slowSession.close();
    }
  }

  return results;
}

function buildSyntheticState(wordKeys, n) {
  const s = ProgressState.defaults();
  s.starred = [];
  s.review = {};
  s.notebook = {};
  s.activity = {};
  s.dayStats = {};
  s.recite = { books: {} };
  for (let i = 0; i < n; i++) {
    const w = wordKeys[i];
    const correct = 2 + (i % 3);
    const wrong = 1;
    s.stats[w] = { seen: correct + wrong, correct, wrong };
    s.review[w] = { int: [1, 3, 7, 15, 30][i % 5], next: '2026-12-15', lapses: i % 3, last: '2026-12-08' };
    if (i % 4 === 0) {
      s.wordbook.push(w);
      s.notebook[w] = { count: 1 + (i % 2), last: '2026-12-08' };
    }
    if (i % 10 === 0) s.starred.push(w);
  }
  for (let d = 1; d <= 60; d++) {
    const month = d <= 30 ? '2026-11-' : '2026-12-';
    const day = String(((d - 1) % 30) + 1).padStart(2, '0');
    const dt = month + day;
    const c = 16 + (d % 25);
    const w = 4 + (d % 10);
    s.activity[dt] = c + w;
    s.dayStats[dt] = { n: c + w, c, w };
  }
  return ProgressState.migrate(s);
}

function buildSyntheticCustomBooks(count = 200) {
  const entries = [];
  for (let i = 0; i < count; i++) {
    entries.push({
      w: `customword${i}`,
      c: `自定义释义${i}`,
      s: [`altsyn${i}`],
      e: `This is synthetic custom example sentence number ${i} for storage benchmarking.`,
      k: `customword${i}`,
      p: `/kʌstəm${i}/`,
      pos: 'n.',
      d: `Synthetic English definition ${i}.`,
      z: 'l',
      lv: '2',
    });
  }
  return [{
    id: 'custom-bench-01',
    name: '基准合成词书',
    desc: 'Synthetic benchmark custom book',
    icon: '📥',
    entries,
  }];
}

async function runStorageMatrix(browserBin, origin, wordKeys) {
  const errScript = 'window.__benchErrors=[];window.addEventListener("error",e=>window.__benchErrors.push(String(e.message)));window.addEventListener("unhandledrejection",e=>window.__benchErrors.push(String(e.reason)));';
  const sizes = [100, 1500, 3000, 5000];
  const customBookCount = 200;
  const customBooksJson = JSON.stringify(buildSyntheticCustomBooks(customBookCount));
  const out = [];

  for (const n of sizes) {
    const seeded = buildSyntheticState(wordKeys, n);
    const seededJson = JSON.stringify(seeded);
    const session = await launchIsolatedChrome(browserBin, errScript);
    try {
      await navigateAndWait(session.client, origin + '/');
      await session.client.eval(`(() => {
        localStorage.clear();
        localStorage.setItem('ielts-onboard-v1', '1');
        localStorage.setItem('ielts-syn-trainer-v1', ${JSON.stringify(seededJson)});
        localStorage.setItem('ielts-custom-books-v1', ${JSON.stringify(customBooksJson)});
      })()`);
      await reloadAndWait(session.client, false);

      const bench = await session.client.eval(`(() => {
        const hydratedStats = Object.keys(state.stats || {}).length;
        const hasCustomBook = Array.isArray(BOOKS) && BOOKS.some(b => b.id === 'custom-bench-01');
        if (hydratedStats !== ${n}) throw new Error('Hydrated stats mismatch: ' + hydratedStats);
        if (!hasCustomBook) throw new Error('Custom book not hydrated');
        const totCnt = typeof lexiconTotalCount === 'function' ? lexiconTotalCount() : WORDS.length;
        if (totCnt !== ${wordKeys.length + customBookCount}) throw new Error('Unexpected lexiconTotalCount: ' + totCnt);
        function measureLS() {
          let totalChars = 0;
          const byKey = {};
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            const v = localStorage.getItem(k) || '';
            totalChars += k.length + v.length;
            byKey[k] = v.length;
          }
          return { totalChars, totalUTF16MB: +((totalChars * 2) / 1048576).toFixed(3), keys: byKey };
        }
        const before = measureLS();
        const times = [];
        let okCount = 0;
        let failCount = 0;
        for (let i = 0; i < 10; i++) {
          const w = WORDS[i % 50].w;
          const t0 = performance.now();
          const ok = recordAnswer(w, i % 3 !== 0);
          const t1 = performance.now();
          times.push(+(t1 - t0).toFixed(2));
          if (ok) okCount++; else failCount++;
        }
        const sorted = times.slice().sort((a, b) => a - b);
        const after = measureLS();
        return {
          learnedWords: ${n},
          hydratedStats,
          hydratedWordsTotal: totCnt,
          seededStateChars: ${seededJson.length},
          customBooksChars: ${customBooksJson.length},
          beforeLS: before,
          afterLS: after,
          trials: times.length,
          okCount,
          failCount,
          progressDirtyPending: !!progressDirtyPending,
          pageErrors: window.__benchErrors || [],
          p50Ms: sorted[Math.floor(sorted.length * 0.5)],
          p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
          maxMs: sorted[sorted.length - 1],
          rawSamplesMs: times,
        };
      })()`);
      assert.equal(bench.pageErrors.length, 0, `Storage matrix N=${n} had page errors`);
      out.push(bench);
    } finally {
      await session.close();
    }
  }
  return out;
}

async function runConcurrentTabCheck(browserBin, origin) {
  const errScript = 'window.__benchErrors=[];window.addEventListener("error",e=>window.__benchErrors.push(String(e.message)));window.addEventListener("unhandledrejection",e=>window.__benchErrors.push(String(e.reason)));';
  const session = await launchIsolatedChrome(browserBin, errScript);
  try {
    await navigateAndWait(session.client, origin + '/');
    await session.client.eval('localStorage.clear(); localStorage.setItem("ielts-onboard-v1", "1");');
    await reloadAndWait(session.client, false);

    // Create second tab on about:blank, attach CDP + block external URLs BEFORE navigating
    const { targetId } = await session.client.send('Target.createTarget', { url: 'about:blank' });
    const list = await (await fetch(`http://127.0.0.1:${session.cdpPort}/json/list`)).json();
    const tab2 = list.find((t) => t.id === targetId);
    if (!tab2 || !tab2.webSocketDebuggerUrl) throw new Error('Failed to attach second tab');
    const c2 = new CDPClient(tab2.webSocketDebuggerUrl);
    await c2.open();
    try {
      await preparePageSession(c2, errScript);
      await navigateAndWait(c2, origin + '/');
      const w1 = await session.client.eval('PROGRESS_WRITER');
      const w2 = await c2.eval('PROGRESS_WRITER');
      assert.notEqual(w1, w2, 'Two tabs must have distinct PROGRESS_WRITER');

      await Promise.all([
        session.client.eval('(() => { for(let i=0;i<5;i++) recordAnswer("thesis", true); recordAnswer("delve", true); return true; })()'),
        c2.eval('(() => { for(let i=0;i<5;i++) recordAnswer("thesis", true); recordAnswer("regent", false); return true; })()'),
      ]);

      await reloadAndWait(session.client, false);
      const verified = await session.client.eval(`({
        thesisSeen: state.stats.thesis ? state.stats.thesis.seen : 0,
        delveSeen: state.stats.delve ? state.stats.delve.seen : 0,
        regentWrong: state.stats.regent ? state.stats.regent.wrong : 0,
        dailyCount: state.daily ? state.daily.count : 0,
        pageErrors: window.__benchErrors || [],
      })`);
      assert.equal(verified.pageErrors.length, 0, 'Concurrent tab test had page errors');
      assert.equal(verified.thesisSeen, 10, 'Concurrent same-word answers lost');
      assert.equal(verified.delveSeen, 1, 'Tab1 distinct-word answer lost');
      assert.equal(verified.regentWrong, 1, 'Tab2 distinct-word answer lost');
      assert.equal(verified.dailyCount, 12, 'Concurrent daily count mismatch');
      return { passed: true, ...verified };
    } finally {
      c2.close();
      await session.client.send('Target.closeTarget', { targetId }).catch(() => {});
    }
  } finally {
    await session.close();
  }
}

function formatBytesKB(b) {
  return (b / 1024).toFixed(1) + ' KB';
}

function renderMarkdown(report) {
  const { meta, assets, boot, storageMatrix, concurrentTab } = report;
  const lines = [];
  lines.push('# 雅思网站性能与存储可复现基线报告');
  lines.push('');
  lines.push(`- 采集时间：${meta.timestamp}`);
  lines.push(`- Git Commit：\`${meta.gitCommit}\``);
  lines.push(`- 主机环境：${meta.platform} / ${meta.arch} / Node ${meta.nodeVersion} / ${meta.cpuModel}`);
  lines.push(`- 测试条件：无头 Chrome 独立临时配置目录，屏蔽外部统计/Supabase/iCIBA 域；本地静态回环服务器（\`0 ms\` RTT，支持 gzip）与 CDP 合成 Slow-4G（\`1.6 Mbps / 750 Kbps / 150 ms RTT\`）。注意：冷/热/离线三行复用同一浏览器渲染器进程（\`JS Heap\` 仅作参考，精确内存对比看独立上下文）；真机移动端表现需实机补充，不由此推算。`);
  lines.push('');
  lines.push('## 1. 静态产物体积基线');
  lines.push('');
  lines.push('| 文件 | 原始体积 | Gzip (level 9) |');
  lines.push('| --- | ---: | ---: |');
  for (const [name, sz] of Object.entries(assets.files)) {
    lines.push(`| \`${name}\` | ${formatBytesKB(sz.rawBytes)} (${sz.rawBytes} B) | ${formatBytesKB(sz.gzipBytes)} (${sz.gzipBytes} B) |`);
  }
  lines.push(`| **首屏冷启动核心资源合计** | **${formatBytesKB(assets.coldPathCoreRawBytes)}** | **${formatBytesKB(assets.coldPathCoreGzipBytes)}** |`);
  lines.push('');
  lines.push('## 2. 冷启动 / 热启动 / 离线启动 / Slow-4G 合成基线');
  lines.push('');
  lines.push('| 场景 | FP (ms) | FCP (ms) | DCL (ms) | Load (ms) | 真实网络传输 (KB) | Layout / RecalcStyle | JS Heap (MB) | 清单/已载词数 | 报错 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  const bootRows = [
    ['冷启动（本地回环 gzip）', boot.coldLocal],
    ['热启动（SW 已激活）', boot.warmReload],
    ['离线启动（CDP offline）', boot.offlineBoot],
  ];
  if (boot.coldSlow4gSynthetic) bootRows.push(['冷启动（CDP Slow-4G 合成 gzip）', boot.coldSlow4gSynthetic]);
  for (const [label, m] of bootRows) {
    lines.push(`| ${label} | ${m.firstPaintMs ?? '-'} | ${m.firstContentfulPaintMs ?? '-'} | ${m.domContentLoadedMs ?? '-'} | ${m.loadEventMs ?? '-'} | ${(m.wireTransferBytes / 1024).toFixed(1)} | ${m.cdp.layoutCount} / ${m.cdp.recalcStyleCount} | ${m.cdp.jsHeapUsedMB} | ${m.lexiconTotal ?? m.wordsLoaded} / ${m.wordsLoaded} | ${m.pageErrors.length} |`);
  }
  lines.push('');
  lines.push('## 3. 真实浏览器 `localStorage` 保存耗时与配额压测（含 200 词自定义词书）');
  lines.push('');
  lines.push('| 已学词数 $N$ | 状态 JSON (KB) | 写后 `localStorage` (UTF-16 MB) | 成功 / 失败次数 | `progressDirtyPending` | P50 (ms) | P95 (ms) | Max (ms) |');
  lines.push('| ---: | ---: | ---: | :---: | :---: | ---: | ---: | ---: |');
  for (const r of storageMatrix) {
    lines.push(`| ${r.learnedWords} | ${(r.seededStateChars / 1024).toFixed(1)} | ${r.afterLS.totalUTF16MB.toFixed(2)} | ${r.okCount} / ${r.failCount} | ${r.progressDirtyPending} | ${r.p50Ms} | ${r.p95Ms} | ${r.maxMs} |`);
  }
  lines.push('');
  lines.push('## 4. 关键交互与双标签并发核验');
  lines.push('');
  const ui = boot.uiInteractions || {};
  lines.push(`- 视图切换 wallMs：learn=${ui.switchLearn?.wallMs} ms（DOM=${ui.switchLearn?.domNodes}），flash=${ui.switchFlash?.wallMs} ms，practice=${ui.switchPractice?.wallMs} ms，stats=${ui.switchStats?.wallMs} ms，settings=${ui.switchSettings?.wallMs} ms`);
  if (ui.searchAlleviate) {
    lines.push(`- 词库搜索 \`alleviate\`（含 200 ms 防抖）：${ui.searchAlleviate.wallWithDebounceMs} ms，命中卡片 ${ui.searchAlleviate.matchedCards}`);
  }
  lines.push(`- 双标签页并发同词（\`thesis\` 各 5 次 + 异词各 1 次）：passed=${concurrentTab.passed}，thesisSeen=${concurrentTab.thesisSeen}，dailyCount=${concurrentTab.dailyCount}`);
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const { jsonOut, mdOut, skipSlow4g } = parseArgs(process.argv.slice(2));
  const browserBin = findBrowserExecutable();
  const { reconstructWordsFromShards } = require('./qa-lexicon-loader.js');
  const wordKeys = reconstructWordsFromShards(ROOT).words.map((w) => w.w);
  assert(wordKeys.length >= 7869, 'Expected at least 7869 words in lexicon shards');

  let gitCommit = 'unknown';
  try {
    gitCommit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {}

  const server = createStaticServer();
  const onSig = (sig) => {
    for (const s of Array.from(activeSessions)) s.closeSync();
    try { server.close(); } catch {}
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;

  try {
    const assets = measureAssets();
    const boot = await runBootMatrix(browserBin, origin, skipSlow4g);
    const storageMatrix = await runStorageMatrix(browserBin, origin, wordKeys);
    const concurrentTab = await runConcurrentTabCheck(browserBin, origin);

    const cpus = os.cpus();
    const report = {
      meta: {
        timestamp: new Date().toISOString(),
        gitCommit,
        platform: `${os.platform()} ${os.release()}`,
        arch: os.arch(),
        nodeVersion: process.version,
        cpuModel: cpus && cpus[0] ? cpus[0].model.trim() : 'unknown',
      },
      assets,
      boot,
      storageMatrix,
      concurrentTab,
    };

    const md = renderMarkdown(report);
    console.log(md);

    if (jsonOut) {
      fs.mkdirSync(path.dirname(jsonOut), { recursive: true });
      fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
      console.log('[bench] JSON written:', jsonOut);
    }
    if (mdOut) {
      fs.mkdirSync(path.dirname(mdOut), { recursive: true });
      fs.writeFileSync(mdOut, md + '\n', 'utf8');
      console.log('[bench] Markdown written:', mdOut);
    }
  } finally {
    process.removeListener('SIGINT', onSig);
    process.removeListener('SIGTERM', onSig);
    for (const s of Array.from(activeSessions)) await s.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[bench] FATAL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
