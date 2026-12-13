'use strict';

const TOPIC_IDS = ['core', 'edu', 'work', 'travel', 'health', 'env', 'living', 'academic', 'shopping', 'feelings'];
const TOPIC_SET = new Set(TOPIC_IDS);
const VALID_ZONES = new Set(['l', 'w']);
const VALID_BOOK_ZONES = new Set(['l', 'w', 'both']);
const VALID_LEVELS = new Set(['1', '2', '3']);
const BOOK_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const MAX_BITMASK_BOOKS = 31;

const META_KEYS = new Set(['version', 'topics', 'reviewedSynonymsCount', 'provenance']);
const BOOK_KEYS = new Set(['id', 'name', 'desc', 'icon', 'zone', 'source', 'license', 'words', 'units']);
const WORD_KEYS = new Set(['t', 'w', 's', 'c', 'e', 'k', 'p', 'pos', 'd', 'z', 'lv', 'b', 'rt', 'af', 'mn', 'note']);

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function assertAllowedKeys(obj, allowed, label) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) throw new Error(label + ' contains unknown key: ' + k);
  }
}

/**
 * Validate canonical lexicon data structures before shard emission or testing.
 * Uses Map accumulators to remain immune to prototype-key collisions while still
 * allowing legitimate English headwords such as "prototype" or "constructor".
 */
function validateCanonicalLexicon({ words, books, dict, meta, reviewedPairsCount }) {
  if (!isPlainObject(meta) || meta.version !== 1) throw new Error('lexicon meta.version must be 1');
  assertAllowedKeys(meta, META_KEYS, 'lexicon meta');
  if (!Array.isArray(meta.topics) || JSON.stringify(meta.topics) !== JSON.stringify(TOPIC_IDS)) {
    throw new Error('lexicon meta.topics mismatch');
  }
  if (!Number.isInteger(meta.reviewedSynonymsCount) || meta.reviewedSynonymsCount < 0) {
    throw new Error('lexicon meta.reviewedSynonymsCount invalid');
  }
  if (reviewedPairsCount !== undefined && meta.reviewedSynonymsCount !== reviewedPairsCount) {
    throw new Error('lexicon meta.reviewedSynonymsCount (' + meta.reviewedSynonymsCount + ') != reviewedPairsCount (' + reviewedPairsCount + ')');
  }

  if (!Array.isArray(books) || !books.length) throw new Error('lexicon books must be a non-empty array');
  if (books.length > MAX_BITMASK_BOOKS) {
    throw new Error('lexicon books exceed 31-bit bitmask capacity: ' + books.length);
  }
  const bookIds = new Set();
  for (const b of books) {
    if (!isPlainObject(b)) throw new Error('book entry must be plain object');
    assertAllowedKeys(b, BOOK_KEYS, 'book ' + (b.id || '?'));
    if (typeof b.id !== 'string' || !BOOK_ID_RE.test(b.id)) {
      throw new Error('book invalid or path-unsafe id: ' + String(b.id));
    }
    if (bookIds.has(b.id)) throw new Error('duplicate book id: ' + b.id);
    bookIds.add(b.id);
    for (const f of ['name', 'desc', 'icon', 'source', 'license']) {
      if (typeof b[f] !== 'string' || !b[f].trim()) throw new Error('book ' + b.id + ' missing ' + f);
    }
    if (!VALID_BOOK_ZONES.has(b.zone)) throw new Error('book ' + b.id + ' invalid zone: ' + b.zone);
    if (!Number.isInteger(b.words) || b.words < 1) throw new Error('book ' + b.id + ' invalid words count');
    if (b.units !== undefined && !Array.isArray(b.units)) {
      throw new Error('book ' + b.id + ' units must be an array');
    }
  }

  if (!isPlainObject(dict)) throw new Error('lexicon dict must be a plain object');
  const dictKeys = Object.keys(dict);
  if (dictKeys.length < 173) throw new Error('lexicon dict must contain at least 173 original entries');
  for (const k of dictKeys) {
    const v = dict[k];
    if (!Array.isArray(v) || v.length !== 3 || v.some(x => typeof x !== 'string' || !x.trim())) {
      throw new Error('lexicon dict invalid tuple for: ' + k);
    }
  }

  if (!Array.isArray(words) || words.length < 8103) throw new Error('lexicon words count invalid: ' + (words && words.length));
  const seenExact = new Set();
  const seenFold = new Set();
  const wordBooksMap = new Map();
  const bc = new Map();
  const zc = new Map();

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!isPlainObject(w)) throw new Error('word entry must be plain object at ' + i);
    assertAllowedKeys(w, WORD_KEYS, 'word ' + (w.w || i));
    for (const f of ['t', 'w', 'c', 'p', 'pos', 'z']) {
      if (typeof w[f] !== 'string' || !w[f].trim()) throw new Error('missing field ' + f + ' for ' + w.w + ' at ' + i);
    }
    if (seenExact.has(w.w)) throw new Error('duplicate word: ' + w.w);
    seenExact.add(w.w);
    const fold = w.w.toLowerCase();
    if (seenFold.has(fold)) throw new Error('case-insensitive duplicate word: ' + w.w);
    seenFold.add(fold);

    if (!TOPIC_SET.has(w.t)) throw new Error('bad topic ' + w.t + ' for ' + w.w);
    if (!VALID_ZONES.has(w.z)) throw new Error('bad zone ' + w.z + ' for ' + w.w);
    if (typeof w.lv !== 'string' || !VALID_LEVELS.has(w.lv)) throw new Error('bad level ' + JSON.stringify(w.lv) + ' for ' + w.w);

    for (const f of ['e', 'k', 'd', 'rt', 'af', 'mn', 'note']) {
      if (w[f] !== undefined && typeof w[f] !== 'string') throw new Error('bad optional field ' + f + ' for ' + w.w);
    }
    if (!Array.isArray(w.b) || !w.b.length) throw new Error('missing book membership for ' + w.w);
    const seenB = new Set();
    for (const id of w.b) {
      if (typeof id !== 'string' || !bookIds.has(id)) throw new Error('bad book id ' + id + ' for ' + w.w);
      if (seenB.has(id)) throw new Error('duplicate book tag ' + id + ' for ' + w.w);
      seenB.add(id);
      bc.set(id, (bc.get(id) || 0) + 1);
    }
    wordBooksMap.set(w.w, seenB);

    if (!Array.isArray(w.s) || w.s.some(x => typeof x !== 'string' || !x.trim()) || (!w.s.length && !seenB.has('new-oriental-ielts'))) {
      throw new Error('bad synonyms for ' + w.w);
    }
    zc.set(w.z, (zc.get(w.z) || 0) + 1);
  }

  if ((bc.get('default') || 0) < 2274) throw new Error('default book must cover 2274 words, got ' + (bc.get('default') || 0));
  for (const b of books) {
    const act = bc.get(b.id) || 0;
    if (act !== b.words) {
      throw new Error('book ' + b.id + ' declared ' + b.words + ' words, actual ' + act);
    }
    if (b.units !== undefined) {
      const uWords = new Set();
      for (const u of b.units) {
        if (!isPlainObject(u) || !Array.isArray(u.words)) {
          throw new Error('book ' + b.id + ' contains invalid unit entry');
        }
        for (const uw of u.words) {
          if (typeof uw !== 'string' || !uw) throw new Error('book ' + b.id + ' unit has invalid word');
          if (uWords.has(uw)) throw new Error('book ' + b.id + ' duplicate word across units: ' + uw);
          const memberships = wordBooksMap.get(uw);
          if (!memberships || !memberships.has(b.id)) {
            throw new Error('book ' + b.id + ' unit references non-member word: ' + uw);
          }
          uWords.add(uw);
        }
      }
      if (uWords.size !== act) throw new Error('book ' + b.id + ' units cover ' + uWords.size + ' words, expected ' + act);
    }
  }

  return {
    bookCounts: Object.fromEntries(bc),
    zoneCount: Object.fromEntries(zc)
  };
}

module.exports = { TOPIC_IDS, validateCanonicalLexicon };
