# 巡检等待谓词普查与反证（P2-46 / v3.67）

> 范围：`scripts/verify/*.mjs` + `scripts/review/*.mjs` 全部 `waitForFunction` / `locator.waitFor` / `waitForURL` 等待谓词。
> 任务：巡检等待谓词不得把「空态 / 加载态文案」当数据就绪判据；空态只能作为「确实 0 条」的结论；就绪判据必须同时满足「路由已切换」+「数据就绪」。
> 边界：本轮只改 `scripts/**` 与文档；未动 `web/src/*`、`public/marble-drop/*`；`CACHE_VERSION` 维持 `md-v11`；未发布。

## 1. A9 历史偶发失败的真实机制（复核 v3.66 归因后重写）

### 1.1 v3.66 两条被否决的结论

1. **「页脚『源码已开源』含『空』字被误命中」——事实错误，已删除。**
   `web/src/App.vue:151` 页脚原文为「由 adep 驱动 · 源码已开源 · 运营后台」，**没有「空」字**。dev 复测：`#/gallery` 在 `domcontentloaded` 后约 100ms，`document.body.innerText` 仅 196 字，对 `/没有|未找到|暂无|空/` **零命中**。v3.66 文档与提交信息中所有「页脚 空 误命中」的表述均不成立，本版已全部移除。
2. **v1 反证 harness 无效。** 旧谓词 `oldPredicate()` 返回的是对象 `{cards, hitCards, hitRegex, matched}`；`page.waitForFunction` 把非空对象判为 truthy，**第一次轮询就返回**（v1 记录的 `waitedMs=133ms` 是「没等」，不是「提前命中」），`evidence.json` 的命中说明是倒填的。v2 harness 已改为真实函数 + arg、谓词返回布尔（见 §3）。

### 1.2 前端实际结构（`web/src/pages/Gallery.vue`，只读核对）

- `const loaded = ref(false)`（13 行）；`load()` 里 `videos.value = (await api.videos.list()).videos || []`，`finally { loaded.value = true }`（34–45 行）。
- 模板 `v-else-if="loaded"`（170 行）之后才渲染工具栏 / 两种空态 / `.g-card` 网格。`loaded=false` 期间模板**什么都不渲**，空态面板在响应到达前不可能出现——「空态提前渲染」这条假设同样不成立。
- 两种空态文案不同：`v-if="!videos.length"` → h3「还没有作品」；`v-else-if="!filtered.length"` → h3「没有匹配的作品」；工具栏 `<span class="toolbar-count">共 {{ filtered.length }} 个作品</span>`。
- 没有 `data-ready` / `data-loaded` 之类 DOM 就绪标记。

### 1.3 真因：跨页残留 DOM + 导航门槛选择器不具路由特异性

两条叠加（本地确定性复现，见 §3 s1）：

1. **上一页残留文案被整页正文正则命中。** 旧编排台 `Editor.vue:1262` 常驻 `<kbd>空格</kbd>播放 / 暂停`。从 legacy 切到 `#/gallery` 时，旧页 DOM 尚未卸载，旧 A9 谓词的单字 `空` 扫整页正文，被残留「空格」的「空」提前命中。
2. **宽选择器在上一页未卸载时就判定「新页就绪」。** v3.66 之前 `ROUTE.gallery = '.g-card, .gallery-root, .page-root, #app'`——`.page-root`（Home / Composer / Gallery / Editor 都有，`Gallery.vue:157`）和 `#app`（`index.html` 就有）在任意页面都成立；`ROUTE.home` 的 `.topbar` 同理。`gotoReady` 因此可能在上一页 DOM 上就返回，根本没等到 gallery 挂载。

**复现序列**（dev 5173，`page.route` 延迟 `GET /api/videos` 3s）：

- 先在 `#/editor-legacy/<id>`（访客 localStorage key `music-reel-visitor-id`）停留 2.5s，body 命中 `空`，上下文 `…6 / 36 片已就位⏎节拍已对齐 · 52 拍⏎空格⏎播放 / 暂停⏎R⏎从头重播…`；
- 再 `location.hash = '#/gallery'`，只等 `.g-card, .gallery-root, .page-root, #app` → **25ms 即返回**；
- 紧接着跑旧谓词 → 命中 `word='空', text='空格', owner='kbd'`，`cards=0` → **假红**；随后数据到达、关键词过滤后才读到「没有匹配的作品」。

这解释了为什么纯 gallery 冷启动复现不出：冷启动没有可命中的残留节点；必须走「editor-legacy → gallery」跨页序列。

### 1.4 与历史失败轮的吻合

失败轮 `output/patrol/20261223-010021/patrol-functional.json` 明细 `{total:0, filtered:0, emptyHint:["没有匹配的作品"]}`——hint 是「没有匹配的作品」（过滤后无结果），不是「还没有作品」（真 0 条）；现场截图 `patrol-gallery-empty.png` 计数 tab 显示「全部 3 / 草稿 3」，证明响应实际返回了 3 条，只是测量时刻旧页残留尚未卸载、卡片尚未渲染。与 §1.3 的跨页假红路径一致。

### 1.5 P2-47 复核：composer → gallery 导航取证（v3.68 / 第 74 轮）

**待查问题**：P2-46 后观测到「音乐台切作品库 8ms 早返回」，并有一条「画廊 60s 没挂载」的历史记录。本轮先运行时取证，再决定是否改产品。

**取证方法**（脚本 `output/p2-47/probe.mjs`，证据 `output/p2-47/evidence.json`，均不入库）：切页后每 15ms 采样 `{t, hash, h1 文本数组, hero, legacyBar, dropPage, upTitle, cards, toolbar, dialogs}`，采样 1.5s；覆盖 hash 直改 ×3、真实点击顶栏「作品库」×3、上传在途、草稿未生成、非空作品库共 5 类场景。

**运行时结论：判定 (b) —— 仅 harness / 门槛选择器问题，非产品 bug。**

1. **真实点击在所有被测状态下都真跳转**：音乐台点顶栏「作品库」后，hash 命中 `#/gallery` 与 h1「作品库」挂载的实测时序（3 次点击）：hash 79/95/93ms，作品库挂载 287/302/303ms；上传在途（状态「上传中…」）点击后 hash 45ms、挂载 271ms；草稿未生成 hash 75ms、挂载 302ms；非空库 hash 76ms、挂载 286ms、cards 1（与 API 条数一致）。全程 `dialogs=0`，无确认弹窗、无静默拦截。
2. **仓内无路由守卫**：`router.js` 仅 `afterEach`（清 toast / 滚顶），无 `beforeEach/beforeResolve`；Composer/Editor 无 `beforeRouteLeave`；运行时未捕获到 `dialog` 事件。
3. **「60s 没挂载」是探针用错标记**：`.search-box` 在工具栏内（`Gallery.vue:177`），工具栏 `v-if="videos.length"`（183 行），空作品库时永不渲染；空库访客下用 `.search-box` 当「页面已挂载」判据必然 60s 超时。实测空库 h1「作品库」在 230–300ms 即挂载，与卡片数无关。
4. **8ms 早返回真因**：宽选择器 `.page-head h1` 在 Composer（`Composer.vue:461` h1「音乐台」）与 Gallery（`Gallery.vue:160` h1「作品库」）都存在；跨页瞬间上一页 DOM 未卸载，残留 Composer h1 在 15–20ms 即被命中，而唯一文本匹配「作品库」要 213–303ms。逐帧序列（点击 run 1）：t79 hash 已 `#/gallery` 但 h1 仍「音乐台」（残留窗口 ~190ms），t287 才换成「作品库」。

**处置**：就绪标记收紧为「路由唯一且与数据无关」——`ROUTE.gallery` 选 `.page-head h1` + 文本「作品库」双条件；不用 `.search-box`（数据相关）；`ROUTE.legacy` 去掉 Editor/Drop 共享的 `.stage-col`。

## 2. 普查口径与分类

- **A 类（必须改）**：拿空态 / 加载态文案或宽泛正则当「数据到了」的就绪门槛，或导航门槛选择器取全局节点 → 改为「先确认路由已切换（hash / URL 正则）+ 接口响应 / 明确的数据就绪字段（`__dropTiming.*`、`__dropAuto` 等真实信号）+ 目标元素就绪」。
- **B 类（保留，说明理由）**：谓词本来就是**断言**某个 UI 状态 / 结果竞态（按钮 `disabled`/`enabled`、媒体 `readyState/currentSrc`、`a[download]` 或「导出失败」分支、真实字段、URL hash、元素计数），不是就绪门槛。

### 2.1 A 类（已改）

| 文件:行 | 改前判据 | 可能假绿 / 假红场景 | 改后判据 |
| --- | --- | --- | --- |
| `scripts/review/functional.mjs:250`（A9，新块 240–292） | `.g-card` 数 > 0 或整页正文命中 `/没有\|未找到\|暂无\|空/`；命中后 `sleep(500)` 读 `total` | 跨页残留 `<kbd>空格</kbd>` 的「空」在列表响应前误命中 → 提前返回；慢响应下 `total=0` 假红（§3 s1 复现） | ①**先确认路由已切到 gallery**（`gotoReady` 的 `expect` hash 正则命中）；②挂 `page.on('response')` 收集 `GET /api/videos` 列表响应（正则排除 `/api/videos/<id>` 与 `?id=`），`waitForResponse` 兜底；③解析响应体 `videos`，**响应拿不到 / 解析失败必须明确失败**（不静默退化成工具栏 / 空态出现）；④`waitForFunction` 等 DOM 卡片数 **== 响应条数**（数量稳定，不靠 sleep）；⑤过滤步等过滤态专属信号：`.toolbar-count` 匹配 `/共\s*0\s*个作品/` 或 h3「没有匹配的作品」；⑥响应 0 条给可读红「作品库列表返回 0 条：前置数据没建成或访客上下文不对」；收尾断言去掉单字「空」，只认「没有匹配的作品」；断言保留 `total>0 && filtered===0 && respConsistent && 空提示存在`，detail 增 `respCount/respConsistent` |
| `scripts/review/nav.mjs:13-19`（`ROUTE` / `gotoReady` / `reloadReady`，机制层） | `ROUTE.*` 选择器含 `.page-root` / `#app` / `.topbar` 等全局节点；导航只等选择器，不等路由 hash | 上一页 DOM 未卸载时全局节点恒在，`gotoReady` 拿旧页 DOM 当新页就绪；跨页残留文案随之进入后续判据 | `ROUTE` 改为 `{expect, selector}` 对象：`expect` 为 `location.hash` 正则，`gotoReady/reloadReady` **先等 hash 命中再等业务元素**；选择器收紧到路由专属标记——home `.hero-visual, .entry-card`；composer `.composer-layout, #up-title`；gallery `.page-head h1, .search-box, .gallery-grid`；legacy `.legacy-bar, .studio-bar, .stage-col`；drop `.drop-page`（均已 `grep` 核对真实 DOM 存在且非全局组件） |
| `scripts/review/functional.mjs:87`（`waitEditorReady`） | 整页正文命中 `/已就位\|已对齐\|片已排\|未进入排布/` | 编排台状态芯片之外，其它静态文案若含同词，会在芯片未出前误命中；语义与「芯片已给结论」脱钩 | 收窄到 `.stage-status .status-chip, .stage-status` 元素 `textContent` 再测同一组词；DOM 结构见 `Editor.vue:1246-1253`（`.stage-status > .status-chip`） |
| `scripts/verify/verify-ai-config-ui.mjs:104` | 整页正文命中 `/36\s*\/\s*36/` | 正文任何位置出现 `36/36`（如帮助文案、计数说明）都可能在编排台芯片未出前误命中 | 收窄到 `.stage-status .status-chip, .stage-status` 元素 `textContent` 再测 `/36\s*\/\s*36/` |
| `scripts/verify/verify-ai-config-ui.mjs:224` | 同上（弹窗内一键载入示例作品后） | 同上 | 同上 |
| `scripts/verify/verify-ai-config-ui.mjs:260` | 同上（移动端一键体验后） | 同上 | 同上 |

### 2.2 B 类（保留，理由：不是就绪门槛）

| 文件:行 | 判据 | 保留理由 |
| --- | --- | --- |
| `scripts/verify/drop.mjs:35` | `.drop-actions button.btn.primary` 存在且 `!disabled` | 按钮真实 DOM 属性（可点性断言），非文案 |
| `scripts/verify/drop.mjs:84` | `a[download]` 出现 **或** 正文「导出失败」分支 | 导出结果竞态两分支：成功下载链接 vs 明确失败文案；是结果断言，不是加载就绪 |
| `scripts/verify/auto-mv-e2e.mjs:40` | `location.hash` 匹配 `#/(drop|editor)/` | 路由落点信号，非文案 |
| `scripts/verify/drop-calib.mjs:40` | 按钮 `!disabled` + `window.__dropTiming` 存在 | 真实字段 + DOM 属性 |
| `scripts/verify/drop-calib.mjs:73` | `__dropTiming.buildSeq` 递增（> prev） | 明确建台序号字段 |
| `scripts/verify/drop-calib.mjs:78` | `__dropTiming.onsets > 0 && snapped > 0` | 明确起音 / 吸附字段 |
| `scripts/verify/drop-calib.mjs:114` | `__dropTiming.onsets > 0` | 明确起音字段 |
| `scripts/verify/drop-calib.mjs:245` | `window.__dropAuto().report` | 明确自动对位报告字段 |
| `scripts/verify/drop-calib.mjs:261` | `__dropAuto().abRuns > before` | 明确 A/B 跑次字段 |
| `scripts/verify/drop-calib.mjs:278` | `.thumbs figure` 元素计数 ≥ 7 | 预检抽帧结果元素计数 |
| `scripts/verify/drop-calib.mjs:338` | `.results li` 计数或 `.err` 元素 | 歌词检索结果 / 明确错误元素的结果竞态 |
| `scripts/verify/drop-calib.mjs:367` | `!!window.__dropTiming` | 明确引擎埋点字段 |
| `scripts/verify/drop-calib.mjs:377` | `__dropTiming.onsets > 0` | 明确起音字段 |
| `scripts/verify/verify-sticker-lazy.mjs:31` | `__dropTiming.buildSeq>=1 && hits>0 && rhythmResolvedAt` | 明确建台 / 命中 / 节拍字段 |
| `scripts/verify/verify-sticker-lazy.mjs:35` | iframe `contentWindow.__host.ready` | 明确宿主就绪字段 |
| `scripts/verify/export-twice.mjs:61` | `button.export-btn` `disabled === true` | 按钮真实 DOM 属性（禁用态断言） |
| `scripts/verify/export-twice.mjs:62` | `a.download-btn` href 变化 + 按钮 `enabled` | 下载链接 DOM 属性 / 状态 |
| `scripts/review/wav-repack-e2e.mjs:148` | `__dropTiming.rhythmResolvedAt && hits>0 && !.stage-mask` | 明确字段 + 遮罩元素存在性（负向守卫），非文案 |
| `scripts/review/wav-repack-e2e.mjs:199` | `.export-btn` 存在且 `!disabled` | 按钮真实 DOM 属性 |
| `scripts/review/wav-repack-e2e.mjs:269` | `<video>` `readyState>=2 && currentTime>0 && !paused` | 媒体真实播放状态 |
| `scripts/review/capture.mjs:151` | `__dropTiming.hits>0 && rhythmResolvedAt && !.stage-mask` | 明确字段 + 遮罩元素 |
| `scripts/review/drop-build-ab.mjs:65` | `__dropTiming.buildSeq>=1 && hits>0` | 明确字段 |
| `scripts/review/refresh-assets.mjs:94`（`waitStable`） | 遮罩 `.stage-mask` 不存在、无 `.toast-pill`、`document.fonts.status==='loaded'`、正文无加载态文案 | 物料稳定态守卫：文案正则是**负向排除**（出现即不算稳），不是「出现文案即就绪」的正向门槛；主信号是遮罩 / toast / 字体三要素。保留 |
| `scripts/review/refresh-assets.mjs:223` | `__dropTiming.hits > 0` | 明确命中字段 |
| `scripts/review/refresh-assets.mjs:236` | `__dropTiming.hits > 0` | 明确命中字段 |
| `scripts/review/drop-calib-sample.mjs:31` | `!!window.__dropTiming` | 明确埋点字段 |
| `scripts/review/drop-calib-sample.mjs:32` | `__dropTiming.onsets/snapped`（纯音乐分支 `onsets===0`） | 明确起音 / 吸附字段 |
| `scripts/review/drop-calib-sample.mjs:47` | `__dropAuto().report` | 明确报告字段 |
| `scripts/review/drop-calib-sample.mjs:68` | `.thumbs figure` 计数 ≥ 7 | 预检抽帧元素计数 |
| `scripts/review/drop-calib-sample.mjs:87` | `a[download]` 出现 **或** 「导出失败」分支 | 导出结果竞态 |
| `scripts/review/prod-e2e.mjs:121` | `__dropTiming.buildSeq>=1 && hits>0 && rhythmResolvedAt` | 明确字段 |
| `scripts/review/prod-e2e.mjs:168` | 同上 | 同上 |
| `scripts/review/prod-e2e.mjs:228` | `.export-btn` `!disabled` | 按钮 DOM 属性 |
| `scripts/review/prod-e2e.mjs:349` | `<video>` `readyState>=2 && currentTime>0 && !paused` | 媒体真实播放状态 |
| `scripts/review/prod-e2e.mjs:474` | `audio.currentSrc` 匹配直链 `https://adep.top/` | 媒体真实 `currentSrc` |
| `scripts/review/functional.mjs:445`（C8） | `__dropTiming.rhythmResolvedAt && !.stage-mask` | 明确字段 + 遮罩元素 |
| `scripts/review/functional.mjs:703`（E2 前置） | `.thumb-loading` 可见（`locator.waitFor`） | 断言瞬时加载提示出现，是结果断言，不是就绪门槛 |
| `scripts/review/functional.mjs:709`（E3） | `.g-card video` `src` 以 `blob:` 开头 | 媒体 src DOM 属性 |
| `scripts/review/functional.mjs:857`（F2） | `<video>` `readyState>=2 && currentTime>0 && !paused` | 媒体真实播放状态 |
| `scripts/review/functional.mjs:562`（C7） | 轮询 body 文本命中「不存在 / 已删除 / 未找到 / 无法打开 / 404」且不含 `36/36` | 跨访客隔离拒绝态的**结论断言**：预期终态就是「作品不存在」面板（`Editor.vue:1019` `.editor-error`）。保留；残余风险：chunk 加载失败 / 通用 404 页可能被误判为隔离拒绝，下一轮可把扫描收窄到 `.editor-error` 面板文本（本轮边界内未改） |

> 另有若干 `locator.waitFor({ state: 'attached/visible' })`（如 `functional.mjs:85/188/196/288/424/619/736/739`、`wav-repack-e2e` 等）均为元素选择器就绪，不扫正文文案，归入 B 类。

## 3. 反证记录（本地 dev server，列表接口 3s 延迟）

### 3.1 环境与方法

- 本地 dev `bun run dev`（`http://127.0.0.1:5173`，单实例，跑完关闭）；夹具访客 `p246visitor001`，跑完已 DELETE 清理。
- 反证 harness：`output/p2-46/harness.mjs`（v2，不入库）；旧谓词副本：`output/p2-46/old/a9-old-predicate.js`（v1 留存，其「页脚空」结论已作废，不引用）。
- v2 方法：`waitForFunction` 传**真实函数 + arg**，谓词返回**布尔**；命中详情用 TreeWalker 遍历文本节点，记录命中词、上下文、最内层文本宿主元素（owner 标签 / class），不靠猜。
- 四场景：①旧谓词 + 跨页序列（legacy → gallery）+ 延迟；②新谓词 + 跨页 + 延迟；③旧谓词 + 纯冷启动 + 延迟（sanity）；④新谓词 + 纯冷启动 + 延迟（sanity）。
- 产物：`output/p2-46/evidence.json`（verdict / 耗时 / 命中判据 / 卡片数 / 响应条数）+ 四张场景截图。

### 3.2 结果（`evidence.json` 摘要）

| 场景 | 谓词 | 跨页 | 接口延迟 | 等待耗时 | 读到卡片数 | 响应条数 | 命中详情 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| s1-old-cross-delayed | 旧（body 正则） | 是 | 3s | 17ms | 0 | — | `{word:空, text:空格, owner:kbd}`（残留编排台 `<kbd>空格</kbd>`） | **假红**：跨页残留被旧词表提前命中，`cards=0`，实际响应 2 条 |
| s2-new-cross-delayed | 新（路由先行 + 响应 + 条数一致） | 是 | 3s | 3294ms | 2 | 2 | 响应 `videos=2`，卡片数一致 | **绿**：等到响应后卡片数与响应条数一致 |
| s3-old-cold-delayed | 旧 | 否 | 3s | 3125ms | 2 | — | `detail: []`（冷启动无残留可命中） | 绿（数据快到时旧写法碰巧通过，不构成判据可靠；纯冷启动复现不出陷阱） |
| s4-new-cold-delayed | 新 | 否 | 3s | 3093ms | 2 | 2 | 响应 `videos=2`，卡片数一致 | **绿** |

- 截图：`s1-old-cross-delayed.png`（残留编排台画面，`kbd` 仍在 DOM 中）、`s2-new-cross-delayed.png`（2 / 草稿 2、共 2 个作品、两张卡片渲染完成）、`s3-old-cold-delayed.png`、`s4-new-cold-delayed.png`。
- 结论：旧写法在慢响应 + 跨页下把环境延迟 / 残留 DOM 误判成代码失败（假红）；新写法该等就等、该红才红，未放宽任何现有断言。

### 3.3 v1 反证为何不成立（修正记录）

v1 `oldPredicate()` 返回对象而非布尔：Playwright `waitForFunction` 对非空对象判 truthy，第一次轮询即 resolve（v1 记录的 133ms / 17ms 是「未等待」），`evidence.json` 的命中词与说明是事后倒填，不能作为「旧谓词提前命中」的证据。v2 已用真实函数布尔谓词 + TreeWalker owner 记录重做，s1 的 `17ms / cards=0 / owner=kbd` 才是可复核的命中事实。

## 4. 常驻回归 `verify:wait-predicates`

新增 `scripts/verify/verify-wait-predicates.mjs`（`bun run verify:wait-predicates`，已入 `verify:all` 浏览器段），dev 上跑「editor-legacy → gallery + 列表接口延迟 3s」，四条断言：

1. **反例旧判据陷阱复现**：旧谓词（原样反例副本，脚本注释标注「被 H21 否决的写法，不许挪到巡检脚本里」）在 <300ms 内命中且 `cards=0`，命中词 / owner 记录在案；
2. **新判据等到响应**：先收 `GET /api/videos` 响应体，再等卡片数 == 响应条数（`respCount>0`）；
3. **0 条可读红**：响应 0 条时走明确失败分支，给出可读原因（不留 `total=0` 哑红）；
4. **音乐台点作品库真跳转（v3.68 / P2-47）**：真实点击顶栏链接，先等 hash 命中 `#/gallery`，再等唯一标记 h1「作品库」挂载；断言无确认弹窗、无静默拦截。

实测（`output/verify-wait-predicates.json`）：

| 断言 | 实测 | 通过 |
| --- | --- | --- |
| ① 反例旧判据跨页残留命中 | `hitMs=16`（15–24ms 区间），`cards=0`，`detail=[{word:空, text:空格, owner:kbd}]` | ✓ 陷阱复现 |
| ② 新判据等到响应 | `respCount=1`，`cards=1`，一致 | ✓ |
| ③ 0 条可读红 | `respCount=0`，红：「作品库列表返回 0 条：前置数据没建成或访客上下文不对（GET /api/videos → videos=[]），total=0」 | ✓ |
| ④ 音乐台点作品库真跳转 | `hashMs=3`，`作品库挂载=211ms`，`cards=0`（空库），`dialogs=0` | ✓ 真跳转 |

## 5. 回归与边界

### 5.1 本地巡检（dev 5173，P2-47 `output/patrol/local-p247/`）

- **functional 35 PASS / 0 FAIL · errors 0**；A9 新判据实测 `total:2, filtered:0, respCount:2, respConsistent:true`（本地夹具条数）。
- **capture 21 图 · errors 0 · overflow 0**；3 项检查（drop wall 关卡/节拍/分段、editor 36/36、export formats）全过。
- 本地 prod-e2e export：本地无真实上传存储，不计入线上验收；`levelBuild` 中位 **10ms / 基线 20ms**。
- 回归：`verify:wait-predicates` 四断言通过；`verify:auto:e2e` 21/0；`verify:no-tts` 14/0；`verify:drop` 22 项、`verify:drop:calib` 32 项全过；`verify:all -- --no-browser` 通过；`verify:marble` 离线门通过；`verify:fast-song-guard` 通过。

### 5.2 线上巡检 `patrol:prod:quick`（`output/patrol/20261223-064419/`，总耗时 316.5s）

- **functional 35 PASS / 0 FAIL · errors 0**（138.3s，清理 8 访客 7 videos / 7 songs）；A9 线上实测 `total:3, filtered:0, respCount:3, respConsistent:true, emptyHint:["没有匹配的作品"]`。
- **capture 21 图 · errors 0 · overflow 0**（48.4s，清理 2 访客 2/2）。
- **prod-e2e export `ok=true` · errors 0**（124s：导出 32.7s / 上传 23.5s `direct-single` / 悬停 0.1s / 下载 66.3s；24.28MiB；`levelBuild` 中位 **10ms / 基线 20ms**，stage 子段判定正常；清理 1 访客 1/1）。
- `envLimited=false`；环境探测 three 691,648B / 790 KB/s（771.9 KB/s 口径）、index 271,840B / 22.6 MB/s。

### 5.3 快照与边界

- 慢歌 250 关离线快照 sha256 `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922`；本轮 `git diff -- web/src public/` 为空，快照输入未变，哈希基线不变。
- 未动 `web/src/*` / `public/marble-drop/*`；`CACHE_VERSION` `md-v11`；未 `publish`。
- 未改 `verify-points*` / `verify-invoices*` / points 相关脚本；未把 `networkidle` 加回导航主门槛（H20）；未放宽任何现有断言。

### 5.4 遗留

1. `verify-ai-config-ui.mjs` 已本地全流程实跑（`bun run build` + 静态 serve，`verify:ai-ui` 入口已补）：35 项断言 34 过、1 项环境相关失败——场景 2「尚未配置」状态条在本机站点级 env 已配置时不成立（状态条显示「站点统一 AI 音乐服务已启用」）；三处 `.stage-status` 收窄谓词（场景 1/4/5）均实跑通过 36/36 就位。场景 4 已用 mock 兜底未配置路径。跑完已清理本轮产生的 8 个本地访客（8 videos / 8 songs）。
2. 本地第一轮巡检出现一次 `ERR_NETWORK_CHANGED` + 动态 chunk 60s 超时（跨页残留无关，属瞬态网络 / chunk 拉取失败）；复跑消除。
3. 仓内无 250 关快照重算脚本（grep `snapshot` 仅命中 `verify-points-mp.mjs`）；本轮未动 `web/src`/`public`，快照基线沿用 `output/bench/snapshot-baseline.json`，哈希如上。

## 6. P2-48（v3.69 / 第 75 轮）：残余 `networkidle` 收口到统一导航

### 6.1 背景

H20/H21 收口后，`scripts/` 内仍有 18 处脚本自带 `page.goto(..., { waitUntil: 'networkidle' })`（`nav.mjs` 公共层除外；`refresh-assets.mjs:168` 仅为注释）。本轮全部改走 `scripts/review/nav.mjs` 的 `gotoReady` / `reloadReady`：`domcontentloaded` + `expect` 路由 hash 正则 + 路由唯一选择器；原靠 networkidle 隐式保证的数据/渲染就绪，由后续显式 `waitForSelector` / `waitForFunction` / `waitForURL` / `a[download]` 竞态断言顶上，断言不删、不放宽、不 catch 吞掉。

### 6.2 对照表

| 脚本 | 原 networkidle 位置 | 新导航判据（`expect` 路由正则 + 选择器） | 显式数据/渲染等待（原隐式就绪由谁顶上） |
| --- | --- | --- | --- |
| `verify-ai-config-ui.mjs` | L92 首页 `/#/` | `gotoReady` `ROUTE.home`：`/#\/?$`，`.hero-visual, .entry-card` | 后续 `heroDemo` 按钮可见断言 + `waitForURL(#/(drop|editor|editor-legacy)/id_)` + `waitForSelector('canvas')` |
| `verify-ai-config-ui.mjs` | L134 音乐台 `/#/composer` | `gotoReady` `ROUTE.composer`：`/#\/composer`，`.composer-layout, #up-title` | `.ai-status-bar` 文本断言；弹窗 `waitForSelector('.ai-dialog')` |
| `verify-ai-config-ui.mjs` | L193 reload | `reloadReady` `ROUTE.composer` | 刷新后 `.ai-status-bar` 仍为「AI 服务已配置」断言 |
| `verify-ai-config-ui.mjs` | L226 音乐台（场景 4） | `gotoReady` `ROUTE.composer` | `.ai-dialog` 自动弹出断言 + `.ai-demo-btn` 兜底入口 |
| `verify-ai-config-ui.mjs` | L262 音乐台（移动端） | `gotoReady` `ROUTE.composer` | `.ai-cfg-btn` 可见断言 + 弹窗宽度不溢出 |
| `verify-ai-config-ui.mjs` | L279 首页（移动端示例作品） | `gotoReady` `ROUTE.home` | `waitForURL` 落编排台 + `waitForSelector('canvas')` + 状态芯片 36/36 谓词 |
| `export-webm.mjs` | L21 首页；L23 旧编排台 `editor-legacy/:id` | home：`ROUTE.home`；legacy：`ROUTE.legacy`（`/#\/editor-legacy/`，`.legacy-bar, .studio-bar`，去掉跨页共享 `.stage-col`） | `waitForSelector('canvas')` + 节拍表轮询（`rhythm.sourceUrl`）+ `a[download=reel.webm]` 可见竞态 |
| `export-precise.mjs` | L30 首页；L32 legacy | 同 `export-webm`（home + legacy） | canvas + 节拍轮询 + `a[download=reel.<fmt>]` 可见 |
| `export-twice.mjs` | L25 首页；L27 legacy | 同 `export-webm`（home + legacy） | canvas + 节拍轮询；两次导出 href 变化竞态谓词 |
| `render-frames.mjs` | L19 首页 `/` | `gotoReady` `ROUTE.home` | 页面内 `engine` 动态导入； frostBg 等待由 evaluate 内 `for k<60` 轮询自等 |
| `verify-long.mjs` | L30 首页 `/` | `gotoReady` `ROUTE.home` | evaluate 内引擎构建/模拟/导出；导出 `a[download]` 竞态 |
| `verify-sticker-lazy.mjs` | L84 首页 `/#/` | `gotoReady` `ROUTE.home` | `ensureDemoVideo` 建夹具；drop 页 `waitReady`/`waitHost`/`ensure` 谓词（L86 起未动） |
| `auto-mv-e2e.mjs` | L28 上传音乐台 `/#/composer?mode=upload` | `gotoReady` `ROUTE.composer` | `.dz-file-name` 等待 + `one-click-mv` 可见断言 + 落编排台 hash 谓词 |
| `wav-repack-e2e.mjs` | L73 上传音乐台；L259 作品库 `/#/gallery` | composer：`ROUTE.composer`；gallery：`ROUTE.gallery`（`/#\/gallery`，`.page-head h1` 文本 ==「作品库」双条件，不用空库不渲染的 `.search-box`） | composer：上传/标题/歌词填写序列；gallery：`.g-card`（标题匹配）`waitFor visible` + 悬停 `readyState≥2` 谓词 |

### 6.3 选择器口径（H21 / v3.68 延续）

- 不用 `.page-root` / `#app` / `.topbar` 等全局节点；不用数据相关标记（`.search-box` 空库不渲染）。
- `ROUTE.gallery` 用 selector + 文本双条件（h1 文本 ==「作品库」），避免命中残留 Composer h1「音乐台」。
- 坏链接路径注意：`.editor-error` 存在时 `.legacy-bar/.studio-bar` 不渲染；走坏链接的脚本需先等 hash + 任一就绪标记，再断言错误面板，避免 `gotoReady` 60s 兜底超时。本轮无脚本走该路径。

### 6.4 导航兜底超时 bug 修正（返工）

`nav.mjs` 旧实现 `page.goto(url, { waitUntil: 'domcontentloaded' })` / `page.reload(...)` **没传 `timeout`** → 走 Playwright 默认 30s，而 `NAV_READY_TIMEOUT_MS=60000` 只作用于后面的 `waitForFunction`；60s 兜底在导航这一步根本没生效。现 `gotoReady` / `reloadReady` 把 `timeout` 显式传给 `page.goto` / `page.reload`。

### 6.5 waitUntil：DCL vs commit 实测对照（返工评估，未采纳 commit）

探针 `output/p248-probe/nav-throttle.mjs`（不入库），CDP `Network.emulateNetworkConditions` 15KB/s；两档站点各跑一次 `commit` / `domcontentloaded`：

| 站点 | waitUntil | home | composer |
| --- | --- | --- | --- |
| 静态 8787（打包产物，同线上形态） | commit | ok 70ms | ok 241ms |
| 静态 8787 | domcontentloaded | ok 64ms | ok 239ms |
| dev 5173 | commit | ✗ 选择器 60s 超时 | ✗ 选择器 60s 超时 |
| dev 5173 | domcontentloaded | ok 54.9s | ✗ 选择器 60s 超时 |

**结论：保留 `domcontentloaded` 默认，未采纳 commit。** commit 只等导航提交，60s 选择器预算被耗在等模块下载上；dev 限速下 home 选择器 60s 未就位，而 DCL 等脚本解析完再开始轮询。静态站点（prod 形态）两档均通过，差异不构成改门槛理由。localhost 吞吐 cap 偏松（H20 已记录），dev 限速结果属环境噪声，不据此判代码红。

### 6.6 静态站点真实脚本 + 脚本级 15KB/s 反证

#### 6.6.1 正常带宽基线（对照档，`bun run build && bun run serve`，8787，与线上同形态打包产物）

- `verify-ai-config-ui.mjs`：**36 ✓ / 0 ✗ / exit 0**（首页/音乐台入口、配置持久化、生成→编排台、未配置弹窗、移动端 36/36 片就位、控制台 0 报错）。
- `export-webm.mjs`：节拍 52 拍落库（`sourceUrl=true`），导出 **20.9s**（门槛 ≤45s），webm **19.1MB**（19,096,782B），errors none / exit 0。

#### 6.6.2 脚本级 15KB/s（不是导航探针）

限速注入在 `scripts/verify/browser.mjs`：`THROTTLE_KBPS`（>0 时给每个新页面挂 CDP `Network.emulateNetworkConditions`，download/upload throughput = kbps×1024、latency 20ms）+ 可选 `THROTTLE_STATS_FILE`（浏览器关闭时写实测字节数 / 资源数 / 速率）。**未设 env 时钩子完全不生效**：不挂 CDP、不监听事件，`launchBrowser()` 路径与本轮之前一致。实测在静态站点 8787 上跑两个真实迁移脚本，数字如下（断言不放宽、不 catch 吞错；失败项按 H20 记环境受限并给速率）：

| 脚本 | 通过 / 失败项 | 总耗时 | 超时类型 | 实测吞吐（CDP 采集） | 卡点与承诺门槛 |
| --- | --- | --- | --- | --- | --- |
| `export-webm.mjs` | 前置 5 步通过：home 导航、夹具歌曲/作品落库、legacy 导航、canvas 就位、节拍 52 拍（`sourceUrl=true`）；**失败 1 项**：`waitForSelector('a[download="reel.webm"]', 180000)` 180s 未就绪（链接 hidden，360 次轮询均未显） | 213s（180s 等待 + 33s 前置） | 选择器竞态超时（非导航超时） | 9,475,984B / 212.5s ≈ **43.6KB/s**（localhost cap 偏松，未达 15KB/s 严格值，H20 已记录） | **不承诺 15KB/s**。卡点：19.1MB 成片分片**上传**在限速上传下 180s 内传不完（成片 blob 读回走 `blob:` URL，不经网络下载，19MB 下载不构成阻塞）；按 19.1MB / 160s 估算上传需 **≥约 120KB/s**（该档未实测，为估算门槛） |
| `verify-ai-config-ui.mjs` | 两次限速运行均 **exit 1**、**0 ✗**；通过项随排队波动：运行 A **28 ✓**（场景 1–3 过，卡在场景 4「载入示例作品进编排台」）、运行 B **2 ✓**（卡在场景 1「一键体验示例作品」）；硬超时均为 `waitForURL(/#\/(?:drop|editor|editor-legacy)\/id_/, 15000)` 15s 未命中 | A 148.4s / B 45.3s | 导航 URL 等待超时（非选择器） | A 7,783,393B / 148.4s ≈ **52.5KB/s**；B 614,869B / 45.3s ≈ **13.3KB/s**（localhost cap 波动大） | **不承诺 15KB/s**。追踪探针（`output/p248-probe/aiui-trace.mjs`）：示例作品创建 API（`GET /api/videos`）排在引擎预取资产（three 691KB + level/scene/props/fx + 热片字体 + icons/props json ≈1.8MB）之后排队，15s 门限内未排空；另一追踪轮次 API 180–573ms 即响应（localhost 限速额度波动，非稳定复现）。按引擎预取 ~1.8MB / 15s 估算判绿需 **≥约 120KB/s**（未实测该档） |

- **`render-frames.mjs` 在打包产物上不适用**：脚本体内 `import('/web/src/render/engine.js')` 是 dev 路径，静态站点 404；按预案第二脚本改用 `verify-ai-config-ui.mjs`。
- 两条失败均**不得**记为「代码红」：产品链路在 15KB/s 下排不进脚本既有门限，属带宽受限；线上巡检由 patrol 前置资源探测 `envLimited` 标注跳过，不在脚本内吞错。反之带宽正常但真失败仍非零退出。
- **真红注入反证（脚本级，非合成探针）**：在 `verify-ai-config-ui.mjs` 临时注入 `ok(false, 'P2-48 注入失败反证')`，运行如期 **exit 1** 并打印 `✗ P2-48 注入失败反证（临时，验完撤回）`；验完撤回，`git diff` 干净。

### 6.7 验收数字

`verify:all -- --no-browser` 通过（快照 250 关 / skipped 0 / sha 一致，181.4s）；`verify:wait-predicates` 4/4；`verify:drop` 22、`verify:auto:e2e` 21/0、`verify:drop:calib` 32、`verify:no-tts` 14、`verify:fast-song-guard` 通过；本地 patrol functional 35/0、capture 21 图 / 0 溢出 / errors 0（本地 prod-e2e 直链断言为 sim 存储已知差异）；线上 `patrol:prod:quick` 复跑全绿（functional 35/0、capture 21 errors 0、prod-e2e `ok=true` direct-single，导出 32.4s / upload 23.2s、`levelBuild` 中位 10ms / 基线 20ms、`envLimited=false`，three 2193KB/s、index 12066.8KB/s）；首跑 `ERR_NETWORK_CHANGED` 瞬时抖动致 capture 字体/bg `ERR_ABORTED`、prod-e2e 节拍挂起，复跑消除。

### 6.8 遗留

- `verify:stickers` B 侧 `__host.stickerStats` 读取失败为 HEAD 既有竞态（`git stash` 后基线复现同错），本轮未引入，待后续单独修。
- dev 15KB/s 下导航 60s 未就位属环境噪声；限速假红兜底仍由 patrol 前置资源探测 `envLimited` 标注跳过，不在脚本内吞错。
