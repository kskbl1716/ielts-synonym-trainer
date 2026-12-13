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
  var client = null;
  var sessionUser = null;
  var pushTimer = null;
  var loadingCloud = false;
  var generation = 0;
  var syncFlight = null;
  var dirty = false;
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
    var syncInfo = '<div class="cc-row"><span>🔄 ' + (loadingCloud ? '正在同步' : dirty ? '有本机修改待同步' : '上次同步：<b>' + (lastSyncText() || '尚未同步') + '</b>') + '</span><button class="btn btn-ghost btn-sm" id="cc-sync" type="button">立即同步</button></div>';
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
  saveState = function(){
    var saved = origSaveState();
    if(saved === false) return false;
    saveRevision++;
    dirty = true;
    retryCount = 0;
    schedulePush();
    return true;
  };
  window.__ieltsProgressImported = function(){
    saveRevision++;
    dirty = true;
    retryCount = 0;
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
  async function runSync(token){
    if(window.__ieltsStorageReady){
      await window.__ieltsStorageReady;
      if(!active(token)) return;
    }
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
      var merged = remote ? mergeState(remote, state) : ProgressState.migrate(state);
      if(!acceptProgressState(merged)) throw new Error('local_persistence_failed');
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
  function synchronize(){
    var c = getClient();
    if(!c || !sessionUser) return Promise.resolve(false);
    if(syncFlight) return syncFlight.promise;
    clearTimeout(pushTimer);
    clearTimeout(retryTimer);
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
        sessionUser = null;
        dirty = false;
        window.__CURRENT_USER_EMAIL__ = '';
        var cl = getClient();
        if(cl && cl.auth && typeof cl.auth.signOut === 'function'){
          try{ Promise.resolve(cl.auth.signOut()).catch(function(){}); }catch(e){}
        }
        toast('无法读取当前账号的本机数据，请导出备份后重试；没有上传其他账号数据。');
        renderAuthUI(); renderCloudCard();
        return;
      }
      dirty = !!nextId;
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
    if(pp) pp.addEventListener('keydown', function(e){ if(e.key === 'Enter') doAuthSubmit(); });
    var ee = document.getElementById('lm-email');
    if(ee) ee.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ var p = document.getElementById('lm-pass'); if(p) p.focus(); } });
    document.addEventListener('keydown', function(e){
      if(e.key !== 'Escape') return;
      var lm = document.getElementById('login-modal');
      if(lm && !lm.classList.contains('hidden')) closeLoginModal();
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
