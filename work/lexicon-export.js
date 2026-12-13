'use strict';
const fs = require('fs');
const path = require('path');
const { compileLegacyLexicon } = require('./lexicon-legacy-compile.js');
const { TOPIC_IDS, validateCanonicalLexicon } = require('./lexicon-schema.js');

const OUT_DIR = path.join(__dirname, 'lexicon');

function writeAtomicJson(targetPath, obj) {
  const tmpPath = targetPath + '.tmp-' + process.pid;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function exportCanonicalLexicon() {
  const legacy = compileLegacyLexicon({ quiet: false });
  const meta = {
    version: 1,
    topics: TOPIC_IDS.slice(),
    reviewedSynonymsCount: legacy.reviewedCount,
    provenance: {
      extractedFrom: 'work/lexicon-legacy-compile.js',
      wordNetLicense: 'work/licenses/WordNet-3.0-LICENSE.txt',
      newOrientalCatalog: 'work/new-oriental-ielts.json',
      newOrientalReviewed: 'work/new-oriental-reviewed.json'
    }
  };
  const stats = validateCanonicalLexicon({
    words: legacy.words,
    books: legacy.books,
    dict: legacy.dict,
    meta,
    reviewedPairsCount: legacy.reviewedCount
  });

  fs.mkdirSync(OUT_DIR, { recursive: true });
  writeAtomicJson(path.join(OUT_DIR, 'words.json'), legacy.words);
  writeAtomicJson(path.join(OUT_DIR, 'books.json'), legacy.books);
  writeAtomicJson(path.join(OUT_DIR, 'dict.json'), legacy.dict);
  writeAtomicJson(path.join(OUT_DIR, 'meta.json'), meta);

  console.log('Exported canonical lexicon:', {
    dir: 'work/lexicon',
    words: legacy.words.length,
    books: legacy.books.length,
    dictEntries: Object.keys(legacy.dict).length,
    zones: stats.zoneCount,
    reviewedSynonymsCount: meta.reviewedSynonymsCount
  });
}

if (require.main === module) exportCanonicalLexicon();
module.exports = { exportCanonicalLexicon };
