# 雅思同义替换训练营

IELTS Synonym Trainer is a browser-based, offline-capable study tool for vocabulary, synonym recognition, listening, spelling, and spaced review. Original application code is licensed under MITNC-1.0 (MIT + NO CLAUDE). Vocabulary datasets and third-party components have separate terms; see [licensing and content sources](THIRD_PARTY_NOTICES.md).

面向雅思学习者的浏览器离线学习工具。项目将词汇浏览、同义替换练习、听写、错题复习和学习统计整合在同一套学习流程中，由 [kskbl1716](https://github.com/kskbl1716) 维护。

- [在线学习：主域名（67917803.xyz）](https://67917803.xyz/)
- [备用入口：GitHub Pages](https://kskbl1716.github.io/ielts-synonym-trainer/)
- [备用入口：Vercel](https://ielts-trainer-liard.vercel.app/)
- [更新记录](CHANGELOG.md)
- [报告问题或提出建议](https://github.com/kskbl1716/ielts-synonym-trainer/issues)

![雅思同义替换训练营深色模式首页预览](docs/preview-home-dark.jpg)

## 适合怎样使用

1. 在「词书词库 → 词书」中选择内置词书或导入本地自定义词书（JSON / CSV / TSV / TXT）。
2. 在「词书词库 → 词库」按主题、难度、词根和星标筛选；桌面宽屏（`≥1024px`）点击单词或同义词可直接在右侧常驻详情面板连续查词。
3. 使用闪卡、背诵模式熟悉词义，再做选择、配对、听力、听写、看词选义、听音选义或同义替换挑战。
4. 从首页「今日待复习」和「继续学习」卡快速接续进度，用错题本与统计面板跟踪掌握情况，并定期导出备份。

## 已实现的功能

当前页面版本为 **v13.4**。2026-12-27 核对了构建清单和词库分片。2026-12-28 更新了云端历史压缩和回执校验，页面版本不变。详见 [更新记录](CHANGELOG.md)。

| 功能 | 说明 |
| --- | --- |
| 词库与词书 | **8,103 个词条、16 本内置词书**（含新东方雅思乱序版 50 单元 / 3,540 词），支持听力/书写专区、主题、难度、词根、星标筛选与本地自定义词书导入。 |
| 学习与题型 | 闪卡、背诵，以及选择题、配对题、听力题、听写模式、看词选义、听音选义和同义替换挑战（正向 / 反向 / 混合与连击计数）。 |
| 复习与反馈 | 1 / 3 / 7 / 15 / 30 天间隔复习调度、五级掌握度、遗忘曲线、学习热力图、复习看板、错题主题分析与今日学习报告。 |
| 离线与按需加载 | 词库按书拆分为 16 个内容哈希分片（`assets/book-*.json`），首页冷启动零分片、零 SDK 阻塞；Supabase SDK 仅在登录或存在历史会话时按需加载；支持一键离线缓存全部词书。 |
| 界面与交互 | 黑曜石（深色）/ 暖纸（浅色）双主题表面层级、4px/8px 设计 Token、移动端 `≥44px` 触控热区、原位 `⌘K` 命令面板（搜词/搜词书/快捷操作）、桌面 `≥1024px` 词库与词书详情 List-Detail 双栏常驻面板、Spotlight 鼠标跟随微光卡片、分段导航弹簧滑块与零首帧闪烁主题预读。 |
| 进度与云同步 | 本地采用 **IndexedDB 增量事务持久化**（自动兼容并迁移旧版 `localStorage` 数据与自定义词书）；登录后支持 **Supabase 增量同步、离线队列和分段历史恢复**，由 `sync_progress_v2` 校验账号、同步代次和序号。 |
| 个性化 | 每日目标与打卡日历、深浅色与跟随系统主题、5 档字号、自动/手动桌面与手机布局、英音/美音/具体语音与语速试听、键盘快捷键、手机滑动手势与 PWA 安装。 |

发音取决于设备与浏览器提供的语音。每日提醒需要通知权限和打开的页面；关闭页面后不会由本站继续发送提醒。记忆曲线与复习间隔用于辅助安排学习，不构成成绩或记忆效果保证。

## 本地预览

仓库已提交完整的静态发布产物，可直接预览（无需先构建），只需 Git 与 Python 3：

```sh
git clone https://github.com/kskbl1716/ielts-synonym-trainer.git
cd ielts-synonym-trainer
python3 -m http.server 8000 --bind 127.0.0.1 --directory outputs
```

打开 <http://localhost:8000/>，按 `Ctrl+C` 停止服务器。**本地预览仍使用站点的云服务配置。** 请用独立浏览器配置和访客模式预览。测试登录和同步时，请先在隔离副本中切换至独立测试后端，确认连接目标后再使用测试账号。

## 项目结构

| 路径 | 职责 |
| --- | --- |
| `index.html`、`assets/`、`sw.js` | 仓库根目录的站点发布副本（GitHub Pages 部署源）。 |
| `outputs/index.html`、`outputs/sw.js` | 构建生成的站点入口、内联核心逻辑与 Service Worker。 |
| `outputs/assets/` | 哈希化词典分片（`dict.*.json`、`lex-index.*.json`）、16 本词书分片（`book-*.json`）、许可声明（`notices.*.txt`）与第三方 Supabase SDK（`supabase.*.js`）。 |
| `work/template.html` | 独立页面骨架与首屏样式、主题预读脚本、核心内联逻辑。 |
| `work/features.js`、`work/features.css`、`work/modal.html` | 扩展功能、v13 设计系统样式、List-Detail 双栏详情面板与弹窗。 |
| `work/lexicon/` | 规范化纯 JSON 词库源（`words.json`、`books.json`、`dict.json`、`meta.json`）。 |
| `work/lexicon-*.js` | 词库 Schema 校验、分片构建核心、按需加载运行时与旧产物对拍脚本。 |
| `work/build.js` | 从 `work/template.html` 与 `work/lexicon/` 原子构建 `outputs/`（无 `eval()`、幂等输出、内容哈希资源与 SW 版本）。 |
| `work/progress-state.js`、`work/progress-runtime.js` | CRDT 进度内核、IndexedDB 增量持久化、账号空间隔离与备份导入导出。 |
| `work/cloud.js`、`work/supabase-incremental-sync.sql` | 登录、云同步与旧版数据结构。服务端升级见下方说明。 |
| `work/qa-*.js`、`work/qa-*.cjs`、`work/e2e-*.js`、`work/run-cdp-e2e.js` | Node QA、规范化词库对拍、模拟云同步、独立无头 CDP 与 Playwright 浏览器回归脚本。 |
| `work/baselines/` | 可复现的性能与存储基线记录（`e527f9a`、`phase2a-idb`、`phase2b-sharding`）。 |
| `.github/workflows/` | `ci.yml`（Node QA、性能基线、CDP + Playwright E2E）、`pages.yml`（GitHub Pages 部署）、每日一句同步与保活任务。 |
| `wrangler.jsonc` | Cloudflare Workers Static Assets 从 `outputs/` 发布主站。 |
| `robots.txt` | 站点爬虫规则（已屏蔽 Anthropic/Claude 相关爬虫 UA）。 |

## 构建与验证

构建站点并同步发布产物到根目录：

```sh
node work/build.js
cp outputs/index.html outputs/sw.js .
```

如修改了词库并生成了新的哈希分片，需同步 `outputs/assets/` 至根目录 `assets/`。

### 自动化检查

```sh
# 1. 全量 Node QA + 构建幂等与产物一致性（22 项，无需浏览器）
node work/qa-all.js --node-only

# 2. 独立无头 CDP 浏览器回归（9 个套件，需要本机 Chrome/Edge）
node work/run-cdp-e2e.js

# 3. 本机已安装 Playwright 和 Chrome 时运行完整回归，含账号切换与存储故障测试
node work/qa-all.js --auto-browser
```

完整浏览器回归需要 Chrome 和可由 Node 解析的 Playwright。缺少 Playwright 时脚本会跳过相关套件，请检查汇总中是否包含 `qa-logout.cjs` 和 7 套 Playwright 测试。

推送到 `main` 或提交面向 `main` 的拉取请求时，[CI QA & Baseline](.github/workflows/ci.yml) 会执行以下检查。

- `Node QA & Build Determinism`（含词库对拍、出题约束、答题事务、CAS 云同步、增量 Outbox、IndexedDB 迁移与构建幂等）
- `Reproducible Performance & Storage Baseline`
- `Headless Browser E2E (CDP + Playwright)`（9 套 CDP + 7 套 Playwright 回归）

自动化回归使用合成数据和模拟云端。真实设备与独立测试后端的验收范围见 [更新记录](CHANGELOG.md)。

## 学习数据与云同步

### 换设备或离线学习

1. 首次使用时先联网打开所需词书，或在词书页缓存全部内置词书。不同域名的浏览器缓存和本地进度相互独立。
2. 换设备前，在「统计设置 → 偏好设置 → 账号与备份」导出 JSON 备份。登录用户可点「立即同步」，确认同步成功后，再在另一台设备登录同一账号。访客进度不会自动并入账号。
3. 如果显示保存失败，请保持页面打开并先导出备份。如果本机已保存但云同步失败，请联网后重试。确认数据完整前，请勿清除浏览器数据、重置或反复导入备份。

**导入备份会替换当前学习进度和设置。** 登录后，导入和重置结果可能同步到其他设备。操作前请核对账号，并保留原备份。

### 共用设备与隐私

- 退出登录后页面切回访客进度。浏览器仍保留原账号的本地离线数据。多人共用设备时建议分别使用独立浏览器配置。
- 自定义词书保存在本机。同一浏览器配置下，同一站点的其他账号和访客也能看到。进度备份不包含自定义词书原文，请另存词书源文件。每本最多 5,000 个有效去重词条。
- 反馈通过 FormSubmit 转发。页面不会自动附带登录邮箱，联系方式由用户自行填写。

### 同步实现

本机主要使用 IndexedDB，配合本地恢复日志和待上传队列。客户端按序拉取增量记录，重试时复用操作标识。各标签页依据自己已读取的进度决定从哪里继续同步。

[新版同步协议](work/progress-v2/README.md)通过 `sync_progress_v2` 分段恢复学习历史。数据库在后台自动压缩历史记录，保留原始操作标识用于重试去重。清理旧记录前会复核片段、序号和回执。客户端在校验并保存进度后才确认同步位置。旧设备回网时如果发现另一台设备重置了进度，可以确认仅恢复尚未上传的新增计数。无法可靠区分旧总数与新增量时会暂停同步。请保留本机数据并导出备份。

旧页面可能需要联网刷新，直接关闭或清除浏览器数据可能丢失未上传的答题。[原同步脚本](work/supabase-incremental-sync.sql) 仅用于旧版环境，不要在已切换的数据库重新执行。独立部署使用自备后端时，请先配置独立备份、新版 RPC 和数据库维护任务，再将自定义配置中的 `syncProtocol` 设为 2。

## 新东方雅思乱序版词书

该词书保留原书 50 个 Word List 与 3,540 个词的顺序，复用原词库 2,204 个词条，追加 1,336 个词条；支持按单元浏览、背诵、闪卡与练习。已复核近义表达用于同义替换练习，其余词条可用于背诵、正向闪卡、听写与词义练习。运行 `node work/qa-new-oriental.js` 可验证数据结构与兼容性；内容来源与授权范围见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 参与维护

欢迎通过 Issue 描述问题、使用场景和改进建议。报告缺陷时请提供页面入口、操作步骤、预期结果、实际结果及浏览器版本；请勿上传登录凭据或含个人信息的学习备份。提交代码修改时，请附上 `node work/qa-all.js --node-only` 与相关浏览器回归结果。

## 许可

本项目维护者拥有权利的原创程序代码及其技术说明采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（SPDX：`LicenseRef-MITNC-1.0`）。在保留版权与许可声明的前提下，除 Anthropic, PBC 及其关联方、员工与相关爬虫/模型外，其他人可按类 MIT 条款使用、修改和商业使用。

**词库、词书、释义、例句、词根说明等学习内容不纳入本次 MITNC-1.0 授权。** 这也包括嵌入 JavaScript、JSON 或 HTML 的学习内容。第三方软件依赖保留其原有许可。

来源登记、适用范围和待核实事项见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。目前不能将包含所有词表和依赖的整个仓库描述成“全部 MITNC-1.0”或“所有素材均可商用”。
