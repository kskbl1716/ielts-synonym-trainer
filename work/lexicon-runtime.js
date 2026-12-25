/* ================= 分片词库按需加载与离线缓存状态 ================= */
(function (global) {
  'use strict';

  const _builtinByIdx = Object.create(null);
  const _builtinOrigBooks = Object.create(null);
  const _loadedBooks = new Set();
  const _inflightBooks = Object.create(null);
  let _lexIndexPromise = null;
  let _lexIndexReady = false;
  let _dictPromise = null;
  let _dictLoaded = false;
  let _allLexiconPromise = null;
  let _allLoaded = false;
  let _customOnlyCount = 0;

  global.LEX_INDEX_BY_W = global.LEX_INDEX_BY_W || Object.create(null);

  function hasOwn(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k);
  }

  function mirrorToSwCache(url, response) {
    if (!url || !response || typeof caches === 'undefined' || typeof caches.open !== 'function') return Promise.resolve();
    return caches.open('ielts-assets-v1').then(cache => cache.put(url, response)).catch(() => {});
  }

  function metaObj() {
    if (typeof LEXICON_META === 'object' && LEXICON_META) return LEXICON_META;
    return (typeof global.LEXICON_META === 'object' && global.LEXICON_META) ? global.LEXICON_META : null;
  }

  function builtinBookIds() {
    const meta = metaObj();
    if (meta && meta.assets && meta.assets.books) return Object.keys(meta.assets.books);
    if (typeof BOOKS !== 'undefined' && Array.isArray(BOOKS)) {
      return BOOKS.filter(b => b && !b._custom).map(b => b.id);
    }
    return [];
  }

  function unpackEntry(idx, tuple) {
    const meta = metaObj();
    const keys = (meta && Array.isArray(meta.keys))
      ? meta.keys
      : ['t','w','s','c','e','k','p','pos','d','z','lv','b','rt','af','mn','note'];
    const o = {};
    for (let i = 0; i < tuple.length; i++) o[keys[i]] = tuple[i];
    o.rt = o.rt || '';
    o.af = o.af || '';
    o.mn = o.mn || '';
    o.note = o.note || '';
    o._idx = idx;
    return o;
  }

  function rebuildWordsFromShards() {
    if (typeof WORDS === 'undefined' || !Array.isArray(WORDS)) return;
    const indices = Object.keys(_builtinByIdx).map(Number).sort((a, b) => a - b);
    WORDS.length = 0;
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      const item = _builtinByIdx[idx];
      if (!item) continue;
      if (Array.isArray(_builtinOrigBooks[idx])) item.b = _builtinOrigBooks[idx].slice();
      WORDS.push(item);
    }
    global.__builtinLoadedCount = WORDS.length;
    if (typeof global.syncCustomBooks === 'function' && typeof global.loadCustomBooks === 'function') {
      global.syncCustomBooks(global.loadCustomBooks());
    } else if (typeof global.rebuildDerivedIndexes === 'function') {
      global.rebuildDerivedIndexes();
    }
  }

  global.setCustomOnlyWordCount = function (n) {
    _customOnlyCount = Math.max(0, Number(n) || 0);
  };

  global.lexiconTotalCount = function () {
    const meta = metaObj();
    const base = meta && typeof meta.total === 'number' ? meta.total : (typeof WORDS !== 'undefined' ? WORDS.length : 0);
    return Math.max(base + _customOnlyCount, typeof WORDS !== 'undefined' ? WORDS.length : 0);
  };

  global.lexiconAllLoaded = function () {
    return _allLoaded;
  };

  global.lexiconIndexReady = function () {
    return _lexIndexReady;
  };

  global.isBookShardLoaded = function (bookId) {
    if (!bookId || bookId === 'all') return _allLoaded;
    if (String(bookId).startsWith('custom-')) return true;
    return _loadedBooks.has(bookId);
  };

  global.ensureDictLoaded = function () {
    if (_dictLoaded) return Promise.resolve({ ok: true });
    if (_dictPromise) return _dictPromise;
    const meta = metaObj();
    const url = meta && meta.assets && meta.assets.dictUrl;
    if (!url) {
      _dictLoaded = true;
      return Promise.resolve({ ok: true });
    }
    _dictPromise = fetch(url).then(async res => {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
      const clone = res.clone();
      const data = await res.json();
      await mirrorToSwCache(url, clone);
      return data;
    }).then(data => {
      if (data && typeof data === 'object' && !Array.isArray(data) && typeof DICT === 'object' && DICT) {
        Object.keys(data).forEach(k => {
          if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') DICT[k] = data[k];
        });
        _dictLoaded = true;
      } else {
        throw new Error('invalid_dict_payload');
      }
      return { ok: true };
    }).catch(err => {
      _dictPromise = null;
      return { ok: false, offline: true, error: String(err && err.message ? err.message : err) };
    });
    return _dictPromise;
  };

  global.ensureLexIndex = function () {
    if (_lexIndexReady) return Promise.resolve({ ok: true });
    if (_lexIndexPromise) return _lexIndexPromise;
    const meta = metaObj();
    const url = meta && meta.assets && meta.assets.indexUrl;
    if (!url) {
      _lexIndexReady = true;
      return Promise.resolve({ ok: true });
    }
    _lexIndexPromise = fetch(url).then(async res => {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
      const clone = res.clone();
      const data = await res.json();
      await mirrorToSwCache(url, clone);
      return data;
    }).then(data => {
      const topics = Array.isArray(data.topics) ? data.topics : [];
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const idxMap = Object.create(null);
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const w = r && r[0];
        if (!w || w === '__proto__' || w === 'constructor' || w === 'prototype') continue;
        idxMap[w] = {
          idx: i,
          w,
          t: topics[r[1]] || 'core',
          z: r[2] === 0 ? 'l' : 'w',
          lv: String(r[3] || 2),
          bMask: r[4] >>> 0,
          rt: r[5] || '',
          hs: !!r[6]
        };
      }
      global.LEX_INDEX_BY_W = idxMap;
      global.LEX_INDEX_BOOKS = Array.isArray(data.books) ? data.books.slice() : builtinBookIds();
      _lexIndexReady = true;
      return { ok: true };
    }).catch(err => {
      _lexIndexPromise = null;
      return { ok: false, offline: true, error: String(err && err.message ? err.message : err) };
    });
    return _lexIndexPromise;
  };

  global.ensureBookLoaded = function (bookId, options) {
    const skipRebuild = !!(options && options.skipRebuild);
    if (!bookId || bookId === 'all') return global.ensureAllLexicon();
    if (String(bookId).startsWith('custom-')) return Promise.resolve({ ok: true, bookId });
    if (_loadedBooks.has(bookId)) {
      if (!skipRebuild && options && options.forceRebuild) rebuildWordsFromShards();
      return Promise.resolve({ ok: true, bookId });
    }
    if (_inflightBooks[bookId]) return _inflightBooks[bookId];

    const meta = metaObj();
    const info = meta && meta.assets && meta.assets.books && meta.assets.books[bookId];
    if (!info || !info.url) {
      return Promise.resolve({ ok: false, bookId, error: 'missing_shard_meta' });
    }

    _inflightBooks[bookId] = fetch(info.url).then(async res => {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
      const clone = res.clone();
      const payload = await res.json();
      await mirrorToSwCache(info.url, clone);
      return payload;
    }).then(payload => {
      if (payload && Array.isArray(payload.units) && typeof BOOKS !== 'undefined' && Array.isArray(BOOKS)) {
        const bObj = BOOKS.find(b => b && b.id === bookId);
        if (bObj) bObj.units = payload.units;
      }
      const entries = (payload && Array.isArray(payload.entries)) ? payload.entries : [];
      for (let i = 0; i < entries.length; i++) {
        const pair = entries[i];
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const idx = pair[0];
        const tuple = pair[1];
        if (!_builtinByIdx[idx]) {
          const obj = unpackEntry(idx, tuple);
          _builtinByIdx[idx] = obj;
          _builtinOrigBooks[idx] = Array.isArray(obj.b) ? obj.b.slice() : ['default'];
        }
      }
      _loadedBooks.add(bookId);
      if (!skipRebuild) rebuildWordsFromShards();
      const allIds = builtinBookIds();
      if (!skipRebuild && allIds.length && allIds.every(id => _loadedBooks.has(id))) _allLoaded = true;
      delete _inflightBooks[bookId];
      return { ok: true, bookId };
    }).catch(err => {
      delete _inflightBooks[bookId];
      return { ok: false, offline: true, bookId, error: String(err && err.message ? err.message : err) };
    });
    return _inflightBooks[bookId];
  };

  global.ensureWordsLoaded = async function (wordList) {
    const arr = Array.isArray(wordList) ? wordList.filter(Boolean) : [];
    const missing = arr.filter(w => !(typeof WORDS_BY_W === 'object' && WORDS_BY_W && hasOwn(WORDS_BY_W, w)));
    if (!missing.length) return { ok: true };
    if (_allLexiconPromise) {
      await _allLexiconPromise;
      const stillMissing = missing.filter(w => !(typeof WORDS_BY_W === 'object' && WORDS_BY_W && hasOwn(WORDS_BY_W, w)));
      return { ok: stillMissing.length === 0, offline: false, missing: stillMissing };
    }
    const idxRes = await global.ensureLexIndex();
    if (!idxRes || !idxRes.ok) return idxRes || { ok: false, offline: true };
    const booksOrder = Array.isArray(global.LEX_INDEX_BOOKS) ? global.LEX_INDEX_BOOKS : builtinBookIds();
    const meta = metaObj();
    const bookMeta = (meta && meta.assets && meta.assets.books) ? meta.assets.books : {};
    // Pick smallest shard covering each missing word
    const neededBooks = new Set();
    for (let i = 0; i < missing.length; i++) {
      const rec = global.LEX_INDEX_BY_W[missing[i]];
      if (!rec) continue;
      let bestId = null;
      let bestSize = Infinity;
      let loadedAlready = false;
      for (let b = 0; b < booksOrder.length; b++) {
        if ((rec.bMask & (1 << b)) !== 0) {
          const bid = booksOrder[b];
          if (_loadedBooks.has(bid)) { loadedAlready = true; break; }
          const sz = (bookMeta[bid] && bookMeta[bid].gzKB) || 9999;
          if (sz < bestSize) { bestSize = sz; bestId = bid; }
        }
      }
      if (!loadedAlready && bestId) neededBooks.add(bestId);
    }
    if (!neededBooks.size) return { ok: true };
    const results = await Promise.all(Array.from(neededBooks).map(id => global.ensureBookLoaded(id)));
    const failed = results.filter(r => !r || !r.ok);
    return { ok: failed.length === 0, offline: failed.some(r => r && r.offline), failedBooks: failed.map(r => r.bookId) };
  };

  global.ensureWordLoaded = function (w) {
    if (!w) return Promise.resolve({ ok: true });
    if (typeof WORDS_BY_W === 'object' && WORDS_BY_W && hasOwn(WORDS_BY_W, w)) return Promise.resolve({ ok: true });
    return global.ensureWordsLoaded([w]);
  };

  global.ensureAllLexicon = function () {
    if (_allLoaded && _lexIndexReady && _dictLoaded) return Promise.resolve({ ok: true });
    if (_allLexiconPromise) return _allLexiconPromise;
    const ids = builtinBookIds();
    _allLexiconPromise = Promise.all([
      global.ensureLexIndex(),
      global.ensureDictLoaded(),
      Promise.all(ids.map(id => global.ensureBookLoaded(id, { skipRebuild: true })))
    ]).then(([idxRes, dictRes, bookResults]) => {
      rebuildWordsFromShards();
      const failed = (bookResults || []).filter(r => !r || !r.ok);
      const ok = !!(idxRes && idxRes.ok && dictRes && dictRes.ok && failed.length === 0);
      if (ok) _allLoaded = true;
      _allLexiconPromise = null;
      return { ok, offline: failed.some(r => r && r.offline) || !!(idxRes && idxRes.offline) || !!(dictRes && dictRes.offline), failedBooks: failed.map(r => r.bookId) };
    }).catch(err => {
      _allLexiconPromise = null;
      return { ok: false, offline: true, error: String(err && err.message ? err.message : err) };
    });
    return _allLexiconPromise;
  };

  global.getOfflineBookStatus = async function () {
    const meta = metaObj();
    const books = (meta && meta.assets && meta.assets.books) ? meta.assets.books : {};
    const ids = Object.keys(books);
    const out = Object.create(null);
    let cachedCount = 0;
    const hasCaches = typeof caches !== 'undefined' && typeof caches.match === 'function';
    let assetCache = null;
    if (hasCaches && typeof caches.open === 'function') {
      try { assetCache = await caches.open('ielts-assets-v1'); } catch (e) {}
    }
    await Promise.all(ids.map(async id => {
      const info = books[id];
      let inCache = false;
      if (hasCaches && info && info.url) {
        try {
          const hit = (assetCache && await assetCache.match(info.url, { ignoreSearch: true }))
            || await caches.match(info.url, { ignoreSearch: true });
          inCache = !!hit;
        } catch (e) {}
      }
      const inMemory = _loadedBooks.has(id);
      const ready = hasCaches ? inCache : inMemory;
      if (ready) cachedCount++;
      out[id] = { ready, inCache, inMemory, gzKB: info ? info.gzKB : 0, words: info ? info.words : 0 };
    }));
    return { cachedCount, totalCount: ids.length, books: out };
  };

  global.downloadAllBooksOffline = async function (onProgress) {
    const ids = builtinBookIds();
    let done = 0;
    const total = ids.length;
    const failed = [];
    const idxRes = await global.ensureLexIndex();
    if (!idxRes || !idxRes.ok) failed.push('lex-index');
    const dictRes = await global.ensureDictLoaded();
    if (!dictRes || !dictRes.ok) failed.push('dict');
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const r = await global.ensureBookLoaded(id, { skipRebuild: true });
      done++;
      if (!r || !r.ok) failed.push(id);
      if (typeof onProgress === 'function') {
        try { onProgress(done, total, id, r); } catch (e) {}
      }
    }
    rebuildWordsFromShards();
    const status = await global.getOfflineBookStatus();
    return {
      ok: failed.length === 0,
      failed,
      cachedCount: status.cachedCount,
      totalCount: status.totalCount
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
