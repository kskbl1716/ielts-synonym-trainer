# 许可范围与内容来源

整理日期：2026-10-21；许可说明于 2026-12-23 同步为 MITNC-1.0。本文依据当前仓库文件登记来源，区分维护者的原创代码授权与学习内容、第三方依赖的许可。本文不替代第三方的许可文本，也不证明已有内容均已获得再分发授权。

## 原创代码的 MITNC-1.0 授权

[LICENSE](LICENSE) 适用于维护者拥有相关权利的原创程序代码及其技术说明，例如页面交互逻辑、样式、构建和验证脚本。该授权不增加非商用等使用限制。

本次授权不包含以下内容：

- 学习数据与素材，包括词条集合、释义、例句、同义词说明、词根词缀说明及其编排。无论其标注为自有、汇编或第三方来源，均不因本次代码授权而获得 MITNC-1.0 许可。
- 第三方软件及其打包内容。
- 第三方名称、标识及其他不属于维护者的权利。

文件扩展名不决定许可范围。`words.js`、`outputs/words.js`、`work/dict-data.js`、`work/*words.js`、词表分片、`work/rootdata*.js` 和 `work/synnote.js` 中的学习内容不受本项目 MITNC-1.0 授权覆盖。`work/app.js`、`work/books.js` 和 HTML 中嵌入的学习内容同样排除；其中可分离的原创程序逻辑按代码许可处理。

The MITNC-1.0 (MIT + NO CLAUDE) grant covers only original application code and its technical documentation owned by the maintainer, and excludes Anthropic, PBC and its affiliates, crawlers, and models. It does not relicense vocabulary datasets, educational content, or third-party software. These exclusions also apply when content is embedded in JavaScript or HTML. A public repository or a source label is not, by itself, evidence of redistribution permission.

## 词书来源登记

下表转录 [work/books.js](work/books.js) 中的来源和许可标注，**不是本次对上游授权的确认**。当前文件没有为每个来源提供完整的版本、原始许可文本、授权范围及逐条来源对应关系。使用或再分发这些内容前，需要完成相应核实。

| 词书 | 仓库登记的来源 | 仓库原有许可标注 | 本次处理 |
| --- | --- | --- | --- |
| 内置词库 | 自有 | 自有 | 不纳入本次 MITNC-1.0 授权；内容权属与后续许可另行确认。 |
| 真题高频 | `chunsi-w/ielts-vocab-cloudflare` | MIT | 待核实具体版本、原许可文本及学习内容的适用范围。 |
| 听力拼写 | `yuqingsong71/IELTS-listening-vocabulary` | 公开仓库无 LICENSE；事实性词表及本站加工 | 当前记录不足以确认再分发授权，不按 MITNC-1.0 授权处理。 |
| 雅思真经 | `hefengxian/ielts-vocabulary` | MIT | 待核实具体版本、原许可文本及学习内容的适用范围。 |
| 学术词汇 AWL | Coxhead，惠灵顿维多利亚大学 | 开放教育免费使用 | 待核实原始使用条款；该标注不等于 MIT。 |
| Band 9 高分表达 | `learning-zone/ielts-materials` | MIT | 待核实具体版本、原许可文本及学习内容的适用范围。 |
| 牛津基础词 | OUP Oxford 3000 | 需署名、非商用 | 原标注待核实；不纳入 MITNC-1.0，不承诺商业使用许可。 |
| NAWL 学术新词 | Browne、Culligan、Phillips；`newgeneralservicelist.org` | 开放学术词表、需署名 | 待核实完整条款与再分发条件。 |
| 口语话题词 | 按雅思口语高频话题汇编 | 自有 | 不纳入本次 MITNC-1.0 授权；内容许可另行确认。 |
| 剑桥 18–20 话题词 | 按高频话题汇编，原标注为非抓取原文 | 自有 | 不纳入本次 MITNC-1.0 授权；不据此推定与出版社有关联或背书。 |
| 写作图表词 | 按 Task 1 图表语言汇编 | 自有 | 不纳入本次 MITNC-1.0 授权；内容许可另行确认。 |
| 口语 Part 2 专题 | 按六类口语话题汇编 | 自有 | 不纳入本次 MITNC-1.0 授权；内容许可另行确认。 |
| 学术短语动词 | 按学术短语动词汇编 | 自有 | 不纳入本次 MITNC-1.0 授权；内容许可另行确认。 |
| 写作议论文（`task2`） | 2026-12-05 新增词书分片 | 待补充核实 | 不纳入本次 MITNC-1.0 授权；来源与许可待补录。 |
| 阅读高频（`reading`） | 2026-12-05 新增词书分片 | 待补充核实 | 不纳入本次 MITNC-1.0 授权；来源与许可待补录。 |

## 新东方雅思词书与本次补充（2026-10-25）

- 原书单元与词序来自用户当时提供的目录，经 WordCatcher 2026-09-19 转换。现从 [WordCatcher v0.16.0 公开包](https://github.com/kskbl1716/word-catcher-releases/releases/tag/v0.16.0)提取雅思部分，保留 50 单元、3540 词的编排。转换资源整体 SHA-256 为 `3de5ec75b919ca8d42c9b2ff2ecd7bb34a8234b91f42e4054fdb6481238b6f2d`。本仓库不保存原始 HTML 或另一册四级内容。
- 基础内容沿用已提取的词书字段；新编 123 条英文释义与 175 条例句，见 `work/new-oriental-definitions.tsv` 和 `work/new-oriental-examples.tsv`。24 组近义表达的限定义项、证据和本站编写例句见 `work/new-oriental-reviewed.json`。模型复核不等于独立人工编辑验收。
- 近义词集合的核对依据为 [Princeton WordNet 3.0](https://wordnet.princeton.edu/)。保存其[完整许可](work/licenses/WordNet-3.0-LICENSE.txt)，生成的两份 `words.js` 也保留许可正文。数据镜像下载自 [NLTK 数据包](https://github.com/nltk/nltk_data/blob/gh-pages/packages/corpora/wordnet.zip)。未把上下位关系、相近词形或全部关联词自动导入为同义词。
- 仅追加词条的难度使用 [hermitdave/FrequencyWords 2018 英语词频](https://github.com/hermitdave/FrequencyWords/blob/master/content/2018/en/en_50k.txt)排名，沿用本站阈值；旧词难度不变。其内容按 [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) 提供，此项派生字段保留该许可。来源文件哈希保存在导入记录中；未将其内容误标为代码的 MITNC-1.0 许可。
- refurbishment 和 ingest 的音标分别参照 [Cambridge refurbishment](https://dictionary.cambridge.org/dictionary/english/refurbishment) 与 [Cambridge ingest 发音](https://dictionary.cambridge.org/us/pronunciation/english/ingest)核对。未复制音频、网页或其整段释义。
- 原词书、目录编排与原有释义保留各自来源条款，不受本项目代码 MITNC-1.0 授权覆盖。旧包中的资源审核登记不自动扩展为新网站的转载范围；本地接入不表示已经发布，也不构成独立版权认证。

## 第三方软件

仓库包含 `supabase.js` 和 `outputs/supabase.js`。它们属于第三方 SDK，不是本项目维护者的原创代码。`work/build.js` 注释将版本标为 `2.112.3`，但当前公开快照缺少构建所需的 `work/supabase.js`，且未发现随上述打包文件保存的独立许可文本。

本次没有核实该打包副本与上游发行物的一致性，也没有完成传递依赖的许可清单。后续应核对来源、固定版本，并补齐对应版权与许可声明。添加本项目的 MITNC-1.0 文件不替代这一步。

## 后续补充方式

新增或更换学习内容时，请记录来源地址、版本或取得日期、适用许可文本、署名要求和内容对应范围。如果无法确认授权，应先明确授权或使用来源清晰的替代内容；不要仅因来源仓库公开就将内容标为 MITNC-1.0。

可以通过 [GitHub Issues](https://github.com/kskbl1716/ielts-synonym-trainer/issues) 提供来源或权属更正。请描述相关文件和条目，不要上传个人学习备份或其他私有资料。
