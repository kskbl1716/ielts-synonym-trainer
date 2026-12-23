'use strict';
/**
 * 独立无头 CDP 浏览器测试跑手（零第三方 npm 依赖）
 * 自动拉起本地静态服务（outputs/）与独立临时配置目录的无头 Chrome/Edge，
 * 等待首页就绪后串行执行全部 CDP E2E 回归脚本，并在退出时可靠清理进程树与临时目录。
 *
 * 用法：
 *   node work/run-cdp-e2e.js
 *   node work/run-cdp-e2e.js --suite e2e-v11-srs,e2e-audit-fixes
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = fs.realpathSync(path.join(ROOT, 'outputs'));
const HTTP_PORT = 8000;
const CDP_PORT = 9223;
const DEFAULT_SUITES = [
  'e2e-v11-srs',
  'e2e-v10-m2',
  'e2e-v10-m3',
  'e2e-v10-m4',
  'e2e-sentence-speech',
  'e2e-audit-fixes',
  'e2e-idb-migration',
  'e2e-sharding-lazy',
  'e2e-incremental-sync',
];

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
  let suites = DEFAULT_SUITES.slice();
  let timeoutMs = 90000;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--suite') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new Error('--suite requires a comma-separated suite name list');
      }
      suites = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
      if (!suites.length) throw new Error('--suite list cannot be empty');
    } else if (arg === '--timeout') {
      if (i + 1 >= argv.length) throw new Error('--timeout requires a millisecond value');
      const v = Number(argv[++i]);
      if (!Number.isFinite(v) || v < 5000) throw new Error('--timeout must be >= 5000 ms');
      timeoutMs = v;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { suites, timeoutMs };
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

function isPortListening(port, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (busy) => {
      try { socket.destroy(); } catch {}
      resolve(busy);
    };
    socket.setTimeout(500);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function assertPortsFree() {
  if (await isPortListening(HTTP_PORT, '127.0.0.1') || await isPortListening(HTTP_PORT, '::1')) {
    throw new Error(`Port ${HTTP_PORT} is already in use; stop the conflicting server before running run-cdp-e2e.js.`);
  }
  if (await isPortListening(CDP_PORT, '127.0.0.1') || await isPortListening(CDP_PORT, '::1')) {
    throw new Error(`CDP port ${CDP_PORT} is already in use; close the existing debug browser or run work/qa-all.js directly.`);
  }
}

function createStaticServer() {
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
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    const stream = fs.createReadStream(resolved);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  });
}

function evalOnce(wsUrl, expression) {
  return new Promise((resolve) => {
    let settled = false;
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.close(); } catch {}
        resolve(false);
      }
    }, 2000);
    ws.onopen = () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true },
      }));
    };
    ws.onmessage = (ev) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const msg = JSON.parse(ev.data);
        resolve(msg.result && msg.result.result ? msg.result.result.value : false);
      } catch {
        resolve(false);
      }
      try { ws.close(); } catch {}
    };
    ws.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(false);
      }
    };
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

async function waitForPageReady(chromeState, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (chromeState.failed) {
      throw new Error(`Browser exited early (${chromeState.reason}): ${chromeState.stderr.trim()}`);
    }
    try {
      const resp = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      if (resp.ok) {
        const list = await resp.json();
        const page = list.find((t) => t.type === 'page' && /^https?:\/\/(localhost|127\.0\.0\.1):8000\//.test(t.url));
        if (page && page.webSocketDebuggerUrl) {
          const ready = await evalOnce(
            page.webSocketDebuggerUrl,
            'location.href.includes(":8000/") && document.readyState === "complete" && typeof lexiconTotalCount === "function" && lexiconTotalCount() >= 7869 && window.__ieltsStorageHydrated === true'
          );
          if (ready === true) return page;
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for headless browser page readiness on http://localhost:8000/');
}

function runSuiteAsync(suiteName, timeoutMs, tracker) {
  const scriptPath = path.join(ROOT, 'work', `${suiteName}.js`);
  if (!fs.existsSync(scriptPath)) {
    return Promise.resolve({ suiteName, code: 1, durationMs: 0, error: `Missing script: ${scriptPath}` });
  }
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: ROOT,
      stdio: 'inherit',
      detached: process.platform !== 'win32',
    });
    tracker.activeChild = child;
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);
    const finish = (code, signal, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (tracker.activeChild === child) tracker.activeChild = null;
      resolve({
        suiteName,
        code: timedOut ? 124 : (code == null ? 1 : code),
        signal: timedOut ? 'TIMEOUT' : signal,
        durationMs: Date.now() - startedAt,
        error,
      });
    };
    child.on('error', (err) => finish(1, null, err.message));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

async function main() {
  const { suites, timeoutMs } = parseArgs(process.argv.slice(2));
  const browserBin = findBrowserExecutable();
  await assertPortsFree();

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ielts-cdp-e2e-'));
  const server = createStaticServer();
  const tracker = { activeChild: null };
  let chrome = null;
  let cleaned = false;

  const cleanupSync = () => {
    if (cleaned) return;
    cleaned = true;
    killProcessTree(tracker.activeChild);
    killProcessTree(chrome);
    try { server.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  };

  const cleanupAsync = async () => {
    if (cleaned) return;
    cleaned = true;
    killProcessTree(tracker.activeChild);
    killProcessTree(chrome);
    await Promise.all([waitForExit(tracker.activeChild), waitForExit(chrome)]);
    try { server.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  };

  const onSig = (sig) => {
    cleanupSync();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(HTTP_PORT, () => resolve());
    });

    const chromeState = { failed: false, reason: '', stderr: '' };
    chrome = spawn(browserBin, [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      `http://localhost:${HTTP_PORT}/`,
    ], {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    });
    chrome.stderr.on('data', (d) => {
      if (chromeState.stderr.length < 4096) chromeState.stderr += d.toString('utf8');
    });
    chrome.once('error', (err) => {
      chromeState.failed = true;
      chromeState.reason = `spawn error: ${err.message}`;
    });
    chrome.once('exit', (code, signal) => {
      if (!cleaned) {
        chromeState.failed = true;
        chromeState.reason = `exit=${code}, signal=${signal}`;
      }
    });

    await waitForPageReady(chromeState, 25000);

    const summary = [];
    for (const s of suites) {
      console.log(`\n[cdp-e2e] Running ${s}...`);
      const res = await runSuiteAsync(s, timeoutMs, tracker);
      summary.push(res);
    }

    let fails = 0;
    console.log('\n==== 独立无头 CDP E2E 汇总 ====');
    for (const r of summary) {
      const ok = r.code === 0;
      if (!ok) fails++;
      console.log(`${ok ? 'OK  ' : 'FAIL'}| ${r.suiteName} (${r.durationMs} ms, exit=${r.code}${r.signal ? ', ' + r.signal : ''}${r.error ? ', err=' + r.error : ''})`);
    }
    console.log(`==== SUITES FAILED: ${fails}/${summary.length} ====`);
    process.exitCode = fails ? 1 : 0;
  } finally {
    process.removeListener('SIGINT', onSig);
    process.removeListener('SIGTERM', onSig);
    await cleanupAsync();
  }
}

main().catch((err) => {
  console.error('[cdp-e2e] FATAL:', err && err.message ? err.message : err);
  process.exitCode = 1;
});
