# 开源社区同类方案对标（第 40 轮 · R9）

> 目的：找出「用代码把一首歌做成竖屏卡点 MV」这条路上，开源社区已经踩过的坑和更优做法，逐项与本项目（`music-reel` · 弹珠落片 霜玻风铃）对比，把可吸收的部分落地或排进路线图。
> 调研时间：2026-12-22。所有结论都标注了来源，实测数据来自本机（Mac mini M 系列 + Chrome 159，1080×1920 / 30fps / 30s 曲）。

## 0. 结论（TL;DR）

本项目在**物理与画面质感**（planck 刚体 + Three.js 折射玻璃 + F 架弹簧回弹 + 240Hz 子步零穿模）上明显领先同类；差距集中在**「成片的确定性」和「卡点/编辑的工作流」**两处：

| 差距 | 社区做法 | 我们的现状 | 本轮处理 |
| --- | --- | --- | --- |
| 导出靠真实时钟录制，会丢帧 | WebCodecs 逐帧编码 + 显式时间戳（JIZURA、Mediabunny 生态） | `captureStream + MediaRecorder`，实测 30s/900 帧只录到 **668 帧（丢 26%）** | ✅ 已落地精确帧通道 |
| 逐字卡点精度 | Demucs 人声分离 + CTC 强制对齐（±10ms，marble-drop-mv） | 能量包络 onset + 节拍吸附（时序误差 ≤40ms，但不跟人声） | ⏳ P0 路线图 |
| 系统性相位偏移没法修 | 波形上拖拽单字/拍点 + 全局相位滑条（marble-drop-mv） | 只能逐句点「卡到当前进度」 | ⏳ P0 路线图 |
| 歌词来源 | 酷狗/网易云/lrclib 自动搜 + LRC/SRT/VTT 导入（JIZURA、marble-drop-mv） | 手填歌词，LRC 仅支持粘贴 | ⏳ P1 路线图 |
| 分段方案可手改 | `plan.json` 每段换道具/墙色/氛围/贴纸，`auto:false` 重跑（marble-drop-mv） | 只能整体换模板/配色，句级样式由算法轮换 | ⏳ P1 路线图 |
| 渲染前预检 | 24 张抽帧拼图先看效果（`--stop shots`） | 只能整条导出后看 | ⏳ P2 路线图 |
| 平台遮挡 | 构图时避开上 1/8、下 1/5（竖屏 reels 惯例） | 无提示 | ⏳ P2 路线图 |
| 循环播放 | 首尾帧一致，整片无缝循环（marble-drop-mv / JIZURA canvas loop） | 循环回绕时物理重置，画面不接首帧 | ⏳ P2 路线图 |

**不吸收**：文生视频模型（成本高、不可编辑，且与项目「全部代码渲染」硬约束冲突）、AGPL 的 `essentia.js`/`audioMotion-analyzer`/`aeneas`（与本项目 MIT 发布不兼容）、Remotion 全家桶（要求 Node 渲染服务，与"纯浏览器导出"架构冲突，但可以借它的确定性渲染思想）。

---

## 1. 对标对象

| 项目 | 许可 / 热度 | 形态 | 与本项目的关系 |
| --- | --- | --- | --- |
| [GordenSun/marble-drop-mv](https://github.com/GordenSun/marble-drop-mv) | MIT · 203★ / 51 fork | Python + ffmpeg + Node + 无头 Chrome，一条命令出片，可当 Agent Skill | **同题最直接竞品**：玻璃弹珠沿墙弹跳下落、逐字卡点、真实歌词上墙、按歌词配道具贴纸、首尾无缝循环 |
| [852wa/JIZURA](https://github.com/852wa/JIZURA) | MIT · 2.5k★ | 单文件浏览器应用（+AE 面板） | 纯前端文字 PV 生成器：WebCodecs 直出 MP4、连号 PNG/透明 PNG/绿幕、节拍检测 + 点按同步、1715 个表现部件 |
| [remotion-dev/template-music-visualization](https://www.remotion.dev/docs/resources) | 商业+开源模板 | Node 渲染（Remotion） | 频谱可视化 + 字幕的确定性渲染范式（`useAudioData` / `visualizeAudio`） |
| [s-inoue0108/remotion-vj](https://github.com/s-inoue0108/remotion-vj) | 开源 | Remotion | DJ mix → VJ 片，按帧取 FFT 驱动画面，和服务端渲染流程的对照 |
| [muvid](https://pypi.org/project/muvid/) | 开源 PyPI | Python 管线 | 歌词对齐的工程化：可插拔 aligner、`lacing` 作为逐字时间的唯一真相源 |
| [butterchurn](https://www.npmjs.com/package/@webamp/butterchurn) / [projectM](https://github.com/projectM-visualizer/projectm) | MIT / LGPL-2.1 | WebGL / C++ | MilkDrop 预设生态，纯音频驱动的背景层可复用 |
| [Pulsedrop](https://junnnnnw00.github.io/pulsedrop/) · cava | 开源 | 可视化播放器 | "节拍时钟 + 导播"：预测下一拍、测小节长度（3/4、7/8 不假设 4/4）、转场落在强拍 |
| [Vanilagy/mediabunny](https://mediabunny.dev/) | MPL-2.0 | JS 媒体工具库 | WebCodecs 之上的 MP4/WebM 封装，本轮采用的依赖 |
| [aeneas](https://www.readbeyond.it/aeneas/)、stable-ts、whisper-timestamped | AGPL / MIT | 强制对齐 | 逐字时间戳的算法参考（aeneas 因 AGPL 不引入） |

逐条来源见文末「参考」。

---

## 2. 值得学的具体做法

### 2.1 导出：把"录屏"换成"编码"（JIZURA + Mediabunny）

JIZURA 是纯浏览器应用，但它的 MP4 是 **WebCodecs 逐帧编码 + 封装**，不是 `MediaRecorder` 录制；它还有三个工程细节值得抄：边写边出（长片不占满内存）、GPU 编码器失败自动降级到软件编码器、Chrome/Edge 支持"先选保存位置再直接写入磁盘"（File System Access）。

社区对 `captureStream + MediaRecorder` 的共识是：*"它是最简单的方式，也是最不可复现的方式——录制发生在真实时间里，标签页一慢或切到后台就静默丢帧，同样输入两次产出不同文件"*。WebCodecs 的解法是把帧和时间戳显式交给编码器，时间戳从帧序号派生（不是 `performance.now()`），并靠 `await encode()` 的背压控制节奏。

**本轮实测印证了这条**（同一作品、同一机器）：

| 通道 | 时长 | 帧数 | 导出耗时 | 体积 | 可精确 seek |
| --- | --- | --- | --- | --- | --- |
| MediaRecorder（回退通道） | 29.94s | **668 / 900（丢 26%）** | 31.1s | 12.74 MiB | WebM 无时长/索引，拖动体验差 |
| WebCodecs 精确帧（WebM VP9+Opus） | 30.02s | **900 / 900** | **14.0s** | 18.21 MiB | ✅ |
| WebCodecs 精确帧（MP4 H.264+AAC） | 30.02s | **900 / 900** | **13.9s** | 21.88 MiB | ✅ `moov` 在 `mdat` 前（秒开） |

体积变大是"码率真的用满了"（目标 6 Mbps）而不是画质退化；精确帧成片仍在平台直传单文件阈值（49 MiB）内。

### 2.2 卡点：从"踩拍"升级到"踩人声"（marble-drop-mv）

同为"小球逐字碰"的项目，它把卡点拆成三层，并给出了可验收的精度口径：

1. **粗提人声**：默认从整曲里提中置声道 + 去掉按小节重复的伴奏；装 `--separate`（Demucs）后用干净人声，**60ms 内命中率从 70–82% 提升到 87–94%**；
2. **强制对齐**：`--align ctc` 用 `torchaudio.pipelines.MMS_FA` 做 CTC 逐字对齐 + 元音起音吸附，**±10ms**，即使网上只有逐行 LRC 也能拿到逐字时间；
3. **验拍**：`--click` 合成多音色 click 轨，渲染前用耳朵核卡点；另有浏览器里的**波形校准台**——0.5×/0.75×/1.0× 变速播放、全局相位滑条、在波形上直接拖单字/拍点竖线、保存即重建。

它还解决了两个我们也会遇到的坑：节拍快一倍/慢一半（`--bpm` 手动覆盖）、以及"纯伴奏段落不要写字，改用贴纸 + 记得点赞/关注"。

### 2.3 版式与"统一感"（JIZURA）

JIZURA 的 1715 个部件按 11 个分类抽签（布局/登场/保持/退场/装饰/文字加工/背景/镜头/画面效果/转场），但真正让它像"作品"的是几条硬规则，可以直接搬到我们的模板系统：

- **同一段落用同一套版式**，重复歌词（副歌）回到第一次的呈现方式；
- **运动方向交替**（左→右、上→下），强效果只留给重点句（行末 `!`）；
- **同字位移 + 其它字溶解**做 cut 之间的 morph；
- **文字比人声早 0.2s 出现**；每个 cut 最多 1 个装饰 + 1 个画面效果（防"效果糊脸"）；
- **コマ打ち**（2 帧打/3 帧打）：输出 30/60fps 但画面按 12/8fps 步进，得到文字 PV 特有的"手作顿感"，且换 fps 观感一致。

### 2.4 可编辑性：方案即数据（marble-drop-mv / JIZURA）

- marble-drop-mv 把整片落成 `plan.json`：`sections[]` 每段有 `prop`/`wall`/`light`/`fx`/`fxAmt`/`stickers`/`rail`/`palette`，改完把 `"auto": true` 改成 `false` 重跑同一条命令即可；还有 `--seed` 换一套道具轮换、`--stop plan` 只出方案、`--stop shots` 只出 24 张抽帧。
- JIZURA 导出 AE 用的 JSON（同样的构成可在 AE 里继续编辑），并支持行级"锁 + 骰子 + 单 cut 替换"。

对应我们的短板：目前只有整体模板/配色可换，句级样式是算法轮换，用户改不了"这一句想换个墙色/换种落片节奏"。

### 2.5 性能与工程细节（可直接抄的小招）

- **背压与内存**：`VideoFrame` 用完必须 `close()`，否则几百帧后爆内存；`BufferTarget` 适合 <100 MB，更大要走流式/磁盘。
- **关键帧间隔** 2s：拖动秒响应且不撑大文件。
- **预检抽帧**：先出 24 张拼图看构图/可读性，再决定是否整片渲染（省掉整轮 30s→3min 的渲染）。
- **构图安全区**：竖屏 reels 顶部 1/8、底部 1/5 会被平台 UI 遮挡，文字别放进去。
- **音乐可视化背景**：butterchurn（MIT）可以拿 MilkDrop 预设当"纯音频驱动"的氛围层，作为新模板的低成本素材。

---

## 3. 本轮已落地（R9 · 导出通道升级）

| 项 | 实现 |
| --- | --- |
| 精确帧导出 | 新增 `web/src/render/preciseExport.js`：`CanvasSource` 逐帧 `add(i/fps, 1/fps)`，时间戳来自帧序号；`AudioBufferSource` 把离线混音（原曲 + 瓷片叮当）编进同一容器 |
| 容器/编码 | WebM：VP9 + Opus；MP4：H.264 + AAC，`fastStart: 'in-memory'`（`moov` 前置，网页秒开可 seek） |
| 回退 | `exporter.js` 保留原 `MediaRecorder` 通道；WebCodecs 缺失/报错/离线混音失败自动回退，UI 按钮文案区分「编码中」与「渲染中」 |
| 体积控制 | 沿用 R6-04 的自适应码率（30s 封顶 6 Mbps，180s ≈1.83 Mbps），精确帧路径同样受 ≤42 MiB 目标约束 |
| 依赖 | `mediabunny@1.66.8`（MPL-2.0，未修改的 npm 依赖，见 `THIRD_PARTY_NOTICES.md`），动态 `import()`，不进首屏包 |
| 验证 | `bun run verify:export:precise`（WebM）、`FORMAT=mp4 bun run verify:export:precise`（MP4）、`LEGACY=1` 强制回退对照；断言帧数 = 时长×fps、音轨编码、`moov` 位置、导出耗时 ≤ 曲长 |

---

## 4. 路线图（按性价比排序）

| 优先级 | 事项 | 做法（吸收谁） | 代价 / 风险 |
| --- | --- | --- | --- |
| **P0** | 全局相位偏移 + 波形校准台 | marble-drop-mv 的 `phaseOffset` 滑条 + 波形拖拽；先做 `config.rhythm.phaseMs` 一个字段（-300…+300ms）打到 `buildRunNodes` 的时刻表，再做可视化 | 低。改一处时刻映射 + 检查器一个滑条；需保证缓存 `RHYTHM_VERSION` 口径不变（相位属于作品配置，不入算法缓存） |
| **P0** | 人声门控的逐字吸附 | 不引入模型：按「中置声道 + 1–4kHz 人声带能量」估人声段，逐字时刻在 ±80ms 内吸到最近的元音起音；纯伴奏段回落到踩拍 | 中。要在 `analyzeRhythm` 里加一路特征与 `RHYTHM_VERSION` 递增；需用 `verify:rhythm` 的 7 首真实样本回归 |
| **P1** | 歌词自动获取 + LRC/SRT/VTT 导入 | lrclib 公开 API（免费、无 key）按 `歌名/歌手/时长` 匹配逐行 LRC；前端解析 SRT/VTT | 低-中。版权口径：仅个人学习用途 + UI 明示来源；失败静默回落手填 |
| **P1** | 分段方案（`plan.json` 思路） | 作品配置里加 `sections[]`（每句可选 墙色/道具/落片节奏/氛围强度），算法给默认值，用户改过的段标记 `auto:false` | 中。渲染层要支持"按段覆盖"，守卫与 `verify:marble` 要覆盖混搭段 |
| **P2** | 渲染前抽帧预检 | `--stop shots` 思路：`scripts/review/shots.mjs` 复用无头浏览器，6/12/24 张拼图 + 字幕可读性检查 | 低。纯脚本，不影响线上 |
| **P2** | 首尾无缝循环 | 导出时把最后一帧钳到与首帧同状态（物理时间轴末尾回绕到 0 的交叉淡化 0.3s） | 中。会与"命中时序/物理确定性"耦合，需单独验证 |
| **P2** | 平台安全区 | 预览叠加上 8% / 下 20% 参考线与提示，导出不含 | 低。纯 UI |
| **P3** | 音乐可视化背景层 | butterchurn 预设当"氛围底"，作为第 8 套模板 | 中。+~150KB 依赖、GPU 占用；需与现有 Three.js 分层协调 |

---

## 5. 明确不吸收

| 方案 | 原因 |
| --- | --- |
| 文生视频模型（Seedance / H3 等，见 Kinetune CLI 等商业管线） | 成本高、不可精确修改，且违反本项目「全部代码渲染」硬约束 |
| `essentia.js`、`audioMotion-analyzer`、`aeneas` | AGPL-3.0，与本项目 MIT 发布不兼容；算法思想可借鉴，代码不引入 |
| Remotion / Revideo 全家桶 | 需要 Node 渲染服务，与"浏览器内导出 + 云函数只做存储/元数据"的架构冲突；只借其"确定性渲染"思想 |
| `mp4-muxer` / `webm-muxer` | 官方已弃用，统一迁到 `mediabunny` |
| Demucs 本地推理 | 需 Python + torch（约 500MB）与 GPU/MPS，无法放进纯浏览器产品；如需高精度对齐，走"服务端可选任务"再定 |

---

## 6. 参考

1. GordenSun/marble-drop-mv（MIT，小球坠落通用版）—— https://github.com/GordenSun/marble-drop-mv
2. 852wa/JIZURA（MIT，文字 PV 自動構成ツール）—— https://github.com/852wa/JIZURA ；在线版 https://852wa.github.io/JIZURA/
3. Remotion 模板与资源清单 —— https://www.remotion.dev/docs/resources
4. remotion-vj（DJ mix → VJ）—— https://github.com/s-inoue0108/remotion-vj ；作者说明 https://siwl.dev/blog/articles/autorender-vj-video/
5. muvid（歌词对齐管线）—— https://pypi.org/project/muvid/
6. Mediabunny 文档（写文件 / 媒体源）—— https://mediabunny.dev/guide/writing-media-files ，https://mediabunny.dev/guide/media-sources
7. WebCodecs 浏览器端 MP4 导出实践（时间戳、背压）—— https://dev.to/yananlee/browser-side-mp4-export-with-webcodecs-frames-timestamps-and-backpressure-311n
8. WebCodecs API（MDN）—— https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API
9. butterchurn（MIT，MilkDrop WebGL 移植）—— https://www.npmjs.com/package/@webamp/butterchurn
10. 可视化项目横评（projectM / butterchurn / cava / audioMotion / Sonic Visualiser 许可）—— https://shimga.app/blog/open-source-audio-visualizer
11. Pulsedrop（节拍时钟 + 导播，测小节长度）—— https://junnnnnw00.github.io/pulsedrop/
12. aeneas（AGPL，强制对齐参考实现）—— https://www.readbeyond.it/aeneas/
13. JIZURA 的中文介绍/实拍（B 站）—— https://www.bilibili.com/video/BV1rFaz6bECf/
14. Visual Lyrics（ACM，LLM 驱动的歌词动画分类学与设计准则）—— https://dl.acm.org/doi/pdf/10.1145/3742413.3789072
