/* ================= v2: 单词详情弹窗 ================= */
/* v11.7perf: 静态索引缓存（WORDS 构建后不变，一次性建立，替代重复全量 filter/find） */
var WORDS_BY_W = Object.create(null);
var _bookWordsCache = Object.create(null);
var _zoneCount = { l: 0, w: 0 };
var _lvCount = { '1': 0, '2': 0, '3': 0 };
var _topicCount = Object.create(null);
var _rootTotal = 0;
function lookupWordMeta(w){
  if(WORDS_BY_W && Object.prototype.hasOwnProperty.call(WORDS_BY_W, w)) return WORDS_BY_W[w];
  if(typeof LEX_INDEX_BY_W === 'object' && LEX_INDEX_BY_W && Object.prototype.hasOwnProperty.call(LEX_INDEX_BY_W, w)) return LEX_INDEX_BY_W[w];
  return null;
}
function wordQueryText(w){
  if(!w) return '';
  if(w._q === undefined) w._q = [w.w, w.c, (w.s||[]).join('\n'), w.e||'', w.rt||'', w.af||'', w.d||'', w.note||'', w.mn||'', w.pos||''].join('\n').toLowerCase();
  return w._q;
}
function applyBaseCountsFromMeta(){
  if(typeof LEXICON_META === 'object' && LEXICON_META){
    _zoneCount = Object.assign({ l: 0, w: 0 }, LEXICON_META.zoneCount || {});
    _lvCount = Object.assign({ '1': 0, '2': 0, '3': 0 }, LEXICON_META.lvCount || {});
    _topicCount = Object.assign(Object.create(null), LEXICON_META.topicCount || {});
    _rootTotal = LEXICON_META.rootTotal || 0;
    if(typeof _rootCache !== 'undefined') _rootCache = Array.isArray(LEXICON_META.rootChips) ? LEXICON_META.rootChips.map(x=>x.slice()) : null;
  }
}
(function(){
  applyBaseCountsFromMeta();
  WORDS.forEach(function(w){
    if(w && w.w && !/^(__proto__|constructor|prototype)$/.test(w.w)) WORDS_BY_W[w.w] = w;
    if(!(typeof LEXICON_META === 'object' && LEXICON_META && LEXICON_META.total)){
      if(w.z === 'l') _zoneCount.l++; else if(w.z === 'w') _zoneCount.w++;
      if(_lvCount[String(w.lv)] !== undefined) _lvCount[String(w.lv)]++;
      if(w.t) _topicCount[w.t] = (_topicCount[w.t] || 0) + 1;
      if(w.rt) _rootTotal++;
    }
  });
})();
function dictOf(w){ return Object.prototype.hasOwnProperty.call(DICT, w) ? DICT[w] : null; }
function hasWordDetail(w){ return !!(dictOf(w) || Object.prototype.hasOwnProperty.call(WORDS_BY_W, w) || (typeof LEX_INDEX_BY_W==='object' && LEX_INDEX_BY_W && Object.prototype.hasOwnProperty.call(LEX_INDEX_BY_W, w))); }
function syncModalScrollLock(){ document.body.style.overflow = document.querySelector('.modal-mask:not(.hidden)') ? 'hidden' : ''; }
function sentenceSpeakButton(sentence, id){
  // 背诵卡先创建隐藏按钮，再随当前单词填入例句。
  if(!sentence && !id) return '';
  return '<button class="icon-btn sentence-speak'+(sentence?'':' hidden')+'"'+(id?' id="'+id+'"':'')+' data-speak="'+escapeHtml(sentence||'')+'" type="button" aria-label="朗读例句" title="朗读例句">🔊 例句</button>';
}
var _modalTargetWord = '', _modalLoadedWord = '';
function buildWordDetailParts(word){
  const entry = Object.prototype.hasOwnProperty.call(WORDS_BY_W, word) ? WORDS_BY_W[word] : null;
  const d = dictOf(word);
  const ipa = (d && d[0]) || (entry && entry.p) || '';
  const pos = (d && d[1]) || (entry && entry.pos) || '';
  const def = (d && d[2]) || (entry && entry.d) || '';
  const cn = entry ? entry.c : (d && d[3] ? d[3] : '');
  const headHtml =
    '<div class="wm-w">'+escapeHtml(word)+'</div>'+
    (ipa?'<span class="wm-ipa">'+escapeHtml(ipa)+'</span>':'')+
    (pos?'<span class="wm-pos">'+escapeHtml(pos)+'</span>':'')+
    '<button class="icon-btn wm-speak" data-speak="'+escapeHtml(word)+'">🔊 发音</button>';
  let synChips = '';
  if(entry){
    const _syns = Array.isArray(entry.s) ? entry.s : [];
    synChips = _syns.map(s=>{
      const has = hasWordDetail(s);
      return '<button class="syn-chip'+(has?' linkable':'')+'" data-w="'+escapeHtml(s)+'" data-speak="'+escapeHtml(s)+'">'+escapeHtml(s)+(has?' 📖':'')+'</button>';
    }).join('');
  }
  let bodyHtml = '';
  if(cn) bodyHtml += '<div class="wm-sec"><div class="wm-sec-t">中文释义</div><div class="wm-cn">'+escapeHtml(cn)+'</div></div>';
  if(def) bodyHtml += '<div class="wm-sec"><div class="wm-sec-t">英文释义</div><div class="wm-def">'+escapeHtml(def)+'</div></div>';
  if(entry && (entry.rt||entry.af||entry.mn)) bodyHtml += '<div class="wm-sec"><div class="wm-sec-t">🔤 词根词缀</div><div class="wm-root">'+(entry.rt?'<div class="wm-rt">'+escapeHtml(entry.rt)+'</div>':'')+(entry.af?'<div class="wm-af">'+escapeHtml(entry.af)+'</div>':'')+(entry.mn?'<div class="wm-mn">💡 '+escapeHtml(entry.mn)+'</div>':'')+'</div></div>';
  if(entry && Array.isArray(entry.s) && entry.s.length) bodyHtml += '<div class="wm-sec"><div class="wm-sec-t">同义替换（点击发音 · 📖 可看详情）</div><div class="wm-syns">'+synChips+'</div></div>';
  if(entry && entry.note) bodyHtml += '<div class="wm-sec"><div class="wm-sec-t">🔀 近义词辨析</div><div class="wm-note">'+escapeHtml(entry.note)+'</div></div>';
  if(entry && entry.e) bodyHtml += '<div class="wm-sec"><div class="wm-sec-t">例句<button class="icon-btn wm-say" data-speak="'+escapeHtml(entry.e)+'" type="button">🔊 朗读</button></div><p class="wc-ex">'+highlight(entry.e, entry.k)+'</p></div>';
  if(entry && (!Array.isArray(entry.s) || !entry.s.length)) bodyHtml += '<div class="wm-sec"><div class="wm-sec-t">学习方式</div><div class="wm-note">可背诵、听写和练习词义；本词尚未收录适用于替换练习的近义表达。</div></div>';
  if(entry) bodyHtml += '<div class="wm-meta">'+topicName(entry.t)+lvBadge(entry)+masteryBadge(entry)+
    (entry.rt?'<span class="wm-root-tag">🔤 '+escapeHtml(entry.rt)+'</span>':'')+
    '<div class="wm-books">'+(entry.b||['default']).map(bid=>'<button class="book-tag" data-book="'+escapeHtml(bid)+'">'+escapeHtml(bookName(bid))+'</button>').join('')+'</div></div>';
  return { entry, d, headHtml, bodyHtml };
}
function _syncWordDetailButtons(wbEl, starEl, word){
  if(wbEl){ wbEl.dataset.w = word; wbEl.textContent = state.wordbook.includes(word) ? '★ 已在生词本' : '☆ 加入生词本'; }
  if(starEl){ starEl.dataset.w = word; starEl.textContent = isStarred(word) ? '⭐ 已收藏' : '☆ 收藏'; }
}
function _isExpandedDesktop(){
  return typeof window.matchMedia === 'function' &&
    window.matchMedia('(min-width:1024px)').matches &&
    document.documentElement.dataset.layout !== 'mobile';
}
var _dpTargetWord = '', _dpLoadedWord = '', _dpReqGen = 0, _dpLastTrigger = null;
function _syncLearnSelectedCard(){
  const pane = $('#learn-detail-pane');
  const active = pane && !pane.classList.contains('hidden') ? _dpTargetWord : '';
  document.querySelectorAll('#learn-list .word-card').forEach(el=>{
    const hit = !!(active && el.dataset.w === active);
    el.classList.toggle('is-selected', hit);
    if(hit) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
  });
}
function closeLearnSideDetail(restoreFocus){
  const prevWord = _dpTargetWord;
  _dpReqGen++;
  _dpTargetWord = ''; _dpLoadedWord = '';
  const pane = $('#learn-detail-pane'), split = $('#learn-split');
  if(pane) pane.classList.add('hidden');
  if(split) split.classList.remove('has-detail');
  _syncLearnSelectedCard();
  if(restoreFocus){
    let target = (_dpLastTrigger && typeof _dpLastTrigger.focus === 'function' && document.body.contains(_dpLastTrigger)) ? _dpLastTrigger : null;
    if(!target && prevWord){
      const esc = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(prevWord) : prevWord.replace(/["\\]/g, '\\$&');
      target = document.querySelector('#learn-list .word-card[data-w="'+esc+'"]');
    }
    if(target && typeof target.focus === 'function'){
      try{ target.focus(); }catch(e){}
    }
  }
  _dpLastTrigger = null;
}
function openLearnSideDetail(word, triggerEl){
  const pane = $('#learn-detail-pane'), split = $('#learn-split');
  if(!pane || !split || !_isExpandedDesktop()){ openWordDetail(word); return; }
  const gen = ++_dpReqGen;
  _dpTargetWord = word;
  if(triggerEl) _dpLastTrigger = triggerEl;
  const parts = buildWordDetailParts(word);
  if(!parts.entry && _dpLoadedWord !== word && typeof ensureWordLoaded === 'function' && !(typeof lexiconAllLoaded === 'function' && lexiconAllLoaded())){
    const idxMeta = lookupWordMeta(word);
    $('#dp-head').innerHTML = parts.headHtml;
    $('#dp-body').innerHTML = (parts.d && parts.d[2] ? '<div class="wm-sec"><div class="wm-sec-t">英文释义</div><div class="wm-def">'+escapeHtml(parts.d[2])+'</div></div>' : '') +
      '<div class="wm-sec"><div class="wm-note">'+(idxMeta ? '⏳ 正在按需加载该词所在词书分片…' : '⏳ 正在查询词典与词库分片…')+'</div></div>';
    _syncWordDetailButtons($('#dp-wb'), $('#dp-star'), word);
    pane.classList.remove('hidden'); split.classList.add('has-detail');
    _syncLearnSelectedCard();
    Promise.all([
      ensureWordLoaded(word),
      typeof ensureDictLoaded === 'function' ? ensureDictLoaded() : Promise.resolve({ok:true})
    ]).then(([wr, dr])=>{
      if(gen !== _dpReqGen || pane.classList.contains('hidden') || _dpTargetWord !== word) return;
      _dpLoadedWord = word;
      if(Object.prototype.hasOwnProperty.call(WORDS_BY_W, word) || dictOf(word)){
        openLearnSideDetail(word);
      } else {
        const offline = (wr && !wr.ok) || (dr && !dr.ok);
        $('#dp-body').innerHTML = '<div class="wm-sec"><div class="wm-note">'+(offline ? '⚠️ 当前处于离线状态且该词所在词书或词典尚未缓存，请联网后再试。' : '暂未收录该词条的详细释义。')+'</div></div>';
      }
    }).catch(()=>{
      if(gen !== _dpReqGen || pane.classList.contains('hidden') || _dpTargetWord !== word) return;
      _dpLoadedWord = word;
      $('#dp-body').innerHTML = '<div class="wm-sec"><div class="wm-note">⚠️ 词条加载失败，请检查网络后重试。</div></div>';
    });
    return;
  }
  _dpLoadedWord = '';
  $('#dp-head').innerHTML = parts.headHtml;
  $('#dp-body').innerHTML = parts.bodyHtml;
  _syncWordDetailButtons($('#dp-wb'), $('#dp-star'), word);
  pane.classList.remove('hidden');
  split.classList.add('has-detail');
  _syncLearnSelectedCard();
}
var _wmLastFocus = null;
function openWordDetail(word){
  if(window.__progressLocked) return;
  const identity = progressIdentity;
  const modalEl = $('#word-modal');
  if(modalEl && modalEl.classList.contains('hidden')){
    _wmLastFocus = document.activeElement || null;
  }
  _modalTargetWord = word;
  const parts = buildWordDetailParts(word);
  if(!parts.entry && _modalLoadedWord !== word && typeof ensureWordLoaded === 'function' && !(typeof lexiconAllLoaded === 'function' && lexiconAllLoaded())){
    const idxMeta = lookupWordMeta(word);
    $('#wm-word-head').innerHTML = parts.headHtml;
    $('#wm-body').innerHTML = (parts.d && parts.d[2] ? '<div class="wm-sec"><div class="wm-sec-t">英文释义</div><div class="wm-def">'+escapeHtml(parts.d[2])+'</div></div>' : '') +
      '<div class="wm-sec"><div class="wm-note">'+(idxMeta ? '⏳ 正在按需加载该词所在词书分片…' : '⏳ 正在查询词典与词库分片…')+'</div></div>';
    _syncWordDetailButtons($('#wm-wb'), $('#wm-star'), word);
    modalEl.classList.remove('hidden');
    syncModalScrollLock();
    const mc = $('#wm-close'); if(mc && (!modalEl.contains(document.activeElement))){ try{ mc.focus(); }catch(e){} }
    Promise.all([
      ensureWordLoaded(word),
      typeof ensureDictLoaded === 'function' ? ensureDictLoaded() : Promise.resolve({ok:true})
    ]).then(([wr, dr])=>{
      if(identity !== progressIdentity || $('#word-modal').classList.contains('hidden') || _modalTargetWord !== word) return;
      _modalLoadedWord = word;
      if(Object.prototype.hasOwnProperty.call(WORDS_BY_W, word) || dictOf(word)){
        openWordDetail(word);
      } else {
        const offline = (wr && !wr.ok) || (dr && !dr.ok);
        $('#wm-body').innerHTML = '<div class="wm-sec"><div class="wm-note">'+(offline ? '⚠️ 当前处于离线状态且该词所在词书或词典尚未缓存，请联网后再试。' : '暂未收录该词条的详细释义。')+'</div></div>';
      }
    }).catch(()=>{
      if(identity !== progressIdentity || $('#word-modal').classList.contains('hidden') || _modalTargetWord !== word) return;
      _modalLoadedWord = word;
      $('#wm-body').innerHTML = '<div class="wm-sec"><div class="wm-note">⚠️ 词条加载失败，请检查网络后重试。</div></div>';
    });
    return;
  }
  _modalLoadedWord = '';
  $('#wm-word-head').innerHTML = parts.headHtml;
  $('#wm-body').innerHTML = parts.bodyHtml;
  _syncWordDetailButtons($('#wm-wb'), $('#wm-star'), word);
  modalEl.classList.remove('hidden');
  syncModalScrollLock();
  const mc = $('#wm-close'); if(mc && (!modalEl.contains(document.activeElement))){ try{ mc.focus(); }catch(e){} }
}
function closeWordDetail(){
  $('#word-modal').classList.add('hidden');
  syncModalScrollLock();
  const prev = _wmLastFocus;
  _wmLastFocus = null;
  if(prev && typeof prev.focus === 'function' && document.body.contains(prev)){
    try{ prev.focus(); }catch(e){}
  }
}
$('#wm-close').addEventListener('click', closeWordDetail);
if($('#dp-close')) $('#dp-close').addEventListener('click', ()=>closeLearnSideDetail(true));
if($('#dp-head')) $('#dp-head').addEventListener('click', e=>{ const t=e.target.closest('[data-speak]'); if(t) speak(t.dataset.speak); });
if($('#dp-body')) $('#dp-body').addEventListener('click', e=>{
  const tb = e.target.closest('.book-tag[data-book]');
  if(tb){ if(typeof learnBook!=='undefined') learnBook = tb.dataset.book; if(typeof renderLearn==='function') renderLearn(); return; }
  const chip = e.target.closest('[data-w]');
  if(chip){ const cw=chip.dataset.w; if(hasWordDetail(cw)){ openLearnSideDetail(cw); } else { speak(cw); } return; }
  const t = e.target.closest('[data-speak]');
  if(t) speak(t.dataset.speak);
});
if($('#dp-wb')) $('#dp-wb').addEventListener('click', ()=>{
  const w = $('#dp-wb').dataset.w; if(!w) return;
  if(state.wordbook.includes(w)){ state.wordbook = state.wordbook.filter(x=>x!==w); toast('已从生词本移除'); }
  else { state.wordbook.push(w); toast('已加入生词本'); }
  saveState(); renderStats();
  _syncWordDetailButtons($('#dp-wb'), $('#dp-star'), w);
});
if($('#dp-star')) $('#dp-star').addEventListener('click', ()=>{
  const w = $('#dp-star').dataset.w; if(!w) return;
  toggleStar(w);
  _syncWordDetailButtons($('#dp-wb'), $('#dp-star'), w);
});
document.addEventListener('keydown', e=>{
  if(e.key!=='Escape' || e.isComposing || e.keyCode===229) return;
  const t = e.target;
  if(t && (t.tagName==='INPUT' || t.tagName==='TEXTAREA' || t.tagName==='SELECT' || t.isContentEditable)) return;
  if(document.querySelector('.modal-mask:not(.hidden)')) return;
  if(!$('#view-learn') || !$('#view-learn').classList.contains('active')) return;
  if($('#learn-detail-pane') && !$('#learn-detail-pane').classList.contains('hidden')){
    closeLearnSideDetail(true);
  }
});
$('#wm-ok').addEventListener('click', closeWordDetail);
$('#word-modal').addEventListener('click', e=>{ if(e.target.id==='word-modal') closeWordDetail(); });
document.addEventListener('keydown', e=>{
  if(e.isComposing || e.keyCode===229) return;
  const wm = $('#word-modal');
  if(!wm || wm.classList.contains('hidden')) return;
  if(e.key==='Escape'){ closeWordDetail(); return; }
  if(e.key==='Tab'){
    const focusables = Array.from(wm.querySelectorAll('button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(el=>el.offsetParent!==null);
    if(!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length-1];
    if(e.shiftKey && (document.activeElement===first || !wm.contains(document.activeElement))){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && (document.activeElement===last || !wm.contains(document.activeElement))){ e.preventDefault(); first.focus(); }
  }
});
$('#wm-word-head').addEventListener('click', e=>{ const t=e.target.closest('[data-speak]'); if(t) speak(t.dataset.speak); });
$('#wm-body').addEventListener('click', e=>{
  const tb = e.target.closest('.book-tag[data-book]');
  if(tb){ if(typeof learnBook!=='undefined') learnBook = tb.dataset.book; closeWordDetail(); switchView('learn'); return; }
  const chip = e.target.closest('[data-w]');
  if(chip){ const cw=chip.dataset.w; if(hasWordDetail(cw)){ openWordDetail(cw); } else { speak(cw); } return; }
  const t = e.target.closest('[data-speak]');
  if(t) speak(t.dataset.speak);
});
$('#wm-wb').addEventListener('click', ()=>{
  const w = $('#wm-wb').dataset.w; if(!w) return;
  if(state.wordbook.includes(w)){ state.wordbook = state.wordbook.filter(x=>x!==w); toast('已从生词本移除'); }
  else { state.wordbook.push(w); toast('已加入生词本'); }
  saveState(); renderStats();
  if(typeof _syncWordDetailButtons==='function'){
    _syncWordDetailButtons($('#wm-wb'), $('#wm-star'), w);
    if(typeof _dpTargetWord==='string' && _dpTargetWord===w) _syncWordDetailButtons($('#dp-wb'), $('#dp-star'), w);
    if(typeof _bdpTargetWord==='string' && _bdpTargetWord===w) _syncWordDetailButtons($('#bdp-wb'), $('#bdp-star'), w);
  } else {
    $('#wm-wb').textContent = state.wordbook.includes(w) ? '★ 已在生词本' : '☆ 加入生词本';
  }
});
$('#wm-star').addEventListener('click', ()=>{
  const w = $('#wm-star').dataset.w; if(!w) return;
  toggleStar(w);
  $('#wm-star').textContent = isStarred(w) ? '⭐ 已收藏' : '☆ 收藏';
});

/* ================= v2: 词库卡片整卡可点 ================= */
var learnLimit = 100;          // 词库列表分页步长（性能：避免一次性渲染全量 5600+ 卡片）
var lastLearnQ = '';           // 记录上次查询，查询变化时重置分页（var：base init 先于本段执行，不能用 let 以免 TDZ）
function renderLearnList(){
  const q = learnQuery.trim().toLowerCase();
  const list = learnPool().filter(w=>{
    if(!q) return true;
    return wordQueryText(w).includes(q);
  });
  if(lastLearnQ !== q){ lastLearnQ = q; learnLimit = 100; }
  const box = $('#learn-list');
  if(!list.length){
    const _bk = typeof learnBook==='undefined' ? 'all' : learnBook;
    if(typeof isBookShardLoaded==='function' && !isBookShardLoaded(_bk)){
      box.innerHTML = (_learnLoadFailed && _learnLoadFailed === _bk)
        ? '<div class="empty">⚠️ 当前处于离线状态且所需词书分片尚未缓存。<br><span style="font-size:12px;color:var(--muted)">请联网后重试，或前往「词书」查看已离线缓存的词书。</span><br><button class="btn btn-primary btn-sm empty-btn" id="learn-retry-load" type="button">↻ 重试加载</button></div>'
        : '<div class="empty">⏳ 正在按需加载词库分片，请稍候…</div>';
      const rl = box.querySelector('#learn-retry-load');
      if(rl) rl.addEventListener('click', ()=>{ _learnLoadFailed = ''; renderLearn(); });
      return;
    }
    const hasFilter = (typeof learnZone==='undefined' ? 'all' : learnZone)!=='all' || (typeof learnTopic==='undefined' ? 'all' : learnTopic)!=='all' || (typeof learnBook==='undefined' ? 'all' : learnBook)!=='all' || (typeof learnLv==='undefined' ? 'all' : learnLv)!=='all' || (typeof learnRoot==='undefined' ? 'all' : learnRoot)!=='all' || (typeof learnStar==='undefined' ? 'all' : learnStar)!=='all';
    if(q){
      box.innerHTML = '<div class="empty">没有找到与「<b>'+escapeHtml(learnQuery.trim())+'</b>」匹配的单词'+(hasFilter?'（当前还有专区 / 主题筛选）':'')+'<br><button class="btn btn-primary btn-sm empty-btn" id="learn-clear-search" type="button">✕ 清除搜索</button></div>';
    } else if(hasFilter){
      box.innerHTML = '<div class="empty">当前筛选条件下没有单词（专区 × 主题无交集）<br><button class="btn btn-primary btn-sm empty-btn" id="learn-clear-filter" type="button">✕ 清除筛选</button></div>';
    } else {
      box.innerHTML = '<div class="empty">词库还没有单词～</div>';
    }
    const bs = box.querySelector('#learn-clear-search');
    if(bs) bs.addEventListener('click', ()=>{ const inp=$('#learn-search'); if(inp) inp.value=''; learnQuery=''; renderLearnList(); });
    const bf = box.querySelector('#learn-clear-filter');
    if(bf) bf.addEventListener('click', ()=>{ learnZone='all'; learnTopic='all'; learnBook='all'; learnLv='all'; learnRoot='all'; learnStar='all'; renderLearn(); });
    return;
  }
  const shown = list.slice(0, learnLimit);
  box.innerHTML = shown.map(w=>{
    const syn = w.s.map(s=>'<button class="syn-chip'+(hasWordDetail(s)?' linkable':'')+'" data-w="'+escapeHtml(s)+'">'+escapeHtml(s)+(hasWordDetail(s)?' 📖':'')+'</button>').join('');
    const m = isMastered(w.w) ? '<span class="done">✅ 已掌握</span>' : '';
    return '<div class="word-card clickable" data-w="'+escapeHtml(w.w)+'">'+
      '<div class="wc-top"><div><div class="wc-word">'+escapeHtml(w.w)+'</div><div class="wc-cn">'+escapeHtml(w.c)+'</div></div>'+
      starBtn(w.w)+'<button class="icon-btn" data-speak="'+escapeHtml(w.w)+'">🔊</button></div>'+
      '<div class="wc-syn">'+syn+'</div>'+
      '<div class="sentence-line sentence-line-card"><p class="wc-ex">'+highlight(w.e, w.k)+'</p>'+sentenceSpeakButton(w.e)+'</div>'+
      '<div class="wc-meta"><span>'+topicName(w.t)+'</span>'+lvBadge(w)+m+'</div>'+
    '</div>';
  }).join('') +
    (list.length > learnLimit
      ? '<div class="learn-more-bar"><button class="btn btn-ghost btn-sm" id="learn-more">加载更多（已显示 '+learnLimit+' / '+list.length+'）</button></div>'
      : '');
  const more = box.querySelector('#learn-more');
  if(more) more.addEventListener('click', ()=>{ learnLimit += 100; renderLearnList(); });
  if(typeof _syncLearnSelectedCard === 'function') _syncLearnSelectedCard();
}
$('#learn-list').addEventListener('click', e=>{
  const chip = e.target.closest('.syn-chip[data-w]');
  if(chip){ const cw=chip.dataset.w; if(hasWordDetail(cw)){ if(_isExpandedDesktop()) openLearnSideDetail(cw, chip); else openWordDetail(cw); } else { speak(cw); } return; }
  const st = e.target.closest('[data-star]');
  if(st){ toggleStar(st.dataset.star); return; }
  const sp = e.target.closest('[data-speak]');
  if(sp) return;
  const card = e.target.closest('.word-card[data-w]');
  if(card){ if(_isExpandedDesktop()) openLearnSideDetail(card.dataset.w, card); else openWordDetail(card.dataset.w); }
});

/* ================= v2: 生词本列表可点开详情 ================= */
$('#wordbook-list').addEventListener('click', e=>{
  if(e.target.closest('[data-rm]')) return;
  const item = e.target.closest('.wb-item');
  if(item){ const wd = item.querySelector('.wb-word'); if(wd) openWordDetail(wd.textContent.trim()); }
});

/* ================= v2: 闪卡背面加详情按钮 ================= */
function renderFlashCard(){
  const e = flash.list[flash.idx];
  const syns=practiceUsableSynonyms(e);
  const fwd = flashDir==='forward' || !syns.length;
  const shown = fwd ? e.w : syns[Math.floor(Math.random()*syns.length)];
  flash.curKey = shown;
  $('#flash-card').classList.remove('flipped');
  $('#flash-front').innerHTML = '<div class="f-word">'+escapeHtml(shown)+'</div>'+
    (fwd ? '<div class="f-hint">'+(flashDir==='reverse'?'本词暂无可用近义表达，使用正向复习 · ':'')+'点击卡片翻转查看释义</div>' : '<div class="f-cn">找出与它意思相同的单词</div><div class="f-hint">点击卡片翻转</div>');
  const synChips = e.s.map(s=>'<button class="syn-chip" data-speak="'+escapeHtml(s)+'">'+escapeHtml(s)+'</button>').join('');
  $('#flash-back').innerHTML =
    (fwd ? '<div class="f-word">'+escapeHtml(e.w)+'</div><div class="f-cn">'+escapeHtml(e.c)+'</div>' : '<div class="f-syns">'+synChips+'</div>')+
    (fwd ? '<div class="f-syns">'+synChips+'</div>' : '<div class="f-word">'+escapeHtml(e.w)+'</div><div class="f-cn">'+escapeHtml(e.c)+'</div>')+
    '<div class="sentence-line sentence-line-flash"><div class="f-ex">'+highlight(e.e, e.k)+'</div>'+sentenceSpeakButton(e.e)+'</div>'+
    '<button class="btn btn-ghost btn-sm f-detail" data-fw="'+escapeHtml(e.w)+'">📖 查看详情</button>';
  $('#flash-pos').textContent = '第 '+(flash.idx+1)+' / '+flash.list.length+' 张';
  $('#flash-count').textContent = '✓ '+flash.known+(flash.fuzzy ? (' · 🤔 '+flash.fuzzy) : '')+' · ✗ '+flash.unknown;
}
$('#flash-back').addEventListener('click', e=>{
  const d = e.target.closest('[data-fw]');
  if(d){ e.stopPropagation(); openWordDetail(d.dataset.fw); return; }
});

/* ================= v2: 进度备份（导出/导入） ================= */
function exportProgress(){
  if(window.__progressLocked) return;
  const blob = new Blob([JSON.stringify(state, null, 2)], {type:'application/json'});
  const a = document.createElement('a');
  const d = new Date(), pad = n=>String(n).padStart(2,'0');
  a.href = URL.createObjectURL(blob);
  a.download = 'ielts-syn-backup-'+d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+'.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 3000);
  toast('已导出进度备份 ✅');
}
async function resetLearningProgress(){
  if(window.__progressLocked) return;
  const namespace=DB_KEY, generation=progressNamespaceGeneration;
  if(!confirm('确定清空当前学习进度和设置吗？登录后此操作会同步到其他设备，无法撤销。')) return;
  if(window.__ieltsStorageReady) await window.__ieltsStorageReady;
  if(window.__ieltsWaitNamespaceReady) await window.__ieltsWaitNamespaceReady(namespace);
  if(window.__progressLocked || DB_KEY!==namespace || progressNamespaceGeneration!==generation){
    toast('重置已取消：账号已切换'); return;
  }
  if(!replaceProgressState(defaultState())) return;
  if(typeof window.__ieltsProgressImported==='function') window.__ieltsProgressImported();
  learnBook=flashBook=pBook='all';
  cancelLearningSession();
  refreshProgressViews();
  scheduleReminder();
  await reportReplacement(namespace,generation,'已重置当前学习进度和设置');
}
async function reportReplacement(namespace,generation,message){
  const current=()=>!window.__progressLocked && namespace===DB_KEY && generation===progressNamespaceGeneration;
  try{
    if(window.__ieltsSyncOutbox?.flush) await window.__ieltsSyncOutbox.flush(namespace);
    if(current()) toast(message);
  }catch(e){
    if(current()) toast('本机保存尚未完成，请勿关闭页面，请导出备份');
  }
}
function importProgress(file){
  if(window.__progressLocked) return;
  if(file.size>20*1024*1024){toast('导入失败：备份文件超过 20 MB，请检查文件');return;}
  const namespace=DB_KEY, generation=progressNamespaceGeneration;
  const reader = new FileReader();
  reader.onerror = ()=>toast('导入失败：无法读取文件，原进度已保留');
  reader.onload = async ()=>{
    if(window.__ieltsStorageReady) await window.__ieltsStorageReady;
    if(window.__ieltsWaitNamespaceReady) await window.__ieltsWaitNamespaceReady(namespace);
    if(window.__progressLocked||DB_KEY!==namespace||progressNamespaceGeneration!==generation){toast('导入已取消：账号已切换，请重新选择备份');return;}
    try{
      const candidate=ProgressState.validate(JSON.parse(reader.result));
      if(!confirm('导入将覆盖当前学习进度和设置，登录时还会同步到其他设备。确认继续吗？')){toast('已取消导入');return;}
      if(!replaceProgressState(candidate))return;
      if(typeof window.__ieltsProgressImported==='function')window.__ieltsProgressImported();
      cancelLearningSession();
      refreshProgressViews();
      await reportReplacement(namespace,generation,'导入成功 ✅');
    }catch(err){toast('导入失败：'+err.message+'，原进度已保留');}
  };
  reader.readAsText(file);
}
(function(){
  const dz = document.querySelector('.danger-zone');
  if(!dz) return;
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px';
  wrap.innerHTML = '<button class="btn btn-ghost btn-sm" id="export-data">📤 导出进度备份</button>'+
    '<button class="btn btn-ghost btn-sm" id="import-data">📥 导入进度备份</button>'+
    '<input type="file" id="import-file" accept=".json,application/json" style="display:none">'+
    '<span style="font-size:12px;color:var(--muted)">换设备 / 清缓存前先导出，换好后导入即可恢复进度</span>';
  dz.prepend(wrap);
  $('#export-data').addEventListener('click', exportProgress);
  $('#import-data').addEventListener('click', ()=>$('#import-file').click());
  $('#import-file').addEventListener('change', e=>{ if(e.target.files && e.target.files[0]) importProgress(e.target.files[0]); e.target.value=''; });
})();

/* ================= v3: 每日目标 + 打卡系统 ================= */
function fmtDate(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function checkinStreak(){
  if(!Array.isArray(state.checkins)) state.checkins = [];
  const set = new Set(state.checkins);
  let d = new Date();
  d.setHours(12,0,0,0);
  if(!set.has(fmtDate(d))) d.setDate(d.getDate()-1);
  let n = 0;
  while(set.has(fmtDate(d))){ n++; d.setDate(d.getDate()-1); }
  return n;
}
const CAL = { y:0, m:0 };
function setGoal(n){
  state.goal = n; saveState();
  renderCheckinPanel(); renderHeaderStats();
  toast('每日目标已设为 '+n+' 词');
}
function renderCheckinPanel(){
  if(!Array.isArray(state.checkins)) state.checkins = [];
  const goal = state.goal>0 ? state.goal : DEFAULT_GOAL;
  const today = state.daily.date===todayStr() ? state.daily.count : 0;
  const checked = state.checkins.includes(todayStr());
  const pct = Math.min(100, Math.round(today/goal*100));
  const pt = $('#goal-presets');
  if(pt) [...pt.children].forEach(b=>b.classList.toggle('active', parseInt(b.dataset.goal,10)===goal));
  const tEl = $('#checkin-today'); if(tEl) tEl.textContent = '今日进度：'+today+' / '+goal+' 词';
  const fEl = $('#goal-fill'); if(fEl) fEl.style.width = pct+'%';
  const mEl = $('#checkin-msg');
  if(mEl){
    if(checked) mEl.innerHTML = '✅ 今天已打卡';
    else if(today>=goal) mEl.innerHTML = '🎉 已达成今日目标，点击下方按钮打卡！';
    else mEl.innerHTML = '💪 还差 '+(goal-today)+' 词达成今日目标';
  }
  const bEl = $('#checkin-btn');
  if(bEl){ bEl.disabled = checked; bEl.textContent = checked ? '✅ 今日已打卡' : '✅ 今日打卡'; }
  renderCalendar(); renderCalFoot();
}
function renderCalFoot(){
  if(!Array.isArray(state.checkins)) state.checkins = [];
  const list = state.checkins;
  const ym = CAL.y+'-'+String(CAL.m+1).padStart(2,'0');
  const monthCount = list.filter(d=>d.indexOf(ym)===0).length;
  const el = $('#cal-foot');
  if(el) el.textContent = '本月打卡 '+monthCount+' 天 · 累计 '+list.length+' 天 · 连续 '+checkinStreak()+' 天';
}
function renderCalendar(){
  const grid = $('#cal-grid');
  const title = $('#cal-title');
  if(!grid || !title) return;
  title.textContent = CAL.y+'年'+(CAL.m+1)+'月';
  const first = new Date(CAL.y, CAL.m, 1);
  const daysInMonth = new Date(CAL.y, CAL.m+1, 0).getDate();
  const lead = (first.getDay()+6)%7;
  const set = new Set(state.checkins||[]);
  const today = todayStr();
  let cells = '<div class="cal-dow">一</div><div class="cal-dow">二</div><div class="cal-dow">三</div><div class="cal-dow">四</div><div class="cal-dow">五</div><div class="cal-dow">六</div><div class="cal-dow">日</div>';
  for(let i=0;i<lead;i++) cells += '<div class="cal-cell empty"></div>';
  for(let d=1;d<=daysInMonth;d++){
    const ds = CAL.y+'-'+String(CAL.m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0');
    const cls = ['cal-cell'];
    if(set.has(ds)) cls.push('checked');
    if(ds===today) cls.push('today');
    if(ds>today) cls.push('future');
    cells += '<div class="'+cls.join(' ')+'" data-day="'+ds+'">'+d+'</div>';
  }
  grid.innerHTML = cells;
}
(function initCheckin(){
  const view = $('#view-stats');
  if(!view) return;
  const now = new Date();
  CAL.y = now.getFullYear(); CAL.m = now.getMonth();
  const panel = document.createElement('div');
  panel.className = 'panel checkin-panel';
  panel.id = 'checkin-panel';
  panel.innerHTML =
    '<h3>🗓️ 每日打卡 <span style="font-weight:400;color:var(--muted)">完成今日目标后打卡，坚持就是胜利</span></h3>'+
    '<div class="checkin-top">'+
      '<div class="goal-box">'+
        '<div class="goal-label">每日目标</div>'+
        '<div class="goal-presets" id="goal-presets">'+
          [10,20,30,50].map(n=>'<button class="btn btn-ghost btn-sm" data-goal="'+n+'">'+n+' 词</button>').join('')+
        '</div>'+
        '<div class="goal-custom"><input id="goal-input" type="number" min="1" max="500" placeholder="自定义">'+
        '<button class="btn btn-primary btn-sm" id="goal-save">保存</button></div>'+
      '</div>'+
      '<div class="checkin-now">'+
        '<div class="checkin-today" id="checkin-today"></div>'+
        '<div class="goal-bar"><div class="fill" id="goal-fill"></div></div>'+
        '<div class="checkin-msg" id="checkin-msg"></div>'+
        '<button class="btn btn-primary" id="checkin-btn">✅ 今日打卡</button>'+
      '</div>'+
    '</div>'+
    '<div class="calendar">'+
      '<div class="cal-head"><button class="btn btn-ghost btn-sm" id="cal-prev">‹ 上月</button>'+
      '<span class="cal-title" id="cal-title"></span>'+
      '<button class="btn btn-ghost btn-sm" id="cal-next">下月 ›</button></div>'+
      '<div class="cal-grid" id="cal-grid"></div>'+
      '<div class="cal-foot" id="cal-foot"></div>'+
    '</div>';
  /* 补丁（不升版本）：打卡面板移到统计卡之后——顶部留给遗忘曲线+累积题数 */
  const sc = $('#stat-cards');
  if(sc) sc.parentNode.insertBefore(panel, sc.nextSibling);
  else view.appendChild(panel);
  $('#goal-presets').addEventListener('click', e=>{
    const b = e.target.closest('[data-goal]');
    if(b) setGoal(parseInt(b.dataset.goal,10));
  });
  $('#goal-save').addEventListener('click', ()=>{
    const v = parseInt($('#goal-input').value,10);
    if(!v || isNaN(v)){ toast('请输入 1~500 之间的数字'); return; }
    setGoal(Math.max(1, Math.min(500, v)));
    $('#goal-input').value = '';
  });
  $('#goal-input').addEventListener('keydown', e=>{ if(e.key==='Enter') $('#goal-save').click(); });
  $('#checkin-btn').addEventListener('click', ()=>{
    if(!Array.isArray(state.checkins)) state.checkins = [];
    if(state.checkins.includes(todayStr())) return;
    state.checkins.push(todayStr());
    saveState(); renderCheckinPanel(); renderHeaderStats();
    toast('🎉 打卡成功！连续 '+checkinStreak()+' 天');
  });
  $('#cal-prev').addEventListener('click', ()=>{ CAL.m--; if(CAL.m<0){ CAL.m=11; CAL.y--; } renderCalendar(); renderCalFoot(); });
  $('#cal-next').addEventListener('click', ()=>{ CAL.m++; if(CAL.m>11){ CAL.m=0; CAL.y++; } renderCalendar(); renderCalFoot(); });
  renderCheckinPanel();
})();
/* 统计面板（随统计页统一刷新） */


/* ================= v4: 设置 + 专区 + 新模式 ================= */
function defaultSettings(){ return { voice:'auto', rate:0.85, theme:'dark', font:'m', pCount:10, pDir:'forward', book:'all', pHint:'c', layout:'auto', remindOn:false, remindTime:'20:00', voiceName:'' }; }
function sett(){ if(!state.settings || typeof state.settings!=='object') state.settings = defaultSettings(); return state.settings; }
function saveSett(patch){ state.settings = Object.assign(sett(), patch||{}); saveState(); applyAppearance(); renderSettings(); scheduleReminder(); }
/* v11.5 P5: 每日提醒（前台 Notification；页面打开时到点触发，浏览器会节流后台标签页定时器） */
var progressIdentity = 0;
function resetProgressUI(){
  progressIdentity++;
  clearTimeout(scheduleReminder._t);
  scheduleReminder._t = null;
  _modalTargetWord = _modalLoadedWord = '';
  _wmLastFocus = null;
  closeWordDetail();
  closeLearnSideDetail(false);
  closeBookSideDetail(false);
  if(typeof window.closeCmdPalette === 'function') window.closeCmdPalette(false);
  const feedback = $('#feedback-panel');
  if(feedback) feedback.remove();
  _bookDetailGen++;
  curBookId = null;
  curBookQuery = '';
  const detail = $('#books-detail');
  if(detail){
    showBookShelf();
    detail.textContent = '';
    if(location.hash.startsWith('#/book/')) history.replaceState(null, '', '#/books');
  }
  clearTimeout(_learnSearchTimer);
  learnQuery = '';
  const search = $('#learn-search');
  if(search) search.value = '';
  for(const id of ['wm-word-head','wm-body','wm-wb','wm-star','dp-head','dp-body','dp-wb','dp-star',
                   'bdp-head','bdp-body','bdp-wb','bdp-star','cmd-list']){
    const el = document.getElementById(id);
    if(el){ el.textContent = ''; delete el.dataset.w; }
  }
  const input = $('#cmd-input');
  if(input) input.value = '';
}
function scheduleReminder(){
  if(scheduleReminder._t) clearTimeout(scheduleReminder._t);
  if(window.__progressLocked || !('Notification' in window)) return;
  const identity = progressIdentity;
  const s = sett();
  if(!s.remindOn || Notification.permission !== 'granted') return;
  const now = new Date();
  const parts = String(s.remindTime || '20:00').split(':').map(Number);
  const target = new Date(now); target.setHours(parts[0]||20, parts[1]||0, 0, 0);
  if(target <= now) target.setDate(target.getDate() + 1);
  scheduleReminder._t = setTimeout(()=>{
    if(window.__progressLocked || identity !== progressIdentity) return;
    let due = 0;
    try { due = (typeof dueWords==='function') ? dueWords().length : 0; } catch(e){}
    try { new Notification('📚 每日复习提醒', { body: due ? '今天有 '+due+' 个词待复习，点开继续学习！' : '今日待复习已清空，继续保持！' }); } catch(e){}
    scheduleReminder();
  }, target - now);
}
function triggerThemeTransition(){
  const root = document.documentElement;
  root.classList.add('th-trans');
  clearTimeout(applyAppearance._t);
  applyAppearance._t = setTimeout(()=>root.classList.remove('th-trans'), 420);
}
function applyAppearance(){
  const root = document.documentElement;
  const apply = ()=>{
    const s = sett();
    const nextTheme = (s.theme==='auto') ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : s.theme;
    if(window.__ieltsStorageHydrated === true){
      try{ localStorage.setItem('ielts-theme-hint', s.theme || 'auto'); }catch(e){}
    }
    root.dataset.theme = nextTheme;
    /* v11.3 布局：≤640px 手机布局；手动 layout 可强制（auto/手机/桌面） */
    const mqLayout = window.matchMedia('(max-width:640px)');
    root.dataset.layout = (s.layout || 'auto') === 'auto' ? (mqLayout.matches ? 'mobile' : 'desktop') : s.layout;
    if(typeof _isExpandedDesktop==='function' && !_isExpandedDesktop()){ if(typeof closeLearnSideDetail==='function') closeLearnSideDetail(); if(typeof closeBookSideDetail==='function') closeBookSideDetail(); }
    if(typeof window._syncV132Segs==='function') window.requestAnimationFrame(window._syncV132Segs);
    if(typeof applyAppearance._onSyncTop === 'function') applyAppearance._onSyncTop();
    const rtb = $('#rail-theme-btn');
    if(rtb) rtb.textContent = root.dataset.theme === 'dark' ? '☀️ 浅色纸墨' : '🌙 深夜书房';
    const mc = document.querySelector('meta[name="theme-color"]');
    if(mc) mc.setAttribute('content', root.dataset.theme === 'dark' ? '#0B0D12' : '#F6F4EF');
  };
  apply();
  if(!applyAppearance._mq){ applyAppearance._mq = window.matchMedia('(prefers-color-scheme: dark)'); applyAppearance._mq.addEventListener('change', apply); }
  if(!applyAppearance._mq2){ applyAppearance._mq2 = window.matchMedia('(max-width:640px)'); applyAppearance._mq2.addEventListener('change', apply); }
  root.dataset.font = sett().font || 'm';
}
function renderSettings(){
  const s = sett();
  const gp = $('#set-goal-presets');
  if(gp) gp.innerHTML = [10,20,30,50].map(n=>'<button class="btn btn-ghost btn-sm'+(state.goal===n?' active':'')+'" data-goal="'+n+'">'+n+' 词</button>').join('');
  const vr = $('#set-voice');
  if(vr) vr.innerHTML = [['auto','自动（英音优先）'],['uk','🇬🇧 英音'],['us','🇺🇸 美音']].map(o=>'<button class="chip'+(s.voice===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const rt = $('#set-rate');
  if(rt) rt.innerHTML = [['0.7','🐢 慢速'],['0.85','🙂 正常'],['1.0','🚀 快速']].map(o=>'<button class="chip'+(String(s.rate)===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const pc = $('#set-pcount');
  if(pc) pc.innerHTML = [5,10,15,20].map(n=>'<button class="chip'+(s.pCount===n?' on':'')+'" data-v="'+n+'">'+n+' 题</button>').join('');
  const pd = $('#set-pdir');
  if(pd) pd.innerHTML = [['forward','正向'],['reverse','反向'],['mixed','混合']].map(o=>'<button class="chip'+(s.pDir===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const ph = $('#set-phint');
  if(ph) ph.innerHTML = [['cd','中文+释义'],['c','仅中文'],['off','无提示']].map(o=>'<button class="chip'+(s.pHint===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const th = $('#set-theme');
  if(th) th.innerHTML = [['light','☀️ 浅色'],['dark','🌙 深色'],['auto','🔄 跟随系统']].map(o=>'<button class="chip'+(s.theme===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const ft = $('#set-font');
  if(ft) ft.innerHTML = [['xs','极小'],['s','小号'],['m','中号'],['l','大号'],['xl','超大']].map(o=>'<button class="chip'+(s.font===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const ly = $('#set-layout');
  if(ly) ly.innerHTML = [['auto','🔄 自动'],['mobile','📱 手机版'],['desktop','🖥️ 桌面版']].map(o=>'<button class="chip'+(s.layout===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const rm = $('#set-remind');
  if(rm) rm.innerHTML = [['on','🔔 开启'],['off','静音']].map(o=>'<button class="chip'+(((s.remindOn===true && o[0]==='on') || (s.remindOn!==true && o[0]==='off')) ? ' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
  const rmt = $('#set-remind-time');
  if(rmt) rmt.value = s.remindTime || '20:00';
  const ab = $('#set-about');
  if(ab){
    const zl = _zoneCount.l, zw = _zoneCount.w;
    const c1 = _lvCount['1'], c2 = _lvCount['2'], c3 = _lvCount['3'];
    const totWords = typeof lexiconTotalCount==='function' ? lexiconTotalCount() : WORDS.length;
    let m2=0,m3=0,m4=0,m5=0;
    for(const _kw of Object.keys(state.stats||{})){ const l=masteryLevel(_kw); if(l===5)m5++; else if(l===4)m4++; else if(l===3)m3++; else if(l===2)m2++; }
    const m1 = Math.max(0, totWords - (m2+m3+m4+m5));
    ab.innerHTML = '📚 词库共 <b>'+totWords+'</b> 词（🎧 听力 '+zl+' · ✍️ 书写 '+zw+'）· 版本 v13.5<br>🔵 基础 '+c1+' · 🟢 进阶 '+c2+' · 🔴 高级 '+c3+'（在词库/词书/练习里可按难度筛选）<br>🔤 词根词缀：学术词标词根+词缀+记忆提示；🔀 近义词辨析：高频同义词用法区分（单词详情可看）<br>⭐ 星标收藏 + 🔔 每日提醒（设置里开启）+ 🎯 错题主题分析 + 📋 今日学习报告<br>🎯 掌握度：陌生 '+m1+' · 认识 '+m2+' · 模糊 '+m3+' · 掌握 '+m4+' · 熟练 '+m5+'<br>🧠 智能记忆：艾宾浩斯遗忘曲线复习调度 + 统计页「遗忘曲线 / 学习热力图 / 复习看板」可视化<br>📱 手机适配：手机自动切换手机版布局，也可在「外观」手动选 手机版/桌面版<br>🔊 发音：设置里可切 英音/美音/具体语音 + 语速，并有语音检测与试听<br>🎧 听力专区：听录音抓同义替换、听写拼写、听音选义，对应雅思听力场景。<br>✍️ 书写专区：写作 Task 1 图表词汇与 Task 2 论证词汇，对应雅思写作高频表达。<br>💾 数据只存本机浏览器，登录账号后进度自动云端同步，也可用「数据管理」导出/导入/导出图片/打印 PDF 备份。';
  }
  renderVoiceInfo();
}
function applyPracticePrefs(){
  if(typeof prac !== 'undefined' && prac) return;
  const s = sett();
  pCount = s.pCount || 10;
  pDir = s.pDir || 'forward';
  $$('#p-counts .chip').forEach(b=>b.classList.toggle('on', +b.dataset.n===pCount));
  $$('#p-dirs .chip').forEach(b=>b.classList.toggle('on', b.dataset.dir===pDir));
}
function bindSettingsEvents(){
  const on = (sel, fn)=>{ const el = $(sel); if(el) el.addEventListener('click', fn); };
  on('#set-goal-presets', e=>{ const b=e.target.closest('[data-goal]'); if(b){ setGoal(parseInt(b.dataset.goal,10)); renderSettings(); } });
  on('#set-goal-save', ()=>{ const v=parseInt($('#set-goal-input').value,10); if(!v||isNaN(v)){ toast('请输入 1~500 之间的数字'); return; } setGoal(Math.max(1,Math.min(500,v))); $('#set-goal-input').value=''; renderSettings(); });
  const gi = $('#set-goal-input'); if(gi) gi.addEventListener('keydown', e=>{ if(e.key==='Enter') $('#set-goal-save').click(); });
  on('#set-voice', e=>{ const b=e.target.closest('[data-v]'); if(b) saveSett({voice:b.dataset.v}); });
  on('#set-rate', e=>{ const b=e.target.closest('[data-v]'); if(b) saveSett({rate:parseFloat(b.dataset.v)}); });
  on('#set-pcount', e=>{ const b=e.target.closest('[data-v]'); if(b){ saveSett({pCount:parseInt(b.dataset.v,10)}); applyPracticePrefs(); } });
  on('#set-pdir', e=>{ const b=e.target.closest('[data-v]'); if(b){ saveSett({pDir:b.dataset.v}); applyPracticePrefs(); } });
  on('#set-phint', e=>{ const b=e.target.closest('[data-v]'); if(b) saveSett({pHint:b.dataset.v}); });
  on('#set-theme', e=>{ const b=e.target.closest('[data-v]'); if(b){ triggerThemeTransition(); try{ localStorage.setItem('ielts-theme-hint', b.dataset.v); }catch(err){} saveSett({theme:b.dataset.v}); } });
  on('#set-font', e=>{ const b=e.target.closest('[data-v]'); if(b) saveSett({font:b.dataset.v}); });
  on('#set-layout', e=>{ const b=e.target.closest('[data-v]'); if(b) saveSett({layout:b.dataset.v}); });
  on('#set-remind', e=>{ const b=e.target.closest('[data-v]'); if(!b) return;
    if(b.dataset.v==='on'){
      if(!('Notification' in window)){ toast('当前浏览器不支持通知'); return; }
      const identity=progressIdentity;
      Notification.requestPermission().then(p=>{ if(identity!==progressIdentity || window.__progressLocked) return; if(p==='granted'){ saveSett({remindOn:true}); toast('🔔 已开启每日提醒'); } else { toast('通知被拒绝，请在浏览器设置里允许'); } });
    } else { saveSett({remindOn:false}); }
  });
  const rmt = $('#set-remind-time'); if(rmt) rmt.addEventListener('change', ()=>{ if(rmt.value) saveSett({remindTime:rmt.value}); });
  on('#set-export', ()=>{ if(typeof exportProgress==='function') exportProgress(); });
  on('#set-export-img', ()=>{ if(typeof exportImage==='function') exportImage(); });
  on('#set-export-pdf', ()=>{ if(typeof exportPDF==='function') exportPDF(); });
  on('#set-import-btn', ()=>{ const f=$('#set-import-file'); if(f) f.click(); });
  const imp = $('#set-import-file');
  if(imp) imp.addEventListener('change', e=>{ if(e.target.files && e.target.files[0] && typeof importProgress==='function') importProgress(e.target.files[0]); e.target.value=''; });
  on('#set-reset', resetLearningProgress);
}
/* ---- 语音设置：口音 + 语速 ---- */
speak = function(text, rate){
  const s = sett();
  const r = (typeof rate==='number') ? rate : (s.rate || 0.85);
  if(!('speechSynthesis' in window)){ toast('当前浏览器不支持语音合成，请使用 Chrome / Edge'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  let v = null;
  if(s.voiceName){ v = voices.find(x=>x.name===s.voiceName) || null; }
  if(!v){
    const acc = s.voice || 'auto';
    if(acc==='us') v = voices.find(x=>x.lang==='en-US') || voices.find(x=>x.lang && x.lang.startsWith('en'));
    else v = voices.find(x=>x.lang==='en-GB') || voices.find(x=>x.lang && x.lang.startsWith('en'));
  }
  if(v) u.voice = v;
  u.lang = (v && v.lang) || (s.voice==='us' ? 'en-US' : 'en-GB');
  u.rate = r;
  speechSynthesis.speak(u);
};/* ---- 专区 / 词书 / 难度 / 词根 / 星标筛选（统一合并，避免多层覆盖） ---- */
var learnZone='all', flashZone='all', pZone='all';
var learnBook='all', flashBook='all', pBook='all';
var learnLv='all', flashLv='all', pLv='all';
var learnRoot='all', learnStar='all';
var reviewMode = false, wrongMode = false, flashSessionMode = '';
var REVIEW_BATCH_SIZE = 20;
function zoneChips(active){
  const tot = typeof lexiconTotalCount==='function' ? lexiconTotalCount() : WORDS.length;
  const cnt = z => z==='all' ? tot : (z==='l' ? _zoneCount.l : _zoneCount.w);
  return [['all','📚 全部',cnt('all')],['l','🎧 听力词汇',cnt('l')],['w','✍️ 书写词汇',cnt('w')]].map(x=>
    '<button class="chip'+(active===x[0]?' on':'')+'" data-z="'+x[0]+'">'+x[1]+' <i>'+x[2]+'</i></button>').join('');
}
/* ---- 新练习模式：听写 / 看词选义 / 听音选义 ---- */
const _v4rq = renderQuestion;
var practiceSpeechTimer = null, practiceSpeechGeneration = 0;
function cancelPracticeSpeech(){
  clearTimeout(practiceSpeechTimer);
  practiceSpeechTimer = null;
  practiceSpeechGeneration++;
}
function practiceSpeechPlayer(q, buttonId){
  const session = prac, question = prac.q;
  return ()=>{
    if(prac!==session || !prac || prac.q!==question || !$('#view-practice').classList.contains('active') || $('#practice-game').classList.contains('hidden')) return;
    speak(q.w);
    const button=buttonId && $('#'+buttonId);
    if(button){button.classList.add('playing');setTimeout(()=>button.classList.remove('playing'),1600);}
  };
}
function schedulePracticeSpeech(play){
  const generation=practiceSpeechGeneration;
  practiceSpeechTimer=setTimeout(()=>{
    practiceSpeechTimer=null;
    if(generation===practiceSpeechGeneration) play();
  },400);
}
$('#quiz-quit').addEventListener('click', cancelPracticeSpeech);
renderQuestion = function(){
  cancelPracticeSpeech();
  prac.answered = false;
  renderQuizTop();
  const q = prac.queue[prac.idx];
  if(prac.type==='dict'){ renderDict(q); return; }
  if(prac.type==='word2cn'){ renderW2C(q); return; }
  if(prac.type==='l2cn'){ renderL2C(q); return; }
  if(prac.type==='syn'){ renderSyn(q); return; }
  _v4rq();
};
function distractorCn(entry, n){
  if(!entry || n <= 0) return [];
  const out = [], seen = new Set([practiceKey(entry.c)]);
  const len = WORDS.length;
  if(len > 24){
    const maxTries = Math.min(len * 2, Math.max(80, n * 24));
    for(let t = 0; t < maxTries && out.length < n; t++){
      const o = WORDS[(Math.random() * len) | 0];
      if(!o || o.w === entry.w) continue;
      const key = practiceKey(o.c);
      if(key && !seen.has(key)){ seen.add(key); out.push(o.c); }
    }
    if(out.length >= n) return out;
  }
  const others = shuffle(WORDS.filter(x=>x.w!==entry.w));
  for(const o of others){
    const key = practiceKey(o.c);
    if(key && !seen.has(key)){ seen.add(key); out.push(o.c); if(out.length>=n) return out; }
  }
  return out;
}
function renderDict(q){
  prac.q = {type:'dict', w:q.w, cn:q.c, s:q.s, e:q.e, k:q.k, correct:q.w};
  $('#quiz-body').innerHTML =
    '<div class="q-card">'+
      '<div class="listen-row"><button class="listen-btn" id="play-btn">🔊 播放单词</button>'+
      '<button class="icon-btn" id="replay-btn" title="再听一遍">🔁 再听一遍</button></div>'+
      '<div class="q-prompt">听发音，在下方输入你听到的单词（可反复重听）</div>'+
      pHintHtml(q)+
      '<div class="dict-row"><input id="dict-input" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="输入单词…">'+
      '<button class="btn btn-primary" id="dict-check">✓ 检查</button></div>'+
      '<div class="feedback" id="feedback"></div>'+
      '<div class="next-row hidden" id="next-row"><button class="btn btn-primary btn-sm" id="next-btn">下一题 →</button></div>'+
    '</div>';
  const play = practiceSpeechPlayer(q,'play-btn');
  $('#play-btn').addEventListener('click', play);
  $('#replay-btn').addEventListener('click', play);
  schedulePracticeSpeech(play);
  $('#dict-check').addEventListener('click', checkDict);
  $('#dict-input').addEventListener('keydown', e=>{ if(e.key==='Enter' && !e.isComposing && e.keyCode!==229){ e.preventDefault(); e.stopPropagation(); checkDict(); } });
  const inp = $('#dict-input'); if(inp) inp.focus();
  $('#next-btn').addEventListener('click', nextQuestion);
}
function checkDict(){
  if(!prac || prac.answered || prac.q?.type!=='dict') return;
  prac.answered = true;
  const q = prac.q;
  const norm = s => practiceKey(s).replace(/[‘’]/g,"'");
  const typed = norm($('#dict-input').value || '');
  const ok = typed === norm(q.w);
  if(ok) prac.score++;
  else {
    addWordbook(q.w, true);
    prac.wrongs.push({w:q.w, c:q.cn, s:q.s, e:q.e, k:q.k, your:typed||'（未输入）', correct:q.w});
  }
  recordAnswer(q.w, ok);
  const fb = $('#feedback');
  fb.innerHTML = ok ? '✅ 拼写正确！' : '❌ 正确答案是 <b>'+escapeHtml(q.w)+'</b>（'+escapeHtml(q.cn)+'）';
  fb.className = 'feedback show '+(ok?'ok':'bad');
  const inp = $('#dict-input'); if(inp) inp.disabled = true;
  const cb = $('#dict-check'); if(cb) cb.disabled = true;
  $('#next-row').classList.remove('hidden');
  $('#quiz-score').textContent = prac.score;
}
function renderW2C(q){
  const opts = shuffle([q.c].concat(distractorCn(q,3)));
  if(opts.length!==4 || new Set(opts.map(practiceKey)).size!==4){ practiceUnavailable(); return; }
  prac.q = {type:'w2c', correct:q.c, opts, w:q.w, cn:q.c, s:q.s, e:q.e, k:q.k};
  $('#quiz-body').innerHTML =
    '<div class="q-card">'+
      '<div class="q-word">'+escapeHtml(q.w)+' <button class="icon-btn" id="speak-word">🔊</button></div>'+
      '<div class="q-prompt">看单词，选出正确的中文释义</div>'+
      '<div class="options">'+opts.map((o,i)=>'<button class="opt" data-opt="'+escapeHtml(o)+'"><span class="k">'+(i+1)+'</span>'+escapeHtml(o)+'</button>').join('')+'</div>'+
      '<div class="feedback" id="feedback"></div>'+
      '<div class="next-row hidden" id="next-row"><button class="btn btn-primary btn-sm" id="next-btn">下一题 →</button></div>'+
    '</div>';
  const play = practiceSpeechPlayer(q);
  $('#speak-word').addEventListener('click', play);
  schedulePracticeSpeech(play);
  bindOptionClicks();
  $('#next-btn').addEventListener('click', nextQuestion);
}
function renderL2C(q){
  const opts = shuffle([q.c].concat(distractorCn(q,3)));
  if(opts.length!==4 || new Set(opts.map(practiceKey)).size!==4){ practiceUnavailable(); return; }
  prac.q = {type:'l2cn', correct:q.c, opts, w:q.w, cn:q.c, s:q.s, e:q.e, k:q.k};
  $('#quiz-body').innerHTML =
    '<div class="q-card">'+
      '<div class="listen-row"><button class="listen-btn" id="play-btn">🔊 播放单词</button>'+
      '<button class="icon-btn" id="replay-btn" title="再听一遍">🔁 再听一遍</button></div>'+
      '<div class="q-prompt">听发音（不显示拼写），选出正确的中文释义</div>'+
      '<div class="options">'+opts.map((o,i)=>'<button class="opt" data-opt="'+escapeHtml(o)+'"><span class="k">'+(i+1)+'</span>'+escapeHtml(o)+'</button>').join('')+'</div>'+
      '<div class="feedback" id="feedback"></div>'+
      '<div class="next-row hidden" id="next-row"><button class="btn btn-primary btn-sm" id="next-btn">下一题 →</button></div>'+
    '</div>';
  const play = practiceSpeechPlayer(q,'play-btn');
  $('#play-btn').addEventListener('click', play);
  $('#replay-btn').addEventListener('click', play);
  schedulePracticeSpeech(play);
  bindOptionClicks();
  $('#next-btn').addEventListener('click', nextQuestion);
}
/* 统一 answer 包装已在下方与 syn 连击合并 */
function v4AnswerCn(btn){
  if(prac.answered) return;
  prac.answered = true;
  const q = prac.q;
  const chosen = btn.dataset.opt;
  const ok = chosen === q.correct;
  $$('#quiz-body .opt').forEach(b=>{ b.disabled = true; if(b.dataset.opt===q.correct) b.classList.add('correct'); else if(b===btn) b.classList.add('wrong'); });
  if(ok) prac.score++;
  else { addWordbook(q.w, true); prac.wrongs.push({w:q.w,c:q.cn,s:q.s,e:q.e,k:q.k,your:chosen,correct:q.correct}); }
  recordAnswer(q.w, ok);
  const fb = $('#feedback');
  fb.innerHTML = ok ? '✅ 正确！<b>'+escapeHtml(q.correct)+'</b>' : '❌ 正确答案：<b>'+escapeHtml(q.correct)+'</b>（<b>'+escapeHtml(q.w)+'</b>）';
  fb.className = 'feedback show '+(ok?'ok':'bad');
  $('#next-row').classList.remove('hidden');
  $('#quiz-score').textContent = prac.score;
}
/* ---- v4 初始化 ---- */
/* 设置初始化（switchView 已在统一路由器中调用 renderSettings） */
(function initV4(){
  bindSettingsEvents();
  applyAppearance();
  applyPracticePrefs();
  renderHeaderStats();
})();
/* ================= v8: 意见反馈（直达站长邮箱） ================= */
var FEEDBACK_EMAIL = '2012837089@qq.com';
function renderFeedbackPanel(){
  const sec = $('#view-settings');
  if(!sec || $('#feedback-panel')) return;
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.id = 'feedback-panel';
  panel.setAttribute('data-set-group', 'data');
  panel.innerHTML =
    '<h3>💬 意见反馈</h3>'+
    '<div class="set-row"><div class="set-label">反馈类型</div><div class="set-control"><select id="fb-type" class="fb-select">'+
      '<option value="建议">💡 功能建议</option><option value="Bug">🐞 Bug 反馈</option><option value="词库">📚 词库问题</option><option value="其他">📝 其他</option>'+
    '</select></div></div>'+
    '<div class="set-row"><div class="set-label">反馈内容</div><div class="set-control"><textarea id="fb-content" rows="4" placeholder="请描述你的建议或遇到的问题…（必填）"></textarea></div></div>'+
    '<div class="set-row"><div class="set-label">联系方式</div><div class="set-control"><input id="fb-contact" type="text" placeholder="选填：邮箱 / QQ / 微信，方便我回复你"></div></div>'+
    '<div class="set-row"><div class="set-label"></div><div class="set-control">'+
      '<button class="btn btn-primary btn-sm" id="fb-send">📨 发送反馈</button>'+
      '<span class="fb-status" id="fb-status"></span>'+
    '</div></div>'+
    '<div class="set-hint">反馈将发送到站长邮箱（'+FEEDBACK_EMAIL+'）。通过 FormSubmit 转发，不自动附带登录邮箱。「联系方式」里填邮箱，站长就能直接回复你。网络不通时可用「📧 邮件直发」兜底。</div>';
  const about = sec.querySelector('#set-about');
  const anchor = about ? about.closest('.panel') : null;
  if(anchor) sec.insertBefore(panel, anchor); else sec.appendChild(panel);
  if(typeof syncSettingsTabs==='function') syncSettingsTabs();
  const fb = $('#fb-send');
  if(fb) fb.addEventListener('click', submitFeedback);
  const fbc = $('#fb-content');
  if(fbc) fbc.addEventListener('keydown', e=>{ if(e.key==='Enter' && (e.ctrlKey||e.metaKey)) submitFeedback(); });
}
function submitFeedback(){
  if(window.__progressLocked) return;
  const identity = progressIdentity;
  const contentEl = $('#fb-content'), typeEl = $('#fb-type'), contactEl = $('#fb-contact'), st = $('#fb-status');
  const content = contentEl ? contentEl.value : '';
  const type = typeEl ? typeEl.value : '其他';
  const contact = contactEl ? contactEl.value : '';
  const setSt = (txt, cls, extraLink)=>{
    if(!st) return;
    st.textContent = '';
    st.className = 'fb-status'+(cls?' '+cls:'');
    if(txt) st.appendChild(document.createTextNode(txt));
    if(extraLink){ st.appendChild(document.createTextNode(' ')); const a=document.createElement('a'); a.href=extraLink; a.textContent='📧 邮件直发'; a.style.color='var(--accent,#2563eb)'; st.appendChild(a); }
  };
  if(!content.trim()){ setSt('请先填写反馈内容', 'bad'); return; }
  const btn = $('#fb-send');
  if(!btn || btn.disabled) return;
  if(btn){ btn.disabled = true; btn.textContent = '发送中…'; }
  const mailto = 'mailto:'+FEEDBACK_EMAIL+'?subject='+encodeURIComponent('【雅思训练器反馈】'+type)+'&body='+encodeURIComponent(content+'\n\n联系方式：'+(contact||'未填写'));
  const body = new FormData();
  body.append('_subject','【雅思训练器反馈】'+type);
  body.append('_template','table');
  body.append('_captcha','false');
  body.append('反馈类型',type);
  body.append('反馈内容',content);
  body.append('联系方式',contact||'未填写');
  if(contact && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) body.append('_replyto', contact); // 填了邮箱→邮件「回复」直达反馈者
  fetch('https://formsubmit.co/ajax/'+FEEDBACK_EMAIL,{method:'POST',body:body})
    .then(r=>r.json().catch(()=>({})))
    .then(res=>{
      if(identity !== progressIdentity || window.__progressLocked) return;
      if(btn){ btn.disabled=false; btn.textContent='📨 发送反馈'; }
      if(res && (res.success==='true' || res.success===true)){
        setSt('✅ 发送成功！感谢你的反馈 💚','ok');
        if(contentEl) contentEl.value='';
        if(contactEl) contactEl.value='';
      } else {
        setSt('⚠️ '+(res && (res.message||res.error) ? String(res.message||res.error).replace(/<[^>]*>/g,'') : '发送失败，请重试'),'bad',mailto);
      }
    })
    .catch(()=>{
      if(identity !== progressIdentity || window.__progressLocked) return;
      if(btn){ btn.disabled=false; btn.textContent='📨 发送反馈'; }
      setSt('⚠️ 网络发送失败，请用邮件直发','bad',mailto);
    });
}
/* 反馈面板随设置页统一刷新 */

/* ================= v10 M2: 词书系统 UI ================= */
var curBookId = null, curBookQuery = '';
var bookUnits = {learn:'all',flash:'all',practice:'all',detail:'all'};
var bookLimit = 100;           // 词书详情列表分页步长
var lastBookQ = '';            // 记录上次词书内查询，变化时重置分页
var bookLv = 'all', lastBookLv = '';  // 词书详情难度筛选 + 变化时重置分页
function lvName(lv){ return {1:'基础',2:'进阶',3:'高级'}[lv] || '未分级'; }
function lvBadge(w){ return w.lv ? '<span class="lv-badge lv-'+w.lv+'">'+lvName(w.lv)+'</span>' : ''; }
function levelChips(active, words){
  const tot = typeof lexiconTotalCount==='function' ? lexiconTotalCount() : WORDS.length;
  const cnt = lv => words ? (lv==='all'?words.length:words.filter(w=>String(w.lv)===lv).length) : (lv==='all' ? tot : (_lvCount[lv] || 0));
  return [['all','📚 全部',cnt('all')],['1','🔵 基础',cnt('1')],['2','🟢 进阶',cnt('2')],['3','🔴 高级',cnt('3')]].map(x=>
    '<button class="chip'+(active===x[0]?' on':'')+'" data-lv="'+x[0]+'">'+x[1]+' <i>'+x[2]+'</i></button>').join('');
}
function bookById(id){ return (typeof BOOKS==='undefined' || !Array.isArray(BOOKS)) ? null : BOOKS.find(b=>b.id===id) || null; }
function bookName(id){ const b = bookById(id); return b ? b.name : String(id); }
function bookWordCountMeta(b){
  if(!b) return 0;
  if(b._custom) return bookWords(b.id).length;
  if(typeof LEXICON_META==='object' && LEXICON_META && LEXICON_META.bookCounts && typeof LEXICON_META.bookCounts[b.id]==='number') return LEXICON_META.bookCounts[b.id];
  return typeof b.words==='number' ? b.words : bookWords(b.id).length;
}
function bookWords(id){
  if(!_bookWordsCache[id]){
    const book=bookById(id);
    _bookWordsCache[id]=book&&book.units ? book.units.flatMap(u=>u.words).map(w=>WORDS_BY_W[w]).filter(Boolean) : WORDS.filter(w=>(w.b||['default']).includes(id));
  }
  return _bookWordsCache[id];
}
function scopedBookWords(id,slot){
  const book=bookById(id),unit=book&&book.units&&book.units.find(u=>u.id===bookUnits[slot]);
  return unit?unit.words.map(w=>WORDS_BY_W[w]).filter(Boolean):bookWords(id);
}
function filterBookUnit(list,id,slot){
  const allowed=new Set(list.map(w=>w.w));
  return scopedBookWords(id,slot).filter(w=>allowed.has(w.w));
}
function unitPickerAfter(anchor,id){
  let el=$('#'+id);
  if(!el){el=document.createElement('div');el.id=id;anchor.after(el);}
  return el;
}
function renderUnitPicker(el,id,slot,changed){
  if(!el)return;
  const book=bookById(id);
  if(!book||!book.units){el.innerHTML='';return;}
  if(!book.units.some(u=>u.id===bookUnits[slot]))bookUnits[slot]='all';
  el.innerHTML='<label class="book-unit-picker">学习单元 <select aria-label="学习单元"><option value="all">全书 · '+book.words+' 词</option>'+book.units.map(u=>'<option value="'+escapeHtml(u.id)+'"'+(u.id===bookUnits[slot]?' selected':'')+'>'+escapeHtml(u.title)+' · '+u.words.length+' 词</option>').join('')+'</select></label>';
  el.querySelector('select').onchange=e=>{bookUnits[slot]=e.target.value;bookLimit=100;learnLimit=100;changed();};
}
function bookSourceShort(b){
  const s = b.source || '';
  const i = s.lastIndexOf('/');
  return i >= 0 ? s.slice(i+1) : s;
}
function bookChips(active){
  const tot = typeof lexiconTotalCount==='function' ? lexiconTotalCount() : WORDS.length;
  const rows = [['all','📚 全部',tot]].concat((typeof BOOKS==='undefined' ? [] : BOOKS).map(b=>[b.id, b.icon+' '+b.name, bookWordCountMeta(b)]));
  return rows.map(x=>'<button class="chip'+(active===x[0]?' on':'')+'" data-book="'+escapeHtml(x[0])+'">'+escapeHtml(x[1])+' <i>'+x[2]+'</i></button>').join('');
}
var _rootCache = _rootCache || null;
function rootChips(){
  if(_rootCache) return _rootCache;
  if(typeof LEXICON_META==='object' && LEXICON_META && Array.isArray(LEXICON_META.rootChips) && WORDS.length < (LEXICON_META.total||0)){
    _rootCache = LEXICON_META.rootChips.map(x=>x.slice());
    return _rootCache;
  }
  const cnt = {};
  WORDS.forEach(w=>{ if(w.rt) cnt[w.rt] = (cnt[w.rt]||0)+1; });
  _rootCache = Object.entries(cnt).sort((a,b)=>b[1]-a[1]).slice(0,20);
  return _rootCache;
}
function rootChipsHtml(active){
  const rows = [['all','🔤 全部',_rootTotal]].concat(rootChips().map(x=>[x[0],'词根 '+x[0],x[1]]));
  return rows.map(x=>'<button class="chip'+(active===x[0]?' on':'')+'" data-root="'+escapeHtml(x[0])+'">'+escapeHtml(x[1])+' <i>'+x[2]+'</i></button>').join('');
}
function starredStore(){ if(!Array.isArray(state.starred)) state.starred = []; return state.starred; }
function isStarred(w){ return starredStore().includes(w); }
function starBtn(w){ const on = isStarred(w); return '<button class="icon-btn star-btn'+(on?' on':'')+'" data-star="'+escapeHtml(w)+'" title="'+(on?'取消收藏':'收藏')+'">'+(on?'⭐':'☆')+'</button>'; }
function toggleStar(w){
  const s = starredStore();
  if(s.includes(w)){ s.splice(s.indexOf(w),1); toast('已取消收藏'); }
  else { s.push(w); toast('⭐ 已收藏'); }
  saveState(); renderLearnList();
  const stEl = $('#learn-stars'); if(stEl) stEl.innerHTML = starChipsHtml(learnStar);
  if(typeof _dpTargetWord==='string' && _dpTargetWord===w && typeof _syncWordDetailButtons==='function') _syncWordDetailButtons($('#dp-wb'), $('#dp-star'), w);
  if(typeof _bdpTargetWord==='string' && _bdpTargetWord===w && typeof _syncWordDetailButtons==='function') _syncWordDetailButtons($('#bdp-wb'), $('#bdp-star'), w);
  if(typeof _modalTargetWord==='string' && _modalTargetWord===w && $('#word-modal') && !$('#word-modal').classList.contains('hidden') && typeof _syncWordDetailButtons==='function') _syncWordDetailButtons($('#wm-wb'), $('#wm-star'), w);
}
function starChipsHtml(active){
  const tot = typeof lexiconTotalCount==='function' ? lexiconTotalCount() : WORDS.length;
  return [['all','📚 全部',tot],['on','⭐ 已收藏',starredStore().length]].map(x=>
    '<button class="chip'+(active===x[0]?' on':'')+'" data-star-f="'+x[0]+'">'+x[1]+' <i>'+x[2]+'</i></button>').join('');
}
const _baseLearnPool = learnPool;
learnPool = function(){
  let list = _baseLearnPool();
  if(learnZone!=='all') list = list.filter(w=>w.z===learnZone);
  if(learnBook!=='all') list = filterBookUnit(list,learnBook,'learn');
  if(learnLv!=='all') list = list.filter(w=>String(w.lv)===learnLv);
  if(learnRoot!=='all') list = list.filter(w=>w.rt===learnRoot);
  if(learnStar==='on') list = list.filter(w=>isStarred(w.w));
  return list;
};
var _learnLoadFailed = '', _learnLoadGen = 0;
const _baseRenderLearn = renderLearn;
renderLearn = function(){
  learnLimit = 100;
  _baseRenderLearn();
  const zEl = $('#learn-zones');
  if(zEl){ zEl.innerHTML = zoneChips(learnZone); zEl.onclick = e=>{ const b=e.target.closest('[data-z]'); if(b){ learnZone=b.dataset.z; renderLearn(); } }; }
  const bEl = $('#learn-books');
  if(bEl){ bEl.innerHTML = bookChips(learnBook); renderUnitPicker(unitPickerAfter(bEl,'learn-book-unit'),learnBook,'learn',renderLearn); bEl.onclick = e=>{ const b=e.target.closest('[data-book]'); if(b){ _learnLoadFailed=''; learnBook=b.dataset.book; renderLearn(); } }; }
  const lEl = $('#learn-levels');
  if(lEl){ lEl.innerHTML = levelChips(learnLv); lEl.onclick = e=>{ const b=e.target.closest('[data-lv]'); if(b){ learnLv=b.dataset.lv; renderLearn(); } }; }
  const rEl = $('#learn-roots');
  if(rEl){ rEl.innerHTML = rootChipsHtml(learnRoot); rEl.onclick = e=>{ const b=e.target.closest('[data-root]'); if(b){ learnRoot=b.dataset.root; renderLearn(); } }; }
  const sEl = $('#learn-stars');
  if(sEl){ sEl.innerHTML = starChipsHtml(learnStar); sEl.onclick = e=>{ const b=e.target.closest('[data-star-f]'); if(b){ learnStar=b.dataset.starF; renderLearn(); } }; }
  if(typeof renderRailBook==='function') renderRailBook();
  if(typeof updateLearnFilterToggle==='function') updateLearnFilterToggle();
  if(typeof isBookShardLoaded==='function' && !isBookShardLoaded(learnBook) && _learnLoadFailed !== learnBook){
    const targetBook = learnBook;
    const gen = ++_learnLoadGen;
    const loader = (targetBook === 'all' && typeof ensureAllLexicon==='function')
      ? ensureAllLexicon()
      : (typeof ensureBookLoaded==='function' ? ensureBookLoaded(targetBook) : Promise.resolve({ok:true}));
    loader.then(res=>{
      if(gen !== _learnLoadGen || learnBook !== targetBook) return;
      _learnLoadFailed = (res && res.ok) ? '' : targetBook;
      if($('#view-learn') && $('#view-learn').classList.contains('active')) renderLearn();
    });
  }
};
var _flashPreloadGen = 0;
const _baseRenderFlashSetup = renderFlashSetup;
renderFlashSetup = function(){
  _baseRenderFlashSetup();
  const zEl = $('#flash-zones');
  if(zEl){ zEl.innerHTML = zoneChips(flashZone); zEl.onclick = e=>{ const b=e.target.closest('[data-z]'); if(b){ flashZone=b.dataset.z; renderFlashSetup(); } }; }
  const bEl = $('#flash-books');
  if(bEl){ bEl.innerHTML = bookChips(flashBook); renderUnitPicker(unitPickerAfter(bEl,'flash-book-unit'),flashBook,'flash',renderFlashSetup); bEl.onclick = e=>{ const b=e.target.closest('[data-book]'); if(b){ flashBook=b.dataset.book; renderFlashSetup(); } }; }
  const flv = $('#flash-levels');
  if(flv){ flv.innerHTML = levelChips(flashLv); flv.onclick = e=>{ const b=e.target.closest('[data-lv]'); if(b){ flashLv=b.dataset.lv; renderFlashSetup(); } }; }
  if(flashBook !== 'all' && typeof isBookShardLoaded==='function' && !isBookShardLoaded(flashBook) && typeof ensureBookLoaded==='function'){
    const tb = flashBook, gen = ++_flashPreloadGen;
    ensureBookLoaded(tb).then(res=>{ if(gen === _flashPreloadGen && res && res.ok && $('#view-flash') && $('#view-flash').classList.contains('active') && flashBook === tb) renderFlashSetup(); });
  }
};
const _basePracticePool = practicePool;
practicePool = function(){
  let list = _basePracticePool();
  if(pZone!=='all') list = list.filter(w=>w.z===pZone);
  if(pBook!=='all') list = filterBookUnit(list,pBook,'practice');
  if(pLv!=='all') list = list.filter(w=>String(w.lv)===pLv);
  return list;
};
var _pracPreloadGen = 0;
const _baseRenderPracticeSetup = renderPracticeSetup;
renderPracticeSetup = function(){
  _baseRenderPracticeSetup();
  const zEl = $('#p-zones');
  if(zEl){ zEl.innerHTML = zoneChips(pZone); zEl.onclick = e=>{ const b=e.target.closest('[data-z]'); if(b){ pZone=b.dataset.z; renderPracticeSetup(); } }; }
  const bEl = $('#p-books');
  if(bEl){
    bEl.innerHTML = bookChips(pBook);
    renderUnitPicker(unitPickerAfter(bEl,'practice-book-unit'),pBook,'practice',renderPracticeSetup);
    bEl.onclick = e=>{ const b=e.target.closest('[data-book]'); if(b){ pBook=b.dataset.book; renderPracticeSetup(); } };
  }
  const poolLoading = typeof isBookShardLoaded==='function' && !isBookShardLoaded(pBook);
  const available=practicePool().filter(w=>practiceEntryUsable(w,pType));
  let hint=$('#practice-available');
  if(!hint){hint=document.createElement('p');hint.id='practice-available';hint.className='muted';$('#p-start').parentNode.before(hint);}
  if(poolLoading){
    const estCnt = pBook==='all' ? (typeof lexiconTotalCount==='function'?lexiconTotalCount():0) : bookWordCountMeta(bookById(pBook));
    hint.textContent='当前范围 '+estCnt+' 词 · 点击「开始练习」将按需加载所需分片';
    if(pBook !== 'all' && typeof ensureBookLoaded==='function'){
      const tb = pBook, gen = ++_pracPreloadGen;
      ensureBookLoaded(tb).then(res=>{ if(gen === _pracPreloadGen && res && res.ok && $('#view-practice') && $('#view-practice').classList.contains('active') && pBook === tb) renderPracticeSetup(); });
    }
  } else {
    hint.textContent='当前范围 '+practicePool().length+' 词 · 此题型可练 '+available.length+' 词'+(['syn','mcq','listen','match'].includes(pType)?'（仅使用已收录近义表达的词）':'');
  }
  const plv = $('#p-levels');
  if(plv){ plv.innerHTML = levelChips(pLv); plv.onclick = e=>{ const b=e.target.closest('[data-lv]'); if(b){ pLv=b.dataset.lv; renderPracticeSetup(); } }; }
  const ph = $('#p-hints');
  if(ph){
    const s = sett();
    ph.innerHTML = [['cd','中文+释义'],['c','仅中文'],['off','无提示']].map(o=>'<button class="chip'+(s.pHint===o[0]?' on':'')+'" data-v="'+o[0]+'">'+o[1]+'</button>').join('');
    ph.onclick = e=>{ const b=e.target.closest('[data-v]'); if(b){ saveSett({pHint:b.dataset.v}); renderPracticeSetup(); } };
  }
};
var _offlineBooksDownloading = false;
function countMasteredForBook(b){
  if(!b) return { seen: 0, mastered: 0 };
  if(b._custom || (typeof isBookShardLoaded==='function' && isBookShardLoaded(b.id))){
    const ws = bookWords(b.id);
    let seen = 0, mastered = 0;
    for(let i=0;i<ws.length;i++){
      const w = ws[i].w;
      if(wordStat(w).seen>0) seen++;
      if(isMastered(w)) mastered++;
    }
    return { seen, mastered };
  }
  const hasStats = Object.keys(state.stats || {}).length > 0;
  if(!hasStats) return { seen: 0, mastered: 0 };
  if(typeof LEX_INDEX_BY_W === 'object' && LEX_INDEX_BY_W && typeof lexiconIndexReady==='function' && lexiconIndexReady()){
    const idxBooks = Array.isArray(window.LEX_INDEX_BOOKS) ? window.LEX_INDEX_BOOKS : (typeof BOOKS==='undefined' ? [] : BOOKS.filter(x=>!x._custom).map(x=>x.id));
    const bi = idxBooks.indexOf(b.id);
    if(bi < 0) return { seen: 0, mastered: 0 };
    const bit = 1 << bi;
    let seen = 0, mastered = 0;
    for(const w of Object.keys(state.stats || {})){
      const rec = Object.prototype.hasOwnProperty.call(LEX_INDEX_BY_W, w) ? LEX_INDEX_BY_W[w] : null;
      if(rec && (rec.bMask & bit) !== 0){
        if(wordStat(w).seen>0) seen++;
        if(isMastered(w)) mastered++;
      }
    }
    return { seen, mastered };
  }
  return { seen: 0, mastered: 0 };
}
var _booksShelfIdxPending = false;
function renderBooksShelf(){
  const shelf = $('#books-shelf');
  if(!shelf) return;
  const list = (typeof BOOKS==='undefined' || !Array.isArray(BOOKS)) ? [] : BOOKS;
  if(!list.length){ shelf.innerHTML = '<div class="empty">该词书将在后续版本接入</div>'; return; }
  const offlineBar = '<div class="books-offline-bar" id="books-offline-bar"><span id="books-offline-summary">📦 正在检查离线缓存状态…</span><button class="btn btn-ghost btn-sm" id="books-offline-all" type="button"'+( _offlineBooksDownloading ? ' disabled' : '' )+'>📥 一键离线全部词书</button></div>';
  shelf.innerHTML = offlineBar + '<div class="books-grid">'+list.map(b=>{
    const cnt = bookWordCountMeta(b);
    const st = countMasteredForBook(b);
    const m = st.mastered;
    const pct = cnt ? Math.round(m/cnt*100) : 0;
    const initialBadge = b._custom
      ? '<span class="bk-offline ok" data-offline-badge="1">💾 本地词书</span>'
      : ((typeof isBookShardLoaded==='function' && isBookShardLoaded(b.id))
        ? '<span class="bk-offline ok" data-offline-badge="1">📦 已可离线</span>'
        : '<span class="bk-offline" data-offline-badge="1">'+(navigator.onLine ? '☁️ 按需加载' : '⚠️ 离线未缓存')+'</span>');
    return '<div class="book-card" data-book="'+escapeHtml(b.id)+'">'+
      '<span class="bk-ico">'+escapeHtml(b.icon)+'</span>'+
      '<span class="bk-ring'+(cnt?'' : ' empty')+'" style="--p:'+pct+'" title="完成度 '+pct+'%（已掌握 '+m+'/'+cnt+'）"><span class="in">'+pct+'%</span></span>'+
      '<span class="bk-name">'+escapeHtml(b.name)+'</span>'+
      '<span class="bk-desc">'+escapeHtml(b.desc)+'</span>'+
      initialBadge+
      '<span class="bk-foot"><span>'+cnt+' 词</span><span>'+escapeHtml(bookSourceShort(b))+'</span><span class="bk-flag '+(cnt>0 ? (m>0?'live':'soon') : 'soon')+'">'+(cnt>0 ? ('已掌握 '+m) : '该词书将在后续版本接入')+'</span></span>'+
    '</div>';
  }).join('')+'</div>';
  const dlBtn = $('#books-offline-all');
  if(dlBtn && !dlBtn.dataset.bound){
    dlBtn.dataset.bound = '1';
    dlBtn.addEventListener('click', ()=>{
      if(_offlineBooksDownloading || typeof downloadAllBooksOffline!=='function') return;
      _offlineBooksDownloading = true;
      dlBtn.disabled = true;
      const sumEl = $('#books-offline-summary');
      if(sumEl) sumEl.textContent = '⏳ 正在下载全部离线词书分片…';
      downloadAllBooksOffline((done, total)=>{
        if(sumEl) sumEl.textContent = '⏳ 正在缓存离线词书（'+done+' / '+total+'）…';
      }).then(res=>{
        _offlineBooksDownloading = false;
        toast(res && res.ok ? '✅ 全部 '+res.totalCount+' 本词书已缓存，支持完全离线使用' : '⚠️ 部分词书缓存失败，请联网后重试');
        if($('#view-books') && $('#view-books').classList.contains('active')) renderBooksShelf();
        if($('#view-settings') && $('#view-settings').classList.contains('active')) renderBookSettings();
      });
    });
  }
  if(typeof getOfflineBookStatus === 'function'){
    getOfflineBookStatus().then(st=>{
      if(!$('#books-shelf')) return;
      const sumEl = $('#books-offline-summary');
      if(sumEl) sumEl.textContent = '📦 已离线缓存 '+st.cachedCount+' / '+st.totalCount+' 本内置词书';
      Object.keys(st.books).forEach(bid=>{
        const card = shelf.querySelector('.book-card[data-book="'+bid+'"]');
        const badge = card && card.querySelector('[data-offline-badge]');
        if(!badge) return;
        const info = st.books[bid];
        if(info.ready){ badge.className = 'bk-offline ok'; badge.textContent = '📦 已可离线'; }
        else { badge.className = 'bk-offline'; badge.textContent = navigator.onLine ? '☁️ 按需加载（'+info.gzKB+' KB）' : '⚠️ 离线未缓存'; }
      });
    });
  }
  if(Object.keys(state.stats || {}).length > 0 && typeof lexiconIndexReady==='function' && !lexiconIndexReady() && !_booksShelfIdxPending && typeof ensureLexIndex==='function'){
    _booksShelfIdxPending = true;
    ensureLexIndex().then(res=>{
      _booksShelfIdxPending = false;
      if(res && res.ok && $('#view-books') && $('#view-books').classList.contains('active') && !$('#books-shelf').classList.contains('hidden')) renderBooksShelf();
    });
  }
}
const _shEl = $('#books-shelf');
if(_shEl) _shEl.addEventListener('click', e=>{ if(e.target.closest('#books-offline-bar')) return; const c=e.target.closest('.book-card[data-book]'); if(c){ location.hash = '#/book/'+encodeURIComponent(c.dataset.book); if(typeof applyRoute==='function') applyRoute(); } });
var _bookDetailGen = 0, _bookLoadError = false;
function openBookDetail(id){
  const b = bookById(id);
  const shelf = $('#books-shelf');
  const detail = $('#books-detail');
  if(!b || !shelf || !detail) return;
  if(typeof closeBookSideDetail==='function') closeBookSideDetail(false);
  curBookId = id;
  bookUnits.detail='all';
  curBookQuery = '';
  bookLimit = 100; lastBookQ = '';
  bookLv = 'all'; lastBookLv = '';
  _bookLoadError = false;
  const gen = ++_bookDetailGen;
  shelf.classList.add('hidden');
  detail.classList.remove('hidden');
  if(typeof syncFocusChrome==='function') syncFocusChrome();
  if(typeof window._syncV132Segs==='function') window.requestAnimationFrame(window._syncV132Segs);
  const ready = typeof isBookShardLoaded==='function' ? isBookShardLoaded(id) : true;
  const ws = ready ? bookWords(id) : [];
  const totalCnt = ready ? ws.length : bookWordCountMeta(b);
  const st = countMasteredForBook(b);
  const m = ready ? ws.filter(w=>isMastered(w.w)).length : st.mastered;
  const wbN = ready ? ws.filter(w=>state.wordbook.includes(w.w)).length : 0;
  detail.innerHTML =
    '<div class="book-detail-cover">'+
      '<span class="bk-ico bk-lg">'+escapeHtml(b.icon)+'</span>'+
      '<span class="bk-name">'+escapeHtml(b.name)+'</span>'+
      '<span class="bk-desc">'+escapeHtml(b.desc)+'</span>'+
      '<span class="bk-foot"><span>共 '+totalCnt+' 词</span><span>已掌握 '+m+'</span><span>生词 '+wbN+'</span></span>'+
      '<div class="src-row">'+
        '<span class="src-name">来源</span>'+
        '<span class="src-meta">'+escapeHtml(b.source||'')+'</span>'+
        '<span class="src-license">'+escapeHtml(b.license||'')+'</span>'+
      '</div>'+
      '<div style="display:flex;gap:10px;flex-wrap:wrap">'+
        '<button class="btn btn-ghost btn-sm" data-book-back="1">← 返回</button>'+
        '<button class="btn btn-primary" id="book-recite-btn">📖 开始背诵</button>'+
        '<button class="btn btn-ghost" id="book-practice-btn">✍️ 开始练习</button>'+
        (b._custom ? '<button class="btn btn-ghost btn-sm custom-book-del" id="custom-book-del" type="button">🗑️ 删除词书</button>' : '')+
      '</div>'+
    '</div>'+
    '<div id="book-unit-controls"></div>'+
    '<div style="margin-bottom:10px"><input id="book-search" type="text" placeholder="🔍 搜索本书单词 / 同义词 / 中文释义…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></div>'+
    '<div class="chips" id="book-levels" style="margin-bottom:10px"></div>'+
    '<div class="learn-split" id="book-split">'+
      '<div class="book-word-list" id="book-word-list"></div>'+
      '<aside class="detail-pane hidden" id="book-detail-pane" aria-label="单词详情">'+
        '<div class="dp-inner">'+
          '<button class="dp-close" id="bdp-close" type="button" aria-label="收起详情" title="收起详情 (Esc)">×</button>'+
          '<div class="wm-head" id="bdp-head"></div>'+
          '<div id="bdp-body"></div>'+
          '<div class="wm-foot">'+
            '<button class="btn btn-ghost btn-sm" id="bdp-wb" type="button"></button>'+
            '<button class="btn btn-ghost btn-sm" id="bdp-star" type="button"></button>'+
          '</div>'+
        '</div>'+
      '</aside>'+
    '</div>'+
    '<div id="book-recite" class="hidden"></div>';
  const delBtn = $('#custom-book-del');
  if(delBtn) delBtn.addEventListener('click', ()=>{ removeCustomBook(id); });
  if(!ready && typeof ensureBookLoaded === 'function'){
    const info = typeof LEXICON_META==='object' && LEXICON_META && LEXICON_META.assets && LEXICON_META.assets.books && LEXICON_META.assets.books[id];
    const szHint = info && info.gzKB ? ('（约 '+info.gzKB+' KB）') : '';
    const wl = $('#book-word-list');
    if(wl) wl.innerHTML = '<div class="empty">⏳ 正在按需加载《'+escapeHtml(b.name)+'》分片'+szHint+'…</div>';
    ensureBookLoaded(id).then(res=>{
      if(gen !== _bookDetailGen || curBookId !== id) return;
      if(!res || !res.ok){
        _bookLoadError = true;
        if(wl) wl.innerHTML = '<div class="empty">⚠️ 当前处于离线状态，且《'+escapeHtml(b.name)+'》离线分片尚未缓存。<br><span style="font-size:12px;color:var(--muted)">请联网后重试，或返回词书页打开已离线缓存的词书。</span><br><button class="btn btn-primary btn-sm empty-btn" id="book-retry-load" type="button">↻ 重试加载</button></div>';
        const rb = $('#book-retry-load');
        if(rb) rb.addEventListener('click', ()=>openBookDetail(id));
        return;
      }
      openBookDetail(id);
    });
    return;
  }
  renderBookWordList();
}
function renderBookWordList(){
  const box = $('#book-word-list');
  if(!box || !curBookId) return;
  const ws = scopedBookWords(curBookId,'detail');
  renderUnitPicker($('#book-unit-controls'),curBookId,'detail',renderBookWordList);
  if(!ws.length){ box.innerHTML = '<div class="empty">该词书将在后续版本接入</div>'; return; }
  const q = curBookQuery.trim().toLowerCase();
  if(lastBookQ !== q){ lastBookQ = q; bookLimit = 100; }
  if(lastBookLv !== bookLv){ lastBookLv = bookLv; bookLimit = 100; }
  const lvEl = $('#book-levels');
  if(lvEl){ lvEl.innerHTML = levelChips(bookLv,ws); lvEl.onclick = e=>{ const b=e.target.closest('[data-lv]'); if(b){ bookLv=b.dataset.lv; renderBookWordList(); } }; }
  let list = q ? ws.filter(w=>wordQueryText(w).includes(q)) : ws;
  if(bookLv!=='all') list = list.filter(w=>String(w.lv)===bookLv);
  if(!list.length){ box.innerHTML = '<div class="empty">'+(bookLv!=='all' ? '该难度下没有单词' : '没有找到与「<b>'+escapeHtml(curBookQuery.trim())+'</b>」匹配的单词')+'</div>'; return; }
  const shown = list.slice(0, bookLimit);
  box.innerHTML = shown.map(w=>{
    const syn = w.s.map(s=>'<button class="syn-chip'+(hasWordDetail(s)?' linkable':'')+'" data-w="'+escapeHtml(s)+'">'+escapeHtml(s)+(hasWordDetail(s)?' 📖':'')+'</button>').join('');
    return '<div class="book-word-item" data-w="'+escapeHtml(w.w)+'">'+
      '<button type="button" class="bw-main" data-open-word="'+escapeHtml(w.w)+'">'+
      '<span class="bw-word">'+escapeHtml(w.w)+'</span>'+lvBadge(w)+
      '<span class="bw-cn">'+escapeHtml(w.c)+'</span>'+
      '</button>'+
      '<span class="bw-syn">'+syn+'</span>'+
    '</div>';
  }).join('') +
    (list.length > bookLimit
      ? '<div class="learn-more-bar"><button class="btn btn-ghost btn-sm" id="book-more">加载更多（已显示 '+bookLimit+' / '+list.length+'）</button></div>'
      : '');
  const more = box.querySelector('#book-more');
  if(more) more.addEventListener('click', ()=>{ bookLimit += 100; renderBookWordList(); });
  if(typeof _syncBookSelectedRow === 'function') _syncBookSelectedRow();
}
function startBookPractice(){
  if(!curBookId) return;
  if(typeof cancelPracticeSpeech==='function') cancelPracticeSpeech();
  if(typeof quitPractice==='function') quitPractice();
  pBook = curBookId;
  bookUnits.practice=bookUnits.detail;
  const _bk = bookById(curBookId);
  if(_bk && (_bk.units || _bk.unitCount > 0)){
    pTopics.clear();pLv='all';pZone='all';pType='word2cn';
    $$('#p-types .type-card').forEach(c=>{const input=c.querySelector('input');input.checked=input.value===pType;c.classList.toggle('sel',input.checked);});
  }
  saveSett({book: curBookId});
  renderPracticeSetup();
  switchView('practice');
}
(function bindBookDetail(){
  const bd = $('#books-detail');
  if(!bd) return;
  bd.addEventListener('click', e=>{
    if(e.target.closest('[data-book-back]')){ location.hash = '#/books'; if(typeof applyRoute==='function') applyRoute(); return; }
    if(e.target.closest('#book-recite-btn')){ startRecite(); return; }
    if(e.target.closest('#book-practice-btn')){ startBookPractice(); return; }
    if(e.target.closest('#bdp-close')){ closeBookSideDetail(true); return; }
    if(e.target.closest('#bdp-head')){ const spk=e.target.closest('[data-speak]'); if(spk) speak(spk.dataset.speak); return; }
    if(e.target.closest('#bdp-body')){
      const tb = e.target.closest('.book-tag[data-book]');
      if(tb){ if(typeof learnBook!=='undefined') learnBook = tb.dataset.book; closeBookSideDetail(); switchView('learn'); return; }
      const ch = e.target.closest('[data-w]');
      if(ch){ const cw=ch.dataset.w; if(hasWordDetail(cw)) openBookSideDetail(cw); else speak(cw); return; }
      const spk = e.target.closest('[data-speak]');
      if(spk) speak(spk.dataset.speak);
      return;
    }
    if(e.target.closest('#bdp-wb')){
      const btn = $('#bdp-wb'); const w = btn && btn.dataset.w; if(!w) return;
      if(state.wordbook.includes(w)){ state.wordbook = state.wordbook.filter(x=>x!==w); toast('已从生词本移除'); }
      else { state.wordbook.push(w); toast('已加入生词本'); }
      saveState(); renderStats();
      _syncWordDetailButtons($('#bdp-wb'), $('#bdp-star'), w);
      return;
    }
    if(e.target.closest('#bdp-star')){
      const btn = $('#bdp-star'); const w = btn && btn.dataset.w; if(!w) return;
      toggleStar(w);
      return;
    }
    const chip = e.target.closest('.syn-chip[data-w]');
    if(chip){ const cw=chip.dataset.w; if(hasWordDetail(cw)){ if(_isExpandedDesktop()) openBookSideDetail(cw, chip); else openWordDetail(cw); } else { speak(cw); } return; }
    const sp = e.target.closest('[data-speak]');
    if(sp) return;
    const mainBtn = e.target.closest('.bw-main[data-open-word]');
    if(mainBtn){ if(_isExpandedDesktop()) openBookSideDetail(mainBtn.dataset.openWord, mainBtn); else openWordDetail(mainBtn.dataset.openWord); return; }
    const item = e.target.closest('.book-word-item[data-w]');
    if(item){ const tr = item.querySelector('.bw-main') || item; if(_isExpandedDesktop()) openBookSideDetail(item.dataset.w, tr); else openWordDetail(item.dataset.w); }
  });
  let _bookSearchTimer = null;
  bd.addEventListener('input', e=>{
    if(e.target && e.target.id==='book-search'){
      curBookQuery = e.target.value;
      clearTimeout(_bookSearchTimer);
      if(!curBookQuery.trim()){ _bookSearchTimer = null; renderBookWordList(); return; }
      _bookSearchTimer = setTimeout(()=>{ _bookSearchTimer = null; renderBookWordList(); }, 150);
    }
  });
})();
/* 词书进度面板随统计页统一刷新 */
function renderBookProgressPanel(){
  const sec = $('#view-stats');
  if(!sec) return;
  let panel = $('#book-progress-panel');
  if(!panel){
    panel = document.createElement('div');
    panel.className = 'panel book-progress-panel';
    panel.id = 'book-progress-panel';
    panel.innerHTML = '<h3>📚 词书进度 <span style="font-weight:400;color:var(--muted)">（按词书统计学习进度）</span></h3><div id="book-progress-rows"></div>';
    const anchor = $('#topic-progress');
    const ref = anchor ? anchor.closest('.panel') : null;
    if(ref && ref.parentNode) ref.parentNode.insertBefore(panel, ref.nextSibling);
    else sec.appendChild(panel);
  }
  const rows = $('#book-progress-rows');
  if(!rows) return;
  rows.innerHTML = (typeof BOOKS==='undefined' ? [] : BOOKS).map(b=>{
    const total = bookWordCountMeta(b);
    const st = countMasteredForBook(b);
    const seen = st.seen, m = st.mastered;
    const pct = total ? Math.round(seen/total*100) : 0;
    return '<div class="book-bar">'+
      '<span class="bn">'+escapeHtml(b.icon)+' '+escapeHtml(b.name)+'</span>'+
      '<div class="track"><div class="fill" style="width:'+pct+'%"></div></div>'+
      '<span class="pct">'+seen+'/'+total+'</span>'+
      '<span style="grid-column:1/-1;font-size:12px;color:var(--muted)">已学 '+seen+' 词 · 已掌握 '+m+' 词</span>'+
    '</div>';
  }).join('');
}
/* 词书设置随设置页统一刷新 */
/* ================= v11.2: 网站功能说明（设置页折叠栏，每次更新在此补充） ================= */
var FEATURES = [
  { cat:'📚 学习核心', items:[
    {t:'词库', d:'全量雅思词汇，可按 专区/主题/词书/难度/词根 筛选；搜索支持单词/同义词/中文/词根'},
    {t:'词书', d:'16 本词书：覆盖新东方雅思乱序版、真题高频、听力拼写、雅思真经、AWL/NAWL 学术词汇、写作 Task 2/图表、阅读高频与同义改写、口语话题与 Part 2、Band 9、牛津核心与短语动词，并支持本地导入 JSON/CSV/TSV 词书'},
    {t:'闪卡', d:'看词想义，支持左右滑手势标记认识/不认识，快速过词'},
    {t:'练习', d:'7 种题型：选择题/配对题/听力题/听写/看词选义/听音选义/同义替换 + 背诵模式（顺序/乱序，错词自动重背）'},
    {t:'同义替换挑战', d:'专项练习：句内替换 4 选 1（正向/反向/混合），答对连击，练「同义替换」技能'}
  ]},
  { cat:'🧠 智能记忆', items:[
    {t:'掌握度 5 级', d:'陌生/认识/模糊/掌握/熟练，由练习记录自动判定'},
    {t:'艾宾浩斯复习', d:'答对按 1/3/7/15/30 天自动安排复习，首页「今日待复习」一键刷到期词；答错重置并计入错题本'},
    {t:'遗忘曲线图', d:'统计页按你的复习间隔自动绘制记忆强度曲线'},
    {t:'学习热力图', d:'统计页 12 周学习足迹，每天练习自动记录'},
    {t:'错题本', d:'答错自动记录并立即进入今日复习队列，统计页可一键重练；「错题主题分析」看你的薄弱主题并推荐词书'}
  ]},
  { cat:'🔤 词根词缀 · 🔀 近义词辨析', items:[
    {t:'词根拆解', d:'学术词标注 词根+词缀+记忆提示，单词详情点开即看'},
    {t:'按词根筛词', d:'词库页「词根」筛选条 + 搜索直接匹配词根（如输 spect 出 inspect/respect…）'},
    {t:'近义词辨析', d:'高频同义词用法区分（如 important/crucial/vital 什么时候用哪个），单词详情可看'}
  ]},
  { cat:'⚙️ 个性化', items:[
    {t:'每日目标与打卡', d:'可调每日目标；每天首次练习自动打卡，也可手动；连续打卡统计'},
    {t:'星标收藏', d:'单词卡片/详情点 ⭐ 收藏，词库可按「⭐ 已收藏」筛选'},
    {t:'每日提醒', d:'设置里开启后，到点浏览器通知提醒复习当天到期单词'},
    {t:'今日学习报告', d:'统计页按日汇总：今日练习/正确率/连续打卡/明日待复习/薄弱主题+建议'},
    {t:'发音', d:'英音/美音/具体语音 + 语速，设置里可检测本机语音并试听；单词、例句整句朗读'},
    {t:'外观', d:'浅色/深色/跟随系统 + 字号调节（5 档）+ 布局（手机自动切换手机版，可手动强制）'},
    {t:'键盘快捷键', d:'WASD / 方向键 选答案 · 空格 下一题 / 翻转 · A/← 认识 · F/2 模糊 · D/→ 不认识'}
  ]},
  { cat:'💾 数据', items:[
    {t:'云端同步', d:'登录后自动同步学习进度。换设备时，登录同一账号即可恢复已同步的进度。'},
    {t:'备份与恢复', d:'一键导出/导入备份；学习小结可导出图片 / 打印 PDF；可重置全部数据'}
  ]},
  { cat:'📣 反馈', items:[
    {t:'反馈建议', d:'设置页反馈表单（留邮箱可收到回复）'}
  ]}
];
var FEATURE_LOG = [
  {v:'v13.5', t:'云端自动压缩学习历史，换设备时可分段恢复已同步的进度。离线答题后，联网即可继续同步。即使上传成功后没有收到确认，重试上传同一条记录也不会重复计数。'},
  {v:'v13.4', t:'全站多轮红蓝对抗加固：修复 4 个 P0 与 30+ 个 P1/P2（增量云同步校验与 6 MB 分批、IDB 降级回退与命名空间就绪等待、练习选项/反向无同义词兜底、弹窗焦点陷阱与无障碍、SW 资产校验与原子构建）'},
  {v:'v13.3', t:'新增原位 ⌘K 命令面板（查词/词书/快捷操作，不打断当前页面）；词书详情桌面 ≥1024px 同步升级为 List-Detail 双栏常驻面板；补齐 CHANGELOG.md'},
  {v:'v13.2', t:'黑曜石/暖纸双主题表面质感与高光内描边升级、首页 Hero 与双行动卡 Bento 精修、桌面鼠标跟随微光卡片、分段导航弹簧滑块指示器与磨砂玻璃底栏'},
  {v:'v13.1', t:'桌面端 ≥1024px 词库新增 List-Detail 双栏常驻单词详情面板，支持连续查词、同义词联动、收藏双向同步与 Esc 收起'},
  {v:'v13.0', t:'底层与界面全面升级：IndexedDB 增量事务持久化、词库分片与 SDK 按需加载、增量 CRDT 云同步与离线 Outbox；上线 4px/8px 设计 Token、移动端 ≥44px 触控热区、消除 641–719px 断层及原生微交互'},
  {v:'v12.1', t:'学术纸墨（Editorial Paper）全站视觉重构：桌面端左侧边栏导航、线性图标系统、全局 ⌘K 搜索与沉浸专注态'},
  {v:'v12.0', t:'新增 Task 2/阅读词书与高分短语听力牛津扩充（8103 词）；支持本地导入自定义词书；手机底部导航/滑动手势/PWA 及桌面吸顶导航'},
  {v:'v11.9.1', t:'修复备份校验、多标签页保存、账号隔离与同步冲突；修正配对判分、反向复习、背诵重学和离开后自动发音'},
  {v:'v11.9', t:'新增新东方雅思词书、原书单元选择与基础词条；已复核近义表达用于替换练习'},
  {v:'v11.8', t:'修复出题答案泄露与反向解释、词库自我同义和工程师词条、深色模式选中与反馈状态'},
  {v:'v11.7', t:'同义替换专项挑战 / 键盘快捷键 / 错题入复习队列 / 词书完成度环形 / 每日一词高级化'},
  {v:'v11.6', t:'发音设置补全 / 闪卡修正 / 新手引导 / 今日学习报告 / 技术体验（搜索·导出·云同步）'},
  {v:'v11.5', t:'增强：单词星标 / 每日提醒 / 错题主题分析'},
  {v:'v11.4', t:'扩词：写作图表词 / 口语Part2专题 / 学术短语动词 词书 + 近义词辨析'},
  {v:'v11.3', t:'手机布局优化（自动/手动切换）'},
  {v:'v11.2', t:'词根词缀记忆（词根拆解 + 按词根筛词）'},
  {v:'v11.1', t:'遗忘曲线图 / 学习热力图 / 复习看板'},
  {v:'v11.0', t:'智能记忆引擎（掌握度 / 艾宾浩斯调度 / 今日待复习 / 错题本 / 例句朗读）'},
  {v:'v10.4', t:'单词难度分级 + 三批扩词'},
  {v:'v10.3', t:'练习自动发音 / 首页更新内容 / 反馈可回复'},
  {v:'v10.2', t:'SEO 优化（搜索收录）'},
  {v:'v10.1', t:'词库/词书列表分页（打开不卡）'},
  {v:'v10.0', t:'词书系统 / 背诵模式 / 哈希路由'},
  {v:'v9.0', t:'首页改版学习中心 / 深色模式'}
];
function renderFeatureGuide(){
  const body = $('#feature-guide-body'); if(!body) return;
  const cats = FEATURES.map(c=>'<div class="fg-cat"><div class="fg-cat-t">'+escapeHtml(c.cat)+'</div>'+
    c.items.map(it=>'<div class="fg-item"><span class="fg-it">'+escapeHtml(it.t)+'</span><span class="fg-id">'+escapeHtml(it.d)+'</span></div>').join('')+'</div>').join('');
  const log = '<div class="fg-cat"><div class="fg-cat-t">📈 版本更新记录</div>'+FEATURE_LOG.map(l=>'<div class="fg-item"><span class="fg-it">'+escapeHtml(l.v)+'</span><span class="fg-id">'+escapeHtml(l.t)+'</span></div>').join('')+'</div>';
  body.innerHTML = cats + log;
}
/* 功能说明随设置页统一刷新 */
function renderBookSettings(){
  const sec = $('#view-settings');
  if(!sec) return;
  let panel = $('#set-book-panel');
  if(!panel){
    panel = document.createElement('div');
    panel.className = 'panel';
    panel.id = 'set-book-panel';
    panel.setAttribute('data-set-group', 'study');
    panel.innerHTML =
      '<h3>📚 词书</h3>'+
      '<div class="set-row"><div class="set-label">默认词书</div><div class="set-control chips" id="set-book"></div></div>'+
      '<div class="set-row"><div class="set-label">离线缓存</div><div class="set-control" id="set-book-offline"></div></div>'+
      '<div class="set-row"><div class="set-label">词书来源</div><div class="set-control" id="set-book-src"></div></div>';
    const about = sec.querySelector('#set-about');
    const anchor = about ? about.closest('.panel') : null;
    if(anchor && anchor.parentNode) sec.insertBefore(panel, anchor);
    else sec.appendChild(panel);
    if(typeof syncSettingsTabs==='function') syncSettingsTabs();
  }
  const sb = $('#set-book');
  if(sb){
    sb.innerHTML = bookChips(sett().book || 'all');
    sb.onclick = e=>{ const b=e.target.closest('[data-book]'); if(b){ learnBook = flashBook = pBook = b.dataset.book; saveSett({book:b.dataset.book}); renderLearn(); renderFlashSetup(); renderPracticeSetup(); if(typeof renderRailBook==='function') renderRailBook(); } };
  }
  const src = $('#set-book-src');
  if(src){
    src.innerHTML = (typeof BOOKS==='undefined' ? [] : BOOKS).map(b=>
      '<div class="src-row">'+
        '<span class="src-name">'+escapeHtml(b.icon)+' '+escapeHtml(b.name)+'</span>'+
        '<span class="src-meta">'+escapeHtml(b.source||'')+'</span>'+
        '<span class="src-license">'+escapeHtml(b.license||'')+'</span>'+
        (b.id==='oxford' ? '<span style="flex-basis:100%;font-size:12px;color:var(--muted)">牛津 3000 词表版权归 Oxford University Press 所有，仅作非商用学习用途，使用需署名</span>' : '')+
      '</div>'
    ).join('');
  }
  const offEl = $('#set-book-offline');
  if(offEl && typeof getOfflineBookStatus === 'function'){
    offEl.innerHTML = '<span id="set-offline-summary" class="muted">检查离线缓存状态中…</span> <button class="btn btn-ghost btn-sm" id="set-offline-all" type="button"'+( _offlineBooksDownloading ? ' disabled' : '' )+'>📥 一键离线全部词书</button>';
    getOfflineBookStatus().then(st=>{
      const se = $('#set-offline-summary');
      if(se) se.textContent = '已离线缓存 '+st.cachedCount+' / '+st.totalCount+' 本内置词书';
    });
    const ob = $('#set-offline-all');
    if(ob && !ob.dataset.bound){
      ob.dataset.bound = '1';
      ob.addEventListener('click', ()=>{
        if(_offlineBooksDownloading || typeof downloadAllBooksOffline!=='function') return;
        _offlineBooksDownloading = true;
        ob.disabled = true;
        downloadAllBooksOffline((done, total)=>{
          const se = $('#set-offline-summary');
          if(se) se.textContent = '正在下载离线词书（'+done+' / '+total+'）…';
        }).then(res=>{
          _offlineBooksDownloading = false;
          toast(res && res.ok ? '✅ 全部 '+res.totalCount+' 本词书已缓存，支持离线学习' : '⚠️ 部分词书缓存失败，请检查网络');
          renderBookSettings();
          if($('#view-books') && $('#view-books').classList.contains('active')) renderBooksShelf();
        });
      });
    }
  }
}
(function initV10(){
  const s0 = sett();
  if(s0 && s0.book) learnBook = flashBook = pBook = s0.book;
})();
/* ================= v10.3: 背诵模式 ================= */
let recite = {book:'', pool:[], rep:[], wrongs:[], idx:0, correct:0, fuzzy:0, wrong:0, round:0, order:'seq'};
function reciteStore(){
  if(!state.recite || typeof state.recite!=='object') state.recite = {books:{}};
  if(!state.recite.books || typeof state.recite.books!=='object') state.recite.books = {};
  return state.recite;
}
var _reciteStartGen = 0;
function startRecite(){
  if(!curBookId) return;
  if(typeof isBookShardLoaded==='function' && !isBookShardLoaded(curBookId) && typeof ensureBookLoaded==='function'){
    const targetId = curBookId, gen = ++_reciteStartGen;
    toast('⏳ 正在加载词书分片…');
    ensureBookLoaded(targetId).then(res=>{
      if(gen !== _reciteStartGen || curBookId !== targetId || !$('#view-books') || !$('#view-books').classList.contains('active') || $('#books-detail').classList.contains('hidden')) return;
      if(!res || !res.ok){ toast('⚠️ 当前离线且该词书未缓存，无法开始背诵'); return; }
      startRecite();
    });
    return;
  }
  const ws = scopedBookWords(curBookId,'detail');
  if(ws.length===0){ toast('该词书暂无单词，将在后续版本接入'); return; }
  recite.book = curBookId;
  bookUnits.recite=bookUnits.detail;
  for(const id of ['book-unit-controls','book-levels']){const el=$('#'+id);if(el)el.classList.add('hidden');}
  const cover = document.querySelector('.book-detail-cover');
  if(cover) cover.classList.add('hidden');
  const sb = $('#book-search');
  if(sb && sb.parentNode) sb.parentNode.style.display = 'none';
  const wl = $('#book-word-list');
  if(wl) wl.classList.add('hidden');
  if(typeof closeBookSideDetail==='function') closeBookSideDetail();
  const br = $('#book-recite');
  if(!br) return;
  br.classList.remove('hidden');
  brSetup();
}
function brSetup(){
  const br = $('#book-recite');
  if(!br) return;
  const ws = scopedBookWords(recite.book,'recite');
  const st = reciteStore();
  const rb = st.books[recite.book];
  const stats = (rb && rb.rounds) ? ('本书累计背诵 '+rb.rounds+' 轮 · 累计正确率 '+((rb.correct+rb.wrong)>0 ? Math.round(rb.correct/(rb.correct+rb.wrong)*100) : 0)+'%') : '尚未背诵过';
  br.innerHTML =
    '<div class="br-setup">'+
      '<h3>📖 背诵模式 <span style="font-weight:400;color:var(--muted)">共 '+ws.length+' 词</span></h3>'+
      '<div class="br-desc">逐词过一遍，不认识的单词会进入下一遍重复，直到全部认识为止。点「✗ 不认识」或「✓ 认识」继续。</div>'+
      '<div class="chips">'+
        '<button class="chip'+(recite.order==='seq'?' on':'')+'" data-order="seq">顺序</button>'+
        '<button class="chip'+(recite.order==='rand'?' on':'')+'" data-order="rand">乱序</button>'+
      '</div>'+
      '<div class="br-stats">'+stats+'</div>'+
      '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button class="btn btn-primary" id="br-start">🚀 开始背诵</button><button class="btn btn-ghost" id="br-back-detail" type="button">← 返回词书</button></div>'+
    '</div>';
  const start = $('#br-start');
  if(start) start.addEventListener('click', ()=>beginReciteRound(recite.order==='rand' ? shuffle(ws) : ws.slice()));
  const bdBtn = $('#br-back-detail');
  if(bdBtn) bdBtn.addEventListener('click', exitRecite);
  br.querySelectorAll('.chip[data-order]').forEach(c=>c.addEventListener('click', ()=>{
    recite.order = c.dataset.order;
    br.querySelectorAll('.chip[data-order]').forEach(x=>x.classList.toggle('on', x===c));
  }));
}
function beginReciteRound(pool){
  recite.pool = pool;
  recite.rep = [];
  recite.idx = 0;
  recite.correct = 0;
  recite.fuzzy = 0;
  recite.wrong = 0;
  recite.wrongs = [];
  recite.round = 0;
  const br = $('#book-recite');
  if(!br) return;
  br.innerHTML = brGame();
  bindReciteEvents();
  renderReciteCard();
  if(typeof syncFocusChrome==='function') syncFocusChrome();
}
function brGame(){
  return '<div class="br-game">'+
    '<div class="br-progress"><div class="br-fill" id="br-fill"></div></div>'+
    '<div class="br-meta">'+
      '<span class="br-pos" id="br-pos"></span>'+
      '<span class="br-rep hidden" id="br-rep"></span>'+
    '</div>'+
    '<div class="br-card">'+
      '<div class="br-head">'+
        '<span class="br-word" id="br-word"></span>'+
        '<button class="icon-btn" id="br-speak" data-speak="">🔊</button>'+
      '</div>'+
      '<span class="br-ipa" id="br-ipa"></span>'+
      '<span class="br-pos-tag" id="br-pos-tag"></span>'+
      '<div class="br-cn" id="br-cn"></div>'+
      '<div class="sentence-line sentence-line-recite"><div class="br-ex" id="br-ex"></div>'+sentenceSpeakButton('', 'br-ex-speak')+'</div>'+
    '</div>'+
    '<div class="br-btns">'+
      '<button class="btn btn-red" id="br-no">✗ 不认识</button>'+
      '<button class="btn btn-amber" id="br-fuzzy">🤔 模糊</button>'+
      '<button class="btn btn-green" id="br-yes">✓ 认识</button>'+
      '<button class="btn btn-ghost btn-sm" id="br-exit">✕ 退出</button>'+
    '</div>'+
    '<div class="mobile-gesture-hint">👆 左滑不认识 · 右滑认识 · 模糊点下方</div>'+
  '</div>';
}
function bindReciteEvents(){
  const no = $('#br-no');
  if(no) no.addEventListener('click', ()=>{
    const e = recite.pool[recite.idx];
    if(!e) return;
    recite.wrong++;
    if(!recite.wrongs.some(x=>x.w===e.w)) recite.wrongs.push(e); // 再背错词池按词去重
    recite.rep.push(e); // 每一遍仍不认识的词继续进入下一遍
    recordAnswer(e.w, false);
    nextRecite();
  });
  const fz = $('#br-fuzzy');
  if(fz) fz.addEventListener('click', ()=>{
    const e = recite.pool[recite.idx];
    if(!e) return;
    recite.fuzzy = (recite.fuzzy||0) + 1;
    if(!recite.wrongs.some(x=>x.w===e.w)) recite.wrongs.push(e);
    recite.rep.push(e);
    recordAnswer(e.w, false, { fuzzy: true });
    nextRecite();
  });
  const yes = $('#br-yes');
  if(yes) yes.addEventListener('click', ()=>{
    const e = recite.pool[recite.idx];
    if(!e) return;
    recite.correct++;
    recordAnswer(e.w, true);
    nextRecite();
  });
  const ex = $('#br-exit');
  if(ex) ex.addEventListener('click', exitRecite);
  const sp = $('#br-speak');
  if(sp) sp.addEventListener('click', ()=>{ if(sp.dataset.speak) speak(sp.dataset.speak); });
  const exSp = $('#br-ex-speak');
  if(exSp) exSp.addEventListener('click', ()=>{ if(exSp.dataset.speak) speak(exSp.dataset.speak); });
}
function nextRecite(){
  recite.idx++;
  if(recite.idx < recite.pool.length){ renderReciteCard(); return; }
  if(recite.rep.length > 0){
    recite.pool = recite.rep;
    recite.rep = [];
    recite.idx = 0;
    recite.round++;
    renderReciteCard();
    return;
  }
  showReciteResult();
}
function renderReciteCard(){
  const pool = recite.pool;
  if(!pool || !pool.length) return;
  const e = pool[recite.idx];
  if(!e) return;
  const pos = $('#br-pos');
  if(pos) pos.textContent = '第 '+(recite.idx+1)+' / '+pool.length+' 词';
  const fill = $('#br-fill');
  if(fill) fill.style.width = Math.round((recite.idx/pool.length)*100)+'%';
  const rep = $('#br-rep');
  if(rep){
    if(recite.round > 0){
      rep.textContent = '🔁 重复遍 '+recite.round+' · 剩余 '+(pool.length-recite.idx)+' 词';
      rep.classList.remove('hidden');
    } else {
      rep.classList.add('hidden');
    }
  }
  const wEl = $('#br-word'); if(wEl) wEl.textContent = e.w;
  const iEl = $('#br-ipa'); if(iEl) iEl.textContent = e.p || '';
  const pEl = $('#br-pos-tag'); if(pEl) pEl.textContent = e.pos || '';
  const cEl = $('#br-cn'); if(cEl) cEl.textContent = e.c || '';
  const xEl = $('#br-ex'); if(xEl) xEl.innerHTML = e.e ? highlight(e.e, e.k) : '';
  const sp = $('#br-speak'); if(sp) sp.dataset.speak = e.w;
  const exSp = $('#br-ex-speak'); if(exSp){exSp.dataset.speak=e.e||'';exSp.classList.toggle('hidden',!e.e);}
}
function showReciteResult(){
  const fz = recite.fuzzy || 0;
  const total = recite.correct + fz + recite.wrong;
  const acc = total ? Math.round(recite.correct/total*100) : 0;
  const st = reciteStore();
  const rb = st.books[recite.book] || {rounds:0, correct:0, wrong:0, last:''};
  rb.rounds++;
  rb.correct += recite.correct;
  rb.wrong += recite.wrong + fz;
  rb.last = todayStr();
  st.books[recite.book] = rb;
  saveState();
  const br = $('#book-recite');
  if(!br) return;
  const wrongN = recite.wrongs.length;
  br.innerHTML = brResult(acc, total, wrongN, fz);
  const again = $('#br-again');
  if(again) again.addEventListener('click', ()=>beginReciteRound(recite.wrongs.slice()));
  const done = $('#br-done');
  if(done) done.addEventListener('click', exitRecite);
  if(typeof syncFocusChrome==='function') syncFocusChrome();
  if(wrongN===0 && fz===0) toast('全部认识，太棒了！');
}
function brResult(acc, total, wrongN, fz){
  return '<div class="br-result">'+
    '<div class="br-big">'+(acc>=80 ? '🎉' : '💪')+'</div>'+
    '<div class="br-res-title" id="br-res-title">本组背诵完成！</div>'+
    '<div class="br-res-line" id="br-res-line">共作答 '+total+' 次 · ✓ 认识 '+recite.correct+(fz ? (' · 🤔 模糊 '+fz) : '')+' · ✗ 不认识 '+recite.wrong+' · 正确率 '+acc+'%'+((wrongN>0 || fz>0) ? ' · 已记录累计统计' : '')+'</div>'+
    (wrongN>0 ? '<button class="btn btn-primary" id="br-again">🔁 再背错词（'+wrongN+' 词）</button>' : '')+
    '<button class="btn btn-ghost" id="br-done">✅ 完成</button>'+
  '</div>';
}
function exitRecite(){
  if('speechSynthesis' in window) speechSynthesis.cancel();
  for(const id of ['book-unit-controls','book-levels']){const el=$('#'+id);if(el)el.classList.remove('hidden');}
  const cover = document.querySelector('.book-detail-cover');
  if(cover) cover.classList.remove('hidden');
  const sb = $('#book-search');
  if(sb && sb.parentNode) sb.parentNode.style.display = '';
  const wl = $('#book-word-list');
  if(wl) wl.classList.remove('hidden');
  const br = $('#book-recite');
  if(br) br.classList.add('hidden');
  if(typeof syncFocusChrome==='function') syncFocusChrome();
}
/* 身份切换前丢弃旧学习会话；不记录答案、不保存进度。 */
function cancelLearningSession(){
  _flashStartGen++;
  _pracStartGen++;
  _reciteStartGen++;
  window._reviewStartGen = (window._reviewStartGen || 0) + 1;
  cancelPracticeSpeech();
  if('speechSynthesis' in window) speechSynthesis.cancel();
  prac=null;
  match=null;
  synCombo=synBest=0;
  for(const id of ['quiz-body','res-wrong','res-score','res-sub','res-chips','flash-front','flash-back','flash-end-msg','book-recite']){
    const node=document.getElementById(id);
    if(node) node.textContent='';
  }
  flash={list:[],idx:0,known:0,fuzzy:0,unknown:0};
  flashSessionMode='';reviewMode=false;wrongMode=false;
  recite={book:'',pool:[],rep:[],wrongs:[],idx:0,correct:0,fuzzy:0,wrong:0,round:0,order:'seq'};
  for(const id of ['practice-game','practice-result','flash-game','flash-end']){
    const el=$('#'+id);if(el)el.classList.add('hidden');
  }
  const setup=$('#practice-setup');if(setup)setup.classList.remove('hidden');
  const card=$('#flash-card');if(card)card.classList.remove('flipped');
  exitRecite();
  if(typeof syncFocusChrome==='function') syncFocusChrome();
}

/* ================= v11: 哈希路由 + 转场（V10 M4） ================= */
/* URL 形如 #/learn #/flash #/book/jianqiao #/stats #/settings
   - tab 点击 → 写 hash（可前进/后退/分享）
   - hashchange → applyRoute 切换 view，沿用 .view.active 的 viewIn 转场
   - 程序化 switchView（首页卡片/弹窗标签等）→ replaceState 同步 URL，不推历史、不触发 hashchange */
let __routeApplying = false;
const ROUTE_VIEWS = new Set(['home','learn','flash','practice','stats','settings','books']);
function parseRoute(){
  const h = (location.hash || '').replace(/^#\/?/, '').trim();
  if(!h) return {view:'home'};
  const parts = h.split('/').filter(Boolean);
  if(ROUTE_VIEWS.has(parts[0])) return {view:parts[0]};
  if(parts[0]==='book' && parts[1]){
    let bookId = parts[1];
    try{ bookId = decodeURIComponent(parts[1]); }catch(e){ return {view:'books'}; }
    return {view:'books', book:bookId};
  }
  return {view:'home'};
}
function showBookShelf(){
  if(typeof closeBookSideDetail==='function') closeBookSideDetail(false);
  if(typeof exitRecite==='function') exitRecite();
  const s = $('#books-shelf'), d = $('#books-detail');
  if(s) s.classList.remove('hidden');
  if(d) d.classList.add('hidden');
  if(typeof syncFocusChrome==='function') syncFocusChrome();
}
function applyRoute(){
  __routeApplying = true;
  try{
    const r = parseRoute();
    switchView(r.view);
    if(r.view==='books'){ if(r.book && typeof bookById==='function' && bookById(r.book)) openBookDetail(r.book); else showBookShelf(); }
  } finally { __routeApplying = false; }
}
const _baseSwitchView = switchView;
switchView = function(name){
  if(name!=='practice') cancelPracticeSpeech();
  if(name!=='learn' && typeof closeLearnSideDetail==='function') closeLearnSideDetail();
  if(name!=='books' && typeof closeBookSideDetail==='function') closeBookSideDetail();
  _baseSwitchView(name);
  if(name==='books') renderBooksShelf();
  if(name==='flash') renderFlashSetup();
  if(name==='practice'){ applyPracticePrefs(); renderPracticeSetup(); }
  if(name==='settings') renderSettings();
  if(!__routeApplying && typeof history!=='undefined' && history.replaceState && name && name.indexOf('/')<0){
    const want = '#/'+name;
    if(location.hash !== want) history.replaceState(null, '', want);
  }
  if(typeof syncFocusChrome==='function') syncFocusChrome();
  if(typeof window._syncV132Segs==='function') window.requestAnimationFrame(window._syncV132Segs);
};
/* tab / subtab 点击改为写 hash（克隆替换以去掉基础 JS 的直连 switchView 绑定） */
$$('.tab, .subtab').forEach(tab=>{
  const cl = tab.cloneNode(true);
  tab.parentNode.replaceChild(cl, tab);
  cl.addEventListener('click', ()=>{ location.hash = '#/'+cl.dataset.view; applyRoute(); });
});
window.addEventListener('hashchange', applyRoute);
window.addEventListener('resize', ()=>{ if(!_isExpandedDesktop()){ closeLearnSideDetail(); if(typeof closeBookSideDetail==='function') closeBookSideDetail(); } });

/* ================= v10.3: 首页更新内容 ================= */
var UPDATES = [
  {d:'2026-12-28', v:'v13.5', t:'云端自动压缩学习历史。登录后，离线进度可在联网时续传。重试上传同一条答题记录不会重复计数。'},
  {d:'2026-12-27', v:'v13.4', t:'云同步支持压缩历史分段恢复。遇到其他设备重置时，先确认是否恢复离线新增计数。旧页面同步失败时请保留浏览器数据并刷新升级。'},
  {d:'2026-12-25', v:'v13.4', t:'全站多轮红蓝对抗审查与加固（收敛至零 P0 / P1）：强化增量云同步 SQL/客户端校验一致与 6 MB 分批推送、IDB 溢出/降级/迁移原子性保护；修复听力/选义选项守卫、反向复习无同义词兜底、背诵模糊词重背与错题主题占比；补齐单词详情/登录/引导弹窗焦点陷阱与输入法保护；加固 SW 资产 MIME 校验与原子构建'},
  {d:'2026-12-25', v:'v13.3', t:'新增原位 ⌘K 命令面板（即时搜词、搜词书、快速开始复习/切主题/导出备份，不打断当前页面）；桌面端词书详情页同步升级为 List-Detail 双栏常驻单词详情面板；补齐 CHANGELOG.md 历史记录'},
  {d:'2026-12-23', v:'v13.2', t:'全站视觉质感焕新：升级深邃黑曜石与暖纸表面层级、顶部高光内描边与微弱环境光；精修首页 Hero 与双主行动卡、闪卡光影和主按钮对比度；新增桌面鼠标跟随微光边框（Spotlight Hover）、分段切换弹簧滑块与移动端磨砂底栏'},
  {d:'2026-12-23', v:'v13.1', t:'桌面端（≥1024px）词库页升级为 List-Detail 双栏布局：右侧常驻单词详情面板，连续点击单词或同义词无需弹窗遮罩，支持收藏/生词本双向同步与 Esc 收起恢复焦点'},
  {d:'2026-12-23', v:'v13.0', t:'底层与界面全面升级：本地存储迁至 IndexedDB 增量事务、词库按书分片按需加载与 Supabase SDK 懒加载、新增增量 CRDT 云同步与离线 Outbox 队列；同步上线统一 4px/8px 设计 Token、消除 641–719px 布局断层、移动端 ≥44px 触控热区及原生弹簧微交互'},
  {d:'2026-12-05', v:'v12.1', t:'全站升级为「学术纸墨」界面：主导航收拢为 4 栏（今日学习 / 词书词库 / 专项训练 / 统计设置）配顶部二级切换，桌面端左侧固定边栏、全局 ⌘K 搜词与沉浸刷词调光，手机端同步精简为 4 栏底栏'},
  {d:'2026-12-05', v:'v12.0', t:'词库扩至 8103 词、16 本词书（新增写作 Task 2 与阅读高频库）；支持本地导入 JSON/CSV/TSV 词书；手机端底部导航、左右滑手势与 PWA 安装，桌面端导航滚动吸顶'},
  {d:'2026-10-25', v:'v11.9.1', t:'修复备份校验、多标签页保存、账号隔离与同步冲突；修正配对判分、反向复习、背诵重学和离开后自动发音；更新后请刷新其他标签页'},
  {d:'2026-10-25', v:'v11.9', t:'新增新东方雅思乱序版：50 个单元、3540 词（补入 1336 词）；支持按单元背诵、闪卡和练习；新增 759 组已复核近义表达，其余新词可练基础词义'},
  {d:'2026-10-25', v:'v11.8', t:'修复同义替换题答案提前显示、题干与例句不一致、反向解释错误；修正 engineer 等词条；优化深色模式选中和答题反馈颜色'},
  {d:'2026-08-12', v:'v11.7', t:'同义替换专项挑战（句内替换·连击）+ 键盘快捷键（WASD/方向键/空格）+ 错题自动进复习队列 + 词书完成度环形 + 每日一词改高级词汇'},
  {d:'2026-08-12', v:'v11.6', t:'体验完善：发音设置补全（语音检测/试听/具体语音）+ 闪卡正面去中文 + 新手引导 + 今日学习报告 + 搜索强化/导出图片PDF/云同步优化'},
  {d:'2026-08-11', v:'v11.5', t:'增强：单词星标收藏（词库按⭐筛选）+ 每日提醒（浏览器通知）+ 错题主题分析（统计页看薄弱主题）'},
  {d:'2026-08-11', v:'v11.4', t:'扩词：写作图表词 / 口语Part2专题 / 学术短语动词 三本新词书 + 近义词辨析（单词详情可看用法区分）'},
  {d:'2026-08-11', v:'v11.3', t:'手机布局优化：手机自动切换手机版（导航/筛选单行滑动、紧凑排版），设置可手动选 手机版/桌面版'},
  {d:'2026-08-11', v:'v11.2', t:'词根词缀记忆：学术词根标注 + 单词详情词根拆解 + 词库按词根筛词'},
  {d:'2026-08-11', v:'v11.1', t:'记忆可视化：统计页新增遗忘曲线图（按你的复习间隔自动绘制）+ 学习热力图 + 复习看板'},
  {d:'2026-08-11', v:'v11.0', t:'智能记忆引擎：掌握度 5 级分级 + 艾宾浩斯遗忘曲线复习调度 + 首页今日待复习 + 错题本 + 例句整句朗读'},
  {d:'2026-08-11', v:'v10.4', t:'新增单词难度分级（基础/进阶/高级），词库、词书、练习界面均可按难度筛选'},
  {d:'2026-08-11', v:'v10.3', t:'练习自动发音（看词/选择题自动朗读、配对点卡即念）；首页新增「更新内容」'},
  {d:'2026-08-11', v:'v10.2', t:'词库/词书列表分页优化，打开不再卡顿；反馈支持直接回复；SEO 优化'},
  {d:'2026-08-08', v:'v10.0', t:'词库扩至 5622 词、7 本词书；新增背诵模式、词书系统、哈希路由'},
  {d:'2026-08-07', v:'v9.0', t:'首页改版为学习中心；配色系统升级、深色模式优化'}
];
function renderHomeUpdates(){
  var el = $('#home-updates');
  var latest = UPDATES[0];
  if(!el || !latest) return;
  el.innerHTML = '<span class="upd-label">最近更新</span>'+
    '<span class="upd-v">'+escapeHtml(latest.v)+'</span>'+
    '<span class="upd-t">'+escapeHtml(latest.t)+'</span>';
}
/* 更新内容随首页统一刷新 */

/* ================= v11.0: 智能记忆引擎 ================= */
/* 掌握度 5 级（从 state.stats 派生，不新增存储，向后兼容旧 isMastered） */
function masteryLevel(w){
  const s = wordStat(w);
  if(s.seen === 0) return 1;                                            // 陌生
  if(s.seen >= 10 && s.wrong <= 1 && s.correct/s.seen >= 0.9) return 5; // 熟练
  if(s.seen >= 4 && s.wrong <= 1) return 4;                             // 掌握（=旧 isMastered）
  if(s.seen >= 3 && s.wrong >= 2) return 3;                             // 模糊
  return 2;                                                             // 认识
}
function masteryName(lv){ return {1:'陌生',2:'认识',3:'模糊',4:'掌握',5:'熟练'}[lv] || '陌生'; }
function masteryBadge(w){ const l = masteryLevel(w.w); return '<span class="lv-mastery m'+l+'">'+masteryName(l)+'</span>'; }
isMastered = function(w){ return masteryLevel(w) >= 4; };  // 覆盖基础版，结果与旧版一致

/* 懒加载 state key（仿 reciteStore 先例，不改内联 defaultState） */
function reviewStore(){ if(!state.review || typeof state.review!=='object') state.review = {}; return state.review; }
function notebookStore(){ if(!state.notebook || typeof state.notebook!=='object') state.notebook = {}; return state.notebook; }
function addDays(days){ const d = new Date(); d.setDate(d.getDate() + days); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }

/* 一次答题统一修改统计、复习、活动和打卡，最后只提交一次。 */
const _v11rec = recordAnswer;
recordAnswer = function(w, ok, opts){
  const isFuzzy = !!(opts && opts.fuzzy);
  _v11rec(w, isFuzzy ? false : ok);   // 基础逻辑只修改 streak/daily/stats，不提前保存
  const rv = reviewStore(), nb = notebookStore();
  const hasOwn = Object.prototype.hasOwnProperty;
  const r = hasOwn.call(rv, w) ? rv[w] : {int:0, next:'', lapses:0, last:''};
  if(isFuzzy){
    r.int = Math.max(1, Math.floor((r.int || 1) / 2));
    r.next = addDays(1);
  } else if(ok){
    r.int = r.int === 0 ? 1 : ({1:3,3:7,7:15,15:30})[r.int] || 30;   // 艾宾浩斯点 1→3→7→15→30
    r.next = addDays(r.int);
  } else {
    r.int = 1;
    r.lapses = (r.lapses||0) + 1;
    const prevCnt = hasOwn.call(nb, w) && nb[w] ? (nb[w].count || 0) : 0;
    nb[w] = { count: prevCnt + 1, last: todayStr() };
    r.next = todayStr();
  }
  r.last = todayStr();
  rv[w] = r;
  /* P2: 每日活动记录（热力图数据源；懒加载 state.activity，云合并见 cloud.js mergeActivity） */
  if(!state.activity || typeof state.activity!=='object') state.activity = {};
  const td = todayStr();
  state.activity[td] = (hasOwn.call(state.activity, td) ? (state.activity[td] || 0) : 0) + 1;
  /* v11.6: 今日正确率数据（dayStats 按日 {n,c,w}，学习报告用） */
  if(!state.dayStats || typeof state.dayStats!=='object') state.dayStats = {};
  const ds = hasOwn.call(state.dayStats, td) && state.dayStats[td] ? state.dayStats[td] : {n:0,c:0,w:0};
  ds.n++; (!isFuzzy && ok) ? ds.c++ : ds.w++;
  state.dayStats[todayStr()] = ds;
  /* 补丁（不升版本）：每天首次练习自动打卡（手动打卡按钮保留，幂等） */
  if(!Array.isArray(state.checkins)) state.checkins = [];
  if(!state.checkins.includes(todayStr())) state.checkins.push(todayStr());
  const saved=saveState();
  renderHeaderStats();
  return saved;
};
var REVIEW_BATCH_SIZE = 20;
function dueWords(){
  const rv = reviewStore(), t = todayStr();
  const idxReady = typeof lexiconIndexReady==='function' && lexiconIndexReady();
  const allReady = typeof lexiconAllLoaded==='function' && lexiconAllLoaded();
  return Object.keys(rv)
    .filter(w => {
      if(!(rv[w] && rv[w].next <= t)) return false;
      if(Object.prototype.hasOwnProperty.call(WORDS_BY_W, w)) return true;
      if(idxReady) return !!(typeof LEX_INDEX_BY_W==='object' && LEX_INDEX_BY_W && Object.prototype.hasOwnProperty.call(LEX_INDEX_BY_W, w));
      if(allReady) return false;
      return true;
    })
    .sort((a,b)=> rv[a].next !== rv[b].next ? (rv[a].next < rv[b].next ? -1 : 1) : ((rv[b].lapses||0) - (rv[a].lapses||0)));
}
function wrongWords(){ const nb = notebookStore(); return Object.keys(nb).sort((a,b)=> (nb[b].count||0)-(nb[a].count||0)); }

var _flashStartGen = 0, _pracStartGen = 0;
function launchFlashWithMode(mode, cap){
  _flashStartGen++;
  if(mode === 'review' || mode === 'wrong'){
    const rawList = (mode === 'review' ? dueWords() : wrongWords());
    const availList = rawList.filter(w=>Object.prototype.hasOwnProperty.call(WORDS_BY_W, w));
    const allPool = availList.map(w=>WORDS_BY_W[w]).filter(Boolean);
    if(allPool.length === 0){ flashSessionMode = ''; toast(mode === 'review' ? (rawList.length ? '⚠️ 当前离线且待复习词书未缓存' : '今天没有待复习的词') : (rawList.length ? '⚠️ 当前离线且错题词书未缓存' : '错题本还没有词')); return; }
    const pool = mode === 'review' ? allPool.slice(0, REVIEW_BATCH_SIZE) : allPool;
    flashSessionMode = mode;
    flash = {list:shuffle(pool), idx:0, known:0, fuzzy:0, unknown:0, mode:mode};
    $('#flash-end').classList.add('hidden');
    $('#flash-game').classList.remove('hidden');
    renderFlashCard();
    if(typeof syncFocusChrome==='function') syncFocusChrome();
    return;
  }
  const fT = cap ? cap.topic : flashTopic;
  const fZ = cap ? cap.zone : flashZone;
  const fB = cap ? cap.book : flashBook;
  const fD = cap ? cap.dir : flashDir;
  const fL = cap ? cap.lv : flashLv;
  let pool = fT==='all' ? WORDS : WORDS.filter(w=>w.t===fT);
  if(fZ!=='all') pool = pool.filter(w=>w.z===fZ);
  if(fB!=='all') pool = filterBookUnit(pool,fB,'flash');
  if(fD==='reverse') pool=pool.filter(w=>practiceUsableSynonyms(w).length>0);
  if(fL!=='all') pool = pool.filter(w=>String(w.lv)===fL);
  if(pool.length < 2){ toast('该范围词太少，无法开始'); return; }
  flashSessionMode = '';
  flash = {list:shuffle(pool), idx:0, known:0, fuzzy:0, unknown:0};
  $('#flash-end').classList.add('hidden');
  $('#flash-game').classList.remove('hidden');
  renderFlashCard();
  if(typeof syncFocusChrome==='function') syncFocusChrome();
}
/* 复习/错题专用闪卡（reviewMode/wrongMode 覆盖或普通模式直接构建） */
startFlash = function(forceNormal){
  const mode = forceNormal ? '' : ((reviewMode || wrongMode) ? (reviewMode ? 'review' : 'wrong') : flashSessionMode);
  if(mode === 'review' || mode === 'wrong'){
    const fullList = mode === 'review' ? dueWords() : wrongWords();
    const list = mode === 'review' ? fullList.slice(0, REVIEW_BATCH_SIZE) : fullList;
    const missing = list.filter(w=>!Object.prototype.hasOwnProperty.call(WORDS_BY_W, w));
    if(missing.length && typeof ensureWordsLoaded==='function' && !(typeof lexiconAllLoaded==='function' && lexiconAllLoaded())){
      const gen = ++_flashStartGen;
      toast('⏳ 正在加载待复习词义分片…');
      ensureWordsLoaded(fullList).then(res=>{
        if(gen !== _flashStartGen || !$('#view-flash').classList.contains('active')) return;
        const readyAny = fullList.some(w=>Object.prototype.hasOwnProperty.call(WORDS_BY_W, w));
        if(res && !res.ok && !readyAny){
          toast('⚠️ 当前离线且相关词书分片尚未缓存，无法开始复习'); return;
        }
        if(res && !res.ok && readyAny) toast('⚠️ 当前离线，仅复习已缓存的词');
        launchFlashWithMode(mode, null);
      });
      return;
    }
    launchFlashWithMode(mode, null);
    return;
  }
  if(typeof isBookShardLoaded==='function' && !isBookShardLoaded(flashBook) && typeof ensureBookLoaded==='function'){
    const cap = { topic: flashTopic, zone: flashZone, book: flashBook, dir: flashDir, lv: flashLv };
    const gen = ++_flashStartGen;
    toast('⏳ 正在按需加载词书分片…');
    ensureBookLoaded(cap.book).then(res=>{
      if(gen !== _flashStartGen || !$('#view-flash').classList.contains('active')) return;
      if(!res || !res.ok){
        if(cap.book === 'all' && WORDS.length >= 2){
          toast('⚠️ 当前离线，仅使用已缓存的 '+WORDS.length+' 词开始闪卡');
          launchFlashWithMode('', cap);
          return;
        }
        toast('⚠️ 当前离线且所需词书尚未缓存，无法开始闪卡'); return;
      }
      launchFlashWithMode('', cap);
    });
    return;
  }
  launchFlashWithMode('', null);
};
const _baseQuitPractice = quitPractice;
quitPractice = function(){ _pracStartGen++; _baseQuitPractice(); };
const _baseStartPractice = startPractice;
function invokePracticeWithCap(cap){
  _pracStartGen++;
  const prevTopics = new Set(pTopics), prevType = pType, prevDir = pDir, prevCount = pCount, prevZone = pZone, prevBook = pBook, prevLv = pLv;
  pTopics = new Set(cap.topics); pType = cap.type; pDir = cap.dir; pCount = cap.count; pZone = cap.zone; pBook = cap.book; pLv = cap.lv;
  try { _baseStartPractice(cap.reviewOnly); }
  catch(e){ pTopics = prevTopics; pType = prevType; pDir = prevDir; pCount = prevCount; pZone = prevZone; pBook = prevBook; pLv = prevLv; throw e; }
}
startPractice = function(reviewOnly){
  const cap = { reviewOnly: !!reviewOnly, type: pType, dir: pDir, count: pCount, zone: pZone, book: pBook, lv: pLv, topics: new Set(pTopics) };
  if(cap.reviewOnly){
    const wb = Array.isArray(state.wordbook) ? state.wordbook : [];
    const missing = wb.filter(w=>!Object.prototype.hasOwnProperty.call(WORDS_BY_W, w));
    if(missing.length && typeof ensureWordsLoaded==='function' && !(typeof lexiconAllLoaded==='function' && lexiconAllLoaded())){
      const gen = ++_pracStartGen;
      toast('⏳ 正在加载生词分片…');
      ensureWordsLoaded(wb).then(res=>{
        if(gen !== _pracStartGen || !$('#view-practice').classList.contains('active')) return;
        const readyAny = wb.some(w=>Object.prototype.hasOwnProperty.call(WORDS_BY_W, w));
        if(res && !res.ok && !readyAny){
          toast('⚠️ 当前离线且生词分片未缓存，无法开始练习'); return;
        }
        if(res && !res.ok && readyAny) toast('⚠️ 当前离线，仅练习已缓存生词');
        invokePracticeWithCap(cap);
      });
      return;
    }
    _pracStartGen++;
    _baseStartPractice(true);
    return;
  }
  if(typeof isBookShardLoaded==='function' && !isBookShardLoaded(cap.book) && typeof ensureBookLoaded==='function'){
    const gen = ++_pracStartGen;
    toast('⏳ 正在按需加载词书分片…');
    ensureBookLoaded(cap.book).then(res=>{
      if(gen !== _pracStartGen || !$('#view-practice').classList.contains('active') || pBook !== cap.book) return;
      if(!res || !res.ok){
        const minReq = cap.type === 'match' ? 6 : 4;
        if(cap.book === 'all' && WORDS.length >= minReq){
          toast('⚠️ 当前离线，仅使用已缓存的 '+WORDS.length+' 词开始练习');
          invokePracticeWithCap(cap);
          return;
        }
        toast('⚠️ 当前离线且所需词书尚未缓存，无法开始练习'); return;
      }
      invokePracticeWithCap(cap);
    });
    return;
  }
  _pracStartGen++;
  _baseStartPractice(false);
};
const _v11ef = endFlash;
endFlash = function(){
  _v11ef();
  const fz = flash.fuzzy || 0;
  const again = $('#flash-again');
  if(flashSessionMode === 'review'){
    const rem = dueWords().length;
    $('#flash-end-msg').textContent = '认识 '+flash.known+' 个'+(fz?'，模糊 '+fz+' 个':'')+'，不认识 '+flash.unknown+' 个'+(rem ? ' · 今日剩余待复习 '+rem+' 词' : ' · 今日待复习已全部清空！');
    if(again){
      again.classList.toggle('hidden', rem === 0);
      again.textContent = rem > 0 ? ('继续下一组（剩余 '+rem+' 词）') : '再练一组';
    }
  } else {
    if(fz) $('#flash-end-msg').textContent = '认识 '+flash.known+' 个，模糊 '+fz+' 个，不认识 '+flash.unknown+' 个'+(flash.unknown? '（不认识的词已加入生词本）':'');
    if(again){ again.classList.remove('hidden'); again.textContent = '再练一组'; }
  }
};
/* v11.7fix: 普通闪卡入口（#flash-start）显式清除会话模式，避免残留复习语境 */
(function(){
  const fsBtn = $('#flash-start');
  if(fsBtn){ const cl = fsBtn.cloneNode(true); fsBtn.parentNode.replaceChild(cl, fsBtn); cl.addEventListener('click', ()=>{ startFlash(true); }); }
  const fSkip = $('#flash-skip-start');
  if(fSkip){ const cl = fSkip.cloneNode(true); fSkip.parentNode.replaceChild(cl, fSkip); cl.addEventListener('click', ()=>{ flashTopic='all'; flashZone='all'; flashBook='all'; flashLv='all'; renderFlashSetup(); startFlash(true); }); }
  const fAgain = $('#flash-again');
  if(fAgain){ const cl = fAgain.cloneNode(true); fAgain.parentNode.replaceChild(cl, fAgain); cl.addEventListener('click', ()=>{ startFlash(); }); }
})();

/* 首页「今日待复习」 */
var _homeRevLoading = false, _homeRevFailed = false, _homeRevLastSig = '';
function renderHomeReview(){
  const el = $('#home-review'); if(!el) return;
  const due = dueWords();
  if(!due.length){
    el.innerHTML = '<div class="home-sec-title"><h2>📅 今日待复习</h2></div>'+
      '<div class="empty">🎉 今天没有待复习的词<br><span style="font-size:12px;color:var(--muted)">练习过的词会自动按遗忘曲线排入复习计划</span></div>';
    return;
  }
  const idxReady = typeof lexiconIndexReady==='function' && lexiconIndexReady();
  const missing = due.slice(0, REVIEW_BATCH_SIZE).filter(w=>!Object.prototype.hasOwnProperty.call(WORDS_BY_W, w) && !(idxReady && typeof LEX_INDEX_BY_W==='object' && LEX_INDEX_BY_W && !Object.prototype.hasOwnProperty.call(LEX_INDEX_BY_W, w)));
  const sig = missing.join(',');
  if(missing.length && !_homeRevLoading && !_homeRevFailed && sig !== _homeRevLastSig && typeof ensureWordsLoaded==='function' && !(typeof lexiconAllLoaded==='function' && lexiconAllLoaded())){
    _homeRevLoading = true;
    _homeRevLastSig = sig;
    ensureWordsLoaded(missing).then(res=>{
      _homeRevLoading = false;
      const resolvedAny = missing.some(w=>Object.prototype.hasOwnProperty.call(WORDS_BY_W, w));
      if(resolvedAny) _homeRevLastSig = '';
      if(!res || (!res.ok && !resolvedAny)) _homeRevFailed = true;
      else _homeRevFailed = false;
      if((resolvedAny || _homeRevFailed) && $('#view-home') && $('#view-home').classList.contains('active')) renderHomeReview();
    }).catch(()=>{
      _homeRevLoading = false;
      _homeRevFailed = true;
      if($('#view-home') && $('#view-home').classList.contains('active')) renderHomeReview();
    });
  }
  const cards = due.slice(0,5).map(w=>{
    const e = Object.prototype.hasOwnProperty.call(WORDS_BY_W, w) ? WORDS_BY_W[w] : null;
    if(!e) return '<div class="review-item" data-w="'+escapeHtml(w)+'"><span class="rv-word">'+escapeHtml(w)+'</span><span class="rv-cn" style="color:var(--muted)">'+(_homeRevFailed ? '⚠️ 离线未缓存（联网查看）' : '⏳ 词义按需加载中…')+'</span>'+masteryBadge({w})+'</div>';
    return '<div class="review-item" data-w="'+escapeHtml(w)+'">'+
      '<button class="icon-btn wm-say" data-speak="'+escapeHtml(e.e || w)+'" type="button">🔊</button>'+
      '<span class="rv-word">'+escapeHtml(w)+'</span>'+
      '<span class="rv-cn">'+escapeHtml(e.c)+'</span>'+masteryBadge(e)+
    '</div>';
  }).join('');
  el.innerHTML = '<div class="home-sec-title"><h2>📅 今日待复习</h2><span class="rv-due">'+due.length+' 词到期</span></div>'+
    '<div class="review-list">'+cards+'</div>'+
    '<div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap">'+
      '<button class="btn btn-primary btn-sm" id="home-review-btn">'+(due.length > REVIEW_BATCH_SIZE ? ('🔁 开始复习（本组 '+REVIEW_BATCH_SIZE+' / 共 '+due.length+' 词）') : ('🔁 开始复习 '+due.length+' 词'))+'</button>'+
      '<button class="btn btn-ghost btn-sm" id="home-wrong-btn">📕 错题本</button>'+
    '</div>';
  el.onclick = e=>{
    const sp = e.target.closest('[data-speak]'); if(sp){ speak(sp.dataset.speak); return; }
    const it = e.target.closest('.review-item[data-w]'); if(it){ openWordDetail(it.dataset.w); return; }
    const rb = e.target.closest('#home-review-btn'); if(rb){ switchView('flash'); reviewMode=true; startFlash(); reviewMode=false; return; }
    const wb = e.target.closest('#home-wrong-btn'); if(wb){ switchView('stats'); }
  };
}
const _baseRenderHome = renderHome;
renderHome = function(){ _baseRenderHome(); renderHomeUpdates(); renderHomeReview(); };
if(typeof window !== 'undefined'){
  window.addEventListener('online', ()=>{
    _homeRevFailed = false;
    _homeRevLastSig = '';
    _statsOfflineFailed = false;
    _statsLastAttemptSig = '';
    _railIdxRequested = false;
    _learnLoadFailed = '';
  });
}

/* 统计页「错题本」面板 */
function renderWrongPanel(){
  const sec = $('#view-stats'); if(!sec) return;
  let panel = $('#wrong-panel');
  if(!panel){ panel = document.createElement('div'); panel.className = 'panel'; panel.id = 'wrong-panel'; sec.appendChild(panel); }
  const nb = notebookStore(), words = wrongWords();
  if(!words.length){
    panel.innerHTML = '<h3>📕 错题本 <span style="font-weight:400;color:var(--muted)">（答错的词会自动记录）</span></h3>'+
      '<div class="empty">还没有错题记录，去练习一下吧</div>';
    return;
  }
  const items = words.slice(0,50).map(w=>{
    const e = Object.prototype.hasOwnProperty.call(WORDS_BY_W, w) ? WORDS_BY_W[w] : null;
    if(!e) return '<div class="wrong-item" data-w="'+escapeHtml(w)+'"><span class="bw-word">'+escapeHtml(w)+'</span><span class="bw-cn" style="color:var(--muted)">'+(_statsOfflineFailed ? '⚠️ 离线未缓存（或自定义词已删除）' : '⏳ 加载中…')+'</span><span class="wrong-cnt">错 '+(nb[w].count||0)+' 次 · '+escapeHtml(nb[w].last||'')+'</span></div>';
    return '<div class="wrong-item" data-w="'+escapeHtml(w)+'"><span class="bw-word">'+escapeHtml(w)+'</span><span class="bw-cn">'+escapeHtml(e.c)+'</span><span class="wrong-cnt">错 '+(nb[w].count||0)+' 次 · '+escapeHtml(nb[w].last||'')+'</span></div>';
  }).join('');
  panel.innerHTML = '<h3>📕 错题本 <span style="font-weight:400;color:var(--muted)">（'+words.length+' 词）</span></h3>'+
    '<div class="wordbook-list">'+items+'</div>'+
    '<div style="margin-top:12px"><button class="btn btn-primary btn-sm" id="wrong-review-btn">🔁 重练错题</button></div>';
  panel.onclick = e=>{
    const it = e.target.closest('.wrong-item[data-w]'); if(it){ openWordDetail(it.dataset.w); return; }
    const rb = e.target.closest('#wrong-review-btn'); if(rb){ switchView('flash'); wrongMode=true; startFlash(); wrongMode=false; }
  };
}
/* 错题本随统计页统一刷新 */

/* ================= v11.1: 记忆可视化 ================= */
/* 账户平均记忆强度曲线（基于各词当前复习间隔估算留存率 R=e^(-t/S)） */
function avgRetentionCurve(){
  const rv = reviewStore();
  const words = Object.keys(rv);
  if(!words.length) return null;
  const pts = [];
  for(let t=0; t<=30; t++){
    let sum = 0;
    words.forEach(w => { const S = rv[w].int || 1; sum += Math.exp(-t / S); });
    pts.push(sum / words.length);
  }
  return pts;
}
/* inline SVG 曲线（站点首个 SVG 绘图，无图表库） */
function curveSVG(points){
  const W = 520, H = 240, PAD = 34;
  const plotW = W - PAD*2, plotH = H - PAD*2;
  const x = t => PAD + plotW * t / 30;
  const y = r => PAD + plotH * (1 - r);
  const path = points.map((r,i)=>(i===0?'M':'L')+x(i).toFixed(1)+','+y(r).toFixed(1)).join(' ');
  const grid = [0.2,0.4,0.6,0.8,1].map(g=>'<line x1="'+PAD+'" y1="'+y(g).toFixed(1)+'" x2="'+(W-PAD)+'" y2="'+y(g).toFixed(1)+'" class="cur-grid"/>').join('');
  const xlabels = [0,7,14,21,30].map(t=>'<text x="'+x(t).toFixed(1)+'" y="'+(H-8)+'" class="cur-label" text-anchor="middle">'+t+'</text>').join('');
  const ylabels = [0,0.5,1].map(g=>'<text x="'+(PAD-6)+'" y="'+(y(g)+4).toFixed(1)+'" class="cur-label" text-anchor="end">'+Math.round(g*100)+'%</text>').join('');
  return '<svg viewBox="0 0 '+W+' '+H+'" class="mem-curve" role="img" aria-label="遗忘曲线" preserveAspectRatio="xMidYMid meet">'+
    grid +
    '<line x1="'+PAD+'" y1="'+y(0.6).toFixed(1)+'" x2="'+(W-PAD)+'" y2="'+y(0.6).toFixed(1)+'" class="cur-threshold"/>'+
    '<text x="'+(W-PAD-2)+'" y="'+(y(0.6)-6).toFixed(1)+'" class="cur-threshold-label" text-anchor="end">复习阈值 60%</text>'+
    '<path d="'+path+'" class="cur-line"/>'+
    '<circle cx="'+x(0).toFixed(1)+'" cy="'+y(points[0]).toFixed(1)+'" r="3.5" class="cur-dot"/>'+
    '<text x="'+x(0).toFixed(1)+'" y="'+(H-8)+'" class="cur-label" text-anchor="middle">今天</text>'+
    '<text x="'+(W-PAD+40)+'" y="'+(H-8)+'" class="cur-axis-title" text-anchor="middle">天数 →</text>'+
    xlabels + ylabels +
  '</svg>';
}
/* 复习看板 + 遗忘曲线（合并面板，插在打卡面板后、统计卡前） */
function renderMemoryPanel(){
  const sec = $('#view-stats'); if(!sec) return;
  const statsEl = $('#stat-cards'); if(!statsEl) return;
  let panel = $('#memory-panel');
  if(!panel){ panel = document.createElement('div'); panel.className = 'panel memory-panel'; panel.id = 'memory-panel'; statsEl.parentNode.insertBefore(panel, statsEl); }
  const rv = reviewStore();
  const words = Object.keys(rv);
  const due = dueWords();
  const week7 = words.filter(w => rv[w].next <= addDays(7)).length;
  const avgInt = words.length ? Math.round(words.reduce((a,w)=>a+(rv[w].int||0),0)/words.length) : 0;
  let m2=0,m3=0,m4=0,m5=0;
  words.forEach(w=>{ const l = masteryLevel(w); if(l===5)m5++; else if(l===4)m4++; else if(l===3)m3++; else if(l===2)m2++; });
  const streak = (typeof checkinStreak==='function') ? checkinStreak() : 0;
  const pts = avgRetentionCurve();
  let body;
  if(!words.length){
    body = '<div class="empty">🧠 练习过的词会自动进入记忆曲线。<br><span style="font-size:12px;color:var(--muted)">先去练习几轮，这里会显示你的记忆强度和遗忘曲线。</span></div>';
  } else {
    body = '<div class="memo-stats">'+
      '<div class="ms-item"><div class="num">'+words.length+'</div><div class="lbl">复习中</div></div>'+
      '<div class="ms-item"><div class="num">'+due.length+'</div><div class="lbl">今日到期</div></div>'+
      '<div class="ms-item"><div class="num">'+week7+'</div><div class="lbl">未来7天</div></div>'+
      '<div class="ms-item"><div class="num">'+avgInt+'</div><div class="lbl">平均间隔(天)</div></div>'+
      '<div class="ms-item"><div class="num">'+streak+'</div><div class="lbl">连续打卡</div></div>'+
    '</div>'+
    '<div class="memo-dist"><span class="lv-mastery m2">认识 '+m2+'</span><span class="lv-mastery m3">模糊 '+m3+'</span><span class="lv-mastery m4">掌握 '+m4+'</span><span class="lv-mastery m5">熟练 '+m5+'</span></div>'+
    '<div class="curve-wrap">'+curveSVG(pts)+'</div>';
  }
  panel.innerHTML = '<h3>🧠 智能记忆 <span style="font-weight:400;color:var(--muted)">（按你的复习间隔自动绘制的遗忘曲线）</span></h3>'+body;
}
/* 学习热力图数据：activity 计数 + checkins/review.last 补历史 */
function activityByDate(){
  const map = {};
  if(state.activity && typeof state.activity==='object') Object.keys(state.activity).forEach(d=>{ map[d] = (map[d]||0) + (state.activity[d]||0); });
  if(Array.isArray(state.checkins)) state.checkins.forEach(d=>{ if(!(map[d]||0)) map[d] = 1; });
  Object.keys(reviewStore()).forEach(w=>{ const d = reviewStore()[w].last; if(d && !(map[d]||0)) map[d] = 1; });
  return map;
}
/* 学习热力图（12 周 GitHub 风格，周一为一周起点） */
function renderActivityHeatmap(){
  const sec = $('#view-stats'); if(!sec) return;
  let panel = $('#heatmap-panel');
  if(!panel){ panel = document.createElement('div'); panel.className = 'panel'; panel.id = 'heatmap-panel'; sec.appendChild(panel); }
  const map = activityByDate();
  const today = new Date(); today.setHours(0,0,0,0);
  const dowMon = (today.getDay()+6)%7;
  const start = new Date(today); start.setDate(today.getDate() - dowMon - 77);  // 11 周前那周的周一
  const cells = []; let days = 0, total = 0;
  for(let w=0; w<12; w++){
    for(let dow=0; dow<7; dow++){
      const d = new Date(start); d.setDate(start.getDate() + w*7 + dow);
      const ds = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
      if(d > today){ cells.push('<div class="hm-cell future"></div>'); continue; }
      const c = map[ds] || 0;
      if(c > 0){ days++; total += c; }
      const cls = 'hm-cell lv'+(c>=3?3:(c===2?2:(c===1?1:0))) + (ds===todayStr() ? ' today' : '');
      cells.push('<div class="'+cls+'" title="'+ds+'：'+(c?c+' 次':'无')+'"></div>');
    }
  }
  if(!days){
    panel.innerHTML = '<h3>🔥 学习热力图 <span style="font-weight:400;color:var(--muted)">（最近 12 周学习足迹）</span></h3>'+
      '<div class="empty">开始练习后，这里会显示你的学习足迹</div>';
    return;
  }
  const legend = '<div class="hm-legend"><span>少</span><div class="hm-cell lv0"></div><div class="hm-cell lv1"></div><div class="hm-cell lv2"></div><div class="hm-cell lv3"></div><span>多</span></div>';
  panel.innerHTML = '<h3>🔥 学习热力图 <span style="font-weight:400;color:var(--muted)">（最近 12 周 · 活跃 '+days+' 天 · 累计 '+total+' 次）</span></h3>'+
    '<div class="hm-grid">'+cells.join('')+'</div>'+legend;
}
/* 记忆面板与热力图随统计页统一刷新 */

/* ================= v11.5 P5: 增强 ================= */
/* 错题主题分析（按 TOPICS 统计错题 + 建议薄弱主题词书） */
const WEAK_BOOK_MAP = { env:'camb', academic:'nawl', core:'default', health:'zhenjing', travel:'camb', work:'spoken', edu:'awl', shopping:'part2', living:'spoken', feelings:'band9' };
function weakBookLabel(topicId){
  const id = WEAK_BOOK_MAP[topicId] || 'default';
  return typeof bookName === 'function' ? bookName(id) : id;
}
function wrongTopicPanel(){
  const sec = $('#view-stats'); if(!sec) return;
  let panel = $('#wrong-topic-panel');
  if(!panel){ panel = document.createElement('div'); panel.className = 'panel'; panel.id = 'wrong-topic-panel'; sec.appendChild(panel); }
  const nb = notebookStore();
  const words = wrongWords();
  if(!words.length){
    panel.innerHTML = '<h3>🎯 错题主题分析 <span style="font-weight:400;color:var(--muted)">（按主题看你的薄弱点）</span></h3><div class="empty">还没有错题记录，去练习一下吧</div>';
    return;
  }
  /* 按主题统计错题数 */
  const byTopic = {};
  let total = 0;
  words.forEach(w=>{ const e = lookupWordMeta(w); if(!e) return; const n = nb[w].count||1; const t = e.t || 'core'; byTopic[t] = (byTopic[t]||0) + n; total += n; });
  const rows = TOPICS.filter(t=>byTopic[t.id]).sort((a,b)=>byTopic[b.id]-byTopic[a.id]);
  if(!rows.length){ panel.innerHTML = '<h3>🎯 错题主题分析</h3><div class="empty">暂无主题数据</div>'; return; }
  const weakest = rows[0];
  const suggest = weakBookLabel(weakest.id);
  const bars = rows.map(t=>{
    const n = byTopic[t.id];
    const pct = Math.round(n/total*100);
    return '<div class="topic-bar"><span class="tn">'+escapeHtml(t.icon)+' '+escapeHtml(t.name)+'</span>'+
      '<div class="track"><div class="fill" style="width:'+pct+'%"></div></div>'+
      '<span class="pct">'+n+' 次</span></div>';
  }).join('');
  panel.innerHTML = '<h3>🎯 错题主题分析 <span style="font-weight:400;color:var(--muted)">（'+total+' 次错题）</span></h3>'+
    '<div class="wrong-topic-tip">💡 最薄弱主题：<b>'+escapeHtml(weakest.name)+'</b> — 推荐刷「<b>'+escapeHtml(suggest)+'</b>」巩固</div>'+
    '<div class="topic-progress">'+bars+'</div>';
}
/* 错题主题分析随统计页统一刷新 */
scheduleReminder(); // 初始化：页面加载时若有提醒设置则重新武装

/* ================= v11.6: 体验完善批处理 ================= */

/* ---- A. 发音设置补全：语音检测 + 具体语音下拉 + 试听 ---- */
function enVoices(){ return voices.filter(v=>v && v.lang && String(v.lang).toLowerCase().indexOf('en')===0); }
function renderVoiceInfo(){
  const el = $('#voice-detail'); if(!el) return;
  const s = sett();
  const en = enVoices();
  const gb = en.filter(v=>/en[-_ ]?gb/i.test(v.lang));
  const us = en.filter(v=>/en[-_ ]?us/i.test(v.lang));
  let html = '';
  if(!('speechSynthesis' in window)){
    html = '⚠️ 当前浏览器不支持语音合成，请使用 Chrome / Edge。';
  } else if(!en.length){
    html = '⚠️ 本机未检测到英文语音，发音可能无声。可在系统「时间和语言 → 语音」或浏览器设置里添加英文语音包。';
  } else {
    html = '🖥️ 本机英文语音：英音 <b>'+gb.length+'</b> 个 · 美音 <b>'+us.length+'</b> 个'+(gb.length ? '' : '（未装英音语音包，英音将与美音同音）');
    if(en.length > 1){
      html += '<span class="voice-pick">具体语音 <select id="voice-name">' +
        '<option value="">跟随上方口音设置</option>' +
        en.map(v=>'<option value="'+escapeHtml(v.name)+'"'+(s.voiceName===v.name?' selected':'')+'>'+escapeHtml(v.name)+'（'+(v.lang||'')+'）</option>').join('') +
        '</select></span>';
    }
    html += '<button class="btn btn-ghost btn-sm voice-prev" id="voice-preview" type="button">🔊 试听</button>';
  }
  el.innerHTML = html;
  const sel = $('#voice-name');
  if(sel) sel.onchange = function(){ saveSett({voiceName: sel.value}); };
  const pv = $('#voice-preview');
  if(pv) pv.onclick = function(){ speak('IELTS vocabulary practice, international English language testing system'); };
}
if('speechSynthesis' in window){
  try { speechSynthesis.addEventListener('voiceschanged', function(){ if($('#voice-detail')) renderVoiceInfo(); }); } catch(e){}
}

/* ---- B. 新手引导（首次访问 3 步） ---- */
var OB_SLIDES = [
  {icon:'🎯', t:'欢迎来到 雅思同义替换训练营', d:'用「同义替换」的方式记雅思词：每个词都带 3+ 个同义表达，一个词顶一组词。', items:['🎧 听力专区：抓同义替换、听写拼写、听音选义','✍️ 书写专区：写作 Task1 图表词 + Task2 论证词']},
  {icon:'🧠', t:'智能记忆，越练越熟', d:'每词有掌握度 5 级；答对按 1/3/7/15/30 天自动安排复习，答错自动进错题本。', items:['📅 每天先看首页「今日待复习」，把到期词刷掉','📊 统计页看遗忘曲线、学习热力图、今日学习报告']},
  {icon:'🚀', t:'推荐路径：从一本词书开始', d:'按目标挑一本词书：浏览 → 闪卡 → 练习，一路刷到「掌握」。', items:['📚 新手推荐「内置词库」，或按 真题/听力/写作 挑','⚙️ 设置里可登录邮箱，进度自动云端同步']}
];
function renderOnboardSlide(i){
  const slide = $('#ob-slide'); if(!slide) return;
  const s = OB_SLIDES[i] || OB_SLIDES[0];
  slide.innerHTML = '<div class="ob-icon">'+s.icon+'</div>'+
    '<div class="ob-title">'+escapeHtml(s.t)+'</div>'+
    '<div class="ob-desc">'+escapeHtml(s.d)+'</div>'+
    (s.items ? '<ul class="ob-list">'+s.items.map(function(x){ return '<li>'+x+'</li>'; }).join('')+'</ul>' : '');
  const dots = $('#ob-dots'); if(dots) dots.innerHTML = OB_SLIDES.map(function(_,j){ return '<button type="button" class="ob-dot'+(j===i?' on':'')+'" data-ob="'+j+'" aria-label="第 '+(j+1)+' 页"></button>'; }).join('');
  const next = $('#ob-next'); if(next) next.textContent = (i >= OB_SLIDES.length-1) ? '🚀 开始学习' : '下一步 →';
  const prev = $('#ob-prev'); if(prev) prev.style.visibility = i===0 ? 'hidden' : 'visible';
}
let _obLastFocus = null;
function maybeShowOnboard(){
  try { if(localStorage.getItem('ielts-onboard-v1')) return; } catch(e){ return; }
  const m = $('#onboard-modal'); if(!m) return;
  var st = { i: 0 };
  _obLastFocus = document.activeElement || null;
  m.classList.remove('hidden');
  syncModalScrollLock();
  renderOnboardSlide(0);
  const focusInit = $('#ob-next') || $('#ob-skip');
  if(focusInit && typeof focusInit.focus === 'function') focusInit.focus();
  const show = function(i){ st.i = i; renderOnboardSlide(i); };
  const close = function(){
    m.classList.add('hidden');
    syncModalScrollLock();
    try { localStorage.setItem('ielts-onboard-v1','1'); } catch(e){}
    if(_obLastFocus && typeof _obLastFocus.focus === 'function'){
      try{ _obLastFocus.focus(); }catch(e){}
    }
    _obLastFocus = null;
  };
  const pv = $('#ob-prev'); if(pv) pv.onclick = function(){ show(Math.max(0, st.i-1)); };
  const nx = $('#ob-next'); if(nx) nx.onclick = function(){ if(st.i >= OB_SLIDES.length-1){ close(); } else { show(st.i+1); } };
  const sk = $('#ob-skip'); if(sk) sk.onclick = close;
  const dots = $('#ob-dots'); if(dots) dots.onclick = function(e){ const d = e.target.closest('[data-ob]'); if(d) show(+d.dataset.ob); };
  if(!m.dataset.bound){
    m.dataset.bound = '1';
    m.addEventListener('click', function(e){ if(e.target === m) close(); });
    document.addEventListener('keydown', function(e){
      if(m.classList.contains('hidden')) return;
      if(e.isComposing || e.keyCode===229) return;
      if(e.key==='Escape'){ close(); return; }
      if(e.key==='Tab'){
        const focusables = Array.prototype.filter.call(
          m.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
          function(el){ return !el.disabled && el.style.visibility !== 'hidden' && el.offsetParent !== null; }
        );
        if(!focusables.length) return;
        const first = focusables[0], last = focusables[focusables.length-1];
        if(e.shiftKey){
          if(document.activeElement === first || !m.contains(document.activeElement)){ e.preventDefault(); last.focus(); }
        } else {
          if(document.activeElement === last || !m.contains(document.activeElement)){ e.preventDefault(); first.focus(); }
        }
      }
    });
  }
}

/* ---- C. 今日学习报告（统计页面板） ---- */
function dayStatsStore(){ if(!state.dayStats || typeof state.dayStats!=='object') state.dayStats = {}; return state.dayStats; }
function tomorrowStr(){ const d = new Date(); d.setDate(d.getDate()+1); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function renderReportPanel(){
  const sec = $('#view-stats'); if(!sec) return;
  let panel = $('#report-panel');
  if(!panel){ panel = document.createElement('div'); panel.className = 'panel'; panel.id = 'report-panel'; sec.appendChild(panel); }
  const t = todayStr();
  const ds = dayStatsStore()[t] || {n:0,c:0,w:0};
  const acc = ds.n ? Math.round(ds.c/ds.n*100) : 0;
  const goal = state.goal || DEFAULT_GOAL;
  const dueNow = (typeof dueWords==='function') ? dueWords().length : 0;
  let tomorrowDue = 0;
  try { const rv = reviewStore(), tm = tomorrowStr(); tomorrowDue = Object.keys(rv).filter(w=>rv[w].next===tm).length; } catch(e){}
  let weakTip = '';
  try {
    const nb = notebookStore(), ws = Object.keys(nb);
    if(ws.length){
      const byT = {};
      ws.forEach(w=>{ const e = lookupWordMeta(w); if(!e) return; const tt = e.t||'core'; byT[tt]=(byT[tt]||0)+(nb[w].count||1); });
      const top = Object.keys(byT).sort((a,b)=>byT[b]-byT[a])[0];
      if(top){
        const tp = TOPICS.find(x=>x.id===top);
        weakTip = '<div class="rp-row"><span class="rp-l">最薄弱主题</span><span class="rp-v">'+(tp?tp.icon+' '+tp.name:top)+' — 推荐刷「'+escapeHtml(weakBookLabel(top))+'」</span></div>';
      }
    }
  } catch(e){}
  let sum;
  if(!ds.n && !dueNow && !tomorrowDue) sum = '今天还没开始，去刷几个词热热身吧 💪';
  else if(ds.n && acc >= 90) sum = '正确率 '+acc+'%，状态极佳，继续保持！🌟';
  else if(ds.n && acc >= 70) sum = '正确率 '+acc+'%，整体不错，薄弱点可以回头看看错题本。👍';
  else if(ds.n) sum = '正确率 '+acc+'%，别灰心——把错题重练一遍，效果更好。💪';
  else sum = '今天有 '+dueNow+' 个到期词，先清掉再学新的。📅';
  const barPct = goal ? Math.min(100, Math.round(ds.n/goal*100)) : 0;
  panel.innerHTML = '<h3>📋 今日学习报告 <span style="font-weight:400;color:var(--muted)">（'+t+'）</span></h3>'+
    '<div class="rp-row"><span class="rp-l">今日练习</span><span class="rp-v">'+ds.n+' / '+goal+' 词</span></div>'+
    '<div class="rp-bar"><div class="fill" style="width:'+barPct+'%"></div></div>'+
    '<div class="rp-row"><span class="rp-l">今日正确率</span><span class="rp-v">'+acc+'%</span></div>'+
    '<div class="rp-row"><span class="rp-l">连续打卡</span><span class="rp-v">'+checkinStreak()+' 天（累计 '+(Array.isArray(state.checkins)?state.checkins.length:0)+' 天）</span></div>'+
    '<div class="rp-row"><span class="rp-l">复习任务</span><span class="rp-v">今日 '+dueNow+' 词到期 · 明日 '+tomorrowDue+' 词</span></div>'+
    weakTip +
    '<div class="rp-sum">'+sum+'</div>';
}
var _statsAsyncLoading = false, _statsOfflineFailed = false, _statsLastAttemptSig = '';
const _baseRenderStats = renderStats;
renderStats = function(){
  _baseRenderStats();
  renderCheckinPanel();
  renderBookProgressPanel();
  renderWrongPanel();
  renderMemoryPanel();
  renderActivityHeatmap();
  wrongTopicPanel();
  renderReportPanel();
  if(!_statsAsyncLoading){
    const idxReady = typeof lexiconIndexReady==='function' && lexiconIndexReady();
    const needIdx = typeof lexiconIndexReady==='function' && !idxReady && typeof ensureLexIndex==='function';
    const checkWords = (Array.isArray(state.wordbook) ? state.wordbook : []).concat(wrongWords().slice(0, 50));
    const missingWords = checkWords.filter(w=>{
      if(Object.prototype.hasOwnProperty.call(WORDS_BY_W, w)) return false;
      if(idxReady && !(typeof LEX_INDEX_BY_W==='object' && LEX_INDEX_BY_W && Object.prototype.hasOwnProperty.call(LEX_INDEX_BY_W, w))) return false;
      return true;
    });
    const sig = (needIdx ? 'idx:' : '') + missingWords.slice().sort().join(',');
    if((needIdx || (missingWords.length && typeof ensureWordsLoaded==='function' && !(typeof lexiconAllLoaded==='function' && lexiconAllLoaded()))) && sig !== _statsLastAttemptSig){
      _statsAsyncLoading = true;
      _statsLastAttemptSig = sig;
      const beforeMissing = missingWords.length;
      Promise.all([
        needIdx ? ensureLexIndex() : Promise.resolve({ok:true}),
        missingWords.length && typeof ensureWordsLoaded==='function' ? ensureWordsLoaded(missingWords) : Promise.resolve({ok:true})
      ]).then(([r1, r2])=>{
        _statsAsyncLoading = false;
        const afterMissing = missingWords.filter(w=>!Object.prototype.hasOwnProperty.call(WORDS_BY_W, w)).length;
        const progressed = (needIdx && r1 && r1.ok) || (afterMissing < beforeMissing);
        _statsOfflineFailed = !!( (needIdx && (!r1 || !r1.ok)) || (missingWords.length && r2 && !r2.ok && afterMissing === beforeMissing) );
        if((progressed || _statsOfflineFailed) && $('#view-stats') && $('#view-stats').classList.contains('active')) renderStats();
      }).catch(()=>{
        _statsAsyncLoading = false;
        _statsOfflineFailed = true;
        if($('#view-stats') && $('#view-stats').classList.contains('active')) renderStats();
      });
    }
  }
};
const _baseRenderSettings = renderSettings;
renderSettings = function(){
  _baseRenderSettings();
  renderFeedbackPanel();
  renderBookSettings();
  renderFeatureGuide();
};

/* ---- D. 导出图片 / 打印 PDF（学习小结） ---- */
function exportImage(){
  if(window.__progressLocked) return;
  const t = todayStr();
  const ds = dayStatsStore()[t] || {n:0,c:0,w:0};
  const acc = ds.n ? Math.round(ds.c/ds.n*100) : 0;
  const canvas = document.createElement('canvas');
  canvas.width = 1200; canvas.height = 700;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f4f6fb'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = '#0f1b33'; ctx.font = '700 44px "Microsoft YaHei",sans-serif';
  ctx.fillText('雅思同义替换训练营 · 学习小结', 60, 90);
  ctx.font = '400 26px "Microsoft YaHei",sans-serif'; ctx.fillStyle = '#5a6b8c';
  ctx.fillText(t, 60, 135);
  const boxes = [
    ['今日练习', ds.n+' / '+(state.goal||DEFAULT_GOAL)+' 词'],
    ['今日正确率', acc+'%'],
    ['连续打卡', checkinStreak()+' 天'],
    ['累计打卡', (Array.isArray(state.checkins)?state.checkins.length:0)+' 天']
  ];
  ctx.font = '600 24px "Microsoft YaHei",sans-serif';
  boxes.forEach(function(b,i){
    const x = 60 + (i%2)*560, y = 200 + Math.floor(i/2)*150;
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#e2e8f4'; ctx.lineWidth = 2;
    ctx.beginPath();
    if(ctx.roundRect) ctx.roundRect(x,y,500,110,14); else ctx.rect(x,y,500,110);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#8a9bbf'; ctx.fillText(b[0], x+24, y+44);
    ctx.fillStyle = '#0f1b33'; ctx.font = '700 34px "Microsoft YaHei",sans-serif';
    ctx.fillText(b[1], x+24, y+90);
    ctx.font = '600 24px "Microsoft YaHei",sans-serif';
  });
  ctx.fillStyle = '#9aa7c4'; ctx.font = '400 22px "Microsoft YaHei",sans-serif';
  ctx.fillText('· 雅思同义替换训练营 · 免费雅思学习网站 · 设置页可导出完整备份', 60, 630);
  const a = document.createElement('a');
  a.download = 'ielts-report-'+t+'.png';
  a.href = canvas.toDataURL('image/png');
  document.body.appendChild(a); a.click(); a.remove();
  toast('已导出学习小结图片 ✅');
}
function exportPDF(){
  if(window.__progressLocked) return;
  const t = todayStr();
  const ds = dayStatsStore()[t] || {n:0,c:0,w:0};
  const acc = ds.n ? Math.round(ds.c/ds.n*100) : 0;
  const w = window.open('', '_blank');
  if(!w){ toast('浏览器拦截了打印窗口，请允许弹窗'); return; }
  w.document.write('<html><head><meta charset="utf-8"><title>雅思学习小结 '+t+'</title>'+
    '<style>body{font-family:"Microsoft YaHei",sans-serif;padding:40px;color:#1a2438}h1{font-size:26px}table{width:100%;border-collapse:collapse;margin-top:20px}td,th{border:1px solid #d8e0ef;padding:14px 16px;text-align:left}th{background:#f1f5fb}td.k{color:#8a9bbf;width:150px;font-weight:600}.note{color:#9aa7c4;margin-top:30px}</style></head><body>'+
    '<h1>雅思同义替换训练营 · 学习小结</h1><p>'+t+'</p>'+
    '<table><tr><th>指标</th><th>数值</th></tr>'+
    '<tr><td class="k">今日练习</td><td>'+ds.n+' / '+(state.goal||DEFAULT_GOAL)+' 词</td></tr>'+
    '<tr><td class="k">今日正确率</td><td>'+acc+'%</td></tr>'+
    '<tr><td class="k">连续打卡</td><td>'+checkinStreak()+' 天</td></tr>'+
    '<tr><td class="k">累计打卡</td><td>'+(Array.isArray(state.checkins)?state.checkins.length:0)+' 天</td></tr>'+
    '</table><p class="note">· 雅思同义替换训练营 · 免费雅思学习网站</p>'+
    '</body></html>');
  w.document.close();
  setTimeout(function(){ w.focus(); w.print(); }, 300);
}

maybeShowOnboard(); // v11.6 新手引导：首次访问展示

/* ================= v11.7: 同义替换专项挑战 + 学习深度 ================= */

/* ---- A. 同义替换挑战（练习类型 syn）：句内替换 4 选 1，正/反向 + 连击 ---- */
var synCombo = 0, synBest = 0;
function practiceKey(value){ return String(value||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '); }
function practiceSynonyms(entry){
  const seen = new Set([practiceKey(entry.w)]);
  return (entry.s||[]).filter(function(s){ const key=practiceKey(s); if(!key||seen.has(key)) return false; seen.add(key); return true; });
}
function practiceUsableSynonyms(entry){
  return practiceSynonyms(entry).filter(function(s){return !practiceSpan(s,entry.w)&&!practiceSpan(entry.w,s);});
}
function practiceEntryUsable(entry, type){
  return !['mcq','syn','listen','match'].includes(type) || practiceUsableSynonyms(entry).length>0;
}
function practicePattern(phrase){
  const escaped = String(phrase||'').trim().split(/\s+/).map(function(s){ return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); }).join('\\s+');
  return escaped ? '(^|[^a-z0-9])('+escaped+')(?=$|[^a-z0-9])' : null;
}
function practiceSpan(text, phrase){
  const pattern = practicePattern(phrase);
  const m = pattern && new RegExp(pattern,'i').exec(String(text||''));
  return m ? {index:m.index+m[1].length,length:m[2].length} : null;
}
var _practiceOptions = null;
function practiceOptionIndex(){
  if(_practiceOptions) return _practiceOptions;
  const aliases = new Map(), heads = new Map(), syns = new Map();
  WORDS.forEach(function(w){
    heads.set(practiceKey(w.w),w.w);
    const group = [w.w].concat(practiceSynonyms(w));
    group.forEach(function(term){ const key=practiceKey(term); if(!aliases.has(key)) aliases.set(key,new Set()); group.forEach(function(other){ aliases.get(key).add(practiceKey(other)); }); });
    practiceSynonyms(w).forEach(function(s){ if(!syns.has(practiceKey(s))) syns.set(practiceKey(s),s); });
  });
  _practiceOptions = {aliases,heads:Array.from(heads.values()),syns:Array.from(syns.values())};
  return _practiceOptions;
}
function practiceDistractors(entry, correct, shown, n, kind){
  const index=practiceOptionIndex(), blocked=new Set([entry.w,shown,correct].concat(entry.s||[]).map(practiceKey));
  [shown,correct].forEach(function(term){ const related=index.aliases.get(practiceKey(term)); if(related) related.forEach(function(key){blocked.add(key);}); });
  const pool=kind==='words'?index.heads:index.syns, result=[], seen=new Set();
  function take(s){const key=practiceKey(s);if(blocked.has(key)||seen.has(key))return;seen.add(key);result.push(s);}
  for(let i=0;i<64 && result.length<n;i++) take(pool[Math.floor(Math.random()*pool.length)]);
  for(let i=0;i<pool.length && result.length<n;i++) take(pool[i]);
  return result;
}
function practiceUnavailable(){
  prac.q=null;
  $('#quiz-body').innerHTML='<div class="empty">当前词条没有足够的可用选项，请返回并扩大练习范围。<div><button class="btn btn-ghost" id="practice-unavailable-back">返回练习设置</button></div></div>';
  $('#practice-unavailable-back').addEventListener('click',quitPractice);
}
function practiceOptionsValid(q){
  return q && q.opts.length===4 && new Set(q.opts.map(practiceKey)).size===4 && q.opts.filter(function(s){return practiceKey(s)===practiceKey(q.correct);}).length===1 && !practiceSpan(q.shown,q.correct);
}
function makeSynQuestion(w, forward, target){
  const synonyms=practiceUsableSynonyms(w);
  if(!synonyms.length) return null;
  const selected=target || synonyms[Math.floor(Math.random()*synonyms.length)];
  if(!synonyms.includes(selected)) return null;
  const shown=forward?w.w:selected,correct=forward?selected:w.w;
  let promptExample='',promptKeyword='',mode='word';
  if(practiceKey(selected)===practiceKey(w.k) && practiceSpan(w.e,selected)){
    if(forward){
      const gap=String(w.e).replace(new RegExp(practicePattern(selected),'gi'),'$1_____');
      if(!practiceSpan(gap,correct)){promptExample=gap;mode='gap';}
    }else if(!practiceSpan(w.e,correct)){
      promptExample=w.e;promptKeyword=selected;mode='sentence';
    }
  }
  const q={type:'syn',fwd:forward,correct,shown,w:w.w,cn:w.c,e:w.e,k:w.k,s:w.s,note:w.note||'',mode,promptExample,promptKeyword};
  q.opts=shuffle([correct].concat(practiceDistractors(w,correct,shown,3,forward?'syns':'words')));
  return practiceOptionsValid(q)?q:null;
}
function renderSyn(word){
  const w = word || prac.queue[prac.idx];
  const activeDir = (prac && prac.dir) || pDir;
  const dir = activeDir === 'forward' ? true : (activeDir === 'reverse' ? false : (Math.random() < 0.5));
  prac.q = makeSynQuestion(w,dir);
  if(!prac.q){ practiceUnavailable(); return; }
  const q=prac.q;
  const hint=q.mode==='gap'?'根据句意，选出与上方单词意思相近的表达，补全空白':q.mode==='sentence'?'选出句中加粗表达对应的基础词':(q.fwd?'选出意思相近的表达':'选出对应的基础词')+' · 例句答后显示';
  if(prac.idx === 0){ synCombo = 0; synBest = 0; }
  $('#quiz-body').innerHTML =
    '<div class="syn-combo" id="syn-combo">'+(synCombo>=2 ? '🔥 连击 '+synCombo : '')+'</div>'+
    '<div class="q-card">'+
      '<div class="syn-q-word"><span class="w">'+escapeHtml(prac.q.shown)+'</span> <button class="icon-btn" id="syn-speak" type="button">🔊</button></div>'+
      (q.promptExample ? '<div class="syn-q-ex"><span class="syn-q-ex-text">📝 '+highlight(q.promptExample,q.promptKeyword)+'</span>'+(q.mode==='sentence'?sentenceSpeakButton(q.promptExample):'')+'</div>' : '')+
      '<div class="syn-q-hint">'+hint+'</div>'+
      '<div class="options">'+prac.q.opts.map(function(o,i){ return '<button class="opt" data-opt="'+escapeHtml(o)+'"><span class="k">'+(i+1)+'</span>'+escapeHtml(o)+'</button>'; }).join('')+'</div>'+
      '<div class="feedback" id="feedback"></div>'+
      '<div class="next-row hidden" id="next-row"><button class="btn btn-primary btn-sm" id="next-btn">下一题 →</button></div>'+
    '</div>';
  const sp = $('#syn-speak'); if(sp) sp.addEventListener('click', function(){ speak(prac.q.shown); });
  const exSp = $('#quiz-body .syn-q-ex .sentence-speak'); if(exSp) exSp.addEventListener('click', function(){ speak(prac.q.e); });
  const nb = $('#next-btn'); if(nb) nb.addEventListener('click', nextQuestion);
  bindOptionClicks();
}
/* 统一包装 answer：处理 word2cn / l2cn 与 syn 连击统计 */
const _baseAnswer = answer;
answer = function(btn){
  if(!prac || prac.answered || !prac.q) return;
  if(prac.type==='dict') return;
  if(prac.type==='word2cn' || prac.type==='l2cn'){ v4AnswerCn(btn); return; }
  const isSyn = prac.type === 'syn';
  const wasRight = isSyn && btn.dataset.opt === prac.q.correct;
  _baseAnswer(btn);
  if(isSyn){
    if(wasRight){ synCombo++; if(synCombo > synBest) synBest = synCombo; }
    else synCombo = 0;
    const el = $('#syn-combo');
    if(el) el.textContent = synCombo >= 2 ? '🔥 连击 '+synCombo : '';
  }
};
/* 结算：syn 显示最佳连击 */
const _v117_end = endPractice;
endPractice = function(){
  const isSyn = prac && prac.type === 'syn';
  _v117_end();
  if(isSyn && synBest >= 2){
    const sub = $('#res-sub');
    if(sub) sub.innerHTML = '同义替换专项 · 🔥 最佳连击 '+synBest + (sub.innerHTML ? ' · ' + sub.innerHTML : '');
  }
};

/* ---- B. 键盘快捷键：WASD / 方向键 / 空格 ---- */
document.addEventListener('keydown', function(e){
  const k = (e.key && e.key.length === 1) ? e.key.toLowerCase() : e.key;
  const t = e.target;
  if(e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey) return;
  if(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if(document.querySelector('.modal-mask:not(.hidden)')) return;
  /* 练习答题：WASD/方向键 选 4 选项，空格=下一题（需练习视图激活，避免切走后误触） */
  const practiceActive = $('#view-practice') && $('#view-practice').classList.contains('active');
  const opts = $$('#quiz-body .opt');
  if(opts.length && prac && prac.type !== 'match' && practiceActive && $('#practice-game') && !$('#practice-game').classList.contains('hidden')){
    const map = { w:0, ArrowUp:0, a:1, ArrowLeft:1, s:2, ArrowDown:2, d:3, ArrowRight:3 };
    if(k in map){ e.preventDefault(); const b = opts[map[k]]; if(b && !b.disabled) b.click(); return; }
    if(k === ' '){ e.preventDefault(); const nb = $('#next-btn'); if(prac.answered && nb && !nb.closest('.hidden')) nb.click(); return; }
    return;
  }
  /* 空格：闪卡翻转 */
  if(k === ' '){
    if($('#view-flash').classList.contains('active') && $('#flash-game') && !$('#flash-game').classList.contains('hidden')){ e.preventDefault(); const fc = $('#flash-card'); if(fc) fc.click(); return; }
  }
  /* 认识/模糊/不认识：A←/W↑ = 认识，F/2 = 模糊，D→/S↓ = 不认识（闪卡 + 背诵） */
  const yesKey = { a:1, ArrowLeft:1, w:1, ArrowUp:1 };
  const fuzzyKey = { f:1, '2':1 };
  const noKey = { d:1, ArrowRight:1, s:1, ArrowDown:1 };
  if(k in yesKey || k in fuzzyKey || k in noKey){
    const recVisible = $('#view-books').classList.contains('active') && $('#books-detail') && !$('#books-detail').classList.contains('hidden') && $('#book-recite') && !$('#book-recite').classList.contains('hidden') && !!$('#book-recite .br-game');
    const flVisible = $('#view-flash').classList.contains('active') && $('#flash-game') && !$('#flash-game').classList.contains('hidden');
    if(recVisible || flVisible){
      e.preventDefault();
      let btn = null;
      if(k in yesKey) btn = recVisible ? $('#br-yes') : $('#flash-yes');
      else if(k in fuzzyKey) btn = recVisible ? $('#br-fuzzy') : $('#flash-fuzzy');
      else btn = recVisible ? $('#br-no') : $('#flash-no');
      if(btn) btn.click();
    }
  }
});

/* ---- C. 本地导入自定义词书（JSON / CSV / TSV，仅存 localStorage，不污染学习进度内核） ---- */
const CUSTOM_BOOKS_KEY = 'ielts-custom-books-v1';
const FORBIDDEN_WORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const BASE_WORDS_LEN = (typeof LEXICON_META === 'object' && LEXICON_META && typeof LEXICON_META.total === 'number') ? LEXICON_META.total : WORDS.length;
const BASE_BOOKS_LEN = (typeof BOOKS !== 'undefined' && Array.isArray(BOOKS)) ? BOOKS.length : 0;
function rebuildDerivedIndexes(){
  _bookWordsCache = Object.create(null);
  _practiceOptions = null;
  _rootCache = null;
  _zoneCount = { l: 0, w: 0 };
  _lvCount = { '1': 0, '2': 0, '3': 0 };
  _topicCount = Object.create(null);
  _rootTotal = 0;
  const hasMeta = typeof LEXICON_META === 'object' && LEXICON_META && typeof LEXICON_META.total === 'number';
  if(hasMeta) applyBaseCountsFromMeta();
  WORDS_BY_W = Object.create(null);
  WORDS.forEach(w=>{
    if(w && w.w && !FORBIDDEN_WORD_KEYS.has(w.w)) WORDS_BY_W[w.w] = w;
    if(w._q !== undefined) w._q = undefined;
    if(!hasMeta || (w._customEntry && !w._shadowsBuiltin)){
      if(w.z === 'l') _zoneCount.l++; else if(w.z === 'w') _zoneCount.w++;
      if(_lvCount[String(w.lv)] !== undefined) _lvCount[String(w.lv)]++;
      if(w.t) _topicCount[w.t] = (_topicCount[w.t] || 0) + 1;
      if(w.rt) _rootTotal++;
    }
  });
}
function loadCustomBooks(){
  if(typeof window!=='undefined' && window.__ieltsCustomBooks && typeof window.__ieltsCustomBooks.load==='function'){
    return window.__ieltsCustomBooks.load();
  }
  try{
    const raw = localStorage.getItem(CUSTOM_BOOKS_KEY);
    if(!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(b=>b && typeof b.id==='string' && b.id.startsWith('custom-') && Array.isArray(b.entries)) : [];
  }catch(e){ return []; }
}
function saveCustomBooks(list){
  if(typeof window!=='undefined' && window.__ieltsCustomBooks && typeof window.__ieltsCustomBooks.save==='function'){
    return window.__ieltsCustomBooks.save(list);
  }
  try{
    localStorage.setItem(CUSTOM_BOOKS_KEY, JSON.stringify(list));
    return true;
  }catch(e){
    toast('浏览器存储空间不足，自定义词书保存失败');
    return false;
  }
}
function parseCsvRows(text, delim){
  const rows = []; let row = []; let cell = ''; let inQ = false;
  for(let i=0;i<text.length;i++){
    const ch = text[i];
    if(inQ){
      if(ch==='"' && text[i+1]==='"'){ cell+='"'; i++; }
      else if(ch==='"') inQ=false;
      else cell+=ch;
      continue;
    }
    if(ch==='"' && !cell){ inQ=true; continue; }
    if(ch===delim){ row.push(cell.trim()); cell=''; continue; }
    if(ch==='\n' || ch==='\r'){
      if(ch==='\r' && text[i+1]==='\n') i++;
      row.push(cell.trim());
      if(row.some(Boolean)) rows.push(row);
      row=[]; cell='';
      continue;
    }
    cell+=ch;
  }
  row.push(cell.trim());
  if(row.some(Boolean)) rows.push(row);
  return rows;
}
function normalizeCustomEntry(raw, bookId){
  if(!raw || typeof raw !== 'object') return null;
  const w = String(raw.w || raw.word || raw.head || '').trim();
  const c = String(raw.c || raw.cn || raw.zh || raw.meaning || '').trim();
  if(!w || !c || FORBIDDEN_WORD_KEYS.has(w)) return null;
  let s = raw.s || raw.syn || raw.synonyms || [];
  if(typeof s === 'string') s = s.split(/[;|]/).map(x=>x.trim()).filter(Boolean);
  if(!Array.isArray(s)) s = [];
  s = s.map(x=>String(x||'').trim()).filter(x=>x && !FORBIDDEN_WORD_KEYS.has(x) && x.toLowerCase()!==w.toLowerCase());
  const e = String(raw.e || raw.example || '').trim();
  const k = String(raw.k || (e ? w : '')).trim();
  const p = String(raw.p || raw.ipa || '').trim() || '-';
  const pos = String(raw.pos || '').trim() || 'n.';
  const d = String(raw.d || raw.en || '').trim();
  const t = TOPICS.some(tp=>tp.id===raw.t) ? raw.t : 'core';
  const z = raw.z === 'w' ? 'w' : 'l';
  const lv = ['1','2','3'].includes(String(raw.lv)) ? String(raw.lv) : '2';
  const note = String(raw.note || '').trim();
  return {t, w, s, c, e, k, p, pos, d, z, lv, b:[bookId], rt:'', af:'', mn:'', note};
}
function parseCustomBookFile(filename, text){
  const baseName = String(filename||'自定义词书').replace(/\.(json|csv|tsv|txt)$/i,'').trim() || '自定义词书';
  const trimmed = String(text||'').replace(/^\uFEFF/,'').trim();
  if(!trimmed) return null;
  let bookName = baseName, bookDesc = '用户本地导入词书', rawList = [];
  if(trimmed[0]==='{' || trimmed[0]==='['){
    const parsed = JSON.parse(trimmed);
    if(Array.isArray(parsed)){ rawList = parsed; }
    else if(parsed && typeof parsed === 'object'){
      if(parsed.name || parsed.title) bookName = String(parsed.name || parsed.title).trim();
      if(parsed.desc || parsed.description) bookDesc = String(parsed.desc || parsed.description).trim();
      rawList = Array.isArray(parsed.entries) ? parsed.entries : (Array.isArray(parsed.words) ? parsed.words : []);
    }
  } else {
    const firstLine = trimmed.split(/\r?\n/)[0] || '';
    const delim = (firstLine.includes('\t') && (!firstLine.includes(',') || firstLine.split('\t').length >= firstLine.split(',').length)) ? '\t' : ',';
    const rows = parseCsvRows(trimmed, delim);
    if(!rows.length) return null;
    const h0 = rows[0].map(x=>x.toLowerCase());
    const hasHeader = h0.some(x=>['w','word','head','单词'].includes(x)) && h0.some(x=>['c','cn','zh','meaning','释义','中文'].includes(x));
    if(hasHeader){
      const idxOf = names => h0.findIndex(x=>names.includes(x));
      const iw=idxOf(['w','word','head','单词']), ic=idxOf(['c','cn','zh','meaning','释义','中文']), is=idxOf(['s','syn','synonyms','同义词']), ie=idxOf(['e','example','例句']), ipos=idxOf(['pos','词性']), ip=idxOf(['p','ipa','音标']), id=idxOf(['d','en','英文释义']);
      rawList = rows.slice(1).map(r=>({w:r[iw], c:r[ic], s:is>=0?r[is]:'', e:ie>=0?r[ie]:'', pos:ipos>=0?r[ipos]:'', p:ip>=0?r[ip]:'', d:id>=0?r[id]:''}));
    } else {
      rawList = rows.map(r=>({w:r[0], c:r[1], s:r[2]||'', e:r[3]||'', pos:r[4]||'', p:r[5]||'', d:r[6]||''}));
    }
  }
  const id = 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,6);
  const seen = new Set(), entries = [];
  for(const item of rawList){
    const norm = normalizeCustomEntry(item, id);
    if(!norm) continue;
    const key = practiceKey(norm.w);
    if(seen.has(key)) continue;
    seen.add(key);
    entries.push(norm);
    if(norm.w.length>10000) throw new RangeError('词头超过进度存储上限，请检查文件格式');
    if(entries.length>5000) throw new RangeError('每本最多 5000 词，请拆分文件后重试');
  }
  if(!entries.length) return null;
  return { id, name: bookName.slice(0,40), desc: bookDesc.slice(0,80), icon: '📥', entries };
}
function syncCustomBooks(customList){
  if(typeof BOOKS === 'undefined' || !Array.isArray(BOOKS)) return;
  const list = customList || loadCustomBooks();
  BOOKS.length = BASE_BOOKS_LEN;
  let keep = 0;
  for(let i=0;i<WORDS.length;i++){
    const w = WORDS[i];
    if(w && !w._customEntry){
      if(Array.isArray(w.b)) w.b = w.b.filter(id=>!String(id).startsWith('custom-'));
      WORDS[keep++] = w;
    }
  }
  WORDS.length = keep;
  const keyMap = new Map();
  WORDS.forEach(w=>keyMap.set(practiceKey(w.w), w));
  const idxByKey = new Set();
  if(typeof LEX_INDEX_BY_W === 'object' && LEX_INDEX_BY_W){
    Object.keys(LEX_INDEX_BY_W).forEach(k => idxByKey.add(practiceKey(k)));
  }
  let customAdded = 0;
  list.forEach(b=>{
    if(!b || !b.id || !Array.isArray(b.entries) || !b.entries.length) return;
    BOOKS.push({ id: b.id, name: b.name, desc: b.desc || '用户本地导入词书', icon: b.icon || '📥', zone: 'both', source: '本地自定义导入', license: '本地保存', words: b.entries.length, _custom: true });
    b.entries.forEach(item=>{
      const norm = normalizeCustomEntry(item, b.id);
      if(!norm) return;
      const k = practiceKey(norm.w);
      const existing = keyMap.get(k);
      if(existing){
        if(!Array.isArray(existing.b)) existing.b = ['default'];
        if(!existing.b.includes(b.id)) existing.b.push(b.id);
      } else {
        norm._customEntry = true;
        if(idxByKey.has(k)) norm._shadowsBuiltin = true;
        else customAdded++;
        WORDS.push(norm);
        keyMap.set(k, norm);
      }
    });
  });
  if(typeof setCustomOnlyWordCount==='function') setCustomOnlyWordCount(customAdded);
  rebuildDerivedIndexes();
  if(typeof renderBooksShelf === 'function' && $('#view-books') && $('#view-books').classList.contains('active')) renderBooksShelf();
  if(typeof renderSettings === 'function' && $('#view-settings') && $('#view-settings').classList.contains('active')) renderSettings();
  if(typeof renderLearn === 'function' && $('#view-learn') && $('#view-learn').classList.contains('active')) renderLearn();
  if(typeof renderFlashSetup === 'function' && $('#view-flash') && $('#view-flash').classList.contains('active')) renderFlashSetup();
  if(typeof renderPracticeSetup === 'function' && $('#view-practice') && $('#view-practice').classList.contains('active')) renderPracticeSetup();
  if(typeof renderRailBook === 'function') renderRailBook();
}
function importCustomBook(filename, text){
  let book = null;
  if(window.__progressLocked) return false;
  try{ book = parseCustomBookFile(filename, text); }
  catch(e){
    if(e instanceof RangeError){ toast('导入失败：'+e.message); return false; }
    book = null;
  }
  if(!book){ toast('导入失败：未识别到有效词条（需包含单词与中文释义）'); return false; }
  const current = loadCustomBooks();
  if(current.length >= 20){ toast('最多保留 20 本本地自定义词书，请先删除旧词书'); return false; }
  const next = current.concat([book]);
  if(!saveCustomBooks(next)) return false;
  syncCustomBooks(next);
  toast('已导入自定义词书「'+book.name+'」（'+book.entries.length+' 词）');
  return true;
}
function removeCustomBook(id){
  if(window.__progressLocked) return false;
  const current = loadCustomBooks();
  const target = current.find(b=>b.id===id);
  if(!target) return false;
  if(typeof confirm === 'function' && !confirm('确认删除自定义词书「'+target.name+'」？（已记录的学习进度仍会保留）')) return false;
  const next = current.filter(b=>b.id!==id);
  if(!saveCustomBooks(next)) return false;
  if(typeof sett === 'function' && typeof saveSett === 'function' && sett().book === id) saveSett({ book: 'all' });
  if(learnBook===id) learnBook='all';
  if(flashBook===id) flashBook='all';
  if(pBook===id) pBook='all';
  if(typeof curBookId!=='undefined' && curBookId===id) curBookId=null;
  syncCustomBooks(next);
  toast('已删除自定义词书「'+target.name+'」');
  location.hash = '#/books';
  if(typeof applyRoute === 'function') applyRoute();
  return true;
}
(function bindCustomBookUI(){
  const btn = $('#custom-book-import-btn');
  const inp = $('#custom-book-file');
  if(btn && inp){
    btn.addEventListener('click', ()=>{ inp.value=''; inp.click(); });
    inp.addEventListener('change', ()=>{
      const file = inp.files && inp.files[0];
      if(!file) return;
      if(file.size > 5 * 1024 * 1024){ toast('自定义词书文件不能超过 5 MB'); return; }
      const reader = new FileReader();
      const identity=progressIdentity;
      reader.onload = async ()=>{ if(window.__ieltsStorageReady) await window.__ieltsStorageReady; if(identity!==progressIdentity || window.__progressLocked) return; importCustomBook(file.name, String(reader.result||'')); };
      reader.onerror = ()=>{ toast('文件读取失败，请重试'); };
      reader.readAsText(file);
    });
  }
  if(loadCustomBooks().length) syncCustomBooks();
})();

$('#p-types').addEventListener('change',()=>renderPracticeSetup());

/* ---- D. 手机端滑动手势、键盘防遮挡与回顶按钮 ---- */
function bindCardSwipe(targetEl, getCardEl, handlers){
  if(!targetEl) return;
  let sx = 0, sy = 0, tracking = false, axis = null, activeCard = null;
  function clearVisual(card){
    if(!card) return;
    card.classList.remove('swipe-left', 'swipe-right');
    card.style.translate = '';
  }
  targetEl.addEventListener('touchstart', e=>{
    if(!e.touches || e.touches.length !== 1) { tracking = false; axis = null; clearVisual(activeCard); activeCard = null; return; }
    if(e.target && e.target.closest && e.target.closest('button,a,input,select,textarea')) { tracking = false; return; }
    const card = typeof getCardEl === 'function' ? getCardEl(e) : targetEl;
    if(!card) { tracking = false; return; }
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
    axis = null;
    activeCard = card;
    tracking = true;
  }, { passive: true });
  targetEl.addEventListener('touchmove', e=>{
    if(!tracking || !activeCard || !e.touches || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - sx;
    const dy = e.touches[0].clientY - sy;
    if(!axis){
      if(Math.abs(dy) > 16 && Math.abs(dy) >= Math.abs(dx)){
        axis = 'y'; tracking = false; clearVisual(activeCard); activeCard = null; return;
      }
      if(Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.4) axis = 'x';
      else return;
    }
    if(axis === 'x'){
      activeCard.classList.remove('swipe-left', 'swipe-right');
      activeCard.classList.add(dx > 0 ? 'swipe-right' : 'swipe-left');
      activeCard.style.translate = Math.max(-36, Math.min(36, dx * 0.35)) + 'px 0';
    }
  }, { passive: true });
  function endTouch(e, cancelled){
    if(!tracking){ clearVisual(activeCard); activeCard = null; axis = null; return; }
    const wasAxis = axis;
    tracking = false;
    axis = null;
    const card = activeCard;
    activeCard = null;
    clearVisual(card);
    if(cancelled || wasAxis !== 'x' || !e.changedTouches || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if(Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.35){
      const action = dx > 0 ? handlers.onRight : handlers.onLeft;
      if(typeof action === 'function'){
        if(card) card.dataset.swipedAt = String(Date.now());
        action();
      }
    }
  }
  targetEl.addEventListener('touchend', e=>endTouch(e, false), { passive: true });
  targetEl.addEventListener('touchcancel', e=>endTouch(e, true), { passive: true });
}
(function initMobileEnhancements(){
  const fc = $('#flash-card');
  if(fc){
    fc.addEventListener('click', e=>{
      const t = Number(fc.dataset.swipedAt || 0);
      if(t && Date.now() - t < 350){ fc.dataset.swipedAt = '0'; e.stopImmediatePropagation(); }
    }, true);
    bindCardSwipe(fc, ()=>fc, {
      onLeft: ()=>{ const b=$('#flash-no'); if(b && $('#flash-game') && !$('#flash-game').classList.contains('hidden')) b.click(); },
      onRight: ()=>{ const b=$('#flash-yes'); if(b && $('#flash-game') && !$('#flash-game').classList.contains('hidden')) b.click(); }
    });
  }
  const br = $('#book-recite');
  if(br){
    bindCardSwipe(br, e=>e.target && e.target.closest ? e.target.closest('.br-card') : br.querySelector('.br-card'), {
      onLeft: ()=>{ const b=$('#br-no'); if(b && !br.classList.contains('hidden')) b.click(); },
      onRight: ()=>{ const b=$('#br-yes'); if(b && !br.classList.contains('hidden')) b.click(); }
    });
  }
  document.addEventListener('focusin', e=>{
    if(document.documentElement.dataset.layout !== 'mobile') return;
    const t = e.target;
    if(!t || (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA') || (t.closest && t.closest('.modal-mask'))) return;
    setTimeout(()=>{ if(document.activeElement === t && typeof t.scrollIntoView === 'function') t.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 180);
  });
  const topBtn = $('#mobile-top-btn');
  if(topBtn){
    const syncTop = ()=>{
      const inDrill = !!document.querySelector('#flash-game:not(.hidden), #book-recite:not(.hidden)');
      const show = document.documentElement.dataset.layout === 'mobile' && !inDrill && window.scrollY > 420;
      topBtn.classList.toggle('hidden', !show);
    };
    applyAppearance._onSyncTop = syncTop;
    window.addEventListener('scroll', syncTop, { passive: true });
    window.addEventListener('hashchange', ()=>setTimeout(syncTop, 50));
    topBtn.addEventListener('click', ()=>window.scrollTo({ top: 0, behavior: 'smooth' }));
  }
})();

/* ---- E. 首页每日一句（同源 daily.json + 官方原声/配图 + 离线本地兜底） ---- */
const DAILY_FALLBACK_QUOTES = [
  { content: 'Small daily improvements over time lead to stunning results.', note: '日复一日的微小进步，终将带来惊人的成果。' },
  { content: 'Fluency is built through consistent exposure rather than overnight cramming.', note: '流利度源于持续积累，而非一夜突击。' },
  { content: 'Clarity of expression reflects clarity of thought.', note: '表达的清晰折射出思维的清晰。' },
  { content: 'Every challenging word you master opens a new door in reading and listening.', note: '每攻克一个难词，都会在阅读与听力中为你打开一扇新门。' },
  { content: 'Persistence turns unfamiliar vocabulary into active language.', note: '坚持会把陌生词汇转化为真正能用的表达。' },
  { content: 'Good writing is rewriting with sharper, more precise words.', note: '好文章是用更精准的词汇不断打磨出来的。' }
];
(function initDailyQuoteHero(){
  const enEl = $('#hq-en'), cnEl = $('#hq-cn'), speakBtn = $('#hq-speak');
  const mediaEl = $('#home-hero-media'), imgEl = $('#home-hero-img'), ambEl = $('#home-hero-ambient');
  if(!enEl || !cnEl) return;
  const ALLOWED_HOSTS = new Set(['staticedu-wps-cache.iciba.com', 'cdn.iciba.com']);
  function safeDailyUrl(u){
    if(typeof u !== 'string' || !u.trim()) return '';
    try{
      const parsed = new URL(u.trim());
      return (parsed.protocol === 'https:' && ALLOWED_HOSTS.has(parsed.hostname)) ? parsed.href : '';
    }catch(e){ return ''; }
  }
  let current = DAILY_FALLBACK_QUOTES[Math.floor(Date.now() / 86400000) % DAILY_FALLBACK_QUOTES.length];
  let dailyAudio = null;
  function stopDailyAudio(){
    if(dailyAudio){
      dailyAudio.onerror = null;
      dailyAudio.onended = null;
      try{ dailyAudio.pause(); dailyAudio.currentTime = 0; }catch(e){}
      dailyAudio = null;
    }
    if('speechSynthesis' in window){ try{ window.speechSynthesis.cancel(); }catch(e){} }
  }
  function renderQuote(q){
    current = q;
    enEl.textContent = '“' + q.content + '”';
    cnEl.textContent = q.note || '';
    const pic = safeDailyUrl(q.picture);
    if(pic && imgEl && mediaEl){
      imgEl.onload = ()=>{
        mediaEl.classList.remove('hidden');
        if(ambEl) ambEl.style.backgroundImage = 'url("' + pic.replace(/["\\\r\n]/g, '') + '")';
      };
      imgEl.onerror = ()=>{
        mediaEl.classList.add('hidden');
        if(ambEl) ambEl.style.backgroundImage = '';
      };
      imgEl.src = pic;
    } else if(mediaEl){
      mediaEl.classList.add('hidden');
      if(ambEl) ambEl.style.backgroundImage = '';
    }
  }
  renderQuote(current);
  if(speakBtn){
    speakBtn.addEventListener('click', ()=>{
      stopDailyAudio();
      const tts = safeDailyUrl(current && current.tts);
      if(tts && typeof Audio === 'function'){
        try{
          const a = new Audio(tts);
          dailyAudio = a;
          let fellBack = false;
          const fallback = ()=>{
            if(dailyAudio !== a || fellBack) return;
            fellBack = true;
            dailyAudio = null;
            if(current && current.content) speak(current.content);
          };
          a.onerror = fallback;
          a.onended = ()=>{ if(dailyAudio === a) dailyAudio = null; };
          const p = a.play();
          if(p && typeof p.catch === 'function') p.catch(fallback);
          return;
        }catch(e){}
      }
      if(current && current.content) speak(current.content);
    });
  }
  if(typeof fetch === 'function'){
    fetch('./daily.json', { cache: 'no-cache' })
      .then(r => r && r.ok ? r.json() : null)
      .then(d => {
        if(!d || typeof d.content !== 'string' || !d.content.trim()) return;
        renderQuote({
          content: d.content.trim(),
          note: String(d.note || '').trim(),
          picture: safeDailyUrl(d.picture),
          tts: safeDailyUrl(d.tts)
        });
      })
      .catch(()=>{});
  }
})();

/* ---- F. 学术纸墨左侧边栏：当前词书迷你卡、⌘K 搜索、主题切换与沉浸专注态 ---- */
var __featuresReady = false, _railIdxRequested = false;
function renderRailBook(){
  if(!__featuresReady) return;
  const dueBadge = $('#nav-due-badge');
  if(dueBadge && typeof dueWords === 'function'){
    const n = dueWords().length;
    dueBadge.textContent = n > 99 ? '99+' : String(n);
    dueBadge.setAttribute('aria-label', n > 0 ? ('今日待复习 ' + n + ' 词') : '');
    dueBadge.classList.toggle('hidden', n <= 0);
  }
  const el = $('#rail-book');
  if(!el) return;
  const bid = (typeof learnBook !== 'undefined' && learnBook && learnBook !== 'all') ? learnBook : ((typeof BOOKS !== 'undefined' && BOOKS.length) ? BOOKS[0].id : '');
  const b = bid && typeof bookById === 'function' ? bookById(bid) : null;
  if(!b){ el.classList.add('hidden'); return; }
  const total = typeof bookWordCountMeta === 'function' ? bookWordCountMeta(b) : 0;
  const done = typeof countMasteredForBook === 'function' ? countMasteredForBook(b).mastered : 0;
  const pct = total ? Math.round(done / total * 100) : 0;
  if(!b._custom && !(typeof isBookShardLoaded==='function' && isBookShardLoaded(b.id)) && Object.keys(state.stats || {}).length > 0 && typeof lexiconIndexReady==='function' && !lexiconIndexReady() && !_railIdxRequested && typeof ensureLexIndex==='function'){
    _railIdxRequested = true;
    ensureLexIndex().then(res=>{ if(res && res.ok) renderRailBook(); });
  }
  el.classList.remove('hidden');
  el.dataset.book = b.id;
  el.innerHTML =
    '<div class="rb-top"><span>当前词书</span><span class="rb-pct">'+pct+'%</span></div>'+
    '<div class="rb-name">'+escapeHtml(b.name)+'</div>'+
    '<div class="rb-track"><div class="rb-fill" style="width:'+pct+'%"></div></div>'+
    '<div class="rb-sub">已掌握 '+done+' / '+total+' 词</div>';
  const hcTitle = $('#home-continue-title'), hcSub = $('#home-continue-sub');
  if(hcTitle) hcTitle.textContent = '📖 ' + b.name;
  if(hcSub) hcSub.textContent = (b.desc ? b.desc : '当前学习词书') + (typeof isBookShardLoaded==='function' && isBookShardLoaded(b.id) ? ' · 已可离线' : '');
  const hcStats = $('#home-continue-stats');
  if(hcStats){
    const rem = Math.max(0, total - done);
    hcStats.innerHTML =
      '<div class="cc-prog-row"><span>学习进度</span><b>'+pct+'%</b></div>'+
      '<div class="cc-track"><div class="cc-fill" style="width:'+pct+'%"></div></div>'+
      '<div class="cc-metrics">'+
        '<div class="cc-m"><b class="num">'+done+'</b><span>已掌握</span></div>'+
        '<div class="cc-m"><b class="num">'+rem+'</b><span>待掌握</span></div>'+
        '<div class="cc-m"><b class="num">'+total+'</b><span>总词数</span></div>'+
      '</div>';
  }
}
function syncSettingsTabs(){
  const tabs = $('#settings-tabs');
  if(!tabs) return;
  const active = tabs.querySelector('.set-tab.active');
  const group = active ? active.dataset.setTab : 'appear';
  $$('#view-settings [data-set-group]').forEach(p=>{
    p.classList.toggle('hidden', p.dataset.setGroup !== group);
  });
}
function updateLearnFilterToggle(){
  const btn = $('#learn-filter-toggle');
  if(!btn) return;
  let cnt = 0;
  if(typeof learnZone !== 'undefined' && learnZone !== 'all') cnt++;
  if(typeof learnTopic !== 'undefined' && learnTopic !== 'all') cnt++;
  if(typeof learnLv !== 'undefined' && learnLv !== 'all') cnt++;
  if(typeof learnRoot !== 'undefined' && learnRoot !== 'all') cnt++;
  if(typeof learnStar !== 'undefined' && learnStar !== 'all') cnt++;
  const box = $('#learn-more-filters');
  const open = box ? !box.classList.contains('hidden') : false;
  btn.textContent = (open ? '收起筛选' : '更多筛选') + (cnt ? (' · ' + cnt) : '');
  btn.classList.toggle('on', cnt > 0 || open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}
function syncFocusChrome(){
  if(!__featuresReady) return;
  const active = !!document.querySelector('#view-flash.active #flash-game:not(.hidden), #view-practice.active #practice-game:not(.hidden), #view-books.active #books-detail:not(.hidden) #book-recite:not(.hidden) .br-card');
  document.body.classList.toggle('in-focus', active);
  const inDetail = !!document.querySelector('#view-books.active #books-detail:not(.hidden)');
  document.body.classList.toggle('in-book-detail', inDetail);
  if(typeof updateLearnFilterToggle === 'function') updateLearnFilterToggle();
}
(function initEditorialShell(){
  __featuresReady = true;
  const rb = $('#rail-book');
  if(rb){
    rb.addEventListener('click', ()=>{
      const bid = rb.dataset.book;
      if(bid && typeof bookById === 'function' && bookById(bid)){ location.hash = '#/book/' + encodeURIComponent(bid); applyRoute(); }
      else { location.hash = '#/books'; applyRoute(); }
    });
  }
  const rs = $('#rail-search-btn');
  function openGlobalCmd(){
    if(typeof openCmdPalette === 'function') openCmdPalette();
    else {
      const lv = $('#view-learn');
      if(!lv || !lv.classList.contains('active')) switchView('learn');
      setTimeout(()=>{ const inp = $('#learn-search'); if(inp){ inp.focus(); inp.select && inp.select(); } }, 40);
    }
  }
  if(rs) rs.addEventListener('click', openGlobalCmd);
  document.addEventListener('keydown', e=>{
    if(e.isComposing || e.keyCode===229 || e.altKey || e.shiftKey) return;
    if(!(e.metaKey || e.ctrlKey) || (e.key !== 'k' && e.key !== 'K')) return;
    const cp = $('#cmd-palette');
    if(cp && !cp.classList.contains('hidden')){ e.preventDefault(); if(typeof closeCmdPalette==='function') closeCmdPalette(true); return; }
    if(document.querySelector('.modal-mask:not(.hidden)')) return;
    const t = e.target;
    if(t && (t.tagName==='INPUT' || t.tagName==='TEXTAREA' || t.tagName==='SELECT' || t.isContentEditable)) return;
    e.preventDefault();
    openGlobalCmd();
  });
  const rt = $('#rail-theme-btn');
  if(rt){
    rt.addEventListener('click', ()=>{
      const isDark = document.documentElement.dataset.theme === 'dark';
      const next = isDark ? 'light' : 'dark';
      triggerThemeTransition();
      try{ localStorage.setItem('ielts-theme-hint', next); }catch(err){}
      saveSett({ theme: next });
    });
    rt.textContent = document.documentElement.dataset.theme === 'dark' ? '☀️ 浅色纸墨' : '🌙 深夜书房';
  }
  const feb = $('#flash-end-back');
  if(feb) feb.addEventListener('click', ()=>{
    _flashStartGen++;
    if('speechSynthesis' in window) speechSynthesis.cancel();
    if(typeof flash !== 'undefined' && flash){ flash.list = []; flash.idx = 0; flash.fuzzy = 0; }
    if(typeof reviewMode !== 'undefined') reviewMode = false;
    if(typeof wrongMode !== 'undefined') wrongMode = false;
    if(typeof flashSessionMode !== 'undefined') flashSessionMode = '';
    setTimeout(syncFocusChrome, 0);
  });
  const fq = $('#flash-quit');
  if(fq){
    fq.addEventListener('click', ()=>{
      _flashStartGen++;
      if('speechSynthesis' in window) speechSynthesis.cancel();
      if(typeof flash !== 'undefined' && flash){ flash.list = []; flash.idx = 0; flash.fuzzy = 0; }
      if(typeof reviewMode !== 'undefined') reviewMode = false;
      if(typeof wrongMode !== 'undefined') wrongMode = false;
      if(typeof flashSessionMode !== 'undefined') flashSessionMode = '';
      const fg = $('#flash-game'); if(fg) fg.classList.add('hidden');
      const fc = $('#flash-card'); if(fc) fc.classList.remove('flipped');
      syncFocusChrome();
    });
  }
  const lft = $('#learn-filter-toggle');
  if(lft){
    lft.addEventListener('click', ()=>{
      const box = $('#learn-more-filters');
      if(box) box.classList.toggle('hidden');
      updateLearnFilterToggle();
    });
  }
  const lmf = $('#learn-more-filters');
  if(lmf) lmf.addEventListener('click', ()=>setTimeout(updateLearnFilterToggle, 0));
  const st = $('#settings-tabs');
  if(st){
    st.addEventListener('click', e=>{
      const btn = e.target.closest('.set-tab[data-set-tab]');
      if(!btn) return;
      st.querySelectorAll('.set-tab').forEach(b=>{
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      syncSettingsTabs();
    });
  }
  window.addEventListener('hashchange', ()=>{ setTimeout(syncFocusChrome, 30); setTimeout(renderRailBook, 30); });
  renderRailBook();
  syncSettingsTabs();
  syncFocusChrome();
})();

applyRoute();

/* ===== v13.2: Spotlight Hover & Spring Segmented Thumb ===== */
(function(){
  if(typeof window === 'undefined' || typeof document === 'undefined') return;
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  const fineHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)');

  /* 1. Spotlight 鼠标跟随微光（rAF 节流 + 完成后释放 DOM 引用） */
  let spotRaf = 0, spotEl = null, spotX = 0, spotY = 0;
  document.addEventListener('pointermove', function(e){
    if((reduced && reduced.matches) || (fineHover && !fineHover.matches)) return;
    const card = e.target && e.target.closest ? e.target.closest('.word-card,.book-card,.tool-card,.type-card') : null;
    if(!card) return;
    spotEl = card; spotX = e.clientX; spotY = e.clientY;
    if(spotRaf) return;
    spotRaf = window.requestAnimationFrame(function(){
      spotRaf = 0;
      const el = spotEl; spotEl = null;
      if(!el || !el.isConnected) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', (spotX - r.left) + 'px');
      el.style.setProperty('--my', (spotY - r.top) + 'px');
    });
  }, { passive: true });

  /* 2. 分段导航弹簧滑块指示器（显式宽高与 X/Y 定位，避免多行与首次显隐跳变） */
  function syncSegGroup(group){
    if(!group) return;
    const active = group.querySelector('.subtab.active,.set-tab.active');
    if(!active || !active.offsetWidth){
      group.classList.remove('has-thumb');
      const old = group.querySelector('.seg-thumb');
      if(old) old.style.opacity = '0';
      return;
    }
    let thumb = group.querySelector('.seg-thumb');
    let created = false;
    if(!thumb){
      thumb = document.createElement('span');
      thumb.className = 'seg-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      thumb.style.transition = 'none';
      group.insertBefore(thumb, group.firstChild);
      created = true;
    }
    group.classList.add('has-thumb');
    thumb.style.opacity = '1';
    thumb.style.width = active.offsetWidth + 'px';
    thumb.style.height = active.offsetHeight + 'px';
    thumb.style.transform = 'translate(' + active.offsetLeft + 'px,' + active.offsetTop + 'px)';
    if(created){
      window.requestAnimationFrame(function(){ if(thumb) thumb.style.transition = ''; });
    }
  }
  function syncAllSegs(){
    document.querySelectorAll('.subnav-group,.settings-tabs').forEach(syncSegGroup);
  }
  window._syncV132Segs = syncAllSegs;
  document.addEventListener('click', function(e){
    const hit = e.target && e.target.closest ? e.target.closest('.subtab,.set-tab,.tab') : null;
    if(hit) window.requestAnimationFrame(syncAllSegs);
  });
  window.addEventListener('resize', function(){ window.requestAnimationFrame(syncAllSegs); });
  window.addEventListener('hashchange', function(){ window.requestAnimationFrame(syncAllSegs); });
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){ window.requestAnimationFrame(syncAllSegs); });
  else window.requestAnimationFrame(syncAllSegs);
})();

/* ===== v13.3: Book Detail List-Detail Dual-Pane & In-Place ⌘K Command Palette ===== */
var _bdpTargetWord = '', _bdpLoadedWord = '', _bdpReqGen = 0, _bdpLastTrigger = null;
function _syncBookSelectedRow(){
  const pane = $('#book-detail-pane');
  const active = pane && !pane.classList.contains('hidden') ? _bdpTargetWord : '';
  document.querySelectorAll('#book-word-list .book-word-item').forEach(el=>{
    const hit = !!(active && el.dataset.w === active);
    el.classList.toggle('is-selected', hit);
    if(hit) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
  });
}
function closeBookSideDetail(restoreFocus){
  const prevWord = _bdpTargetWord;
  _bdpReqGen++;
  _bdpTargetWord = ''; _bdpLoadedWord = '';
  const pane = $('#book-detail-pane'), split = $('#book-split');
  if(pane) pane.classList.add('hidden');
  if(split) split.classList.remove('has-detail');
  _syncBookSelectedRow();
  if(restoreFocus){
    let target = (_bdpLastTrigger && typeof _bdpLastTrigger.focus === 'function' && document.body.contains(_bdpLastTrigger)) ? _bdpLastTrigger : null;
    if(!target && prevWord){
      const esc = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(prevWord) : prevWord.replace(/["\\]/g, '\\$&');
      target = document.querySelector('#book-word-list .book-word-item[data-w="'+esc+'"] .bw-main');
    }
    if(target && typeof target.focus === 'function'){
      try{ target.focus(); }catch(e){}
    }
  }
  _bdpLastTrigger = null;
}
function openBookSideDetail(word, triggerEl){
  const pane = $('#book-detail-pane'), split = $('#book-split');
  if(!pane || !split || !_isExpandedDesktop()){ openWordDetail(word); return; }
  const gen = ++_bdpReqGen;
  _bdpTargetWord = word;
  if(triggerEl) _bdpLastTrigger = triggerEl;
  const parts = buildWordDetailParts(word);
  if(!parts.entry && _bdpLoadedWord !== word && typeof ensureWordLoaded === 'function' && !(typeof lexiconAllLoaded === 'function' && lexiconAllLoaded())){
    const idxMeta = lookupWordMeta(word);
    $('#bdp-head').innerHTML = parts.headHtml;
    $('#bdp-body').innerHTML = (parts.d && parts.d[2] ? '<div class="wm-sec"><div class="wm-sec-t">英文释义</div><div class="wm-def">'+escapeHtml(parts.d[2])+'</div></div>' : '') +
      '<div class="wm-sec"><div class="wm-note">'+(idxMeta ? '⏳ 正在按需加载该词所在词书分片…' : '⏳ 正在查询词典与词库分片…')+'</div></div>';
    _syncWordDetailButtons($('#bdp-wb'), $('#bdp-star'), word);
    pane.classList.remove('hidden'); split.classList.add('has-detail');
    _syncBookSelectedRow();
    Promise.all([
      ensureWordLoaded(word),
      typeof ensureDictLoaded === 'function' ? ensureDictLoaded() : Promise.resolve({ok:true})
    ]).then(([wr, dr])=>{
      if(gen !== _bdpReqGen || !document.body.contains(pane) || pane.classList.contains('hidden') || _bdpTargetWord !== word) return;
      _bdpLoadedWord = word;
      if(Object.prototype.hasOwnProperty.call(WORDS_BY_W, word) || dictOf(word)){
        openBookSideDetail(word);
      } else {
        const offline = (wr && !wr.ok) || (dr && !dr.ok);
        $('#bdp-body').innerHTML = '<div class="wm-sec"><div class="wm-note">'+(offline ? '⚠️ 当前处于离线状态且该词所在词书或词典尚未缓存，请联网后再试。' : '暂未收录该词条的详细释义。')+'</div></div>';
      }
    }).catch(()=>{
      if(gen !== _bdpReqGen || !document.body.contains(pane) || pane.classList.contains('hidden') || _bdpTargetWord !== word) return;
      _bdpLoadedWord = word;
      $('#bdp-body').innerHTML = '<div class="wm-sec"><div class="wm-note">⚠️ 词条加载失败，请检查网络后重试。</div></div>';
    });
    return;
  }
  _bdpLoadedWord = '';
  $('#bdp-head').innerHTML = parts.headHtml;
  $('#bdp-body').innerHTML = parts.bodyHtml;
  _syncWordDetailButtons($('#bdp-wb'), $('#bdp-star'), word);
  pane.classList.remove('hidden');
  split.classList.add('has-detail');
  _syncBookSelectedRow();
}
document.addEventListener('keydown', e=>{
  if(e.key!=='Escape' || e.isComposing || e.keyCode===229) return;
  const t = e.target;
  if(t && (t.tagName==='INPUT' || t.tagName==='TEXTAREA' || t.tagName==='SELECT' || t.isContentEditable)) return;
  if(document.querySelector('.modal-mask:not(.hidden)')) return;
  if(!$('#view-books') || !$('#view-books').classList.contains('active')) return;
  const pane = $('#book-detail-pane');
  if(pane && !pane.classList.contains('hidden')) closeBookSideDetail(true);
});

(function initCmdPalette(){
  const mask = $('#cmd-palette');
  const inp = $('#cmd-input');
  const listEl = $('#cmd-list');
  if(!mask || !inp || !listEl) return;
  let items = [], activeIdx = 0, lastFocus = null, searchTimer = 0, openGen = 0;

  function escS(v){ return escapeHtml(String(v == null ? '' : v)); }
  function viewWordSmart(w){
    const lv = $('#view-learn'), bv = $('#view-books'), bd = $('#books-detail');
    if(_isExpandedDesktop() && lv && lv.classList.contains('active')){ openLearnSideDetail(w); return; }
    if(_isExpandedDesktop() && bv && bv.classList.contains('active') && bd && !bd.classList.contains('hidden')){ openBookSideDetail(w); return; }
    openWordDetail(w);
  }
  function buildActions(){
    const dueCnt = typeof dueWords === 'function' ? dueWords().length : 0;
    const isDark = document.documentElement.dataset.theme === 'dark';
    const curBid = (typeof curBookId === 'string' && curBookId) || (state && state.settings && state.settings.book) || 'default';
    const curBk = typeof bookById === 'function' ? bookById(curBid) : null;
    const actions = [
      { group:'快捷操作', icon:'🔁', title:'开始今日待复习' + (dueCnt ? '（'+dueCnt+' 词到期）' : ''), sub:'直接进入闪卡复习队列', kw:'review 复习 待复习 错题', run:()=>{ switchView('flash'); if(dueCnt > 0){ reviewMode = true; startFlash(); reviewMode = false; } } },
      { group:'快捷操作', icon:'📖', title:'继续学习' + (curBk ? ('：' + curBk.name) : '当前词书'), sub:'打开上次在学的词书详情', kw:'continue 继续 当前 词书', run:()=>{ location.hash='#/book/' + encodeURIComponent(curBk ? curBk.id : 'default'); applyRoute(); } },
      { group:'快捷操作', icon: isDark?'☀️':'🌙', title:'切换为' + (isDark?'浅色纸墨':'深夜书房') + '主题', sub:'立即切换外观并记住偏好', kw:'theme dark light 主题 深色 浅色 夜间', run:()=>{ const rb=$('#rail-theme-btn'); if(rb) rb.click(); } },
      { group:'快捷操作', icon:'🔎', title:'在词库中全文筛选', sub:'跳转词库并聚焦搜索框', kw:'learn search 词库 搜索 筛选', run:()=>{ const kw=inp.value.trim(); switchView('learn'); setTimeout(()=>{ const li=$('#learn-search'); if(li){ li.focus(); if(kw){ li.value=kw; li.dispatchEvent(new Event('input',{bubbles:true})); } } }, 40); } },
      { group:'快捷操作', icon:'📤', title:'导出学习进度备份', sub:'下载 JSON 备份文件', kw:'export backup 导出 备份', run:()=>{ if(typeof exportProgress==='function') exportProgress(); else switchView('settings'); } },
      { group:'页面导航', icon:'🏠', title:'今日学习', sub:'首页与每日一句', kw:'home 首页 今日', run:()=>{ location.hash='#/home'; applyRoute(); } },
      { group:'页面导航', icon:'📚', title:'词书书架', sub:'浏览内置与自定义词书', kw:'books 词书 书架', run:()=>{ location.hash='#/books'; applyRoute(); } },
      { group:'页面导航', icon:'⚡', title:'闪卡记忆', sub:'沉浸翻转与滑动手势', kw:'flash 闪卡', run:()=>{ location.hash='#/flash'; applyRoute(); } },
      { group:'页面导航', icon:'✍️', title:'专项练习', sub:'选择 / 配对 / 听力 / 听写 / 同义替换', kw:'practice 练习 同义替换 听写 配对', run:()=>{ location.hash='#/practice'; applyRoute(); } },
      { group:'页面导航', icon:'📊', title:'学习统计', sub:'热力图、遗忘曲线与生词本', kw:'stats 统计 生词本 热力图', run:()=>{ location.hash='#/stats'; applyRoute(); } },
      { group:'页面导航', icon:'⚙️', title:'偏好设置', sub:'外观、发音、提醒与云同步', kw:'settings 设置 云同步 发音', run:()=>{ location.hash='#/settings'; applyRoute(); } },
    ];
    return actions;
  }
  function collectItems(rawQ){
    const q = (rawQ || '').trim().toLowerCase();
    const out = [];
    const actions = buildActions();
    if(!q){
      out.push(...actions.slice(0, 6));
      if(typeof BOOKS !== 'undefined' && Array.isArray(BOOKS)){
        BOOKS.slice(0, 4).forEach(b=>out.push({
          group:'词书', icon: b.icon || '📖', title: b.name,
          sub: (typeof bookWordCountMeta==='function' ? bookWordCountMeta(b) : (b.words||0)) + ' 词',
          run: ()=>{ location.hash='#/book/' + encodeURIComponent(b.id); applyRoute(); }
        }));
      }
      return out;
    }
    const seenW = new Set();
    let wCount = 0;
    if(typeof WORDS !== 'undefined' && Array.isArray(WORDS)){
      for(let i = 0; i < WORDS.length && wCount < 8; i++){
        const w = WORDS[i];
        const wl = String(w.w || '').toLowerCase();
        const cl = String(w.c || '').toLowerCase();
        if(wl.includes(q) || cl.includes(q) || (Array.isArray(w.s) && w.s.some(s=>String(s).toLowerCase().includes(q)))){
          if(seenW.has(w.w)) continue;
          seenW.add(w.w);
          wCount++;
          out.push({
            group:'单词', icon:'📝', title: w.w,
            sub: (w.c || '') + (Array.isArray(w.s) && w.s.length ? (' · ' + w.s.slice(0, 2).join(', ')) : ''),
            run: ()=>{ viewWordSmart(w.w); }
          });
        }
      }
    }
    if(wCount < 8 && typeof LEX_INDEX_BY_W === 'object' && LEX_INDEX_BY_W){
      const keys = Object.keys(LEX_INDEX_BY_W);
      let idxAdded = 0;
      for(let i = 0; i < keys.length && wCount + idxAdded < 8; i++){
        const k = keys[i];
        if(seenW.has(k)) continue;
        if(k.toLowerCase().includes(q)){
          seenW.add(k);
          idxAdded++;
          out.push({
            group:'单词', icon:'☁️', title: k, sub: '点击按需加载词条详情',
            run: ()=>{ viewWordSmart(k); }
          });
        }
      }
    }
    if(typeof BOOKS !== 'undefined' && Array.isArray(BOOKS)){
      let bCount = 0;
      for(let i = 0; i < BOOKS.length && bCount < 6; i++){
        const b = BOOKS[i];
        const hay = (String(b.name||'') + ' ' + String(b.desc||'') + ' ' + String(b.id||'')).toLowerCase();
        if(hay.includes(q)){
          bCount++;
          out.push({
            group:'词书', icon: b.icon || '📖', title: b.name,
            sub: (typeof bookWordCountMeta==='function' ? bookWordCountMeta(b) : (b.words||0)) + ' 词',
            run: ()=>{ location.hash='#/book/' + encodeURIComponent(b.id); applyRoute(); }
          });
        }
      }
    }
    actions.forEach(a=>{
      const hay = (a.title + ' ' + a.sub + ' ' + (a.kw||'')).toLowerCase();
      if(hay.includes(q)) out.push(a);
    });
    const kw = rawQ.trim();
    out.push({
      group:'快捷操作', icon:'🔎', title:'在词库中搜索「' + kw + '」',
      sub:'跳转词库查看全部匹配结果',
      run: ()=>{
        switchView('learn');
        setTimeout(()=>{ const li=$('#learn-search'); if(li){ li.value=kw; li.dispatchEvent(new Event('input',{bubbles:true})); li.focus(); } }, 40);
      }
    });
    return out;
  }
  function syncAriaActive(){
    if(items.length && activeIdx >= 0 && activeIdx < items.length){
      inp.setAttribute('aria-activedescendant', 'cmd-opt-' + activeIdx);
    } else {
      inp.removeAttribute('aria-activedescendant');
    }
  }
  function render(){
    items = collectItems(inp.value);
    if(activeIdx >= items.length) activeIdx = 0;
    if(activeIdx < 0) activeIdx = 0;
    let html = '', lastGroup = '';
    items.forEach((it, idx)=>{
      if(it.group !== lastGroup){
        lastGroup = it.group;
        html += '<div class="cmd-group" role="presentation">'+escS(lastGroup)+'</div>';
      }
      html += '<button type="button" id="cmd-opt-'+idx+'" tabindex="-1" role="option" class="cmd-item'+(idx===activeIdx?' is-active':'')+'" data-cmd-idx="'+idx+'" aria-selected="'+(idx===activeIdx?'true':'false')+'">'+
        '<span class="cmd-ico" aria-hidden="true">'+escS(it.icon)+'</span>'+
        '<span class="cmd-meta"><span class="cmd-t">'+escS(it.title)+'</span><span class="cmd-s">'+escS(it.sub)+'</span></span>'+
        '<span class="cmd-go" aria-hidden="true">↵</span>'+
      '</button>';
    });
    listEl.innerHTML = html || '<div class="cmd-empty">没有找到匹配项</div>';
    syncAriaActive();
  }
  function flushSearch(){
    if(searchTimer){ clearTimeout(searchTimer); searchTimer = 0; activeIdx = 0; render(); }
  }
  function updateActive(shouldScroll){
    listEl.querySelectorAll('.cmd-item').forEach((el, i)=>{
      const on = i === activeIdx;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      if(on && shouldScroll !== false) el.scrollIntoView({ block:'nearest' });
    });
    syncAriaActive();
  }
  function runItem(idx){
    const it = items[idx];
    if(!it || typeof it.run !== 'function') return;
    const prev = lastFocus;
    closeCmdPalette(false);
    if(prev && typeof prev.focus === 'function' && document.body.contains(prev)){
      try{ prev.focus(); }catch(e){}
    }
    it.run();
  }
  function openCmdPalette(){
    if(!mask.classList.contains('hidden')) return;
    const gen = ++openGen;
    lastFocus = document.activeElement;
    inp.value = '';
    activeIdx = 0;
    mask.classList.remove('hidden');
    inp.setAttribute('aria-expanded', 'true');
    syncModalScrollLock();
    render();
    try{ inp.focus(); }catch(e){}
    if(typeof ensureLexIndex === 'function' && typeof lexiconIndexReady === 'function' && !lexiconIndexReady()){
      ensureLexIndex().then(r=>{
        if(gen !== openGen || !r || !r.ok || mask.classList.contains('hidden')) return;
        const prevTitle = items[activeIdx] ? items[activeIdx].title : '';
        render();
        if(prevTitle){
          const ni = items.findIndex(x=>x.title === prevTitle);
          if(ni >= 0){ activeIdx = ni; updateActive(); }
        }
      }).catch(()=>{});
    }
  }
  function closeCmdPalette(restoreFocus){
    if(mask.classList.contains('hidden')) return;
    openGen++;
    clearTimeout(searchTimer); searchTimer = 0;
    mask.classList.add('hidden');
    inp.setAttribute('aria-expanded', 'false');
    inp.removeAttribute('aria-activedescendant');
    syncModalScrollLock();
    if(restoreFocus && lastFocus && typeof lastFocus.focus === 'function' && document.body.contains(lastFocus)){
      try{ lastFocus.focus(); }catch(e){}
    }
    lastFocus = null;
  }
  window.openCmdPalette = openCmdPalette;
  window.closeCmdPalette = closeCmdPalette;

  mask.addEventListener('click', e=>{ if(e.target === mask) closeCmdPalette(true); });
  mask.addEventListener('keydown', e=>{
    if(e.isComposing || e.keyCode===229) return;
    if(e.key === 'Escape'){ e.preventDefault(); closeCmdPalette(true); return; }
    if(e.key === 'Tab'){ e.preventDefault(); try{ inp.focus(); }catch(err){} return; }
  });
  listEl.addEventListener('click', e=>{
    const b = e.target.closest('.cmd-item[data-cmd-idx]');
    if(b) runItem(Number(b.dataset.cmdIdx));
  });
  listEl.addEventListener('pointermove', e=>{
    const b = e.target.closest('.cmd-item[data-cmd-idx]');
    if(!b) return;
    const idx = Number(b.dataset.cmdIdx);
    if(idx !== activeIdx){ activeIdx = idx; updateActive(false); }
  }, { passive:true });
  inp.addEventListener('input', ()=>{
    clearTimeout(searchTimer);
    searchTimer = setTimeout(()=>{ searchTimer = 0; activeIdx = 0; render(); }, 60);
  });
  inp.addEventListener('keydown', e=>{
    if(e.isComposing || e.keyCode===229) return;
    if(e.key === 'ArrowDown'){ e.preventDefault(); flushSearch(); if(items.length){ activeIdx = (activeIdx + 1) % items.length; updateActive(true); } return; }
    if(e.key === 'ArrowUp'){ e.preventDefault(); flushSearch(); if(items.length){ activeIdx = (activeIdx - 1 + items.length) % items.length; updateActive(true); } return; }
    if(e.key === 'Enter'){ e.preventDefault(); flushSearch(); if(items.length) runItem(activeIdx); return; }
  });
})();
