# 长曲建台热点剖析 + 定向优化评估（P2-39 / v3.57 / 第 63 轮）

> 口径：先度量、后动手。本轮 A 只剖析、B 按四条阈值判定是否落地、C 只度量 three 包体不改引擎。
> 机器可读数据：`docs/research/drop-build-profile.json`；离线/浏览器原始夹具在 `output/bench/`（gitignored，不入库）。

## 1. 背景与基线

线上命中组（prod，禁 SW 冷 context，前轮实测）：

| 拍数 | `buildMs` | `pickMs` | `stageMs` | `firstFrameMs` |
| --- | --- | --- | --- | --- |
| 52 拍 | 950 | — | 756 | 23–28 |
| 312 拍（485 命中 / 9 段） | 6291 | 2804 | 3478 | 31 |

长曲建台是当前最大的用户可见数字。既有埋点只有 `lv.build = { tries, used, deadlineMs, ms }` + `lv.violations`，`levelBuild.ms` 是 tries 循环总时长，**没拆「单版物理预演」与「单版 decorate」**，也没拆 iframe 装载 / Stage 构造 / setLevel 等待 / 序列化。本轮补齐这一段。

## 2. 方法与夹具

### 2.1 开关与埋点（默认关闭，生产零重开销采样）

- `?profile=1`（父页面 query/hash）→ `Drop.vue` 把 `profile:true` 经 `marbleDrop.js` 透传到 `host.build`；
- `level.js` 新增 `enableProfile()`：打开后 tries 循环逐版记 `{ ms, violations }`，后处理 `decorate()` 单独计时；关闭时走原 `else` 分支，不产生 `performance.now()` 数组；
- `host.html` `build()` 按 profile 标记拆 `buildLevel / Stage 构造 / setLevel` 三段；`scene.js` `setLevel` 内拆 `geo / fontWait / stickerWait`；
- 未开 profile 时 `host.info.profile = null`、`levelBuild.prof = null`（`verify:drop` 默认跑已复核 `profile:null`）。

### 2.2 夹具口径

| 拍数 | 时长 | 句数 | 用途 |
| --- | --- | --- | --- |
| 52 | 30s | 4 | 短曲对照 |
| 120 | 70s | 6 | 中曲对照 |
| 312 | 180s | 9 | 长曲主样本（对齐线上 312 拍夹具） |
| 485 | 180s | 9 | 上限压测夹具（拍距 ≈371ms，与 `long-predict.mjs` 300 拍 / 600ms 同一套合成手法：等距拍点 + POOL 句轮换，程序合成句，不代表真实分布） |

离线：bun 直引 `level.js` + `mdPlan.js`，每档 3 次（seed 1/2/3）；浏览器：本地 dev 直挂 `host.html` iframe，喂同一套夹具，每档 3 次，HTTP 缓存 warm。

## 3. A 剖析：占比表

### 3.1 离线 bun（buildLevel 内部，warm）

| 拍数 | 实际版数 used/预算 | buildLevel ms | generate 合计 ms（占比） | 单版 ms | decorate ms（占比） | violations | hits | payload B |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 52 | 1 / 24 | 13.0 | 13.2（101.5%） | 13.2 | 3.73（28.7%） | 0 | 65 | 13,289 |
| 120 | 1 / 24 | 41.3 | 41.5（100.4%） | 41.5 | 2.32（5.6%） | 0 | 150 | 28,334 |
| 312 | 4.33 / 6 | 1524.7 | 1524.4（100.0%） | 357.7 | 8.76（0.6%） | 1.33 | 362 | 72,002 |
| 485 | 2.67 / 6 | 521.7 | 521.7（100.0%） | 190.0 | 4.61（0.9%） | 0 | 482 | 57,773 |

> decorate 占比在短曲上显高，只是因为总盘子小；绝对口径 decorate 全程 2–9ms（一次性后处理：旁字 / decals / 贴纸落位），与碰撞数几乎无关。

**各版 violations 曲线（离线，3 次）**：

- 52：`[0]` / `[0]` / `[0]` —— 首版即收敛；
- 120：`[0]` / `[0]` / `[0]` —— 首版即收敛；
- 312：`[2,2,3,4]` / `[2,6,5,11]` / `[5,5,6,4,0]` —— 未到 0，靠 `staleStop`（连续 3 版无改善）收手；
- 485：`[1,0]` / `[1,0]` / `[1,3,1,0]` —— 第 1–2 版收敛到 0 早收。

### 3.2 本地浏览器（iframe 真建，warm HTTP 缓存）

| 拍数 | bootstrap 装载 ms | buildLevel ms | Stage 构造 ms | setLevel ms（几何/字体/贴纸等待） | payload KB | used | violations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 52 | 33.3 | 75.8 | 51.6 | 28.2（8.9 / 13.8 / 0.0） | 29.2 | 1.67 | 0 |
| 120 | 32.9 | 123.0 | 23.6 | 8.4（5.3 / 1.1 / 0.0） | 44.8 | 1.33 | 0 |
| 312 | 34.7 | 2223.3 | 21.9 | 13.2（8.7 / 2.1 / 0.03） | 88.1 | 4.67 | 4.33 |
| 485 | 33.2 | 401.2 | 22.6 | 15.8（9.1 / 4.4 / 0.0） | 75.0 | 1.00 | 0 |

**312 拍 stageMs 占比（本地浏览器，stageMs ≈ buildLevel + Stage 构造 + setLevel = 2258ms）**：

| 段 | ms | 占比 |
| --- | --- | --- |
| buildLevel（tries 循环） | 2223.3 | **98.4%** |
| Stage 构造（WebGLRenderer / Scene / PMREM / 灯光） | 21.9 | 1.0% |
| setLevel（几何 8.7 / 字体等待 2.1 / 贴纸等待 0.03） | 13.2 | 0.6% |

### 3.3 五段归因

1. **iframe 启动 + three / 模块装载**：warm 33ms（HTTP 缓存命中）；冷首次的 vendor three 691,648B + 三片字体 + 4 个引擎 js 是一次性资源下载，不计入「每首歌建台」，已由首页/音乐台 idle 预热覆盖（v3.28）。
2. **dropPick 候选比选**：纯父页面数学，已记在 `pickMs`（线上 2804ms），**不重复计入 stageMs**。
3. **buildLevel tries 循环**：stageMs 绝对大头（本地 98.4%）。
4. **setLevel 后到首帧可用**：几何 5–9ms、字体等待 1–14ms、贴纸一级等待 ≈0（按需解码后首帧可见集合小），合计 8–28ms。
5. **iframe ↔ 父页面传输**：引擎跑同源 iframe，`host` 是 `contentWindow.__host` 的**直接对象引用**，不经过 postMessage 序列化；payload 29–88KB 只在内存传引用，无序列化/传输开销。

### 3.4 关键判定：版数多，还是单版贵？

**是单版贵，不是版数失控。**

- 版数：312 拍 4.67 / 6 版、485 拍 1–2.67 / 6 版，已被 `staleStop`（连续 3 版无改善）与 `deadlineMs` 硬预算压住，没有「多跑无效版」的明显浪费；短曲首版即收敛。
- 单版成本：312 拍浏览器单版 ≈ 476ms（离线 358ms），随碰撞数线性涨；单版内部 generate（布局 / 弹道 / 障碍与轨迹碰撞采样）≈100%，decorate 一次性后处理 2–9ms。
- 热点在 generate 的候选网格搜索：每字 2×5×5 候选，每个候选 `pathHits`（9 采样 × 近邻障碍）+ `spotHits` 近邻扫描。

## 4. B 落地判定：四条阈值核对

| 阈值 | 实测 / 结论 | 是否满足 |
| --- | --- | --- |
| ① 预计收益 ≥ 长曲 stageMs 的 20%（≈700ms） | 要从 buildLevel 砍 31% 以上（本地 2223ms）；ctor / setLevel 合计仅 35ms，无可压；版数已被预算语义压住，不能再减 | **不满足** |
| ② 排布质量不退步：250 关快照逐字段一致 + violations 不升 | 快照 sha256 `211b99a2…` 与基线一致（见 §6）；任何改 generate 搜索/采样的提速都会移动布局输出，无法保证逐字段一致 | 约束成立，但无安全提速路径可满足 |
| ③ 不得去掉 `dropTries(拍数)` / `staleStop` / `deadlineMs` 语义 | 本轮未动；只允许「单版更便宜或减少无效版」 | 约束成立 |
| ④ 52 / 120 拍 `buildMs` 不得变差 | 未改排布行为，短曲不涉及；插桩默认关闭零开销 | — |

**结论：不落地（不值）。**

- 唯一能省 ≥700ms 的方向是改 generate 的布局搜索 / 碰撞采样算法（换空间索引、砍候选网格、降采样密度），但这必然改变排布输出；快照逐字段一致与 violations 不升两条硬约束无法同时保证，属「降门槛换速度」，禁止。
- 版数侧无空间：`staleStop` / `deadlineMs` / `dropTries` 语义不可删，候选 seed 数不可减。
- 其余段（Stage 构造、几何、字体/贴纸等待）合计 35ms，占比 1.6%，压不到 700ms 阈值。
- 本轮只保留 gated 诊断埋点，不改任何排布 / 物理 / 预算语义。

## 5. C three 包体度量（只度量，不改）

### 5.1 引擎实际用到的 three 导出清单

`scene.js` / `props.js`（`import * as THREE`）+ `three/addons/environments/RoomEnvironment.js`：

| 类别 | 导出 |
| --- | --- |
| 渲染器 / 场景 / 相机 | `WebGLRenderer`、`Scene`、`PerspectiveCamera`、`OrthographicCamera`、`PMREMGenerator`、`NeutralToneMapping`、`VSMShadowMap`、`SRGBColorSpace` |
| 几何 | `BoxGeometry`、`CircleGeometry`、`ConeGeometry`、`CylinderGeometry`、`LatheGeometry`、`RingGeometry`、`SphereGeometry`、`TorusGeometry`、`TubeGeometry`、`PlaneGeometry`、`ExtrudeGeometry` |
| 材质 | `MeshStandardMaterial`、`MeshPhysicalMaterial`、`MeshBasicMaterial`、`DoubleSide` |
| 网格 / 组 / 实例 | `Mesh`、`Group`、`InstancedMesh`、`Matrix4` |
| 曲线 / 缓冲 / 纹理 | `CatmullRomCurve3`、`SplineCurve`、`Vector2`、`Vector3`、`Float32BufferAttribute`、`Shape`、`Texture`、`TextureLoader`、`CanvasTexture`、`LinearFilter`、`RepeatWrapping` |
| 灯光 | `DirectionalLight`、`HemisphereLight`、`PointLight` |
| addons | `RoomEnvironment`（闭包内另引 `BackSide`、`BoxGeometry`、`InstancedMesh`、`Mesh`、`MeshLambertMaterial`、`MeshStandardMaterial`、`PointLight`、`Scene`、`Object3D`） |

### 5.2 体积实测（`bun build --minify --format=esm`，three 0.187）

| 方案 | raw B | gzip B |
| --- | --- | --- |
| 现状：vendor 全量 `three.module.min.js`（importmap 直引） | 691,648 | 171,516 |
| 按需命名导入 + 自有 bundle（含 RoomEnvironment 闭包） | 593,663 | 149,881 |
| 同上（不含 RoomEnvironment） | 589,839 | 148,958 |
| **节省** | **−97,985（−14.2%）** | **−21,635（−12.6%）** |

> tree-shaking 只摇掉了 AudioListener / GLTFLoader 等独立模块；`WebGLRenderer` 闭包拖拽进核心材质 / 几何 / 渲染管线，`SkinnedMesh` / `Line` / `Points` / `Sprite` 仍被保留。RoomEnvironment 闭包 ≈3.8KB raw / 0.9KB gzip。

### 5.3 改动影响与回归风险

- 现状：importmap 把 `three` 指到 `./vendor/three.module.min.js` 单文件，`scene.js` / `props.js` 用 `import * as THREE`。
- 若改「命名导入 + 自有 bundle」：需把两个文件的 `THREE.X` 引用逐个换成命名导入（40+ 处），构建产物替换 vendor 单文件；`WebGLRenderer` 闭包内隐式依赖、RoomEnvironment 闭包、HMR 与 SW 缓存版本都要回归。
- 收益小：gzip 仅 −21.6KB（−12.6%），且 vendor 已走 HTTP 缓存，二次访问 0 下载；冷首屏还有 idle 预热兜底。

**结论：不值得本轮做。** 14.2% raw / 12.6% gzip 的体积换两个引擎文件的 import 重写 + 全量 WebGL 回归面，收益与风险不成比例；three 仍是引擎 iframe 内资源，不进首屏包（v3.36 分包已守）。本轮不动。

## 6. 排布质量复核

- 250 关离线快照（hits / secs / stickers / decals 逐字段）：改动后 `output/bench/snapshot-after-instr.json` sha256 = `211b99a28b0d0726a01bd54a3b4e81f10f9199c3ae0100f1e59178a968bec922`，与 `snapshot-baseline.json` 完全一致。
- 本轮插桩未改任何排布 / 物理 / 预算语义；`levelBuild.tries/used/deadlineMs/ms` 与 `violations` 口径不变。

## 7. 线上实测（prod，禁 SW 冷 context，2026-12-22）

> headless SwiftShader 冷编译 + 资源竞争下，`buildMs/stageMs` 波动极大（同夹具 2.4s → 23.5s）；**可比口径是 `levelBuild.ms`**（只跟「版数 × 单版成本」有关，不受网络/GL 影响）。探针访客 6 个测后已清理（6 视频 + 6 歌曲，无残留）。

### 7.1 312 拍长曲（312 拍 / 485 命中 / 9 段）×3

| 次 | buildMs | pickMs | stageMs | levelBuild ms | used | violations | hits | sections | prefetch |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 10521 | 2734 | 7777 | 2558 | 5/6 | 3 | 485 | 9 | matched · wastedBytes 0 |
| 2 | 26194 | 2737 | 23443 | 2543 | 5/6 | 3 | 485 | 9 | matched · wastedBytes 0 |
| 3 | 23685 | 3081 | 20591 | 2687 | 5/6 | 3 | 485 | 9 | matched · wastedBytes 0 |
| 均值 | 20133 | 2851 | 17270 | **2596** | 5 | 3 | 485 | 9 | — |

对照 v3.56 基线：`buildMs 6291 / pickMs 2804 / stageMs 3478`；`levelBuild` 基线 v3.42 3.4s（used 4 / viol 15）。本轮 `levelBuild` 2.54–2.69s（used 5 / viol 3 / hits 485 不变），排布口径未退化；stageMs 偏高为 headless 冷 GL/资源波动，不在 buildLevel 内。

### 7.2 52 拍短曲 ×3（短曲不退步核对）

| 次 | buildMs | pickMs | stageMs | levelBuild ms | used | violations | hits |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 19570 | 228 | 19330 | 30 | 1/24 | 0 | 81 |
| 2 | 23673 | 195 | 23469 | 17 | 1/24 | 0 | 81 |
| 3 | 2629 | 198 | 2423 | 13 | 1/24 | 0 | 81 |
| 均值 | 15291 | 207 | 15074 | **20** | 1 | 0 | 81 |

短曲 `levelBuild` 13–30ms、首版收敛、violations 0、hits 81 不变；stageMs 波动同样来自冷 GL/资源。`patrol:prod:quick`：functional 35/0、capture 17 图 0 错 0 溢出。

### 7.3 独立复跑与「哪个口径可比」的坐实（复核，非作者自测）

需求方复核时用同一探针（`output/bench/p239-online.mjs` / `-52.mjs`，`serviceWorkers:'block'` 冷 context）另行复跑，目的是排除「v3.57 插桩把默认路径拖慢」的可能：

| 夹具 | 次 | buildMs | pickMs | stageMs | levelBuild ms | profile 字段 | hits / violations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 312 拍 | 1 | 44300 | 2876 | 41399 | 2566 | `null` | 485 / 3 |
| 312 拍 | 2 | 20801 | 2744 | 18047 | 2541 | `null` | 485 / 3 |
| 52 拍（控制组） | 1 | 3003 | 210 | 2781 | 14 | `null` | 81 / 0 |

三条支撑：

1. **默认路径未被插桩影响**：三次采集 `profile:null`，说明 `?profile=1` 未开时走原分支；
2. **控制组给出决定性证据**：52 拍 `levelBuild` 20ms → 14ms（未变、属噪声），而 `stageMs` 从基线 756ms 抬到 2781ms；312 拍 `levelBuild` 基线 2596 → 2541/2566（未变），`stageMs` 3478 → 18.0s / 41.4s。**同一进程里 `buildLevel` 稳、`stageMs` 抬 3–12 倍，抬升只能落在「iframe 装载 + three 解析 + GL 上下文/着色器编译」这一段**，与 `buildLevel` 与排布无关；
3. **代码面已核对**：`98175cd` 对 `scene.js` / `host.html` 的改动全部是 `if (profile)` 计时分支与 `profile` 字段，无渲染/材质/贴纸逻辑变更；250 关快照 sha256 仍为 `211b99a2…`。

**因此**：本轮线上 `buildMs / stageMs` 绝对值**不可与旧基线（6291 / 3478）直接比**，headless SwiftShader 冷编译与机器资源竞争是主因；可比的只有 `levelBuild.ms`（同为 312 拍 5/6 版、violations 3、hits 485、sections 9）。后续凡涉及 `buildMs` 的线上对照，必须是**同机同会话交错 A/B**（同一探针进程内交替跑改动前后），否则 `stageMs` 段会把结论带偏。

## 8. 边界与遗留

- 本地 warm 浏览器数字与线上冷 JS / 慢机型存在差异；线上 312 拍 `stageMs 3478` 比本地 warm 2258ms 高约 1.2s，差额主要是冷 JS 编译 / GC / 机型与资源竞争，占比结构（buildLevel 为大头）不变。
- 485 拍夹具为程序合成句，只用于上限压测；真实长尾分布由线上 `__dropTiming` 观测兜底。
- 若未来要再动长曲建台：先补 generate 内部子段计时（路径碰撞采样 vs 轨道 / 挡板布置），并确认快照等价性可复现；不得降 violations 门槛、减候选 seed、砍 240Hz 物理子步与 ≤2px 穿透约束。
