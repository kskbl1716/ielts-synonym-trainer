'use strict';
/**
 * Phase 2A Node 单元测试：验证 ProgressState 增量 CRDT 原语（commitDelta / mergeMetaInto /
 * partitionMeta / assembleMeta）与全量 commit / merge / materialize 的严格数学等价性。
 */
const assert = require('node:assert/strict');
const ProgressState = require('./progress-state.js');

function main() {
  // 1. commitDelta vs full ProgressState.commit equivalence across word, day, recite, list, and meta
  {
    const base = ProgressState.defaults();
    base.starred = [];
    base.review = {};
    base.notebook = {};
    base.activity = {};
    base.dayStats = {};
    for (let i = 0; i < 200; i++) {
      const w = 'word' + i;
      base.stats[w] = { seen: 2 + (i % 3), correct: 1 + (i % 2), wrong: 1 };
      base.review[w] = { int: 3, next: '2026-12-10', lapses: i % 2, last: '2026-12-07' };
      if (i % 5 === 0) {
        base.wordbook.push(w);
        base.notebook[w] = { count: 1, last: '2026-12-07' };
      }
      if (i % 10 === 0) base.starred.push(w);
    }
    base.activity['2026-12-07'] = 20;
    base.dayStats['2026-12-07'] = { n: 20, c: 15, w: 5 };
    base.daily = { date: '2026-12-07', count: 20 };
    base.checkins = ['2026-12-07'];
    base.recite = { books: { default: { rounds: 1, correct: 10, wrong: 2, last: '2026-12-07' } } };

    const migrated = ProgressState.migrate(base);
    const prevFlat = ProgressState.flat(migrated);
    const maxClock = ProgressState.maxClockOf(migrated._progress);

    // Clone for full commit reference
    const refPrev = ProgressState.clone(migrated);
    const refNext = ProgressState.clone(migrated);
    const deltaTarget = ProgressState.clone(migrated);

    const mutate = (s) => {
      s.stats.word0 = { seen: 4, correct: 3, wrong: 1 };
      s.review.word0 = { int: 7, next: '2026-12-15', lapses: 1, last: '2026-12-08' };
      s.stats.newword = { seen: 1, correct: 0, wrong: 1 };
      s.review.newword = { int: 1, next: '2026-12-08', lapses: 1, last: '2026-12-08' };
      s.notebook.newword = { count: 1, last: '2026-12-08' };
      s.wordbook = s.wordbook.filter(x => x !== 'word0');
      s.wordbook.push('newword');
      s.starred.push('newword');
      s.activity['2026-12-08'] = 2;
      s.dayStats['2026-12-08'] = { n: 2, c: 1, w: 1 };
      s.daily = { date: '2026-12-08', count: 2 };
      s.streak = 2;
      s.lastDate = '2026-12-08';
      s.checkins.push('2026-12-08');
      s.settings.theme = 'light';
      s.recite.books.default = { rounds: 2, correct: 15, wrong: 2, last: '2026-12-08' };
    };

    mutate(refNext);
    mutate(deltaTarget);

    const ts = 1796730000000;
    const fullCommitted = ProgressState.commit(refPrev, refNext, 'writer-1', ts);
    const deltaOut = ProgressState.commitDelta(
      deltaTarget,
      prevFlat,
      {
        words: ['word0', 'newword'],
        days: ['2026-12-07', '2026-12-08'],
        reciteBooks: ['default'],
        meta: true,
      },
      'writer-1',
      ts,
      maxClock
    );

    assert.equal(deltaOut.fullRebuild, false);
    // Apply fragment onto an independent migrated replica and assert exact equivalence
    const replica = ProgressState.clone(migrated);
    ProgressState.mergeMetaInto(replica._progress, deltaOut.fragment);
    const materializedReplica = ProgressState.materialize(replica._progress);

    assert.deepEqual(materializedReplica.stats, fullCommitted.stats);
    assert.deepEqual(materializedReplica.review, fullCommitted.review);
    assert.deepEqual(materializedReplica.notebook, fullCommitted.notebook);
    assert.deepEqual(materializedReplica.wordbook.slice().sort(), fullCommitted.wordbook.slice().sort());
    assert.deepEqual(materializedReplica.starred.slice().sort(), fullCommitted.starred.slice().sort());
    assert.deepEqual(materializedReplica.activity, fullCommitted.activity);
    assert.deepEqual(materializedReplica.dayStats, fullCommitted.dayStats);
    assert.deepEqual(materializedReplica.daily, fullCommitted.daily);
    assert.deepEqual(materializedReplica.checkins, fullCommitted.checkins);
    assert.deepEqual(materializedReplica.settings, fullCommitted.settings);
    assert.deepEqual(materializedReplica.recite, fullCommitted.recite);
  }

  // 2. partitionMeta + assembleMeta round-trip equivalence (including 'prototype' key & tombstones)
  {
    const s = ProgressState.defaults();
    s.review = {};
    s.activity = {};
    s.dayStats = {};
    s.stats.prototype = { seen: 5, correct: 4, wrong: 1 };
    s.review.prototype = { int: 15, next: '2026-12-23', lapses: 0, last: '2026-12-08' };
    s.wordbook = ['prototype', 'thesis'];
    s.starred = ['prototype'];
    s.checkins = ['2026-12-01', '2026-12-08'];
    s.activity['2026-12-08'] = 12;
    s.dayStats['2026-12-08'] = { n: 12, c: 10, w: 2 };
    s.daily = { date: '2026-12-08', count: 12 };
    s.recite = { books: { awl: { rounds: 3, correct: 25, wrong: 5, last: '2026-12-08' } } };

    let cur = ProgressState.migrate(s);
    const next = ProgressState.clone(cur);
    next.wordbook = ['prototype']; // tombstone 'thesis'
    cur = ProgressState.commit(cur, next, 'w-part', 1796730005000);

    const parts = ProgressState.partitionMeta(cur._progress);
    const reassembled = ProgressState.assembleMeta(
      parts.kv,
      Object.values(parts.words),
      Object.values(parts.days),
      Object.values(parts.recite)
    );
    assert.equal(ProgressState.sameVal(reassembled, cur), true, 'partitionMeta + assembleMeta must round-trip identically');
  }

  console.log('PASS qa-idb-migration (incremental CRDT & partition roundtrip)');
}

main();
