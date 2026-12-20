# 弹珠落片 · 霜玻风铃（marbleFrost）需求与实现文档

- 文档版本：v1.0（2026-12-20），对应代码 `HEAD = 9cd7f7b`（第十二轮打磨完成）
- 适用范围：`music-reel` 项目 template `marbleFrost`，样板作品 `id_demo_frost`（30s、1080×1920）
- 素材来源：本会话第 1–12 轮需求沟通记录、历次提交信息、`README.md` 与当前代码
- 用法：本文是「需求基线 + 实现地图」。后续改动的原则、约束、验收数字以本文为准，逐轮细节见文末变更记录

---

## 1. 项目与模板概述

`music-reel` 是音乐情绪卡片 MV 生成器（Vue 3 + Vite 前端；ADEP 云函数 + 项目库 + 存储）。渲染全部在浏览器内完成：

- 2D 主画布：背景、氛围、刻字、光晕、粒子
- WebGL 层（Three.js）：真折射玻璃拨片与弹珠、阴影
- 物理：planck.js 刚体模拟（240Hz 子步推进），渲染与物理共用同一份节点布局

`marbleFrost`「弹珠落片 · 霜玻风铃」是其中的主打模板：**一颗肥皂泡弹珠在霜玻璃窗墙上按歌词一字一拍地撞响钢琴拨片**，被撞的拨片点亮成彩色并常亮，落字浮现于片心，枫叶雨飘过。

---

## 2. 总体需求

### 2.1 硬约束（任何改动都不能破坏）

| 编号 | 约束 |
| --- | --- |
| H1 | **全部代码渲染**：Canvas / Three.js / 命令行剪辑；**严禁调用文生视频模型**生成视频（只能用文生图生成静态素材，如霜玻璃底图） |
| H2 | **正中撞点**：球每一次都撞在拨片「正面长边正中间」——球心沿拨片法线外推到 `ch/2 + R + 1`（`topBall`） |
| H3 | **零穿模**：球与拨片任何时刻不重叠；拨片之间至少留 10px 净空；弹道弧线不得擦过其它拨片 |
| H4 | **一字一片、片片必被撞**：每个歌词字对应一片拨片，场景中出现的每片拨片都会真实碰撞；不允许放「不参与碰撞的装饰拨片」 |
| H5 | **拨片固定不动**：拨片不摆动、不旋转、不左右摇摆；球一碰就弹走的是球，不是片 |
| H6 | **统一规格**：所有钢琴拨片都是同样大小的长方形窄片（66×28），明显窄于球径（默认球径 99），确保球从两侧包过去只压长边正中 |

### 2.2 视觉与交互需求

| 编号 | 需求 | 实现要点 |
| --- | --- | --- |
| V1 | 拨片是**玻璃质感、晶莹剔透**的钢琴片 | MeshPhysicalMaterial：transmission 0.86、thickness 22、roughness 0.05、attenuationDistance 22、clearcoat 1、envMapIntensity 1.55、dispersion 1.1、iridescence 0.3 |
| V2 | **每片拨片颜色都不一样** | `_frostRunColors`：主题主色取色相，按黄金角 137.5° 步进，饱和度 62–80%、明度 70–78% 微差；36 片 = 36 色 |
| V3 | **没撞时是不发光的玻璃，像玉片/瓷器** | 暗态：淡玉色 `#dcebe4` 掺 45% 本色、transmission 0.80、roughness 0.16、bumpScale 0.9、thickness 18、attenuationDistance 60、emissive 0；字为墨青阴刻 |
| V4 | **被撞之后发光**（点亮成自己的颜色并常亮） | 亮态 150ms 内过渡：`lighten(hex,0.30)` + 自发光 `lighten(hex,0.12)`、transmission 0.9、roughness 0.04、bumpScale 0.35、thickness 24、attenuationDistance 22、iridescence 0.37、`emissiveIntensity 0.62 + 0.85·flash`；命中瞬间尺寸脉冲 1+0.055·flash + 背景柔光晕 `_drawFrostLitGlow` + 玻璃裂纹 `_drawGlassHitFx` |
| V5 | **立体感 + 真实投影** | 透视相机（焦距 1500px 反算 fov）三层：墙 z=0、拨片 z=46、弹珠 z=120；`k=(D−z)/D` 透视补偿使投影与 2D 物理平面逐像素对齐；左上斜射主光 + VSM 软阴影投在墙面 ShadowMaterial 接收层 |
| V6 | 拨片背面长边正中粘**黑色螺纹钢筋垂直插进墙里** | 钢筋沿法线 −z 入墙 26px（`rodLen = cardBack + 26 + zj`），贴墙法兰圈 + 两道筋环 + 背面垫圈；每片插深有 ±4.5px 确定性微差（`zj`），看起来像人工一片片按进去的 |
| V7 | 字**刻在片正面中央**，随片旋转 | `_drawFrostChars`：字号 `min(max(text.size·0.62, ch·0.6), 40)`；未撞墨青阴刻 `rgba(62,84,86,0.9)`，亮态白色 + 配色柔光 |
| V8 | 场景氛围：霜玻璃窗墙、枫叶雨、气泡 | 写实底图 `public/assets/bg/frost-glass.jpg`；`_drawFrostWall`、`_drawFrostRacks`（墙面暗弧纹）、`_drawFrostLeaves`（7 列×5 片五裂橙枫叶）、`_drawFrostBubbles`（12 个上升小气泡）、`_drawFrostBallRing`（泡泡弹珠彩虹膜环 + 高光） |

### 2.3 排布与节奏需求（「乱中有序」）

| 编号 | 需求 | 实现要点 |
| --- | --- | --- |
| P1 | 下楼梯的坡**不能太规矩**，要「看起来很乱，但乱中有序，能保证节奏对上」 | 落差不再量化成固定档位；逐片计算「理想落差 / 理想倾角 / 理想拍距」再按比例回退（落差 ×0.92→0.08、倾角理想→×0.62→0→反向）；叠加逐片微抖动（横 ±6px、纵 ±8px、拍距权重 0.78–1.22） |
| P2 | 楼梯不一定直线，**可以有弧度下坡，也可以直的** | `stairR/stairL`：首级陡、坡度随 `bend=(rB−0.5)·1.3` 由陡到缓或由缓到陡，整体走弧线 |
| P3 | **样式多样**，不能只有左右重复 | 每句按 `patterns = ['stairR','row','scatter','stairL']` 轮换（快句固定 `fast`）：弧形长阶梯 / 波浪横排（正弦波谷，纵向 11–45px 起伏）/ 左右两侧随机落点的大之字折返 / 快段窄阶梯（横向 75–101px、纵向 29–50px）/ `free` 兜底 |
| P4 | **不会每片间距一模一样、角度一模一样** | 同上；间距由逐片权重 `rawW = 0.78+0.44·prand(...)` 决定，倾角幅值逐片不同（k=0 为 0.5+0.45·r，k≥1 为 0.36+0.88·r） |
| P5 | 每句要有足够行程（长阶梯一直走到边） | 句首「探步」：优先顺上一片出射方向探出 148–170px；若该侧横向行程不足 360px（上一句收在中路）则改探另一侧；探步片（k=0）与第二片（k=1）两步前瞻，都通过才接受 |
| P6 | 节奏必须对得上 | `analyzeRhythm` 从音频提取击键 onset；时刻吸附节拍；**快段合并**：间隔 <380ms 的连续快拍两两并成 ~0.45–0.5s 一拍（demo 52 拍 → 36 字）；长停顿（gap>0.92s）球先停在片上，到下一拍前 ~0.9s 才起跳 |
| P7 | 弹道轻快、不要重力感太重 | run 模式有效重力 `gEff = clamp(gravity×0.8, 430, 720)`（demo 680→544）；慢段一字一拍轻弹，快段连续之字弹落 |
| P8 | 杆件/排布看起来像**人工插到墙上的样子** | 间距、角度、插深（zj ±4.5px）三者都逐片不同，且所有随机都由 `prand` 确定性生成（同输入永远同一布局） |

### 2.4 样板作品 `id_demo_frost` 基线配置

- 30s、1080×1920；`template: 'marbleFrost'`、`palette: 'pink'`（`cardColors[0] = #f7c6dd`）
- `ball.size = 160` → `R = 160/2 × 0.62 = 49.6`；`physics = { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 }`
- `text = { size: 44, color: '#ffffff', stroke: true, scatter: true }`；`card.radius = 22`（拨片圆角取 `min(radius, 9)`）
- 歌词 5 句 36 字：月光落在旧窗台@400（7）· 风把思念轻轻吹来@6000（8）· 夜色慢慢白@13200（5）· 雨滴敲醒沉睡的街@17600（8，快段）· 月光还是那么温柔@22800（8）
- 真实节拍表 `rhythm`：52 beats，fast 19 个
- 实测五句样式：`stairR` → `row` → `scatter` → `fast` → `stairL`

---

## 3. 数据流与交互

```
音频 ──► analyzeRhythm(mono, sr) ──► config.rhythm {beats, fast, beatPeriod}
歌词 overrideLines ─┐                      │
config(ball/physics)┴──► buildRunNodes(lines, totalMs, rhythm, {ballRadius, gravity})
                              │  一字一片节点：{tMs, text, wx, wy, tilt, _out, geom{cw:66,ch:28}}
                              ▼
          MarbleSimulation（planck.js，runStyle=true，240Hz）
             静态拨片 bodies；球从 topBall(prev) 解抛体初速度到 topBall(next, −2)
             _onHit：吸附到本片 topCenter、清速度、_kickRun；长间隔走 runWait
                              │  state(): {paddles[], ball, hits[], camX/camY…}
                              ▼
          ReelEngine._drawMarble(ms)
             ├─ _frostRunColors → 36 个专属色
             ├─ _drawMarbleGlass（WebGL 层）
             │     _drawFrostWall → _drawFrostRacks → _drawFrostLitGlow → _drawHitSparkles
             │     glass.syncNodes(nodes, geoms, colors, r, 'frost', {run:true})
             │     glass.render({bgCanvas, camX, camY, paddles, nodes, ms, ballRadius, ball, pulse, bubble:true})
             │     _drawFrostBubbles → _drawFrostBallRing → _drawGlassHitFx → 逐片 _drawFrostChars → _drawFrostLeaves
             └─ 无 WebGL 回退 _drawMarbleRun2D（同配色、同暗亮逻辑）
```

编辑器（`web/src/pages/Editor.vue`）加载 `marbleFrost` 作品时自动解码音频 → `analyzeRhythm` → 写入 `config.rhythm`；预览与离线导出共用同一引擎。

---

## 4. 代码实现映射

| 文件 | 行数 | 职责 | 关键符号 / 位置 |
| --- | --- | --- | --- |
| `web/src/render/marbleRun.js` | 594 | 节拍分析 + 逐字布局 + 防穿模校验 | `analyzeRhythm` L18；`topBall` L172；`validPlacement` L187；`buildRunNodes` L243；`placeLine`/`placeChar`（内部，含 `stepOne` 样式与两步前瞻）；常量 `CARD_CW=66`、`CARD_CH=28` L162–163；辅助 `obbGap`/`distPointOBB`/`distSegOBB`/`arcClear` |
| `web/src/render/marblePhysics.js` | 485 | planck.js 物理（runStyle 模式） | 构造 L72（`gravity = clamp(phys.gravity×0.8,430,720)`）；`_step` L235；`_onHit` L291；`_topCenter` L387；`_kickRun` L398；`_kickToward` L432；`state` L466 |
| `web/src/render/marbleGlass.js` | 493 | Three.js 玻璃渲染层 | `_cardGeometry` L173（厚 17、倒角 3.5）；`_cardMaterial` L195（frost 彩玻参数）；`_rodMaterial` L234；`syncNodes` L249（钢筋入墙、法兰/筋环/垫圈、zj 抖动）；`render` L344（透视补偿、暗→亮状态机、弹珠泡泡材质） |
| `web/src/render/engine.js` | 2034 | 主渲染引擎（2D 合成 + 调度） | `_marbleNodes` L277（`ballRadius = size/2×0.62`）；`_ensureMarbleSim` L290；`_drawMarble` L456（`runColors` L474）；`_drawMarbleGlass` L602；`_drawFrostWall` L683；`_drawFrostRacks` L728；`_drawFrostBallRing` L759；`_drawFrostBubbles` L797；`_drawFrostChars` L824；`_hslHex` L860；`_frostRunColors` L877；`_drawFrostLitGlow` L895；`_drawMarbleRun2D` L922；`_drawFrostLeaves` L1007；`_drawGlassHitFx` L1088；`_drawHitSparkles` |
| `web/src/render/marbleLayout.js` | 90 | 确定性伪随机 + 通用布局几何 | `prand(n)` L6；`nodeGeometry` L84 |
| `web/src/render/themes.js` | 41 | 配色 / 模板 / 粒子表 | `PALETTES.pink/mint/sunset/night`；`TEMPLATES.marbleFrost = { name:'弹珠落片 · 霜玻风铃', marble:true, glass:true, frost:true }` |
| `web/src/pages/Editor.vue` | — | 编辑器加载时写入节拍表 | 导入 `analyzeRhythm`（L9），调用 L202 |
| `public/assets/bg/frost-glass.jpg` | — | 霜玻璃窗写实底图 | 引擎按需加载 |
| `README.md` | — | 功能与验收说明 | 模板条目第 50–58 行附近（第十二轮已回写） |

### 4.1 关键常量速查

| 类别 | 参数 | 值 |
| --- | --- | --- |
| 拨片几何 | 长×宽、圆角 | 66×28，`min(card.radius, 9)` = 9 |
| 三维分层 | `Z_WALL / Z_CARD / Z_BALL / CAM_D` | 0 / 46 / 120 / 1500 |
| 主光 | `KEY_DIR` | {x:−0.52, y:0.82, z:1.05}（左上斜射），VSM 阴影 radius 7 / blurSamples 14 / 2048 |
| 钢筋 | 半径 / 入墙深度 / 插深抖动 | 4.0px / 26px / `zj ∈ ±4.5px` |
| 布局硬约束 | 片间净空 / 球心距其它片 / 其它片弧线 / 本片不挡上段弧线 | ≥10px / ≥R+6 / ≥R+5（弦线与弧线）/ ≥R+8 |
| 布局落差 | `maxDy = 0.40·gEff·min(dt,0.9)²`（≥0.5） | demo dt=0.8 → 139.3px |
| 物理 | 子步 / 有效重力 / 截断 | 240Hz / 430–720（demo 544）/ 初速 >5200 截断 |
| 颜色 | 步进 / 饱和度 / 明度 | 黄金角 137.508°，62–80%，70–78% |
| 状态机 | 亮起时间 / 脉冲衰减 | 150ms / `exp(−since/220)` |

---

## 5. 需求演进时间线

| 轮次 | 提交 | 用户诉求 | 落地要点 |
| --- | --- | --- | --- |
| 基线 | `3acfd41` | 新模板「弹珠落片 · 霜玻风铃」 | 霜玻璃窗墙、钢轨挂钉、磨砂拨片、悬浮宋体歌词、肥皂泡弹珠、枫叶雨 |
| 第 6 轮前 | `6c161d0` 等 | 对齐 Vue/Vite 栈、文档回写；跟拍镜头；物理滑杆 | 弹簧阻尼云台 + 预判前视；重力/弹性/回摆滑杆 |
| 第 7–9 轮 | `98ce0ee` `ac4c494` `86515ee` `1a6efae` | 拨片位置/样式/场景多一点；固定拨片不摇摆；碰了就弹走；多角度让球到处弹；减少重力感；下落走之字、行云流水变幻莫测；参考图多样式；球和拨片绝不穿模 | 按字落片（一字一拍轻弹、快段台阶连击、暗亮状态机、去掉装饰拨片）；固定多角度拨片 + 之字四锚点；长阶梯/横排逐字路径 + 整句试排回滚；统一 88×44 玉瓷玻璃片 + 撞后发光 + 背面黑钢筋入墙 + 字刻片中央 |
| 为什么只有左右重复 | — | 「别人有长阶梯一直往右下角走一段」 | 句首探步 + 长阶梯走到底（`stairR/stairL` 轮换） |
| 第 10 轮 | `65f0393` | 坚持正中撞点；长边比球径窄很多；快段 0.24s 合并到 ~0.4s 并重排歌词时间 | 窄片 48×28（后加长到 66×28）；`topBall` 给长边正中约束；快段两两合并 + 5 句 36 字时间表 |
| 第 11 轮 | `63922bb` | 长方形长一点；要看到 3D 效果：拨片插在墙上、灯光阴影光影、真实材质（引擎不方便可换） | 66×28；Three.js 透视分层（z=0/46/120、CAM_D 1500）、钢筋垂直入墙 26px + 法兰/筋环/垫圈、VSM 软阴影 + ShadowMaterial、噪声 bump/roughness 磨砂材质；「不换引擎，在 Three.js 层做真三维」 |
| 第 12 轮 | `9cd7f7b` | 每片色彩可以不一样、有晶莹剔透感；下楼梯太规矩不自然，要看起来乱但乱中有序、节奏对得上；楼梯可有弧度也可直；间距角度不要每片一样；像人工插到墙上；不改既有规矩 | 每片专属色（`_frostRunColors`）+ 晶莹剔透彩玻材质 + 暗玉瓷/亮彩玻；有机排布（非量化落差、逐片倾角/拍距/微抖动、弧形长阶梯 / 波浪横排 / 两侧散落 / 快段之字、句首按行程选侧 + 两步前瞻）；zj ±4.5px 插深微差 |

---

## 6. 验收基线与验证方法

验证脚本位于 `/tmp/render-test`（会话内工具目录，不入库）：`probe12.mjs`（布局样式与回退原因）、`verify-real.mjs`（10 组物理用例）、`run-render.mjs`（抽帧）、`run-export.mjs`（编辑器导出 webm）。

### 6.1 默认 demo 基线（必须持续满足）

| 指标 | 第十二轮实测 | 说明 |
| --- | --- | --- |
| 节点数 / 命中数 | 36 / 36 | 一字一片、全部命中 |
| 命中时刻误差 | max 21.7ms，mean 11.3ms | 240Hz 子步；无 >40ms 迟到 |
| 球与拨片穿模 | worst −1.85px | 仅接触瞬间擦边，不到 1 帧 |
| 拨片间最小净空 | 13.8px | > 0，无重叠 |
| 五句样式 | stairR / row / scatter / fast / stairL | 零整句失败，8 处落差/倾角回退 |

### 6.2 极端配置记录（仅记录，不保证）

球 200（27 片、穿模 −32.6px）、球 100（36 片、0px）、重力 300（−11.2px）、重力 1800（36 片、0px）、无节拍兜底（29 片，1 次误时 106.7ms）、快段 10 字密集（16 片、−17.9px）。默认球径是唯一承诺的验收对象。

### 6.3 构建与手工检查

- `bun run build` 通过（chunk >500kB 警告属正常）
- `bun run dev` 后打开 `http://127.0.0.1:5173/#/editor/id_demo_frost` 预览/导出
- 转 mp4：`cd output && ffmpeg -y -loglevel error -i marbleFrost-sample.webm -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 160k -r 30 marbleFrost-sample.mp4`

---

## 7. 已知边界与后续可选方向

- **默认球径之外**：球 200 / 重力 300 / 快段超密等配置下布局搜索容量不足，可能丢字或穿模；若将来需要支持，先扩 `placeLine` 搜索空间再重定基线。
- **无节拍兜底**：音频缺失或未分析时按歌词均分，可能出现个别误时（~100ms）。
- **`scatter` 句**：个别字会因回退落到路中（如第十二轮「色」落在 x=223），视觉上呈紧凑折返而非典型左右跨边，可按需再调。
- **字色对比**：未撞拨片是淡玉底 + 墨青字，若主题换成暗夜配色（`night`）需复核可读性。
- **README 第 53 行附近**的「第十二轮」描述与代码同步维护，每轮改动后同步更新并提交。

---

## 8. 交付物

- 成片：`output/marbleFrost-sample.mp4`（30.003s，25,418,999 bytes，H.264 + AAC 160k，faststart）与 `output/marbleFrost-sample.webm`（VP9）
- 文档：`README.md`（功能与验收）、本文档（需求基线 + 实现地图）