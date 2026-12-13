'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { TOPIC_IDS } = require('./lexicon-schema.js');

const WORDS_KEYS = ['t', 'w', 's', 'c', 'e', 'k', 'p', 'pos', 'd', 'z', 'lv', 'b', 'rt', 'af', 'mn', 'note'];

function toTuple(o) {
  const fields = [
    o.t, o.w, o.s, o.c, o.e || '', o.k || '', o.p, o.pos, o.d || '',
    o.z, String(o.lv), o.b, o.rt || '', o.af || '', o.mn || '', o.note || ''
  ];
  let last = fields.length - 1;
  while (last > 11 && fields[last] === '') last--;
  return fields.slice(0, last + 1);
}

function hashPayload(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
}

function mapToSafeObj(map) {
  return Object.fromEntries(map);
}

/**
 * Compute deterministic shard/index/dict/notices payloads and hashes from
 * canonical words/books/dict data. Guards bitmask boundaries and prototype keys.
 */
function buildLexiconPayloads({ words, books, dict, reviewedCount, wordNetLicenseText, sdkBuf, assetsDir }) {
  if (!Array.isArray(books) || !books.length || books.length > 31) {
    throw new Error('books count out of 31-bit bitmask bounds: ' + (books && books.length));
  }
  if (!Number.isInteger(reviewedCount) || reviewedCount < 0) {
    throw new Error('reviewedCount must be non-negative integer');
  }
  if (typeof wordNetLicenseText !== 'string' || !wordNetLicenseText.trim()) {
    throw new Error('wordNetLicenseText must be a non-empty string');
  }

  const zc = new Map();
  const bc = new Map();
  const lvCount = new Map([['1', 0], ['2', 0], ['3', 0]]);
  const topicCount = new Map();
  const rootMap = new Map();
  let rootTotal = 0;

  const topicIdxMap = new Map(TOPIC_IDS.map((id, i) => [id, i]));
  const bookIdxMap = new Map(books.map((b, i) => [b.id, i]));

  const lexRows = words.map(w => {
    if (w.z !== 'l' && w.z !== 'w') throw new Error('invalid zone for word: ' + w.w);
    const tIdx = topicIdxMap.get(w.t);
    if (tIdx === undefined) throw new Error('unknown topic for word: ' + w.w + ' (' + w.t + ')');
    const lvKey = String(w.lv);
    if (!lvCount.has(lvKey)) throw new Error('invalid lv for word: ' + w.w + ' (' + lvKey + ')');

    zc.set(w.z, (zc.get(w.z) || 0) + 1);
    lvCount.set(lvKey, lvCount.get(lvKey) + 1);
    topicCount.set(w.t, (topicCount.get(w.t) || 0) + 1);
    if (w.rt) {
      rootTotal++;
      rootMap.set(w.rt, (rootMap.get(w.rt) || 0) + 1);
    }

    let bMask = 0;
    for (const id of w.b) {
      const bIdx = bookIdxMap.get(id);
      if (bIdx === undefined) throw new Error('unknown book id in word ' + w.w + ': ' + id);
      bc.set(id, (bc.get(id) || 0) + 1);
      bMask |= (1 << bIdx);
    }

    return [
      w.w,
      tIdx,
      w.z === 'l' ? 0 : 1,
      Number(w.lv),
      bMask,
      w.rt || '',
      (w.s && w.s.length) ? 1 : 0
    ];
  });

  const emitAsset = (prefix, ext, content) => {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const hash = hashPayload(buf);
    const name = prefix + '.' + hash + ext;
    if (assetsDir) fs.writeFileSync(path.join(assetsDir, name), buf);
    const gzBytes = zlib.gzipSync(buf, { level: 9 }).length;
    return {
      name,
      url: './assets/' + name,
      hash,
      rawBytes: buf.length,
      gzBytes,
      sha256: crypto.createHash('sha256').update(buf).digest('hex')
    };
  };

  const normalizedLicense = wordNetLicenseText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const contentNotices =
    'New Oriental book membership: WordCatcher v0.16.0 compiled catalog (2026-09-19 import); original source terms retained.\n' +
    'New word difficulty ranks derived from hermitdave/FrequencyWords content/2018/en/en_50k.txt; content CC-BY-SA-4.0: https://creativecommons.org/licenses/by-sa/4.0/ . Existing word levels retained.\n' +
    reviewedCount + ' new synonym relations checked against Princeton WordNet 3.0; authored examples and sense restrictions: work/new-oriental-reviewed.json .\n' +
    normalizedLicense;

  const noticeAsset = emitAsset('notices', '.txt', contentNotices);
  const supabaseAsset = sdkBuf ? emitAsset('supabase', '.js', sdkBuf) : null;
  const dictAsset = emitAsset('dict', '.json', JSON.stringify(dict));
  const lexIndexAsset = emitAsset('lex-index', '.json', JSON.stringify({
    version: 1,
    topics: TOPIC_IDS,
    books: books.map(b => b.id),
    rows: lexRows
  }));

  const bookShardMeta = new Map();
  books.forEach(b => {
    const entries = [];
    for (let i = 0; i < words.length; i++) {
      if (words[i].b.includes(b.id)) entries.push([i, toTuple(words[i])]);
    }
    const asset = emitAsset('book-' + b.id, '.json', JSON.stringify({
      id: b.id,
      units: b.units || null,
      entries
    }));
    bookShardMeta.set(b.id, {
      url: asset.url,
      hash: asset.hash,
      sha256: asset.sha256,
      words: entries.length,
      rawBytes: asset.rawBytes,
      gzKB: +(asset.gzBytes / 1024).toFixed(1)
    });
  });

  const topRoots = Array.from(rootMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 20);
  const advWords = words.filter(w => String(w.lv) === '3');
  const dailyStep = Math.max(1, Math.floor(advWords.length / 60));
  const dailyPool = [];
  for (let i = 0; i < advWords.length && dailyPool.length < 60; i += dailyStep) {
    const w = advWords[i];
    dailyPool.push({ w: w.w, s: (w.s || []).slice(0, 3), c: w.c, e: w.e || '', lv: Number(w.lv) || 3 });
  }

  const runtimeBookMeta = new Map();
  for (const [id, m] of bookShardMeta.entries()) {
    runtimeBookMeta.set(id, {
      url: m.url,
      hash: m.hash,
      words: m.words,
      rawBytes: m.rawBytes,
      gzKB: m.gzKB
    });
  }

  const lexiconMeta = {
    version: 1,
    total: words.length,
    keys: WORDS_KEYS,
    zoneCount: mapToSafeObj(zc),
    lvCount: mapToSafeObj(lvCount),
    topicCount: mapToSafeObj(topicCount),
    rootTotal,
    rootChips: topRoots,
    bookCounts: mapToSafeObj(bc),
    dailyPool,
    noticesUrl: noticeAsset.url,
    assets: {
      indexUrl: lexIndexAsset.url,
      indexGzKB: +(lexIndexAsset.gzBytes / 1024).toFixed(1),
      dictUrl: dictAsset.url,
      ...(supabaseAsset ? { supabaseUrl: supabaseAsset.url } : {}),
      books: mapToSafeObj(runtimeBookMeta)
    }
  };

  return {
    lexiconMeta,
    assets: {
      noticeAsset,
      supabaseAsset,
      dictAsset,
      lexIndexAsset,
      bookShardMeta: mapToSafeObj(bookShardMeta)
    }
  };
}

module.exports = { WORDS_KEYS, toTuple, buildLexiconPayloads };
