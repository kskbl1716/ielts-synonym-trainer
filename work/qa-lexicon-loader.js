'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

function loadLexiconMeta(root) {
  const html = fs.readFileSync(path.join(root, 'outputs', 'index.html'), 'utf8');
  const m = html.match(/const LEXICON_META = (\{[\s\S]*?\});/);
  assert(m, 'LEXICON_META declaration not found in outputs/index.html');
  return { html, meta: JSON.parse(m[1]) };
}

function reconstructWordsFromShards(root) {
  const { meta } = loadLexiconMeta(root);
  const keys = meta.keys;
  const byIdx = new Array(meta.total);
  const shardBooks = Object.keys(meta.assets.books);
  assert(shardBooks.length >= 16, 'Expected at least 16 book shards');
  for (const bookId of shardBooks) {
    const info = meta.assets.books[bookId];
    const rel = String(info.url || '').replace(/^\.\//, '');
    const full = path.join(root, 'outputs', rel);
    assert(fs.existsSync(full), 'Missing shard file: ' + full);
    const payload = JSON.parse(fs.readFileSync(full, 'utf8'));
    assert.equal(payload.id, bookId);
    for (const [idx, tuple] of payload.entries) {
      assert(Number.isInteger(idx) && idx >= 0 && idx < meta.total, 'Bad word idx: ' + idx);
      const obj = {};
      for (let i = 0; i < tuple.length; i++) obj[keys[i]] = tuple[i];
      obj.rt = obj.rt || '';
      obj.af = obj.af || '';
      obj.mn = obj.mn || '';
      obj.note = obj.note || '';
      assert(Array.isArray(obj.b) && obj.b.includes(bookId), 'Shard ' + bookId + ' contains non-member word: ' + obj.w);
      if (!byIdx[idx]) {
        byIdx[idx] = obj;
      } else {
        assert.deepEqual(obj, byIdx[idx], 'Cross-shard mismatch at idx=' + idx + ' (' + obj.w + ')');
      }
    }
  }
  for (let i = 0; i < meta.total; i++) {
    assert(byIdx[i], 'Missing canonical word slot idx=' + i);
  }
  return { meta, words: byIdx };
}

module.exports = { loadLexiconMeta, reconstructWordsFromShards };
