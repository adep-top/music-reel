# 弹珠落片 · 霜玻风铃（marbleFrost）需求与实现文档

- 文档版本：v2.1（2026-12-20），对应代码 `HEAD` = P0 基线（`0826c79`）+ P1-1 容量探测（`verify:sweep`）；v1.0 基线为 `9cd7f7b` 第十二轮打磨
- 适用范围：`music-reel` 项目 template `marbleFrost`，样板作品 `id_demo_frost`（30s、1080×1920）
- 素材来源：本会话第 1–12 轮需求沟通记录、第 13 轮（P0）审查决策与实测、第 14 轮（P1-1）容量扫描实测、历次提交信息、`README.md` 与当前代码
- 用法：本文是「需求基线 + 实现地图」。后续改动的原则、约束、验收数字以本文为准；**优先级路线图与 P0/P1/P2 行动计划见 `docs/plan-marbleFrost.md`**；逐轮细节见文末变更记录
- v2.0 变更摘要：验收改为**分层口径**（布局硬性 + 物理容差）；新增支持范围（§2.5）与异常/降级路径（§2.6）；验收从临时 `/tmp` 脚本改为**可执行命令**（§6）；新增**容量守卫**（排不下就拦截，绝不静默丢字）；修正节拍表换歌失效与失败不重试；编辑器隐藏 marbleFrost 无效控件并只开放已验证档位
- v2.1 变更摘要：新增 `verify:sweep` 容量探测（§6.6）；**P1 目标范围回调**——原「相邻字 ≥0.25s」全网格不可行，改为「慢段 ≥0.5s、快段 ≥0.8s」，并记录 `fast` 样式小间隔穿模、小球穿模、兜底默认档不可行、守卫耗时四类待修项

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
| H3a | **布局零重叠（硬性）**：拨片之间至少留 10px 净空；`validPlacement` 统一阈值——球心距其它片 ≥ R+6、轨迹弦线/弧线距其它片 ≥ R+5、本片不挡上一段弧线 ≥ R+8；头尾两片沿真实弹道距自身片 ≥ R−0.6（切向接触的几何余量） |
| H3b | **物理穿透容差**：240Hz 每个子步计算「球心到各拨片 OBB 距离 − R」的穿透深度，**单步最大 ≤2px，且 >2px 的子步帧数必须为 0**；贴面停靠（如长停顿在片上等待）允许连续多帧 ≤2px（默认实测最大 1.85px、连续 46 帧 ≈0.19s）。不再使用「任何时刻不重叠」这种不可判定的表述 |
| H4 | **一字一片、片片必被撞、绝不静默丢字**：每个歌词字对应一片拨片，场景中出现的每片拨片都会真实碰撞；不允许放「不参与碰撞的装饰拨片」。**任何配置/歌词下节点数 < 字数时，编辑器守卫必须拦截预览与导出并明确提示**（遮挡舞台 + 暂停播放 + 禁用导出 + 顶部横幅 + 「恢复推荐值」），不得输出缺字成片 |
| H5 | **拨片固定不动**：拨片不摆动、不旋转、不左右摇摆；球一碰就弹走的是球，不是片。因此 run 模式下弹珠弹性、回摆速度、回摆阻尼、摆动幅度均不生效，编辑器对 marbleFrost 隐藏这些控件 |
| H6 | **统一规格（P0 默认档）**：所有钢琴拨片都是同样大小的长方形窄片（66×28），窄于球径（默认球径 99.2），确保球从两侧包过去只压长边正中。**前提是球径 > 片长 66 → 球大小 ≥110**：P0 编辑器只开放已验证档位（球 150–160），P1 起改为比例约束 `cw ≈ 0.66×球径`（见路线图） |

### 2.2 视觉与交互需求

| 编号 | 需求 | 实现要点 |
| --- | --- | --- |
| V1 | 拨片是**玻璃质感、晶莹剔透**的钢琴片 | MeshPhysicalMaterial：transmission 0.86、thickness 22、roughness 0.05、attenuationDistance 22、clearcoat 1、envMapIntensity 1.55、dispersion 1.1、iridescence 0.3 |
| V2 | **每片拨片颜色都不一样** | `_frostRunColors`：主题主色取色相，按黄金角 137.5° 步进，饱和度 62–80%、明度 70–78% 微差；按拨片数生成（至少 48 个候选），36 片 = 36 色 |
| V3 | **没撞时是不发光的玻璃，像玉片/瓷器** | 暗态：淡玉色 `#dcebe4` 掺 45% 本色、transmission 0.80、roughness 0.16、bumpScale 0.9、thickness 18、attenuationDistance 60、emissive 0；字为墨青阴刻 |
| V4 | **被撞之后发光**（点亮成自己的颜色并常亮） | 亮态 150ms 内过渡：`lighten(hex,0.30)` + 自发光 `lighten(hex,0.12)`、transmission 0.9、roughness 0.04、bumpScale 0.35、thickness 24、attenuationDistance 22、iridescence 0.37、`emissiveIntensity 0.62 + 0.85·flash`；命中瞬间尺寸脉冲 1+0.055·flash + 背景柔光晕 `_drawFrostLitGlow` + 玻璃裂纹 `_drawGlassHitFx` |
| V5 | **立体感 + 真实投影** | 透视相机（焦距 1500px 反算 fov）三层：墙 z=0、拨片 z=46、弹珠 z=120；`k=(D−z)/D` 透视补偿使投影与 2D 物理平面逐像素对齐；左上斜射主光 + VSM 软阴影投在墙面 ShadowMaterial 接收层 |
| V6 | 拨片背面长边正中粘**黑色螺纹钢筋垂直插进墙里** | 钢筋沿法线 −z 入墙 26px（`rodLen = cardBack + 26 + zj`），贴墙法兰圈 + 两道筋环 + 背面垫圈；每片插深有 ±4.5px 确定性微差（`zj`），看起来像人工一片片按进去的 |
| V7 | 字**刻在片正面中央**，随片旋转 | `_drawFrostChars`：字号 `min(max(text.size·0.62, ch·0.6), 40)`；未撞墨青阴刻 `rgba(62,84,86,0.9)`，亮态白色 + 配色柔光（`text.color` 只影响亮态字色） |
| V8 | 场景氛围：霜玻璃窗墙、枫叶雨、气泡 | 写实底图 `public/assets/bg/frost-glass.jpg`；`_drawFrostWall`、`_drawFrostRacks`（墙面暗弧纹）、`_drawFrostLeaves`（7 列×5 片五裂橙枫叶）、`_drawFrostBubbles`（12 个上升小气泡）、`_drawFrostBallRing`（泡泡弹珠彩虹膜环 + 高光） |

### 2.3 排布与节奏需求（「乱中有序」）

| 编号 | 需求 | 实现要点 |
| --- | --- | --- |
| P1 | 下楼梯的坡**不能太规矩**，要「看起来很乱，但乱中有序，能保证节奏对上」 | 落差不再量化成固定档位；逐片计算「理想落差 / 理想倾角 / 理想拍距」再按比例回退（落差 ×0.92→0.08、倾角理想→×0.62→0→反向）；叠加逐片微抖动（横 ±6px、纵 ±8px、拍距权重 0.78–1.22） |
| P2 | 楼梯不一定直线，**可以有弧度下坡，也可以直的** | `stairR/stairL`：首级陡、坡度随 `bend=(rB−0.5)·1.3` 由陡到缓或由缓到陡，整体走弧线 |
| P3 | **样式多样**，不能只有左右重复 | 每句按 `patterns = ['stairR','row','scatter','stairL']` 轮换（快句固定 `fast`）：弧形长阶梯 / 波浪横排（正弦波谷，纵向 11–45px 起伏）/ 左右两侧随机落点的大之字折返 / 快段窄阶梯（横向 75–101px、纵向 29–50px）/ `free` 兜底 |
| P4 | **不会每片间距一模一样、角度一模一样** | 同上；间距由逐片权重 `rawW = 0.78+0.44·prand(...)` 决定，倾角幅值逐片不同（k=0 为 0.5+0.45·r，k≥1 为 0.36+0.88·r） |
| P5 | 每句要有足够行程（长阶梯一直走到边） | 句首「探步」：优先顺上一片出射方向探出 148–170px；若该侧横向行程不足 360px（上一句收在中路）则改探另一侧；探步片（k=0）与第二片（k=1）两步前瞻，都通过才接受 |
| P6 | 节奏必须对得上 | `analyzeRhythm` 从音频提取击键 onset；时刻吸附节拍；**快段合并**：间隔 <380ms 的连续快拍两两并成 ~0.45–0.5s 一拍（demo 原始 52 拍 → 合并后 43 拍 → 36 字）；长停顿（gap>0.92s）球先停在片上，到下一拍前 ~0.9s 才起跳 |
| P7 | 弹道轻快、不要重力感太重 | run 模式有效重力 `gEff = clamp(gravity×0.8, 430, 720)`（demo 680→544）；慢段一字一拍轻弹，快段连续之字弹落 |
| P8 | 杆件/排布看起来像**人工插到墙上的样子** | 间距、角度、插深（zj ±4.5px）三者都逐片不同，且所有随机都由 `prand` 确定性生成（同输入永远同一布局） |

### 2.4 样板作品 `id_demo_frost` 基线配置

- 30s、1080×1920；`template: 'marbleFrost'`、`palette: 'pink'`（`cardColors[0] = #f7c6dd`）
- `ball.size = 160` → `R = 160/2 × 0.62 = 49.6`；`physics = { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 }`
- `text = { size: 44, color: '#ffffff', stroke: true, scatter: true }`；`card.radius = 22`（拨片圆角取 `min(radius, 9)`）
- 歌词 5 句 36 字：月光落在旧窗台@400（7）· 风把思念轻轻吹来@6000（8）· 夜色慢慢白@13200（5）· 雨滴敲醒沉睡的街@17600（8，快段）· 月光还是那么温柔@22800（8）
- 真实节拍表 `rhythm`：52 beats，fast 19 个（fixture 见 `scripts/verify/fixtures/demo-rhythm.json`）；合并后 43 拍
- 实测五句样式：`stairR` → `row` → `scatter` → `fast` → `stairL`

### 2.5 支持范围与验收档位（P0）

| 档位 | 范围 | 承诺 |
| --- | --- | --- |
| **默认档（硬门槛，CI）** | 样板 demo：30s / 36 字 / 球 160 / 重力 680 / 真实节拍 / pink | 通过 §6 全部门槛：零丢字、100% 命中、净空 ≥10px、穿透 ≤2px、时序 p100 ≤40ms & p95 ≤33ms、五句样式符合基线；由 `bun run verify:marble` 判定 |
| **已验证档位（编辑器开放）** | 球 150–160（步进 5）、重力 680–720（步进 10），已逐一验证的组合见 §6.2 | 默认档全部门槛；跨界组合（如球 150 + 重力 720）不保证，由容量守卫拦截 |
| **已知超范围档位（P0 拦截，不是静默降级）** | 球 120–140 / 170–260；重力 <680 / >720；无节拍兜底；快段 10 字密集；非 demo 上传歌曲 | 不得静默出片：节点数 < 字数 → 编辑器守卫拦截；**当前布局容量对参数高度敏感**（见 §7），P1 通过自动适配放开 |
| **目标范围（P1，未验收，不得写入承诺）** | 上传歌曲 30–180s、总字数 ≤150、单句 ≤20 字；相邻字时刻（P1-1 探测回调）：**慢段 ≥0.5s、快段（`fast` 样式）≥0.8s**；球 80–260、重力 300–1400（真实有效重力 240–1120，去掉 clamp）；无节拍均分兜底不丢字、纯钢琴/人声清唱改进节拍提取 | 见 `docs/plan-marbleFrost.md` P1 与本文 §6.6：慢段 0.6s / 150 字全网格 65.5% 组合通过（时长/字数/单句上限成立）；原 0.25s 不成立已作废；`fast` 样式 0.55–0.6s 有穿模待 P1-2 修；无节拍兜底当前默认档不在通过集内（P1-4） |
| **非功能（P0 桌面档）** | 桌面 Chrome 1080p | 抽帧渲染均值 ≤33ms/帧（实测 2.5ms/帧）；完整导出耗时 ≤1.5×曲长（30s 实测 31.1s ≤45s）；无 WebGL 回退能出片（`_drawMarbleRun2D`）；移动端 / 弱机不在 P0，放 P2 |

### 2.6 异常与降级路径

| 场景 | 行为 | 验证方式 |
| --- | --- | --- |
| 换歌 / 音频 URL 变化 | `config.rhythm` 带 `sourceUrl` 标记所属音频；与当前 `song.audioUrl` 不一致时旧表失效、重新分析并覆盖 | 代码审查 + `verify:export` 检查落库节拍表含 `sourceUrl` |
| 节拍分析失败（网络 / 解码） | 解除 URL 重试锁（`rhythmForUrl=''`），界面提示「节拍分析失败：暂用已保存的节拍表或按歌词均分，修改参数后会重试」；下次改参数 / 重进页面会重试 | 同上；不再永久卡死在同一首歌 |
| 未检测到节拍（`beats` 为空） | 丢弃别首歌遗留的旧节拍表，按歌词均分兜底并在舞台下方明示「未检测到节拍，已按歌词均分排片」；若均分排不下 → 容量守卫拦截 | §6.3「无节拍兜底」记录（当前 29/36 → 拦截） |
| 排不下（节点数 < 字数） | **容量守卫**：舞台遮罩显示「排不下 X / Y 字」、暂停播放、导出按钮禁用、顶部横幅提示、提供「恢复推荐值（球 160 / 重力 680）」一键回退 | §6.4 浏览器实测：球 200 → 27/36 拦截，点恢复后解除 |
| WebGL 不可用 | 回退专用 2D 画法 `_drawMarbleRun2D`（同配色、同暗亮逻辑），底图仍为霜玻璃 | 手工 / 后续纳入 verify:browser |
| 空歌词 | 无拨片，正常输出背景与粒子 | 手工 |
| 暗夜配色（`night`） | 未撞拨片为淡玉底 + 墨青字，可读性未复核 | 列入 P1 |

---

## 3. 数据流与交互

```
音频 ──► analyzeRhythm(mono, sr) ──► config.rhythm {beats, fast, beatPeriod, sourceUrl}
                                         │   （sourceUrl 不匹配当前音频 → 重算；失败解除重试锁）
歌词 overrideLines ─┐                    │
config(ball/physics)┴──► buildRunNodes(lines, totalMs, rhythm, {ballRadius, gravity})
                              │  一字一片节点：{tMs, text, wx, wy, tilt, _out, geom{cw:66,ch:28}}
                              │  ▲ Editor 容量守卫：同函数试算，节点数 < 字数 → frostBlocked 拦截预览/导出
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

编辑器（`web/src/pages/Editor.vue`）加载 `marbleFrost` 作品时自动解码音频 → `analyzeRhythm` → 写入 `config.rhythm`（含 `sourceUrl`）；预览与离线导出共用同一引擎。加载/改参数/改歌词 180ms 防抖后运行容量守卫 `checkFrostLayout`。

### 3.1 marbleFrost 控件生效矩阵（P0）

| 控件 | marbleFrost 是否生效 | 编辑器处理 |
| --- | --- | --- |
| 模板、配色、背景、粒子、歌词显示、字号、文字颜色 | 生效（文字颜色只作用于点亮后的字色） | 保留 |
| 歌词卡片 · 圆角 | 生效但被 `min(radius, 9)` 截断 | 滑杆上限收到 9 |
| 歌词卡片 · 不透明度 / 随机倾角 / 摆动幅度 / 排布 | **不生效**（run 模式拨片固定、节点自有布局） | 隐藏 |
| 文字 · 描边 | 不生效（刻字自绘） | 隐藏 |
| 文字 · 散落单字 | 等价于「显示片心刻字」开关 | 改名为「显示片心刻字」 |
| 球大小 | 生效但 P0 布局容量高度敏感 | P0 只开放 150–160；P1 放开 80–260 |
| 弹珠物理 · 重力 | 生效（`gEff = clamp(g×0.8, 430, 720)`） | P0 只开放 680–720；P1 放开 300–1400 并真扩物理 |
| 弹珠物理 · 弹珠弹性 / 拨片回摆速度 / 回摆阻尼 | **不生效**（run 模式 `_onHit` 直接重置球速、拨片为静态刚体） | 隐藏 |

---

## 4. 代码实现映射

| 文件 | 行数 | 职责 | 关键符号 / 位置 |
| --- | --- | --- | --- |
| `web/src/render/marbleRun.js` | 594 | 节拍分析 + 逐字布局 + 防穿模校验 | `analyzeRhythm` L18；`topBall` L172；`validPlacement` L187；`buildRunNodes` L243；`placeLine`/`placeChar`（内部，含 `stepOne` 样式与两步前瞻）；常量 `CARD_CW=66`、`CARD_CH=28` L162–163；辅助 `obbGap`/`distPointOBB`/`distSegOBB`/`arcClear` |
| `web/src/render/marblePhysics.js` | 485 | planck.js 物理（runStyle 模式） | 构造 L72（`gravity = clamp(phys.gravity×0.8,430,720)`；runStyle 拨片为 static 刚体 L118–128）；`_step` L235；`_onHit` L291；`_topCenter` L387；`_kickRun` L398；`_kickToward` L432；`state` L466 |
| `web/src/render/marbleGlass.js` | 493 | Three.js 玻璃渲染层 | `_cardGeometry` L173（厚 17、倒角 3.5）；`_cardMaterial` L195（frost 彩玻参数）；`_rodMaterial` L234；`syncNodes` L249（钢筋入墙、法兰/筋环/垫圈、zj 抖动）；`render` L344（透视补偿、暗→亮状态机、弹珠泡泡材质） |
| `web/src/render/engine.js` | 2034 | 主渲染引擎（2D 合成 + 调度） | `_marbleNodes` L276（`ballRadius = size/2×0.62`）；`_ensureMarbleSim` L289；`_drawMarble` L456（`runColors` L474）；`_drawMarbleGlass` L602；`_drawFrostWall` L683；`_drawFrostRacks` L728；`_drawFrostBallRing` L759；`_drawFrostBubbles` L797；`_drawFrostChars` L824；`_hslHex` L860；`_frostRunColors` L877；`_drawFrostLitGlow` L895；`_drawMarbleRun2D` L922；`_drawFrostLeaves` L1007；`_drawGlassHitFx` L1088；`_drawHitSparkles` |
| `web/src/render/marbleLayout.js` | 90 | 确定性伪随机 + 通用布局几何 | `prand(n)` L6；`nodeGeometry` L84 |
| `web/src/render/themes.js` | 41 | 配色 / 模板 / 粒子表 | `PALETTES.pink/mint/sunset/night`；`TEMPLATES.marbleFrost = { name:'弹珠落片 · 霜玻风铃', marble:true, glass:true, frost:true }` |
| `web/src/pages/Editor.vue` | 666 | 编辑器：节拍分析 + 容量守卫 + 控件矩阵 | `rhythmState` L175；`rhythmMatchesSong`/`ensureRhythm` L183（`sourceUrl` 校验、失败清 `rhythmForUrl`）；`frostGuard`/`frostBlocked` L242–243；`checkFrostLayout` L245；`resetFrostDefaults` L279；`onExport` 守卫 L330；模板控件 `v-if="isFrost"` 区块 |
| `web/src/style.css` | — | 舞台遮罩样式 | `.stage-block` |
| `scripts/verify/` | — | 可入库验收脚本 | `lib.mjs`（纯模拟指标与门槛）、`verify-marble.mjs`（硬门槛）、`probe-layout.mjs`（布局探针）、`sweep.mjs`（容量扫描，输出 `output/verify-sweep/report-*.md`）、`browser.mjs`（Chrome 定位/启动）、`render-frames.mjs`、`export-webm.mjs`、`fixtures/demo.mjs` + `demo-rhythm.json` |
| `package.json` | — | 验证命令 | `verify:marble` / `verify:probe` / `verify:sweep` / `verify:render` / `verify:export` / `verify:browser`；devDependency `playwright-core` |
| `public/assets/bg/frost-glass.jpg` | — | 霜玻璃窗写实底图 | 引擎按需加载 |
| `README.md` | — | 功能与验收说明 | 模板条目与「验证（marbleFrost）」小节已回写 |

### 4.1 关键常量速查

| 类别 | 参数 | 值 |
| --- | --- | --- |
| 拨片几何（P0） | 长×宽、圆角 | 66×28，`min(card.radius, 9)` = 9 |
| 三维分层 | `Z_WALL / Z_CARD / Z_BALL / CAM_D` | 0 / 46 / 120 / 1500 |
| 主光 | `KEY_DIR` | {x:−0.52, y:0.82, z:1.05}（左上斜射），VSM 阴影 radius 7 / blurSamples 14 / 2048 |
| 钢筋 | 半径 / 入墙深度 / 插深抖动 | 4.0px / 26px / `zj ∈ ±4.5px` |
| 布局硬约束 | 片间净空 / 球心距其它片 / 其它片弦线与弧线 / 本片不挡上段弧线 / 头尾自身片 | ≥10px / ≥R+6 / ≥R+5 / ≥R+8 / ≥R−0.6 |
| 布局落差 | `maxDy = 0.40·gEff·min(dt,0.9)²`（≥0.5） | demo dt=0.8 → 139.3px |
| 物理 | 子步 / 有效重力 / 初速截断 | 240Hz / `clamp(g×0.8, 430, 720)`（demo 544）/ >5200 |
| 物理穿透容差 | 单步最大 / 超容差帧数 | ≤2px / 必须为 0（贴面停靠可连续多帧） |
| 时序门槛 | 默认档 max / p95；扩展档 max / p95 | ≤40ms / ≤33ms；≤80ms / ≤50ms |
| 编辑器 P0 开放档位 | 球大小 / 重力 | 150–160（步进 5）/ 680–720（步进 10） |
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
| 第 13 轮（P0） | `0826c79` | 文档审查：验收口径矛盾、验收不可复现、控件与承诺冲突、场景/异常缺失、事实漂移、计划缺失 | v2.0 文档：分层容差口径（H3a/H3b）、支持范围（§2.5）、异常与降级（§2.6）、控件矩阵（§3.1）、可执行验收（§6）；代码：容量守卫（排不下拦截 + 恢复推荐值）、节拍 `sourceUrl` 重算与失败重试、marbleFrost 隐藏无效控件并只开放已验证档位（球 150–160 / 重力 680–720）、`scripts/verify/` 入库；新增 `docs/plan-marbleFrost.md` |
| 第 14 轮（P1-1） | 本次提交 | 目标范围「相邻 ≥0.25s」是否可行、可行域形状、兜底默认档是否可用 | 新增 `verify:sweep` + §6.6：回调为慢段 ≥0.5s / 快段 ≥0.8s；确认 30–180s / 150 字 / 单句 20 字成立；发现 `fast` 长句穿模、小球穿模、兜底默认档不可行、守卫 150 字最慢 898ms 四项 P1-2/P1-4 前置 |

---

## 6. 验收基线与验证方法

**硬门槛（必跑，CI 可接）**：`bun run verify:marble` —— 纯布局 + 240Hz 物理模拟，不依赖浏览器，失败退出码 1。口径：布局层（零丢字、100% 命中、净空 ≥10px）+ 物理层（单步最大穿透 ≤2px，>2px 帧数为 0）+ 时序层（默认档 max ≤40ms / p95 ≤33ms）+ 五句样式符合基线。对「已知超范围档位」额外校验**禁止静默破片**：要么丢字 >0（被编辑器守卫拦截），要么满足全部门槛——不允许「没丢字但穿模/时序超标」被当成正常输出。

**按需（浏览器，需先 `bun run dev`）**：
- `bun run verify:probe` —— 布局探针，打印五句样式、逐字坐标与回退原因
- `bun run verify:render` —— 抽帧到 `output/verify-frames/`，打印 `frostBg`、命中数、每帧耗时、弹珠屏幕范围
- `bun run verify:export` —— 打开 `#/editor/id_demo_frost` 等节拍落库后走完整导出，保存 `output/marbleFrost-sample.webm`，判断导出耗时 ≤1.5×曲长
- `bun run verify:browser` —— 连续跑 render + export

fixture：`scripts/verify/fixtures/demo.mjs`（歌词、球径、重力、物理参数）+ `demo-rhythm.json`（真实音频分析得到的 52 拍节拍表）。改音频或改 `analyzeRhythm` 后必须重录 fixture 并更新本节数字。

### 6.1 默认档实测（`verify:marble` 第一段）

| 指标 | 实测 | 门槛 |
| --- | --- | --- |
| 节点数 / 命中数 / 字数 | 36 / 36 / 36 | 必须相等（零丢字、全部命中） |
| 拨片间最小净空 | 13.81px | ≥10px |
| 命中时刻误差 | max 21.7ms、p95 20ms、mean 11.3ms | max ≤40ms、p95 ≤33ms |
| 物理穿透 | max 1.85px；>2px 帧 0；贴面帧 78（最长连续 46 帧 ≈0.19s） | max ≤2px、>2px 帧 = 0 |
| 五句样式 | stairR / row / scatter / fast / stairL | 与基线一致 |
| 回退 / 失败 | fallback 8（落差/倾角回退）、fail 0、hard 0 | fail 0 |

### 6.2 已验证档位实测（编辑器 P0 开放范围）

| 组合 | 字数/节点/命中 | 净空 | 时序 max / p95 | 穿透 max | 结果 |
| --- | --- | --- | --- | --- | --- |
| 球 150 / 重力 680 | 36 / 36 / 36 | 13.81px | 21.7 / 20ms | 1.34px | PASS |
| 球 155 / 重力 680 | 36 / 36 / 36 | 13.81px | 21.7 / 20ms | 1.58px | PASS |
| 球 160 / 重力 690 | 36 / 36 / 36 | 14.00px | 21.7 / 20ms | 1.85px | PASS |
| 球 160 / 重力 700 | 36 / 36 / 36 | 14.18px | 21.7 / 20ms | 1.82px | PASS |
| 球 160 / 重力 710 | 36 / 36 / 36 | 14.36px | 21.7 / 20ms | 1.82px | PASS |
| 球 160 / 重力 720 | 36 / 36 / 36 | 14.54px | 21.7 / 19.2ms | 1.83px | PASS |
| 球 155 / 重力 710 | 36 / 36 / 36 | 14.36px | 21.7 / 20ms | 1.53px | PASS |

> 注意：布局容量对参数高度敏感——同一 demo 在球 150 + 重力 720 的跨界组合下就只放得下 28/36 字（被守卫拦截）。因此 P0 只把上表组合写进开放范围，P1 自动适配后再放开。

### 6.3 已知超范围档位（P0 被守卫拦截，记录不保证）

| 配置 | 节点/字数 | 穿透 max（>2px 帧） | 时序 max | 处理 |
| --- | --- | --- | --- | --- |
| 球 200 | 27/36（丢 9） | 32.56px（64 帧） | 13.3ms | 拦截 |
| 球 120 | 28/36（丢 8） | 0.89px（0） | 19.2ms | 拦截 |
| 重力 600 | 31/36（丢 5） | 0px（0） | 34.2ms | 拦截 |
| 重力 900 | 28/36（丢 8） | 0.69px（0） | 15ms | 拦截 |
| 无节拍兜底（rhythm=null） | 29/36（丢 7） | 1.64px（0） | 106.7ms | 拦截（P1 目标：均分兜底不丢字） |
| 快段 10 字密集（22 字） | 16/22（丢 6） | 17.85px（55 帧） | 15.8ms | 拦截 |
| 球 150 / 重力 720（跨界） | 28/36（丢 8） | 1.69px（0） | 19.2ms | 拦截 |

### 6.4 浏览器验证实测（2026-12-20，桌面 Chrome headless）

- `verify:render`：`frostBg=true`、`hits=36`、30 帧均值 2.50ms/帧（≈400fps，1080×1920）、弹珠屏幕范围 x 398–610 / y 658–755（H=1920）、无 console 报错
- `verify:export`：节拍表落库 `{beats: 52, fast: 19, sourceUrl: true}`；导出耗时 31.1s（门槛 ≤45s）；产物 `output/marbleFrost-sample.webm`（vp9，14,943,937 bytes）；无报错
- 编辑器守卫实测：把 demo 配置的 `ball.size` 改为 200 → 横幅「只能排下 27 / 36 个字」、导出按钮禁用、舞台遮罩「排不下：27 / 36 字」；点「恢复推荐值」→ 球 160 / 重力 680、遮罩消失、导出恢复可用
- marbleFrost 控件实测：右侧只剩生效控件（圆角 0–9、字号 28–64、球大小 150–160、重力 680–720 等），弹性 / 回摆 / 不透明度 / 随机倾角 / 摆动幅度 / 排布 / 描边均不显示

### 6.5 构建与手工检查

- `bun run build` 通过（chunk >500kB 警告属正常）
- `bun run dev` 后打开 `http://127.0.0.1:5173/#/editor/id_demo_frost` 预览 / 导出
- 转 mp4：`cd output && ffmpeg -y -loglevel error -i marbleFrost-sample.webm -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 160k -r 30 marbleFrost-sample.mp4`

### 6.6 P1-1 容量探测（`verify:sweep`，2026-12-20）

- **命令**：`bun run verify:sweep`（默认 5 个核心场景：demo / sparse150 / mid150 / dense150 / fallback36，顺序约 10 分钟）；`bun run verify:sweep -- --only=gap550` 等单跑；报告写 `output/verify-sweep/report-<场景>.md`（不进 git）。
- **网格**：球 80–260（步进 10）× 重力 300–1400（步进 20）= 1064 组/场景；先布局（节点=字数且净空 ≥10px），再对通过者跑 240Hz 物理 + 时序（demo 默认档门槛，其余扩展档）。当前 `gEff` 仍带 clamp，故重力轴在 >900 后等价；P1-2 去掉 clamp 后必须重跑。
- **全网格结果**：

| 场景 | 布局通过 | 物理+时序通过 | 备注 |
| --- | --- | --- | --- |
| demo 36 字（默认档门槛） | 267（25.1%） | 248（23.3%） | 球 80–120 大段可过；130–170 窄窗（130: 560–640，140: 620–660，150: 660–680，160: 680–720，170: 840）；180 配 900–1400 可过；190–260 为 0 |
| sparse150 180s / 150 字 / 句内 0.6s 慢段 | 698（65.6%） | 697（65.5%） | 150 字上限与长时长成立；球 220/g620 布局过但穿透 68.2px |
| gap550 150 字 / 0.55s 快段 | 230 | 28（2.6%） | 过者多为小球，其余穿透 ≥24.8px |
| gap500 150 字 / 0.5s 快段 | 111 | 0 | 布局仅过球 80–130，物理全挂 |
| gap450 150 字 / 0.45s 快段 | 55 | 0 | — |
| mid150 150 字 / 0.4s 快段 | 0 | 0 | 最多放下 98/150 |
| dense150 150 字 / 0.25s 快段（原最坏用例） | 111 | 0 | 通过布局者穿透 24.8px+（球心进拨片），**不可用** |
| fallback36 无节拍均分 | 71 | 61（5.7%） | 默认球 160/g680 不在通过集内；可行集中在球 170–200 + 中高重力 |

- **快慢对照（5 代表组合 × 20 字长句）**：`fast=0` 时 0.5s 起 5/5 通过（0.4s 0/5 仅 8/150 字）；`fast=1` 时 0.5–0.6s 全挂（0.55–0.6s 布局满但穿透 49.6–62px），0.7s 2/5，0.8s 5/5 通过。→ **慢段 ≥0.5s、快段 ≥0.8s**；`fast` 样式长句穿模入 P1-2。
- **守卫耗时**：`buildRunNodes` 150 字场景均值 35–170ms、最大 898ms（dense150）；P1-2 需缓存/增量或 Worker，目标单次 ≤100ms。

---

## 7. 已知边界与风险

- **布局容量高度敏感（P0 最大风险）**：默认 demo 在球 120–140、170–260 与重力 540–660、740–900 等档位都会整句放不下（丢 5–13 字），并非“只是极端配置不保证”。P0 用「容量守卫拦截 + 只开放已验证档位」兜底；根治靠 P1 自动适配（路线图 P1-1/P1-2）。
- **无节拍兜底当前不达标**：`rhythm=null` 时 demo 只放下 29/36 字且最大时序误差 106.7ms → 被守卫拦截；P1-4 要把「均分兜底不丢字」做进验收，并改进纯乐器/人声清唱的节拍提取。
- **上传歌曲范围经 P1-1 探测回调**：30–180s / ≤150 字 / 单句 ≤20 字在慢段 0.6s 下成立（sparse150）；原「相邻 ≥0.25s」全网格不可行，改为慢段 ≥0.5s、快段 ≥0.8s；0.45s 及以下当前算法无论球/重力均不可用，由守卫拦截。
- **`fast` 快段样式长句风险**：0.55–0.6s、20 字快句布局可满但穿透 49.6–62px（球心进入拨片）；P1-2 需修弹道或限制快段单句字数，此前不得声称支持 0.5–0.7s 快段。
- **小球穿模风险**：球 80–130（球径 < 片长 66）在 gap500 / dense150 布局通过后穿透 24.8px+，H6「球包住片」前提失效；P1-2 比例缩放须同步改小球接触判定。
- **守卫性能**：150 字场景 `buildRunNodes` 最大 898ms，编辑器交互可能卡顿；P1-2 需优化到单次 ≤100ms。
- **`scatter` 句**：个别字会因回退落到路中（如「色」落在 x=223），视觉上呈紧凑折返而非典型左右跨边，P1 可再调。
- **字色对比**：未撞拨片是淡玉底 + 墨青字，`night` 暗夜配色下可读性未复核（P1）。
- **移动端 / 无 WebGL 自动验证**：P0 仅桌面 Chrome 验证；无 WebGL 回退靠手工，移动端放 P2。
- **浏览器验证依赖**：`verify:render` / `verify:export` 需要本机 dev server、`playwright-core` 与 Chrome（`CHROME_PATH` 可指定），不是硬门槛。
- **文档同步**：每次改动后需更新 §6 数字、README 与路线图状态。

---

## 8. 交付物

- 验收脚本：`scripts/verify/`（`verify:marble` 硬门槛 + `verify:probe` / `verify:sweep` / `verify:render` / `verify:export` 按需）+ fixture `scripts/verify/fixtures/`
- 文档：`README.md`（功能与验收）、`docs/requirements-marbleFrost.md`（本文，需求基线 + 实现地图）、`docs/plan-marbleFrost.md`（决策记录 + P0/P1/P2 路线图）
- 成片：`output/marbleFrost-sample.mp4`（30s，H.264 + AAC 160k，faststart；由 webm 转码）与 `output/marbleFrost-sample.webm`（VP9，`verify:export` 最近一次产物）；`output/verify-frames/` 为抽帧/界面截图（验证产物）