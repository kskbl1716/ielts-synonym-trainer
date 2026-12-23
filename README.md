# 雅思同义替换训练营

IELTS Synonym Trainer is a browser-based study tool for vocabulary, synonym recognition, listening, spelling, and spaced review. Original application code is licensed under MITNC-1.0 (MIT + NO CLAUDE). Vocabulary datasets and third-party components have separate terms; see [licensing and content sources](THIRD_PARTY_NOTICES.md).

面向雅思学习者的浏览器学习工具。项目将词汇浏览、同义替换练习、听写、错题复习和学习统计放在同一套学习流程中，由 [kskbl1716](https://github.com/kskbl1716) 维护。

- [在线学习：GitHub Pages](https://kskbl1716.github.io/ielts-synonym-trainer/)
- [备用入口：Vercel](https://ielts-trainer-liard.vercel.app/)
- [更新记录](CHANGELOG.md)
- [报告问题或提出建议](https://github.com/kskbl1716/ielts-synonym-trainer/issues)

## 适合怎样使用

1. 在「词书」中选择学习范围，或在「词库」中按主题、难度和词根筛选。
2. 用闪卡或背诵模式熟悉词义，再做选择、配对、听写或同义替换挑战。
3. 从首页进入今日待复习词，用错题本重复练习薄弱项目。
4. 查看学习统计和今日报告，并定期导出学习进度。

## 已实现的功能

下表依据 v13.2 整理。词条和词书数量于 2026-12-23 按 `assets/lex-index.*.json` 核对。`CHANGELOG.md` 目前仅整理至 v11.9.1（2026-10-25），v12.0–v13.2 的增量变更可先查看 [提交记录](https://github.com/kskbl1716/ielts-synonym-trainer/commits/main)。

| 功能 | 说明 |
| --- | --- |
| 词库与词书 | 8,103 个词条、16 本词书（新增 `task2`、`reading` 等词书分片，支持本地自定义词书导入）。支持听力/书写专区，以及主题、难度、词根和搜索筛选。词书之间可以包含同一词条。 |
| 学习模式 | 闪卡、背诵，以及选择、配对、听力、听写、看词选义和听音选义练习。 |
| 同义替换挑战 | 语境填空与词义辨识题；例句不匹配时在答题后显示。支持正向、反向、混合和连续答对计数。 |
| 复习调度 | 根据答题记录安排 1、3、7、15、30 天的复习间隔；答错的词进入错题本和当日复习队列。 |
| 学习反馈 | 五级掌握度、学习热力图、复习看板、错题主题分析和每日学习报告。 |
| 词汇辅助 | 词根词缀、记忆提示、近义词辨析，以及单词和例句朗读。 |
| 个性化 | 星标收藏、每日目标、深浅色主题、字号、手机布局、语音与语速设置、键盘快捷键。 |
| 进度管理 | 浏览器本地保存、JSON 导入导出，以及基于 Supabase 的可选账号同步。 |

发音取决于设备与浏览器提供的语音。每日提醒需要通知权限和打开的页面；关闭页面后不会由本站继续发送提醒。记忆曲线和复习间隔用于辅助安排学习，不构成成绩或记忆效果保证。

## 本地预览

已提交的静态文件可以直接用于预览，无需先执行构建。需要 Git 和 Python 3。

```sh
git clone https://github.com/kskbl1716/ielts-synonym-trainer.git
cd ielts-synonym-trainer
python3 -m http.server 8000 --bind 127.0.0.1 --directory outputs
```

打开 <http://localhost:8000/>。按 `Ctrl+C` 停止服务器。

此命令只提供 `outputs/` 中的站点文件。页面仍包含现有云服务配置；本地预览不会自动创建独立后端。开发时使用独立的浏览器测试配置，不登录日常学习账号。需要验证云同步时，应先配置自己的测试后端。

## 项目结构

| 路径 | 职责 |
| --- | --- |
| `index.html`、`assets/`、`sw.js` | 仓库根目录的站点发布副本。 |
| `outputs/index.html`、`outputs/sw.js` | 构建生成的站点入口、内联核心逻辑与 Service Worker。 |
| `outputs/assets/` | 哈希化词典分片（`dict.*.json`、`lex-index.*.json`）、16 本词书分片（`book-*.json`）、许可声明（`notices.*.txt`）与第三方 Supabase SDK（`supabase.*.js`）。 |
| `work/features.js`、`work/features.css`、`work/modal.html` | 扩展功能、样式和弹窗。 |
| `work/cloud.js` | 账号与云端同步逻辑。 |
| `work/books.js`、词表与词根数据文件 | 词书元数据及构建期内容。 |
| `work/build.js` | 合并词库并将扩展代码注入 `outputs/index.html`。 |
| `work/progress-state.js`、`work/progress-runtime.js` | 校验与合并学习状态；提供独立页面保存日志、账号空间和备份恢复。 |
| `work/app.js` | 旧版页面脚本快照。构建从中提取原始 173 个词条，不直接注入其整套页面逻辑。 |
| `work/qa-all.js`、`work/e2e-*.js` | 现有静态、构建和浏览器检查脚本。 |
| `.github/workflows/pages.yml` | 使用站点文件白名单部署 GitHub Pages。 |
| `wrangler.jsonc` | Cloudflare Workers Static Assets 部署配置。 |
| `robots.txt` | 站点爬虫规则（已屏蔽 Anthropic/Claude 相关爬虫 UA）。 |

## 新东方雅思乱序版词书

新增词书保留原书 50 个 Word List 和 3,540 个词的顺序。复用原词库 2,204 个词条，追加 1,336 个词条。词书、词库、闪卡和练习可选单元；从词书进入练习时默认使用看词选义。

新增词条均有中文、英文释义、词性、音标和例句。其中 123 条英文释义和 175 条例句由本站编写，经过模型复核，未经过独立人工编辑验收。新增近义关系只启用 `work/new-oriental-reviewed.json` 登记的 24 组；其余 1,312 个新增词条可用于背诵、正向闪卡、听写和词义练习，不进入同义替换、同义选择、听力替换和同义配对。普通反向闪卡不选入这些词；到期或错题复习遇到这些词时自动使用正向卡片。

`work/new-oriental-ielts.json` 是构建数据，包含单元、追加词条、来源哈希与加工记录。`work/import-new-oriental.js` 是一次性转换入口，原始资料不随本仓库保存。正常构建不需要重新下载资源。内容来源和许可范围见 [来源登记](THIRD_PARTY_NOTICES.md)。

运行 `node work/qa-new-oriental.js` 检查词书结构、旧词条兼容、基础字段和已登记的近义表达；运行 `node work/e2e-new-oriental.js` 检查独立浏览器交互，测试依赖同下。

## 构建与验证现状

当前构建没有独立的完整 HTML 模板，不能先删除 `outputs/` 再构建。修改词库时应修改源数据，再生成产物。

构建入口为 `node work/build.js`。SDK 优先使用 `work/supabase.js`，该文件不存在时复用已提交的根目录 `supabase.js`，本次未升级 SDK。缺少 `work/lv/freq-en.txt` 时，构建严格保留根目录 `words.js` 中现有词条的难度；新东方追加词条使用导入时按词频计算并保存的难度。其他新增词条没有已保存难度时构建会停止，需要补齐词频数据。

运行 `node work/qa-content.js` 可检查全部词条的出题约束，无需浏览器或外部包。这项检查不证明所有同义关系在语义上正确。`work/e2e-content-fix.js` 使用 Playwright 与 Chrome，在临时浏览器上下文中拦截外部网络，验证本次修复的浏览器交互；依赖需由本地测试环境提供。

v11.9.1 的修复回归可单独运行：

```sh
node work/qa-progress-state.js
node work/qa-answer-transaction.js
node work/qa-cloud.js
node work/e2e-progress-reliability.js
node work/e2e-learning-reliability.js
node work/e2e-match-reliability.js
node work/qa-cloud-browser.cjs
```

前三项使用 Node.js；其余项目需要 Playwright 和 Chrome。浏览器检查拦截外部网络，使用临时浏览器与合成进度，不应改成真实账号或日常浏览器配置。云端检查模拟 SDK/服务端响应，验证真实前端运行时；未验证生产数据库权限与持久化。

现有检查入口为 `node work/qa-all.js`，目前有以下限制：

- 它会执行构建；构建失败可能留下部分生成文件。请在独立工作副本中运行。
- 浏览器测试需要本地 HTTP 服务和监听 `9223` 的 Chrome/Edge 调试实例。部分脚本还需要 Node.js 的 `fetch` 和 `WebSocket` 全局对象。
- 测试清单引用的 `work/e2e-fix-resagain.js` 和 `work/e2e-fix-phint.js` 未包含在当前快照中。
- 未检测到浏览器调试环境时，脚本会跳过浏览器测试并返回失败状态，不能视为全量测试通过。
- 部分浏览器测试会清空测试站点的 `localStorage`。必须使用专用测试配置，避免操作真实学习进度。

`work/release.js` 会提交并推送更改，包含历史发布环境约定。它不是本地预览命令。当前 Pages 工作流会在 `main` 收到推送后触发部署。

## 学习数据与云同步

未登录时，学习进度保存在当前浏览器中。清理站点数据、更换浏览器或更换访问地址后，不应假定原有进度仍可用。建议先通过「数据管理」导出 JSON 备份。新版使用每页面独立保存日志防止标签页覆盖；日志和合并信息会占用额外存储。空间不足时会提示并暂留本页未保存进度，请导出或恢复存储后重试，勿刷新或关闭页面。长期日志压缩仍待后续优化。

登录后，代码支持向 Supabase 同步进度。本地缓存按账号隔离；访客数据不会自动混入新账号，可通过导出、登录目标账号后导入来迁移。请先备份并确认目标账号。同步是否可用取决于后端状态、认证与访问规则；v11.9.1 使用隔离模拟验证账号切换、合并、冲突和断网恢复，没有使用真实账号验证后端持久化或访问规则。更新后请刷新其他已打开的旧版标签页，避免旧客户端继续使用旧合并协议。自行部署时需要配置自己的后端和访问策略。

## 参与维护

欢迎通过 Issue 描述问题、使用场景和改进建议。报告缺陷时请提供页面入口、操作步骤、预期结果、实际结果及浏览器版本；不要上传登录凭据或含个人信息的学习备份。

提交功能修改时，请附上对应的验证结果。涉及答题记录、导入导出或进度合并的修改，需要检查旧进度兼容性和重复导入。涉及学习内容时，请同时提供来源与授权信息。

## 许可

本项目维护者拥有权利的原创程序代码及其技术说明采用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)（SPDX：`LicenseRef-MITNC-1.0`）。在保留版权与许可声明的前提下，除 Anthropic, PBC 及其关联方、员工与相关爬虫/模型外，其他人可按类 MIT 条款使用、修改和商业使用。注意：MITNC-1.0 属于 source-available 自定义许可，不是 OSI 认证的标准开源协议。

**词库、词书、释义、例句、词根说明等学习内容不纳入本次 MITNC-1.0 授权。** 这也包括嵌入 JavaScript、JSON 或 HTML 的学习内容。第三方软件依赖保留其原有许可。

来源登记、适用范围和待核实事项见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。目前不能将包含所有词表和依赖的整个仓库描述成“全部 MITNC-1.0”或“所有素材均可商用”。
