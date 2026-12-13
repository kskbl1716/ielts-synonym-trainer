'use strict';
const fs = require('fs');
const path = require('path');

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) deepFreeze(obj[key]);
  return obj;
}

/* V10 词书定义（由 work/lexicon/books.json 作为单一规范数据源导出并冻结） */
const BOOKS = deepFreeze(JSON.parse(fs.readFileSync(path.join(__dirname, 'lexicon', 'books.json'), 'utf8')));
module.exports = { BOOKS };
