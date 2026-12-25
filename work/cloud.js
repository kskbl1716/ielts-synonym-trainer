/* ================= v6: 邮箱登录 + 云同步 (Supabase) ================= */
(function(){
  'use strict';

  /* 👉 部署前配置：把下面两个空字符串替换成你的 Supabase 项目信息（见 DEPLOY.md 部署指南） */
  var SUPABASE_URL = 'https://xetfvqissmpcznxtnpnx.supabase.co';
  var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhldGZ2cWlzc21wY3pueHRucG54Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU4OTAxOTAsImV4cCI6MjEwMTQ2NjE5MH0.cA4nhBYuGm-apF_GU1kEsvYivpenh_7ws93lvSr7YGU';

  var CFG = (window.__SUPA_CONFIG__ && window.__SUPA_CONFIG__.url && window.__SUPA_CONFIG__.anon)
    ? window.__SUPA_CONFIG__
    : { url: SUPABASE_URL, anon: SUPABASE_ANON_KEY };
  var TABLE = 'user_data';
  var OPS_TABLE = 'user_progress_ops';
  var OPS_RPC = 'push_progress_ops';
  var OPS_BATCH_PULL = 200;
  var OPS_BATCH_PUSH = 200;
  var OPS_BATCH_PUSH_MAX_BYTES = 6 * 1024 * 1024;
  function estimateUtf8Bytes(str){
    if(typeof TextEncoder === 'function'){
      try{ return new TextEncoder().encode(str).length; }catch(e){}
    }
    var bytes = 0;
    for(var i = 0; i < str.length; i++){
      var code = str.charCodeAt(i);
      if(code < 0x80) bytes += 1;
      else if(code < 0x800) bytes += 2;
      else if(code >= 0xd800 && code <= 0xdbff){ bytes += 4; i++; }
      else bytes += 3;
    }
    return bytes;
  }
  var incrementalMode = 'auto'; /* 'auto' | 'ops' | 'legacy' */
  var hasUsedOps = false;
  var client = null;
  var sessionUser = null;
  var pushTimer = null;
  var loadingCloud = false;
  var generation = 0;
  var syncFlight = null;
  var dirty = false;
  var dirtyInitialProbe = false;
  var saveRevision = 0;
  var retryTimer = null;
  var retryCount = 0;
  var MAX_RETRIES = 4;
  var authSerial = 0;
  var lastPushErrAt = 0;
  var offlineShown = false;
  var cloudUp = null; /* 2026-09-30: null=未探测 / true=可达 / false=连不上（后端被暂停等） */
  var sdkLoading = null;
  var sdkLoadFailed = false;

  function cloudReady(){ return !!(CFG.url && CFG.anon && window.supabase && window.supabase.createClient); }
  function hasStoredAuthSession(){
    try{
      if(localStorage.getItem('ielts-cloud-active-session') === '1') return true;
      for(var i = 0; i < localStorage.length; i++){
        var k = localStorage.key(i);
        if(k && /^sb-.*-auth-token$/.test(k)){
          var v = localStorage.getItem(k);
          if(v && (v.indexOf('access_token') >= 0 || v.indexOf('refresh_token') >= 0)) return true;
        }
      }
    }catch(e){}
    return false;
  }
  function ensureSupabaseSdk(){
    if(cloudReady()) return Promise.resolve(true);
    if(!CFG.url || !CFG.anon) return Promise.resolve(false);
    if(sdkLoading) return sdkLoading;
    sdkLoadFailed = false;
    var sdkUrl = (window.LEXICON_META && window.LEXICON_META.assets && window.LEXICON_META.assets.supabaseUrl) || './supabase.js';
    sdkLoading = new Promise(function(resolve){
      var settled = false;
      function finish(ok){
        if(settled) return;
        settled = true;
        clearTimeout(timer);
        sdkLoading = null;
        if(!ok){ sdkLoadFailed = true; offlineShown = true; }
        resolve(ok && cloudReady());
      }
      var timer = setTimeout(function(){ finish(false); }, 12000);
      try{
        var s = document.createElement('script');
        s.src = sdkUrl;
        s.async = true;
        s.onload = function(){ finish(true); };
        s.onerror = function(){ finish(false); };
        (document.head || document.documentElement).appendChild(s);
      }catch(e){ finish(false); }
    });
    return sdkLoading;
  }
  function getClient(){
    if(!client && cloudReady()){
      try{ client = window.supabase.createClient(CFG.url, CFG.anon, { auth: { persistSession: true, autoRefreshToken: true } }); }
      catch(e){ console.error('[cloud] createClient error', e); }
    }
    return client;
  }
  function esc(s){ return (typeof escapeHtml === 'function') ? escapeHtml(s) : String(s); }

  /* ---------- 2026-09-30：后端可达性探测 + 错误文案分流 ----------
     背景：免费 Supabase 项目长期无访问会被自动暂停，此时登录只会报「网络异常」，
     用户看不出是后端没了。这里做一次轻量探测（GET /auth/v1/settings，只读、无副作用），
     并在文案里明确区分「连不上」与「凭据错误」。 */
  function netHint(e){
    var m = (e && e.message) ? String(e.message) : String(e || '');
    if(/Failed to fetch|NetworkError|Load failed|fetch failed|ERR_|timeout|Timeout|aborted|Refused|CSP/i.test(m)){
      return '连不上云端服务（网络问题，或云端正在维护）。数据仍安全保存在本机，建议先用「数据管理 → 导出备份」。';
    }
    return '云端返回异常：' + m;
  }
  function probeCloud(cb){
    if(!CFG.url || !CFG.anon){ cloudUp = false; if(cb) cb(); return; }
    var done = false, timer = null;
    function finish(ok){ if(done) return; done = true; clearTimeout(timer); cloudUp = ok; if(cb) cb(); }
    try{
      timer = setTimeout(function(){ finish(false); }, 8000);
      fetch(String(CFG.url).replace(/\/+$/, '') + '/auth/v1/settings', {
        method: 'GET', headers: { 'apikey': CFG.anon }
      }).then(function(r){ finish(!!(r && r.ok)); })
        .catch(function(){ finish(false); });
    }catch(e){ finish(false); }
  }

  /* ---------- 顶部登录入口 ---------- */
  function ensureTopbarUI(){
    var inner = document.querySelector('.topbar-inner');
    if(!inner || document.getElementById('cloud-area')) return;
    var div = document.createElement('div');
    div.id = 'cloud-area';
    div.className = 'cloud-area';
    div.innerHTML = '<button class="login-btn" id="login-btn" type="button">👤 登录 / 注册</button>' +
      '<div class="user-badge hidden" id="user-badge"><span class="ub-mail" id="user-email"></span><button class="ub-logout" id="logout-btn" type="button">退出</button></div>';
    inner.appendChild(div);
    var lb = document.getElementById('login-btn');
    var ob = document.getElementById('logout-btn');
    if(lb) lb.addEventListener('click', openLoginModal);
    if(ob) ob.addEventListener('click', doLogout);
  }
  function renderAuthUI(){
    var lb = document.getElementById('login-btn');
    var ub = document.getElementById('user-badge');
    if(!lb && !ub) return;
    if(!cloudReady()){
      if(lb){
        lb.style.display = '';
        if(ub) ub.classList.add('hidden');
        if(!CFG.url){ lb.textContent = '☁️ 未配置'; lb.dataset.off = '1'; }
        else if(sdkLoading){ lb.textContent = '☁️ 连接中…'; lb.dataset.off = ''; }
        else if(sdkLoadFailed || offlineShown){ lb.textContent = '☁️ 离线'; lb.dataset.off = '1'; }
        else { lb.textContent = '👤 登录 / 注册'; lb.dataset.off = ''; }
      }
      return;
    }
    if(sessionUser){
      if(lb) lb.style.display = 'none';
      if(ub) ub.classList.remove('hidden');
      var em = document.getElementById('user-email');
      if(em){ em.textContent = '👤 ' + (sessionUser.email || sessionUser.id || ''); em.title = sessionUser.email || sessionUser.id || ''; }
    } else {
      if(lb){ lb.style.display = ''; lb.textContent = (cloudUp === false) ? '☁️ 云端不可用' : '👤 登录 / 注册'; lb.dataset.off = (cloudUp === false) ? '1' : ''; }
      if(ub) ub.classList.add('hidden');
    }
  }

  /* ---------- 设置页账号卡片 ---------- */
  function ensureCloudCard(){
    var v = document.getElementById('view-settings');
    if(!v || document.getElementById('cloud-card')) return;
    var card = document.createElement('div');
    card.id = 'cloud-card';
    card.className = 'panel cloud-card';
    card.setAttribute('data-set-group', 'data');
    var tabs = document.getElementById('settings-tabs');
    if(tabs && tabs.parentNode === v) v.insertBefore(card, tabs.nextSibling);
    else v.insertBefore(card, v.firstChild);
    var activeTab = v.querySelector('#settings-tabs .set-tab.active');
    if(activeTab && activeTab.dataset.setTab !== 'data') card.classList.add('hidden');
  }
  function renderCloudCard(){
    var card = document.getElementById('cloud-card');
    if(!card) return;
    if(!CFG.url){
      card.innerHTML = '<div class="cc-row"><span>☁️ 云同步：<b>未配置</b></span></div><div class="cc-sub">在代码中填入 Supabase 项目地址与 Key 并重新构建部署后，即可启用邮箱登录与云端备份（见部署指南）。</div>';
      return;
    }
    /* v11.6: 上次同步时间（localStorage 记录） */
    function lastSyncText(){
      try{
        var v = localStorage.getItem(syncStampKey());
        if(!v) return '';
        var d = new Date(v), s = Math.round((Date.now() - d) / 1000);
        if(s < 60) return '刚刚';
        if(s < 3600) return Math.round(s/60) + ' 分钟前';
        if(s < 86400) return Math.round(s/3600) + ' 小时前';
        return '昨天';
      }catch(e){ return ''; }
    }
    var syncInfo = '<div class="cc-row"><span>🔄 ' + (loadingCloud ? '正在同步' : (dirty && !dirtyInitialProbe) ? '有本机修改待同步' : '上次同步：<b>' + (lastSyncText() || '尚未同步') + '</b>') + '</span><button class="btn btn-ghost btn-sm" id="cc-sync" type="button">立即同步</button></div>';
    var html = '';
    if(sessionUser){
      html = '<div class="cc-row"><span>☁️ 已登录：<b>' + esc(sessionUser.email || sessionUser.id) + '</b></span><button class="btn btn-ghost btn-sm" id="cc-logout" type="button">退出登录</button></div><div class="cc-sub">只同步当前账号的进度。未登录时的本机数据单独保留；退出后可查看和导出。清缓存前请确认同步成功或导出备份。</div>' + syncInfo;
    } else {
      html = '<div class="cc-row"><span>☁️ 未登录（数据仅存本机）</span><button class="btn btn-primary btn-sm" id="cc-login" type="button">登录 / 注册</button></div><div class="cc-sub">登录后进度自动云端备份，换设备不丢失。</div>';
    }
    /* 2026-09-30：后端不可达时把「云端备份」的承诺说清楚，别让用户以为已经备份了 */
    if(cloudUp === false){
      html += '<div class="cc-sub">⚠️ 云端当前不可达（后端可能被暂停或维护中）。<b>本地数据不受影响</b>，建议先用「数据管理 → 导出备份」留一份。</div>';
    }
    card.innerHTML = html;
    var l = document.getElementById('cc-login'); if(l) l.addEventListener('click', openLoginModal);
    var o = document.getElementById('cc-logout'); if(o) o.addEventListener('click', doLogout);
    var sy = document.getElementById('cc-sync'); if(sy) sy.addEventListener('click', function(){ retryCount = 0; loadFromCloud(); });
  }

  /* ---------- 登录弹窗 ---------- */
  var authMode = 'login';
  var authInited = false;
  var pendingOpenModal = false;
  var _lmLastFocus = null;
  function openLoginModal(){
    if(!cloudReady()){
      if(!CFG.url){ toast('☁️ 云同步未配置：请先填入 Supabase 配置（见部署指南）'); return; }
      if(offlineShown && !navigator.onLine){ toast('☁️ 云同步服务不可用：当前网络无法加载服务，请联网后刷新'); return; }
      var alreadyLoading = !!sdkLoading;
      pendingOpenModal = true;
      toast('☁️ 正在加载云同步组件…');
      if(!alreadyLoading){
        ensureSupabaseSdk().then(function(ok){
          var shouldOpen = pendingOpenModal;
          pendingOpenModal = false;
          renderAuthUI(); renderCloudCard();
          if(ok){
            initAuth();
            probeCloud(function(){ renderAuthUI(); renderCloudCard(); });
            if(shouldOpen) openLoginModal();
          } else {
            toast('☁️ 云同步服务不可用：当前网络无法加载服务，请联网后刷新');
          }
        });
      }
      renderAuthUI();
      return;
    }
    var m = document.getElementById('login-modal');
    if(!m) return;
    _lmLastFocus = document.activeElement || null;
    m.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    setAuthMode('login');
    var msg = document.getElementById('lm-msg'); if(msg){ msg.textContent = ''; msg.className = 'auth-msg'; }
    var em = document.getElementById('lm-email'); if(em) em.focus();
  }
  function closeLoginModal(){
    var m = document.getElementById('login-modal');
    if(m) m.classList.add('hidden');
    if(typeof document.querySelector === 'function'){
      document.body.style.overflow = document.querySelector('.modal-mask:not(.hidden)') ? 'hidden' : '';
    } else {
      document.body.style.overflow = '';
    }
    if(_lmLastFocus && typeof _lmLastFocus.focus === 'function'){
      try{ _lmLastFocus.focus(); }catch(e){}
    }
    _lmLastFocus = null;
  }
  function setAuthMode(mode){
    authMode = mode;
    var tl = document.getElementById('lm-tab-login'), tr = document.getElementById('lm-tab-reg');
    var sub = document.getElementById('lm-submit'), ti = document.getElementById('lm-title');
    if(tl) tl.classList.toggle('active', mode === 'login');
    if(tr) tr.classList.toggle('active', mode === 'reg');
    if(sub) sub.textContent = mode === 'login' ? '登 录' : '注 册';
    if(ti) ti.textContent = mode === 'login' ? '👤 登录' : '📝 注册账号';
  }
  function lmMsg(text, ok){
    var msg = document.getElementById('lm-msg');
    if(!msg) return;
    msg.textContent = text;
    msg.className = 'auth-msg ' + (ok ? 'ok' : 'err');
  }
  async function doAuthSubmit(){
    var emailEl = document.getElementById('lm-email'), passEl = document.getElementById('lm-pass');
    var email = emailEl ? emailEl.value.trim() : '';
    var pass = passEl ? passEl.value : '';
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ lmMsg('请输入正确的邮箱地址', false); return; }
    if(pass.length < 6){ lmMsg('密码至少需要 6 位', false); return; }
    var c = getClient();
    if(!c){ lmMsg('云服务未就绪，请检查网络后重试', false); return; }
    var btn = document.getElementById('lm-submit');
    if(btn){ btn.disabled = true; btn.textContent = '请稍候…'; }
    try{
      if(authMode === 'login'){
        var r = await c.auth.signInWithPassword({ email: email, password: pass });
        if(r.error){
          lmMsg(r.error.message === 'Invalid login credentials' ? '邮箱或密码错误' : (r.error.message || '登录失败，请重试'), false);
        } else {
          closeLoginModal();
          toast('✅ 登录成功，正在读取当前账号进度');
        }
      } else {
        var r2 = await c.auth.signUp({ email: email, password: pass });
        if(r2.error){
          lmMsg(r2.error.message || '注册失败，请重试', false);
        } else if(r2.data && r2.data.session){
          closeLoginModal();
          toast('✅ 注册成功，已自动登录');
        } else {
          lmMsg('注册成功！验证邮件已发送到 ' + email + '，请查收后登录', true);
          setAuthMode('login');
        }
      }
    }catch(e){
      console.error('[cloud] auth error', e);
      lmMsg(netHint(e), false);
    }
    if(btn){ btn.disabled = false; btn.textContent = authMode === 'login' ? '登 录' : '注 册'; }
  }
  async function doForgot(){
    var emailEl = document.getElementById('lm-email');
    var email = emailEl ? emailEl.value.trim() : '';
    if(!email){ lmMsg('请先输入邮箱地址', false); return; }
    var c = getClient();
    if(!c) return;
    try{
      var r = await c.auth.resetPasswordForEmail(email);
      lmMsg(r && r.error ? (r.error.message || '发送失败') : '重置邮件已发送，请查收邮箱操作', !(r && r.error));
    }catch(e){ lmMsg(netHint(e), false); }
  }
  async function doLogout(){
    var c = getClient();
    if(!c) return;
    try{ await c.auth.signOut(); }catch(e){ console.error('[cloud] signOut', e); }
    /* SIGNED_OUT 事件里会更新 UI */
  }

  /* ---------- 按账号隔离的版本合并与条件同步 ---------- */
  function syncStampKey(){ return 'ielts-lastsync:user:' + (sessionUser ? sessionUser.id : 'guest'); }
  function active(token){ return !!sessionUser && token.generation === generation && token.userId === sessionUser.id; }
  function syncToken(){ return { userId: sessionUser.id, generation: generation }; }
  function isViewActive(name){
    var el = document.getElementById('view-' + name);
    return !el || el.classList.contains('active');
  }
  function refreshProgressUI(){
    if(typeof renderHeaderStats === 'function') renderHeaderStats();
    if(typeof applyAppearance === 'function') applyAppearance();
    if(typeof applyPracticePrefs === 'function' && !(typeof prac !== 'undefined' && prac)) applyPracticePrefs();
    if(typeof renderHome === 'function' && isViewActive('home')) renderHome();
    if(typeof renderStats === 'function' && isViewActive('stats')) renderStats();
    if(typeof renderSettings === 'function' && isViewActive('settings')) renderSettings();
    if(typeof renderLearn === 'function' && isViewActive('learn')) renderLearn();
    else if(typeof renderLearnList === 'function' && isViewActive('learn')) renderLearnList();
    if(typeof renderBooksShelf === 'function' && isViewActive('books')) renderBooksShelf();
    if(typeof renderBookWordList === 'function' && isViewActive('books')) renderBookWordList();
  }
  var origSaveState = (typeof saveState === 'function') ? saveState : function(){ return false; };
  function recordFallbackSyncOp(kind){
    if(window.__ieltsSyncOutbox || !sessionUser || typeof state === 'undefined' || !state) return;
    var nsKey = 'ielts-syn-trainer-v1:user:' + sessionUser.id;
    var snap = (state._progress || ProgressState.migrate(state)._progress);
    getFallbackOutbox().enqueue(nsKey, kind, ProgressState.clone ? ProgressState.clone(snap) : JSON.parse(JSON.stringify(snap)));
  }
  saveState = function(){
    var saved = origSaveState();
    if(saved === false) return false;
    saveRevision++;
    dirty = true;
    dirtyInitialProbe = false;
    retryCount = 0;
    recordFallbackSyncOp('delta');
    renderCloudCard();
    schedulePush();
    return true;
  };
  window.__ieltsProgressImported = function(){
    saveRevision++;
    dirty = true;
    dirtyInitialProbe = false;
    retryCount = 0;
    recordFallbackSyncOp('replace');
    renderCloudCard();
    schedulePush();
  };
  function schedulePush(){
    if(!sessionUser) return;
    clearTimeout(pushTimer);
    var token = syncToken();
    pushTimer = setTimeout(function(){ if(active(token)) pushNow(); }, 900);
  }
  function mergeState(cloud, local){ return ProgressState.merge(cloud, local); }
  function retrySync(token){
    if(!active(token) || retryCount >= MAX_RETRIES) return;
    clearTimeout(retryTimer);
    var delay = Math.min(1000 * Math.pow(2, retryCount++), 8000);
    retryTimer = setTimeout(function(){ if(!active(token)) return; retryTimer = null; pushNow(); }, delay);
  }
  function syncError(error, token){
    if(!active(token)) return;
    dirty = true;
    console.error('[cloud] sync failed', error && (error.code || error.name) || 'sync_error');
    var now = Date.now();
    if(now - lastPushErrAt > 15000){
      lastPushErrAt = now;
      toast('☁️ 尚未同步成功，本机数据已保留。联网后会重试，也可点「立即同步」或导出备份。');
    }
    retrySync(token);
  }
  function isIncrementalUnavailableError(err){
    if(!err) return false;
    var code = String(err.code || '');
    var msg = String(err.message || err.details || err.hint || '');
    if(code === 'PGRST205' || code === 'PGRST202' || code === '42P01' || code === '42883') return true;
    return /Could not find the (table|function)|relation .* does not exist|function .* does not exist|schema cache/i.test(msg);
  }
  function canIncrementalClient(c){
    if(!c || typeof c.from !== 'function' || typeof c.rpc !== 'function') return false;
    try{
      var q = c.from(OPS_TABLE);
      return !!(q && typeof q.select === 'function' && typeof q.eq === 'function' && typeof q.gt === 'function' && typeof q.order === 'function' && typeof q.limit === 'function');
    }catch(e){ return false; }
  }
  function validateOpPayload(kind, payload){
    if(!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('invalid_op_payload');
    var keys = Object.keys(payload);
    for(var i = 0; i < keys.length; i++){
      var k = keys[i];
      if(k !== 'version' && k !== 'cells' && k !== 'counters') throw new Error('invalid_op_payload_key');
    }
    if(kind !== 'delta' && payload.version !== 1) throw new Error('invalid_op_version');
    if(payload.version !== undefined && payload.version !== 1) throw new Error('invalid_op_version');
    if(payload.cells === undefined || !payload.cells || typeof payload.cells !== 'object' || Array.isArray(payload.cells)) throw new Error('invalid_op_cells');
    if(payload.counters === undefined || !payload.counters || typeof payload.counters !== 'object' || Array.isArray(payload.counters)) throw new Error('invalid_op_counters');
    if(typeof ProgressState.validateMeta === 'function'){
      ProgressState.validateMeta({ version: 1, cells: payload.cells, counters: payload.counters });
    } else if(kind !== 'delta'){
      ProgressState.materialize(payload);
    } else {
      ProgressState.materialize({ version: 1, cells: payload.cells, counters: payload.counters });
    }
    return payload;
  }
  function getFallbackOutbox(){
    var memOps = Object.create(null);
    var cursors = Object.create(null);
    return {
      list: async function(nsKey){ return (memOps[nsKey] || []).slice(); },
      enqueue: async function(nsKey, kind, payload){
        var op = { opId: 'vm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8), kind: kind, payload: payload };
        if(!memOps[nsKey]) memOps[nsKey] = [];
        if(kind === 'replace') memOps[nsKey] = [op];
        else memOps[nsKey].push(op);
        return op;
      },
      ack: async function(nsKey, opIds){
        if(!memOps[nsKey] || !Array.isArray(opIds)) return;
        var set = new Set(opIds);
        memOps[nsKey] = memOps[nsKey].filter(function(o){ return !set.has(o.opId); });
      },
      getCursor: async function(nsKey){ return cursors[nsKey] || { seq: 0, bootstrapped: false }; },
      setCursor: async function(nsKey, seq, bootstrapped){ cursors[nsKey] = { seq: seq, bootstrapped: !!bootstrapped }; }
    };
  }
  var fallbackOutbox = null;
  function getOutboxApi(){
    if(window.__ieltsSyncOutbox) return window.__ieltsSyncOutbox;
    if(!fallbackOutbox) fallbackOutbox = getFallbackOutbox();
    return fallbackOutbox;
  }
  async function runLegacyCasSync(token){
    var c = getClient();
    // A limited CAS loop prevents two devices from overwriting an unseen revision.
    // No unconditional upsert fallback: permission/schema errors must retain local data.
    for(var conflict = 0; conflict < 4; conflict++){
      if(!active(token)) return;
      var read = await c.from(TABLE).select('data, updated_at').eq('user_id', token.userId).maybeSingle();
      if(!active(token)) return;
      if(read && read.error) throw read.error;
      var row = read && read.data;
      var remote = row && row.data;
      if(typeof remote === 'string') remote = JSON.parse(remote);
      // A malformed remote record is an error, never an empty account to overwrite.
      if(row) ProgressState.validate(remote);
      if(row && !row.updated_at) throw new Error('missing_cloud_revision');
      var merged = remote ? mergeState(remote, state) : ProgressState.migrate(state);
      if(!acceptProgressState(merged, { fromCloud: true })) throw new Error('local_persistence_failed');
      if(!active(token)) return;
      refreshProgressUI();
      var revision = saveRevision;
      var snapshot = ProgressState.clone ? ProgressState.clone(state) : JSON.parse(JSON.stringify(state));
      var needsWrite = dirty || !row;
      if(!needsWrite){
        var migratedRemote = ProgressState.migrate(remote);
        needsWrite = !(ProgressState.sameVal ? ProgressState.sameVal(migratedRemote, snapshot) : (JSON.stringify(migratedRemote) === JSON.stringify(snapshot)));
      }
      if(!needsWrite){
        dirty = false;
        retryCount = 0;
        localStorage.setItem(syncStampKey(), new Date().toISOString());
        return;
      }
      var previous = row && row.updated_at ? new Date(row.updated_at).getTime() : 0;
      if(!Number.isFinite(previous)) throw new Error('invalid_cloud_revision');
      // Always advance the token; PostgreSQL can return a +00:00 offset and microseconds.
      var stamp = new Date(Math.max(Date.now(), previous + 1)).toISOString();
      var payload = { data: snapshot, updated_at: stamp };
      var write;
      if(row){
        if(!row.updated_at) throw new Error('missing_cloud_revision');
        write = await c.from(TABLE).update(payload).eq('user_id', token.userId).eq('updated_at', row.updated_at).select('updated_at');
      } else {
        payload.user_id = token.userId;
        write = await c.from(TABLE).insert(payload).select('updated_at');
      }
      if(!active(token)) return;
      if(write && write.error){
        if(write.error.code === '23505' || write.error.status === 409) continue;
        throw write.error;
      }
      var changed = write && write.data;
      if(!changed || (Array.isArray(changed) && !changed.length)) continue;
      if(revision !== saveRevision){ dirty = true; continue; }
      dirty = false;
      retryCount = 0;
      localStorage.setItem(syncStampKey(), new Date().toISOString());
      return;
    }
    throw new Error('cloud_revision_conflict');
  }
  async function runIncrementalSync(token){
    var c = getClient();
    var outbox = getOutboxApi();
    var nsKey = 'ielts-syn-trainer-v1:user:' + token.userId;
    var cursor = await outbox.getCursor(nsKey);
    if(!active(token)) return;
    var scanCursor = (cursor && Number.isSafeInteger(cursor.seq) && cursor.seq >= 0) ? cursor.seq : 0;
    var bootstrapped = !!(cursor && cursor.bootstrapped);
    var defaultsMigrated = ProgressState.migrate(ProgressState.defaults());

    for(var round = 0; round < 32; round++){
      if(!active(token)) return;
      var latestCur = await outbox.getCursor(nsKey);
      if(!active(token)) return;
      if(latestCur && Number.isSafeInteger(latestCur.seq) && latestCur.seq > scanCursor){
        scanCursor = latestCur.seq;
      }
      var pulledOps = [];
      var pulledOpIds = [];
      while(true){
        var res = await c.from(OPS_TABLE)
          .select('seq,op_id,kind,payload')
          .eq('user_id', token.userId)
          .gt('seq', scanCursor)
          .order('seq', { ascending: true })
          .limit(OPS_BATCH_PULL);
        if(!active(token)) return;
        if(res && res.error){
          if(!hasUsedOps && incrementalMode === 'auto' && isIncrementalUnavailableError(res.error)){
            incrementalMode = 'legacy';
            return await runLegacyCasSync(token);
          }
          throw res.error;
        }
        var batch = (res && Array.isArray(res.data)) ? res.data : null;
        if(!batch) throw new Error('invalid_ops_response');
        incrementalMode = 'ops';
        hasUsedOps = true;
        for(var i = 0; i < batch.length; i++){
          var row = batch[i];
          if(!row || !Number.isSafeInteger(row.seq) || row.seq <= scanCursor || typeof row.op_id !== 'string' || !row.op_id){
            throw new Error('invalid_op_row');
          }
          if(row.kind !== 'delta' && row.kind !== 'replace' && row.kind !== 'bootstrap'){
            throw new Error('invalid_op_kind');
          }
          var opPayload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
          validateOpPayload(row.kind, opPayload);
          pulledOps.push({ seq: row.seq, opId: row.op_id, kind: row.kind, payload: opPayload });
          pulledOpIds.push(row.op_id);
          scanCursor = row.seq;
        }
        if(batch.length < OPS_BATCH_PULL) break;
      }

      var hasBootstrapOrReplace = pulledOps.some(function(o){ return o.kind === 'bootstrap' || o.kind === 'replace'; });
      var legacyMigrated = null;
      if(!bootstrapped && !hasBootstrapOrReplace){
        var legacyRead = await c.from(TABLE).select('data, updated_at').eq('user_id', token.userId).maybeSingle();
        if(!active(token)) return;
        if(legacyRead && legacyRead.error && !isIncrementalUnavailableError(legacyRead.error)){
          throw legacyRead.error;
        }
        var lrow = legacyRead && legacyRead.data;
        if(lrow && lrow.data != null){
          var lremote = typeof lrow.data === 'string' ? JSON.parse(lrow.data) : lrow.data;
          ProgressState.validate(lremote);
          legacyMigrated = ProgressState.migrate(lremote);
        }
      }

      var working = ProgressState.migrate(state);
      var remoteOnly = legacyMigrated ? ProgressState.migrate(legacyMigrated) : ProgressState.migrate(ProgressState.defaults());
      if(legacyMigrated){
        working = ProgressState.merge(legacyMigrated, working);
      }
      for(var j = 0; j < pulledOps.length; j++){
        var op = pulledOps[j];
        if(op.kind === 'delta'){
          if(!working._progress) working = ProgressState.migrate(working);
          ProgressState.mergeMetaInto(working._progress, op.payload);
          working = ProgressState.materialize(working._progress);
          ProgressState.mergeMetaInto(remoteOnly._progress, op.payload);
          remoteOnly = ProgressState.materialize(remoteOnly._progress);
        } else {
          var mat = ProgressState.materialize(op.payload);
          working = ProgressState.merge(working, mat);
          remoteOnly = ProgressState.merge(remoteOnly, mat);
        }
      }

      if(pulledOps.length > 0 || legacyMigrated){
        if(!acceptProgressState(working, { fromCloud: true })) throw new Error('local_persistence_failed');
        if(!active(token)) return;
        refreshProgressUI();
      }
      if(pulledOpIds.length > 0){
        await outbox.ack(nsKey, pulledOpIds);
        if(!active(token)) return;
      }
      if(!bootstrapped){
        var curPending = await outbox.list(nsKey);
        if(!active(token)) return;
        var expectedFromCloudAndOutbox = ProgressState.migrate(remoteOnly);
        var hasBootstrapPending = false;
        for(var k = 0; k < curPending.length; k++){
          var pOp = curPending[k];
          if(pOp && (pOp.kind === 'replace' || pOp.kind === 'bootstrap')){
            hasBootstrapPending = true;
            expectedFromCloudAndOutbox = ProgressState.merge(expectedFromCloudAndOutbox, ProgressState.materialize(pOp.payload));
          } else if(pOp && pOp.kind === 'delta' && pOp.payload){
            ProgressState.mergeMetaInto(expectedFromCloudAndOutbox._progress, pOp.payload);
            expectedFromCloudAndOutbox = ProgressState.materialize(expectedFromCloudAndOutbox._progress);
          }
        }
        var hasUnsyncedPreUpgrade = !(ProgressState.sameVal
          ? ProgressState.sameVal(expectedFromCloudAndOutbox, working)
          : JSON.stringify(expectedFromCloudAndOutbox) === JSON.stringify(working));
        var needLegacySeed = (pulledOps.length === 0 && legacyMigrated && !hasBootstrapPending &&
          !(ProgressState.sameVal ? ProgressState.sameVal(working, defaultsMigrated) : false));
        if((hasUnsyncedPreUpgrade || needLegacySeed) && working._progress){
          await outbox.enqueue(nsKey, 'bootstrap', ProgressState.clone ? ProgressState.clone(working._progress) : working._progress);
          if(!active(token)) return;
        }
        bootstrapped = true;
      }
      await outbox.setCursor(nsKey, scanCursor, bootstrapped);
      if(!active(token)) return;

      var pending = await outbox.list(nsKey);
      if(!active(token)) return;
      var revision = saveRevision;
      if(!pending.length){
        if(revision !== saveRevision){ dirty = true; continue; }
        dirty = false;
        retryCount = 0;
        localStorage.setItem(syncStampKey(), new Date().toISOString());
        return;
      }

      var needsPullBeforeFinish = false;
      var pushRounds = 0;
      while(pending.length && pushRounds < 32){
        pushRounds++;
        var chunk = [];
        var chunkBytes = 0;
        for(var pi = 0; pi < pending.length && chunk.length < OPS_BATCH_PUSH; pi++){
          var pItem = pending[pi];
          var itemBytes = 0;
          try{ itemBytes = estimateUtf8Bytes(JSON.stringify({ op_id: pItem.opId, kind: pItem.kind, payload: pItem.payload })); }
          catch(e){ itemBytes = 0; }
          if(chunk.length > 0 && chunkBytes + itemBytes > OPS_BATCH_PUSH_MAX_BYTES) break;
          chunk.push(pItem);
          chunkBytes += itemBytes;
        }
        var rpcRes = await c.rpc(OPS_RPC, {
          p_ops: chunk.map(function(o){
            return { op_id: o.opId, kind: o.kind, payload: o.payload };
          })
        });
        if(!active(token)) return;
        if(rpcRes && rpcRes.error){
          if(!hasUsedOps && incrementalMode === 'auto' && isIncrementalUnavailableError(rpcRes.error)){
            incrementalMode = 'legacy';
            return await runLegacyCasSync(token);
          }
          throw rpcRes.error;
        }
        var rdata = rpcRes && rpcRes.data;
        if(!rdata || !Array.isArray(rdata.acked)) throw new Error('invalid_rpc_response');
        incrementalMode = 'ops';
        hasUsedOps = true;
        var ackedSet = new Set(rdata.acked);
        var allChunkAcked = chunk.every(function(o){ return ackedSet.has(o.opId); });
        if(rdata.acked.length > 0){
          await outbox.ack(nsKey, rdata.acked);
          if(!active(token)) return;
        }
        if(!allChunkAcked){
          throw new Error('incomplete_rpc_ack');
        }
        if(rdata.min_new_seq == null){
          if(Number.isSafeInteger(rdata.head_seq) && rdata.head_seq > scanCursor){
            needsPullBeforeFinish = true;
            break;
          }
        } else if(Number.isSafeInteger(rdata.min_new_seq) && Number.isSafeInteger(rdata.max_new_seq) && rdata.min_new_seq === scanCursor + 1){
          scanCursor = rdata.max_new_seq;
          await outbox.setCursor(nsKey, scanCursor, bootstrapped);
          if(!active(token)) return;
        } else {
          needsPullBeforeFinish = true;
          break;
        }
        pending = await outbox.list(nsKey);
        if(!active(token)) return;
      }

      if(needsPullBeforeFinish || revision !== saveRevision || pending.length > 0){
        dirty = true;
        continue;
      }
      var finalPending = await outbox.list(nsKey);
      if(!active(token)) return;
      if(finalPending.length > 0 || revision !== saveRevision){
        dirty = true;
        continue;
      }
      dirty = false;
      retryCount = 0;
      localStorage.setItem(syncStampKey(), new Date().toISOString());
      return;
    }
    throw new Error('cloud_sync_round_limit');
  }
  async function runSync(token){
    if(window.__ieltsStorageReady){
      await window.__ieltsStorageReady;
      if(!active(token)) return;
    }
    var nsKey = 'ielts-syn-trainer-v1:user:' + token.userId;
    if(typeof window.__ieltsWaitNamespaceReady === 'function'){
      await window.__ieltsWaitNamespaceReady(nsKey);
      if(!active(token)) return;
    }
    var c = getClient();
    if(incrementalMode === 'legacy' || !canIncrementalClient(c)){
      incrementalMode = 'legacy';
      return await runLegacyCasSync(token);
    }
    return await runIncrementalSync(token);
  }
  function synchronize(){
    var c = getClient();
    if(!c || !sessionUser) return Promise.resolve(false);
    if(syncFlight) return syncFlight.promise;
    clearTimeout(pushTimer); pushTimer = null;
    clearTimeout(retryTimer); retryTimer = null;
    var token = syncToken();
    var flight = { token: token, promise: null };
    syncFlight = flight;
    loadingCloud = true;
    renderCloudCard();
    flight.promise = runSync(token).then(function(){
      if(!active(token)) return false;
      toast('☁️ 当前账号进度已同步');
      return true;
    }).catch(function(error){ syncError(error, token); return false; }).finally(function(){
      if(syncFlight !== flight) return;
      syncFlight = null;
      loadingCloud = false;
      renderCloudCard();
      // A save after the last acknowledged snapshot must not be lost.
      if(dirty && !retryTimer && retryCount < MAX_RETRIES && active(token)) schedulePush();
    });
    return flight.promise;
  }
  function pushNow(){ return synchronize(); }
  function loadFromCloud(){ return synchronize(); }
  function onAuth(event, session){
    authSerial++;
    var nextUser = session ? session.user : null;
    var previousId = sessionUser && sessionUser.id;
    var nextId = nextUser && nextUser.id;
    if(previousId !== nextId){
      // Persistence keys, queued callbacks and UI learning sessions share this boundary.
      generation++;
      clearTimeout(pushTimer); pushTimer = null;
      clearTimeout(retryTimer); retryTimer = null;
      syncFlight = null; loadingCloud = false; retryCount = 0;
      if(typeof cancelLearningSession === 'function') cancelLearningSession();
      if(!switchProgressNamespace(nextId || null)){
        if(!previousId){
          sessionUser = null;
          dirty = false;
          window.__CURRENT_USER_EMAIL__ = '';
          var cl = getClient();
          if(cl && cl.auth && typeof cl.auth.signOut === 'function'){
            try{ Promise.resolve(cl.auth.signOut()).catch(function(){}); }catch(e){}
          }
        }
        toast('无法切换当前账号的本机数据，请先导出备份或重试存储保存。');
        renderAuthUI(); renderCloudCard();
        return;
      }
      incrementalMode = 'auto'; hasUsedOps = false;
      dirty = !!nextId;
      dirtyInitialProbe = !!nextId;
      if(nextId){
        var nextNs = 'ielts-syn-trainer-v1:user:' + nextId;
        var probeGen = generation;
        getOutboxApi().list(nextNs).then(function(list){
          if(generation === probeGen && sessionUser && sessionUser.id === nextId && list && list.length){
            dirtyInitialProbe = false;
            renderCloudCard();
          }
        }).catch(function(){});
      }
      saveRevision++;
      if(typeof sett === 'function'){
        var bk = (sett() && sett().book) || 'all';
        if(typeof learnBook !== 'undefined') learnBook = bk;
        if(typeof flashBook !== 'undefined') flashBook = bk;
        if(typeof pBook !== 'undefined') pBook = bk;
      }
    }
    sessionUser = nextUser;
    try{
      if(sessionUser) localStorage.setItem('ielts-cloud-active-session', '1');
      else localStorage.removeItem('ielts-cloud-active-session');
    }catch(e){}
    window.__CURRENT_USER_EMAIL__ = sessionUser ? (sessionUser.email || '') : '';
    if(sessionUser){
      var token = syncToken();
      setTimeout(function(){ if(active(token)) loadFromCloud(); }, 250);
      var si = document.getElementById('learn-search');
      var em = sessionUser.email || '';
      if(si && si.value && em && si.value.trim().toLowerCase() === em.toLowerCase()){
        si.value = '';
        if(typeof learnQuery !== 'undefined') learnQuery = '';
      }
    }
    refreshProgressUI();
    renderAuthUI(); renderCloudCard();
  }
  function initAuth(){
    if(authInited) return;
    var c = getClient();
    if(!c) return;
    try{
      authInited = true;
      c.auth.onAuthStateChange(function(event, session){
        if(event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED'){
          onAuth(event, session);
        } else if(event === 'SIGNED_OUT'){
          onAuth(event, null);
        }
      });
      var serial = authSerial;
      c.auth.getSession().then(function(res){
        if(serial === authSerial && res && res.data && res.data.session) onAuth('INITIAL_SESSION', res.data.session);
      }).catch(function(e){ console.error('[cloud] getSession', e); });
    }catch(e){ authInited = false; console.error('[cloud] initAuth', e); }
  }
  function bindModalEvents(){
    var mc = document.getElementById('lm-close');
    if(mc) mc.addEventListener('click', closeLoginModal);
    var mm = document.getElementById('login-modal');
    if(mm) mm.addEventListener('click', function(e){ if(e.target && e.target.id === 'login-modal') closeLoginModal(); });
    var tl = document.getElementById('lm-tab-login'); if(tl) tl.addEventListener('click', function(){ setAuthMode('login'); });
    var tr = document.getElementById('lm-tab-reg'); if(tr) tr.addEventListener('click', function(){ setAuthMode('reg'); });
    var sub = document.getElementById('lm-submit'); if(sub) sub.addEventListener('click', doAuthSubmit);
    var fg = document.getElementById('lm-forgot'); if(fg) fg.addEventListener('click', doForgot);
    var pp = document.getElementById('lm-pass');
    if(pp) pp.addEventListener('keydown', function(e){
      if(e.isComposing || e.keyCode === 229) return;
      if(e.key === 'Enter') doAuthSubmit();
    });
    var ee = document.getElementById('lm-email');
    if(ee) ee.addEventListener('keydown', function(e){
      if(e.isComposing || e.keyCode === 229) return;
      if(e.key === 'Enter'){ var p = document.getElementById('lm-pass'); if(p) p.focus(); }
    });
    document.addEventListener('keydown', function(e){
      var lm = document.getElementById('login-modal');
      if(!lm || lm.classList.contains('hidden')) return;
      if(e.isComposing || e.keyCode === 229) return;
      if(e.key === 'Escape'){ closeLoginModal(); return; }
      if(e.key === 'Tab'){
        var focusables = Array.prototype.filter.call(
          lm.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
          function(el){ return !el.disabled && el.offsetParent !== null; }
        );
        if(!focusables.length) return;
        var first = focusables[0], last = focusables[focusables.length - 1];
        if(e.shiftKey){
          if(document.activeElement === first || !lm.contains(document.activeElement)){
            e.preventDefault(); last.focus();
          }
        } else {
          if(document.activeElement === last || !lm.contains(document.activeElement)){
            e.preventDefault(); first.focus();
          }
        }
      }
    });
  }

  /* v11.6: 切回前台时自动拉取云端合并（30s 节流；合并规则按 mergeState 无损处理） */
  var lastAutoSyncAt = 0;
  document.addEventListener('visibilitychange', function(){
    if(document.hidden){
      if(dirty && sessionUser && cloudReady()) pushNow();
      return;
    }
    if(!sessionUser || !cloudReady()) return;
    var now = Date.now();
    if(now - lastAutoSyncAt < 30000) return;
    lastAutoSyncAt = now;
    loadFromCloud();
  });
  window.addEventListener('pagehide', function(){
    if(dirty && sessionUser && cloudReady()) pushNow();
  });
  window.addEventListener('online', function(){
    offlineShown = false;
    sdkLoadFailed = false;
    if(CFG.url && CFG.anon){
      probeCloud(function(){ renderAuthUI(); renderCloudCard(); });
    } else {
      renderAuthUI(); renderCloudCard();
    }
    if(!sessionUser) return;
    retryCount = 0;
    clearTimeout(retryTimer); retryTimer = null;
    loadFromCloud();
  });

  function init(){
    ensureTopbarUI();
    ensureCloudCard();
    bindModalEvents();
    renderAuthUI();
    renderCloudCard();
    function boot(){
      ensureTopbarUI(); ensureCloudCard(); renderAuthUI(); renderCloudCard();
      if(cloudReady()){
        probeCloud(function(){ renderAuthUI(); renderCloudCard(); });
        initAuth();
      } else if(CFG.url && hasStoredAuthSession()){
        ensureSupabaseSdk().then(function(ok){
          var shouldOpen = pendingOpenModal;
          pendingOpenModal = false;
          if(ok){
            probeCloud(function(){ renderAuthUI(); renderCloudCard(); });
            initAuth();
            if(shouldOpen) openLoginModal();
          } else {
            offlineShown = true;
            if(shouldOpen) toast('☁️ 云同步服务不可用：当前网络无法加载服务，请联网后刷新');
          }
          renderAuthUI(); renderCloudCard();
        });
      }
    }
    if(document.readyState === 'loading'){
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
  init();
})();
