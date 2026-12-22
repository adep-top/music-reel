# 手写体第三片 · 频次依据与 N 拐点分析（v3.52 / P2-36③）

> 记录时间：2026-12-22。前置：v3.50.1 已上线（线上 `sw.js md-v7`）；v3.51 贴纸分档评估否决（`2ecffa9`）。
> 目标：在「一个字形都不掉系统字体」的前提下，把 v3.44 的两片（常用片 451,744B 永远下 + 扩展片 422,696B 按需）再切成**热片（超高频 N，永远下）+ 次高频片（range 按需）+ 扩展片（range 按需）**，明显压低首屏字体字节。热/中划分必须有真实频次依据，不允许按 GB2312 顺序或笔画数冒充频次。

## 1. 频次来源与可达性记录

### 1.1 Jun Da《现代汉语单字频率列表》——不可达，未采用

命令（2026-12-22 复测 3 次）：

```bash
curl -s -o /dev/null -w "%{http_code} time=%{time_total}s exit=%{exitcode}\n" --max-time 8 \
  "https://lingua.mtsu.edu/chinese-computing/statistics/char/download.php?Which=MO"
```

结果：`http=000`，`time=1.56–8.0s`，`curl exit 60`（SSL 校验失败 / 连接不可达）。**未采用**，也未用 GB2312 顺序、笔画数等「无频次依据」的顺序替代。

### 1.2 wordfreq（PyPI 可达）——主频次源

- 包：`wordfreq` **3.1.1**（PyPI https://pypi.org/project/wordfreq/ ；源码 https://github.com/rspeer/wordfreq ）。
- 许可：**代码 Apache-2.0**；内置频次语料派生自 OpenSubtitles / Wikipedia 等，**CC-BY-SA 4.0**（attribution 随本项目备注：语料归属原贡献者，本项目仅使用其派生的单字频次排序）。
- 安装在临时 venv（不进仓库、不进 `node_modules`）：

```bash
python3 -m venv /tmp/wfenv && /tmp/wfenv/bin/pip install wordfreq jieba
/tmp/wfenv/bin/python scripts/build/gen-hand-freq.py
```

- 口径：`wordfreq.get_frequency_dict('zh')` 每个 token 按字符累加——单字频次 = 含该字 token 的频次之和；CJK 范围 `U+4E00–U+9FFF`，降序；`cumPct` = 累计频次 / 全部 CJK 字频之和。取 top 5000。

### 1.3 交叉校验（证明「按频次切」不是单源噪声）

| 对照源 | 版本 / 规模 | top-2000 重叠率 | Spearman 秩相关 | 权重说明 |
|---|---|---|---|---|
| jieba `dict.txt` 词频按字累加 | jieba 0.42.1 | **0.9115** | **0.9134** | 强一致：独立词典词频，与 wordfreq 排序高度吻合，作主校验 |
| 仓库内中文语料（`docs/*.md`、`web/src/**/*.{js,vue,ts}`，76 文件） | 76 文件 | 0.6725 | 0.4801 | 小语料 + 项目文案偏向歌词/技术文档，弱相关，仅作旁证，不作为分片依据 |

前 20 字：`的是一在不人了有我国这为中个大们会他来和`。累计占比：rank 800 = **0.8802**、rank 1200 = **0.9403**、rank 1600 = **0.9680**。

### 1.4 派生产物

`scripts/build/data/zhfreq-wordfreq.json`（417.8KB，可入库；只存派生结果，原始语料不入库）：

- `chars[]`：`ch / rank / freq / cumPct`（top 5000）。
- `meta`：来源、wordfreq 版本、许可、URL、方法、生成命令、`payloadSha256`（对 `chars` 数组的紧凑 JSON 序列化做 SHA-256，可复算）、Jun Da 拒绝记录。
- `crosscheck`：jieba / repo 两组重叠率与秩相关。

## 2. 三片切分口径（`scripts/build/subset-hand-font.py`）

- 源：`public/marble-drop/fonts/ZCOOLKuaiLe-Regular.ttf`（1,514,968B，生成源，保留）。
- 扣除：TTF cmap 残留的 `0x00`（NULL，adv 0）/ `0x0D`（CR，无轮廓，pyftsubset 一律丢弃）两个非展示控制字符，不纳入切片并集。
- `covered` = TTF 展示字形 − 控制字符；`gb1` = GB2312 一级 ∩ `covered`。
- **热片** `ZCOOLKuaiLe-Regular.woff2`（文件名沿用，预热/预指向不变）：频次前 N ∩ `gb1` ∪ ASCII（0x20–0x7E）∪ 常用标点/全角数字/音乐符号；**无 `unicode-range`，永远下载**，是唯一 `preload` 与空闲预热目标。
- **次高频片** `ZCOOLKuaiLe-Mid.woff2`：`gb1 − 热片`；`unicode-range` 写回 `host.html` 的 `HANDFONT-MID-RANGE` 标记区。
- **扩展片** `ZCOOLKuaiLe-Ext.woff2`：`covered − 热 − 中`（GB2312 二级字 / 生僻字 / 全角符号）；`unicode-range` 写回 `HANDFONT-EXT-RANGE`。
- 三片 `unicode-range` 两两互斥、并集 = TTF 全部展示字形；`@font-face` 顺序 热→中→扩；`font-display: block` 保持。

## 3. N 档位实测表与拐点

每档用脚本 `--bands` 子集化到临时目录测字节，覆盖率用三类用例（字形以 TTF 为准过滤）：内置示例歌词（`demo.js` `DEMO_LYRICS`，32 distinct）、自动氛围歌词池（`autoLyrics.js` 字符串池，普通歌曲歌词代理）、生僻字串（魑魍魉饕餮缱绻龌龊旖旎瞭啰擩）。

| N | 热片 KB | 中片 KB | 扩片 KB | 三片总 KB | 示例歌词覆盖 | 自动歌词池覆盖 | 生僻字 |
|---|---|---|---|---|---|---|---|
| 800 | 84.4 | 362.0 | 412.8 | 859.2 | 59.4% | 74.2% | 0% |
| 1000 | 106.3 | 341.3 | 412.8 | 860.4 | 71.9% | 82.8% | 0% |
| **1200** | **129.2** | **318.6** | **412.8** | **860.5** | **84.4%** | **89.2%** | 0% |
| 1400 | 152.6 | 295.7 | 412.8 | 861.1 | 84.4% | 90.3% | 0% |
| 1600 | 176.0 | 272.8 | 412.4 | 861.2 | 90.6% | 93.5% | 0% |
| 2000 | 222.8 | 226.0 | 412.3 | 861.1 | 93.8% | 96.8% | 0% |

拐点观察：

- 扩片字节恒定 ~413KB（= GB2312 二级 + 生僻，不随 N 变）；热片每字约 0.11KB，中片随 N 增大线性让出字节。
- 自动歌词池覆盖率随 N 近似线性上升，直到 N=2000 才到 96.8%。
- 任务示例阈值「热片 ≤ ~90KB 且覆盖率 ≥98%」**任何档位都达不到**（98% 覆盖要 N>2000，热片 >220KB）；这里按拐点表权衡，不硬报达标。

**最终 N = 1200**，理由：

1. 热片 **129.2KB**（vs v3.44 常用单片 451.7KB，**−71.3%**），首帧永远下载的字体字节大幅下降；
2. 自动歌词池覆盖 **89.2%**——普通歌曲歌词里约九成字落在热片，中片/扩片只在遇到排名 1200 以后的字时按 range 懒加载；
3. N=800 热片虽 84KB，但池子覆盖仅 74.2%（超四分之一常用字要拉中片）；N≥1400 覆盖只多 1.1–4.3pct，热片却多 23–94KB，边际收益递减；
4. 示例歌词（32 distinct）覆盖 84.4%，落在中片的 5 字为 吹(1528) / 窗(1512) / 慢(1158) / 柔(1770) / 滴(2041) / 敲(2075)，首帧后由中片补齐，`font-display: block` 期间不出现回退字形闪烁。

## 4. 最终产物字节（N=1200，本地磁盘）

| 片 | 文件 | 字节 | 字形数 | range |
|---|---|---|---|---|
| 热片 | `ZCOOLKuaiLe-Regular.woff2` | **132,268B（129.2KB）** | 1340（1200 CJK + ASCII + 标点） | 无（永远下） |
| 中片 | `ZCOOLKuaiLe-Mid.woff2` | **326,236B（318.6KB）** | 2555 | `HANDFONT-MID-RANGE` |
| 扩片 | `ZCOOLKuaiLe-Ext.woff2` | **422,516B（412.6KB）** | 3156 | `HANDFONT-EXT-RANGE` |

对比 v3.44 旧两片：常用片 451,744B + 扩展片 422,696B。常规作品首帧字体阻塞字节：451,744B → **132,268B**（−319,476B，**−70.7%**）；中片/扩片为首帧后按需。

## 5. 本地实测（dev 5173，52 拍示例，冷 context ×3，`serviceWorkers:'block'`）

字体请求链（response 事件口径；字体在引擎 iframe 内加载，主帧 performance 条目不全）：

| 跑次 | buildMs | stageMs | 热片 @起始 | 中片 @起始 | 扩片 |
|---|---|---|---|---|---|
| 1 | 244 | 236 | 132,268B @195ms | 326,236B @2377ms | 未请求 |
| 2 | 250 | 242 | 132,268B @136ms | 326,236B @2271ms | 未请求 |
| 3 | 243 | 235 | 132,268B @145ms | 326,236B @2292ms | 未请求 |

- 热片首次由 `host.html` preload 发起（136–195ms）；场景 `document.fonts.load` 在贴字前再取一次（缓存命中，0 字节重取）。
- 中片在出现中片字（吹/窗/柔/滴/敲）时由 `document.fonts.load` 触发，贴字前 `await fontReady`，不会出现「字形晚于入画时刻」。
- 示例歌词无扩片字，扩片未请求。

### 生僻字用例（不掉系统字体 + 宽度一致）

用例串：`魑魍魉饕餮缱绻龌龊旖旎瞭啰擩`（11 个 GB2312 二级字 + 3 个非 GB2312 CJK，全部落扩片）。在真实引擎 `host.html` 上下文加载扩片后 160px 渲染：

- 扩片 `ZCOOLKuaiLe-Ext.woff2` 422,516B 被请求；
- 14 字 BallHand 测量宽度均 **147.2px** = TTF advanceWidth 920 / upm 1000 × 160，**与全量 TTF 宽度差 0**；
- 系统回退字体（Kaiti SC）同字宽 160px（满 em），与 BallHand 不同，证明渲染用的是切片字形而非系统字体；
- 截图：`output/bench/rare-char.png`（无豆腐块，站酷快乐体手写风格一致）。

`--check` 四断言（不写文件，失败非零退出）：①三片并集 == TTF 展示字形；②range 两两互斥；③每个 range 与对应 woff2 实际字形集合一致；④逐字宽度与全量 TTF 一致（每片抽样 ≥20 字 + 生僻字串，fontTools 读 hmtx 比 advanceWidth）。

## 6. 线上实测（发布后，`serviceWorkers:'block'` + 新 context 绕 SW 真冷启动 ×3）

- curl 部署校验：`sw.js` = `md-v8`；热片 132,268B @0.154s、中片 326,236B @0.275s、扩片 422,516B @0.685s 均 200。
- 冷启动 ×3：`buildMs 1566/1755/1953`、`stageMs 1346/1553/1743`、`pickMs 200/191/197`；热片 @522–675ms 首下，中片 @3.90–4.16s 按需，扩片未请求；`hits 81`、`sections 3`、`camShift 3.16` 不变。
- `patrol:prod:quick` 全绿：functional 35 PASS / 0 FAIL、errors 0；capture 21 图、errors 0、overflow 0；走查数据已清理（0 失败）。
- 对照基线：首帧永远下载的字体单片 451,744B → 热片 132,268B（−319,476B，−70.7%）；中/扩片仍 range 按需，未进首帧关键路径。

## 7. 风险与限制

- 中片/扩片仍是首帧后按需的 ~319KB / ~413KB；生僻字歌曲会多一次懒加载（与 v3.44 同语义，未恶化）。
- 频次表基于 wordfreq 通用语料；歌词口语化/方言/造词不在 top 5000 的字会落中/扩片，不会掉字（并集 = TTF），只是多一次按需请求。
- 换字体、升级字库、调整 N：必须重跑 `scripts/build/subset-hand-font.py --hot 1200` 与 `--check`，并递增 `public/sw.js` 的 `CACHE_VERSION`。
