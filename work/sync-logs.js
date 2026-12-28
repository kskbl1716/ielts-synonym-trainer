'use strict';
// node work/sync-logs.js 仅检查仓库内的页面、更新记录和构建产物。
const fs = require('fs');
const path = require('path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const features = read('work/features.js');
const version = features.match(/版本 (v\d+\.\d+(?:\.\d+)?)<br>/)?.[1];
if (!version) throw new Error('无法读取设置页「关于」的版本号');

function check(label, actual) {
  if (actual !== version) {
    console.error('FAIL| ' + label + ' 应为 ' + version + '，实际为 ' + (actual || '未找到'));
    process.exitCode = 1;
  }
}

function checkPage(html, file) {
  check(file + ' 侧栏', html.match(/class="rail-ver">([^<]+)</)?.[1]);
  if (!html.includes('id="home-updates"')) throw new Error(file + ' 缺少首页更新栏');
}

checkPage(read('work/template.html'), 'work/template.html');
check('首页最近更新', features.match(/var UPDATES = \[\s*\{[^}]*?v:'([^']+)'/)?.[1]);
check('功能说明更新记录', features.match(/var FEATURE_LOG = \[\s*\{[^}]*?v:'([^']+)'/)?.[1]);
check('README.md', read('README.md').match(/当前页面版本为 \*\*([^*]+)\*\*/)?.[1]);
check('CHANGELOG.md', read('CHANGELOG.md').match(/^## (v[\d.]+)\s/m)?.[1]);
for (const file of ['outputs/index.html', 'index.html']) {
  const html = read(file);
  checkPage(html, file);
  check(file + ' 关于', html.match(/版本 (v[\d.]+)<br>/)?.[1]);
}
if (!process.exitCode) console.log('OK  | 页面与更新记录版本一致 ' + version);
