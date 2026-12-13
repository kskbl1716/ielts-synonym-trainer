# 雅思网站性能与存储可复现基线报告

- 采集时间：2026-12-13T09:03:45.122Z
- Git Commit：`e527f9a`
- 主机环境：darwin 27.3.0 / arm64 / Node v24.21.0 / Apple M5
- 测试条件：无头 Chrome 独立临时配置目录，屏蔽外部统计/Supabase/iCIBA 域；本地静态回环服务器（`0 ms` RTT，支持 gzip）与 CDP 合成 Slow-4G（`1.6 Mbps / 750 Kbps / 150 ms RTT`）。注意：冷/热/离线三行复用同一浏览器渲染器进程（`JS Heap` 仅作参考，精确内存对比看独立上下文）；真机移动端表现需实机补充，不由此推算。

## 1. 静态产物体积基线

| 文件 | 原始体积 | Gzip (level 9) |
| --- | ---: | ---: |
| `index.html` | 440.4 KB (450964 B) | 117.9 KB (120703 B) |
| `sw.js` | 4.7 KB (4840 B) | 1.7 KB (1769 B) |
| `daily.json` | 0.4 KB (360 B) | 0.3 KB (289 B) |
| `icon.svg` | 0.8 KB (817 B) | 0.4 KB (454 B) |
| `manifest.webmanifest` | 0.6 KB (565 B) | 0.4 KB (403 B) |
| `assets/dict.json` | 9.5 KB (9744 B) | 3.7 KB (3836 B) |
| `assets/lex-index.json` | 231.8 KB (237346 B) | 55.8 KB (57123 B) |
| `assets/supabase.js` | 206.9 KB (211907 B) | 53.0 KB (54254 B) |
| `assets/book-*.json (16 shards total, lazy)` | 3383.0 KB (3464195 B) | 1194.3 KB (1222964 B) |
| **首屏冷启动核心资源合计** | **440.4 KB** | **117.9 KB** |

## 2. 冷启动 / 热启动 / 离线启动 / Slow-4G 合成基线

| 场景 | FP (ms) | FCP (ms) | DCL (ms) | Load (ms) | 真实网络传输 (KB) | Layout / RecalcStyle | JS Heap (MB) | 清单/已载词数 | 报错 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 冷启动（本地回环 gzip） | 260 | 260 | 187 | 228 | 121.5 | 18 / 29 | 1.48 | 8103 / 0 | 0 |
| 热启动（SW 已激活） | 36 | 36 | 22 | 27 | 0.0 | 19 / 32 | 2.02 | 8103 / 0 | 0 |
| 离线启动（CDP offline） | 24 | 24 | 22 | 27 | 0.0 | 19 / 32 | 2.14 | 8103 / 0 | 0 |
| 冷启动（CDP Slow-4G 合成 gzip） | 228 | 228 | 763 | 790 | 120.9 | 20 / 25 | 1.49 | 8103 / 0 | 0 |

## 3. 真实浏览器 `localStorage` 保存耗时与配额压测（含 200 词自定义词书）

| 已学词数 $N$ | 状态 JSON (KB) | 写后 `localStorage` (UTF-16 MB) | 成功 / 失败次数 | `progressDirtyPending` | P50 (ms) | P95 (ms) | Max (ms) |
| ---: | ---: | ---: | :---: | :---: | ---: | ---: | ---: |
| 100 | 84.4 | 0.03 | 10 / 0 | false | 0.4 | 1.6 | 1.6 |
| 1500 | 918.9 | 0.03 | 10 / 0 | false | 1.4 | 3 | 3 |
| 3000 | 1805.0 | 0.03 | 10 / 0 | false | 2.6 | 4.2 | 4.2 |
| 5000 | 2976.5 | 0.03 | 10 / 0 | false | 4.4 | 6.3 | 6.3 |

## 4. 关键交互与双标签并发核验

- 视图切换 wallMs：learn=6.1 ms（DOM=2472），flash=3.3 ms，practice=285.5 ms，stats=13.3 ms，settings=4.1 ms
- 词库搜索 `alleviate`（含 200 ms 防抖）：260.8 ms，命中卡片 2
- 双标签页并发同词（`thesis` 各 5 次 + 异词各 1 次）：passed=true，thesisSeen=10，dailyCount=12

