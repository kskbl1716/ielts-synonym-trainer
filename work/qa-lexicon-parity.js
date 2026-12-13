'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('node:assert/strict');
const { compileLegacyLexicon } = require('./lexicon-legacy-compile.js');
const { validateCanonicalLexicon } = require('./lexicon-schema.js');
const { buildLexiconPayloads } = require('./lexicon-build-core.js');

const LEX_DIR = path.join(__dirname, 'lexicon');
const WORK_DIR = __dirname;
const ROOT = path.resolve(WORK_DIR, '..');

function loadCanonicalLexicon() {
  return {
    words: JSON.parse(fs.readFileSync(path.join(LEX_DIR, 'words.json'), 'utf8')),
    books: JSON.parse(fs.readFileSync(path.join(LEX_DIR, 'books.json'), 'utf8')),
    dict: JSON.parse(fs.readFileSync(path.join(LEX_DIR, 'dict.json'), 'utf8')),
    meta: JSON.parse(fs.readFileSync(path.join(LEX_DIR, 'meta.json'), 'utf8'))
  };
}

function testSchemaAndCoreGuards(valid) {
  const clone = () => ({
    words: valid.words.map(w => ({ ...w, s: w.s.slice(), b: w.b.slice() })),
    books: valid.books.map(b => ({ ...b, ...(b.units ? { units: b.units.map(u => ({ ...u, words: u.words.slice() })) } : {}) })),
    dict: { ...valid.dict },
    meta: { ...valid.meta, topics: valid.meta.topics.slice() }
  });

  // 1. meta guards
  const badVer = clone(); badVer.meta.version = 2;
  assert.throws(() => validateCanonicalLexicon(badVer), /version must be 1/);

  const badTopics = clone(); badTopics.meta.topics.pop();
  assert.throws(() => validateCanonicalLexicon(badTopics), /topics mismatch/);

  const badRev = clone(); badRev.meta.reviewedSynonymsCount = NaN;
  assert.throws(() => validateCanonicalLexicon(badRev), /reviewedSynonymsCount invalid/);

  const driftRev = clone();
  assert.throws(() => validateCanonicalLexicon({ ...driftRev, reviewedPairsCount: driftRev.meta.reviewedSynonymsCount + 1 }), /reviewedPairsCount/);

  // 2. book guards (31-bit limit, unsafe ids, unknown keys, float counts, units mismatch)
  const overBooks = clone();
  while (overBooks.books.length <= 31) overBooks.books.push({ ...overBooks.books[0], id: 'extra-' + overBooks.books.length, units: undefined });
  assert.throws(() => validateCanonicalLexicon(overBooks), /31-bit/);

  const unsafeBook = clone(); unsafeBook.books[0].id = '../evil';
  assert.throws(() => validateCanonicalLexicon(unsafeBook), /path-unsafe id/);

  const protoBook = clone(); protoBook.books[0].id = '__proto__';
  assert.throws(() => validateCanonicalLexicon(protoBook), /path-unsafe id/);

  const noLic = clone(); noLic.books[0].license = '  ';
  assert.throws(() => validateCanonicalLexicon(noLic), /missing license/);

  const floatWords = clone(); floatWords.books[0].words = 2274.5;
  assert.throws(() => validateCanonicalLexicon(floatWords), /invalid words count/);

  const badUnitsType = clone(); badUnitsType.books[0].units = {};
  assert.throws(() => validateCanonicalLexicon(badUnitsType), /units must be an array/);

  const dupUnit = clone();
  const task2Book = dupUnit.books.find(b => b.id === 'task2');
  task2Book.units[1].words.push(task2Book.units[0].words[0]);
  assert.throws(() => validateCanonicalLexicon(dupUnit), /duplicate word across units/);

  const nonMemberUnit = clone();
  nonMemberUnit.books.find(b => b.id === 'reading').units[0].words[0] = 'abandon';
  assert.throws(() => validateCanonicalLexicon(nonMemberUnit), /non-member word/);

  // 3. dict & word guards
  const badDict = clone(); badDict.dict.suggest = ['only-one'];
  assert.throws(() => validateCanonicalLexicon(badDict), /invalid tuple/);

  const dup = clone(); dup.words[1] = { ...dup.words[1], w: dup.words[0].w.toUpperCase() };
  assert.throws(() => validateCanonicalLexicon(dup), /case-insensitive duplicate/);

  const badTopic = clone(); badTopic.words[0].t = 'invalid-topic';
  assert.throws(() => validateCanonicalLexicon(badTopic), /bad topic/);

  const numLv = clone(); numLv.words[0].lv = 2;
  assert.throws(() => validateCanonicalLexicon(numLv), /bad level/);

  const badSynElem = clone(); badSynElem.words[0].s = ['valid', '  '];
  assert.throws(() => validateCanonicalLexicon(badSynElem), /bad synonyms/);

  const noSyn = clone(); noSyn.words[0].s = []; noSyn.words[0].b = ['default'];
  assert.throws(() => validateCanonicalLexicon(noSyn), /bad synonyms/);

  const extraField = clone(); extraField.words[0].unexpected = 1;
  assert.throws(() => validateCanonicalLexicon(extraField), /unknown key/);

  // 4. Prototype-key immunity in buildLexiconPayloads (existing 'prototype' + adversarial 'constructor' / 'toString')
  const protoWords = valid.words.slice(0, 5).map(w => ({ ...w, s: w.s.slice(), b: ['default'] }));
  protoWords.push({ ...protoWords[0], w: 'constructor', rt: 'toString' });
  const protoRes = buildLexiconPayloads({
    words: protoWords,
    books: [{ ...valid.books[0], words: protoWords.length, units: undefined }],
    dict: valid.dict,
    reviewedCount: 0,
    wordNetLicenseText: 'WordNet license'
  });
  assert.equal(protoRes.lexiconMeta.bookCounts.default, 6);
  assert.equal(Object.prototype.hasOwnProperty.call(protoRes.lexiconMeta.rootChips, 'length'), true);
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function runParityCheck() {
  const t0 = Date.now();
  const canonical = loadCanonicalLexicon();
  const reviewedCountFromFile = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'new-oriental-reviewed.json'), 'utf8')).pairs.length;
  validateCanonicalLexicon({ ...canonical, reviewedPairsCount: reviewedCountFromFile });
  const canonicalMs = Date.now() - t0;

  testSchemaAndCoreGuards(canonical);

  // Verify work/books.js matches lexicon/books.json AND is frozen
  const exportedBooks = require('./books.js').BOOKS;
  assert.equal(Object.isFrozen(exportedBooks), true, 'work/books.js BOOKS must be frozen');
  assert.deepEqual(exportedBooks, canonical.books, 'work/books.js drifted from work/lexicon/books.json');

  const t1 = Date.now();
  const legacy = compileLegacyLexicon({ quiet: true });
  const legacyMs = Date.now() - t1;

  assert.equal(canonical.meta.reviewedSynonymsCount, legacy.reviewedCount, 'reviewedSynonymsCount mismatch');
  assert.equal(canonical.words.length, legacy.words.length, 'word count mismatch');
  assert.deepEqual(canonical.dict, legacy.dict, 'DICT mismatch between canonical and legacy');
  assert.deepEqual(canonical.books, legacy.books, 'BOOKS mismatch between canonical and legacy');

  for (let i = 0; i < legacy.words.length; i++) {
    assert.deepEqual(canonical.words[i], legacy.words[i], 'word mismatch at index ' + i + ' (' + (legacy.words[i] && legacy.words[i].w) + ')');
  }

  const wordNetLicenseText = fs.readFileSync(path.join(WORK_DIR, 'licenses', 'WordNet-3.0-LICENSE.txt'), 'utf8');
  const sdkBuf = fs.readFileSync(path.join(WORK_DIR, 'supabase.js'));
  const canonPayloads = buildLexiconPayloads({
    words: canonical.words,
    books: canonical.books,
    dict: canonical.dict,
    reviewedCount: canonical.meta.reviewedSynonymsCount,
    wordNetLicenseText,
    sdkBuf
  });
  const legacyPayloads = buildLexiconPayloads({
    words: legacy.words,
    books: legacy.books,
    dict: legacy.dict,
    reviewedCount: legacy.reviewedCount,
    wordNetLicenseText,
    sdkBuf
  });

  assert.deepEqual(canonPayloads.lexiconMeta, legacyPayloads.lexiconMeta, 'lexiconMeta parity mismatch');
  assert.equal(canonPayloads.assets.supabaseAsset.sha256, legacyPayloads.assets.supabaseAsset.sha256, 'supabase sha256 mismatch');
  assert.equal(canonPayloads.assets.noticeAsset.sha256, legacyPayloads.assets.noticeAsset.sha256, 'notices sha256 mismatch');
  assert.equal(canonPayloads.assets.dictAsset.sha256, legacyPayloads.assets.dictAsset.sha256, 'dict sha256 mismatch');
  assert.equal(canonPayloads.assets.lexIndexAsset.sha256, legacyPayloads.assets.lexIndexAsset.sha256, 'lex-index sha256 mismatch');
  assert.deepEqual(canonPayloads.assets.bookShardMeta, legacyPayloads.assets.bookShardMeta, 'book shard hashes/sizes mismatch');

  // Verify actual emitted outputs/index.html & every outputs/assets/* file on disk (SHA-256 + no stale assets)
  const outHtml = fs.readFileSync(path.join(ROOT, 'outputs', 'index.html'), 'utf8');
  const metaMatch = outHtml.match(/const LEXICON_META = (\{[\s\S]*?\});/);
  assert(metaMatch, 'missing LEXICON_META in outputs/index.html');
  assert.equal(metaMatch[1].includes('</script'), false, 'unsafe script close in LEXICON_META');
  const diskMeta = JSON.parse(metaMatch[1]);
  assert.deepEqual(diskMeta, canonPayloads.lexiconMeta, 'disk outputs/index.html LEXICON_META drifted from canonical payload');

  const booksMatch = outHtml.match(/const BOOKS = (\[[\s\S]*?\]);/);
  assert(booksMatch, 'missing BOOKS in outputs/index.html');
  const expectedLightBooks = canonical.books.map(b => {
    const c = { ...b };
    if (c.units) { c.unitCount = c.units.length; delete c.units; }
    return c;
  });
  assert.deepEqual(JSON.parse(booksMatch[1]), expectedLightBooks, 'disk outputs/index.html BOOKS drifted');

  const assetsDir = path.join(ROOT, 'outputs', 'assets');
  const expectedAssets = new Map([
    [canonPayloads.assets.noticeAsset.name, canonPayloads.assets.noticeAsset.sha256],
    [canonPayloads.assets.supabaseAsset.name, canonPayloads.assets.supabaseAsset.sha256],
    [canonPayloads.assets.dictAsset.name, canonPayloads.assets.dictAsset.sha256],
    [canonPayloads.assets.lexIndexAsset.name, canonPayloads.assets.lexIndexAsset.sha256]
  ]);
  for (const [id, m] of Object.entries(canonPayloads.assets.bookShardMeta)) {
    expectedAssets.set('book-' + id + '.' + m.hash + '.json', m.sha256);
  }
  const actualFiles = fs.readdirSync(assetsDir).sort();
  assert.deepEqual(actualFiles, Array.from(expectedAssets.keys()).sort(), 'outputs/assets contains stale or missing files');
  for (const [name, expectedSha] of expectedAssets.entries()) {
    assert.equal(sha256File(path.join(assetsDir, name)), expectedSha, 'disk SHA-256 mismatch for outputs/assets/' + name);
  }

  console.log('PASS qa-lexicon-parity ' + JSON.stringify({
    words: canonical.words.length,
    books: canonical.books.length,
    shards: Object.keys(canonPayloads.assets.bookShardMeta).length,
    diskAssetsVerified: actualFiles.length,
    lexIndexHash: canonPayloads.assets.lexIndexAsset.hash,
    schemaGuards: 20,
    canonicalMs,
    legacyMs
  }));
}

if (require.main === module) runParityCheck();
module.exports = { runParityCheck };
