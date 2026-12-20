# Music Reel · 音乐情绪卡片 MV 生成器

把一段音乐（**AI 按提示词生成**，或**自己上传**）自动编排成一支带歌词卡片的竖屏音乐短片：雾感磨砂背景、飘落落叶 / 光斑 / 气泡，每句歌词一张错落旋转的半透明毛玻璃卡片，随音乐逐句浮现；也可以切换到「弹珠落片」模板，让一颗虹彩弹珠沿墙面逐片弹射命中绑定歌词的拨片、边落边弹出拨弦音。最后代码合成导出 1080×1920 WebM 成片。

**在线示例**：https://music-reel.adep.top

## 🚀 一键部署到 adep（推荐）

**[👉 点这里，把这个仓库变成你自己的在线应用](https://adep.top/dashboard?importRepo=https%3A%2F%2Fgit.a.jajabjbj.top%3A6602%2Fa%2Fmusic-reel.git)**

没有账号？点上面的链接，系统会引导你注册，注册完成后自动弹出导入窗口——仓库地址已填好，点「创建」即可：函数入库 + 自动建表 + 前端发布，参数表单按 `data.yml` 弹出。

## 玩法

1. **音乐台**：两种方式拿到曲目——
   - **AI 生成**：填主题 / 意象、情绪、风格、人声或纯音乐、时长；未配置外部音乐服务时，可一键载入内置示例纯音乐先跑通整条链路。
   - **上传音乐**：上传 mp3 / wav / m4a / ogg，粘贴纯文本或 LRC 歌词，也可留空走纯背景片。
2. **编排台**：左侧按句编辑歌词与时间戳（可覆盖原曲歌词），中间实时预览竖屏成片，右侧调视觉——模板、配色、背景、粒子、卡片与文字、气泡球、歌词显示；草稿自动保存。预览循环播放，改参数自动从头重播，进入页面即尝试自动播放。
3. **导出**：Canvas 逐帧绘制 + `MediaRecorder` 代码合成 WebM（VP9 / VP8 + 音频轨，30fps），成片与封面帧存入项目存储，作品库可在线预览 / 下载 / 继续编辑。

## 特性

- **技术栈**：前端 Vue 3 + vue-router + Vite，帧合成引擎为纯函数 Canvas 渲染（同一份 `(config, ms)` 可在编辑器预览与导出逐帧复现）；后端 Bun 云函数 + SQLite。
- **两条生成路径**：提示词谱曲（适配层可插拔）/ 已有音频改造，同一套编排与导出管线。
- **七套视觉模板**：
  - **风铃挂卡**（wind）：弧形挂杆串黑珠、窄 pastel 挂卡摇摆浮动、悬浮单字、中部虹彩气泡球，对标参考片。
  - **弹珠落片**（marble）：虹彩气泡弹珠沿无限墙面逐片下滑，命中绑定歌词的拨片；镜头跟随弹珠平移。
  - **雾感毛玻璃**（mist）、**极简卡片**（clean）、**霓虹描边**（neon）、**胶片怀旧**（film，暗角 + 颗粒）、**舞台聚光**（stage，双锥光束 + 居中发光）。
- **弹珠轨迹自动编排**（marble）：
  - 纵向间距按歌词节奏间隔加权（密近疏远），横向递推小幅蜿蜒、相邻片横向差受限，保证球能逐片接住；
  - 拨片倾角跟随相邻段方向；段首 / 长句 / 多字拨片更大更近，短句更小更远，形成由远及近的近 / 中 / 远三层；
  - 相邻片之间走上凸抛物线弹射，两端严格落在下一片拨片几何中心，逐片完美命中；背景空拨片自动避让主拨片。
- **碰撞拨弦音**：命中拨片时用 WebAudio 合成五声音阶短促拨弦音（三角波 + 正弦泛音、快速衰减包络），按节点序号循环取音阶；时间窗 + 空间半径双重判定，逐句去抖。
- **四套配色**：粉紫 / 薄荷 / 暖橘 / 暗夜，每句卡片从主题色板取柔和色相。
- **三类装饰粒子**：落叶 / 气泡 / 光斑，数量与速度可调，可开关。
- **歌词三种显示**：卡片歌词 / 纯文字 / 隐藏；支持 LRC 时间戳解析，纯文本按时长均分时间点。
- **预览循环**：音频循环回绕后从头重新依次碰撞；空闲演示相位在曲目时长内循环，不脱轨直坠；改参数自动重头重播。
- **全程代码合成视频**：不调用任何文生视频模型，帧全部由浏览器 Canvas 渲染；AI 仅用于可选的音乐生成。
- **内置示例曲**：`public/assets/audio/demo.m4a`（30s 治愈纯音乐），零外部依赖即可演示闭环。

## 本地运行

```bash
# ① 安装依赖（Vue 3 / vue-router / Vite，云函数宿主为 Bun）
bun install

# ② 开发模式：Vite dev server，/api/* 自动代理到云函数，带热重载
bun run dev                   # http://127.0.0.1:5173

# ③ 生产构建 + 完整版 serve（函数 + 静态 site/ + SQLite，需 Bun 宿主）
bun run build                 # 产物输出到 site/（index.html + 资源 + 示例音频）
bun run serve                 # http://127.0.0.1:8787

# ④ Docker 一键运行（容器内先 build 出 site/，再由 adep serve 托管）
cp .env.example .env          # 按需改端口（缺省 8108）
docker compose up --build     # http://localhost:8108
```

⚠️ **serve 需 Bun 宿主**：`@adep/cli` 的 dist 为 bun build 产物，scripts 已显式 `bun --bun adep serve …`。前端发布前需先 `bun run build` 生成 `site/`。

## 目录结构（@adep/cli canonical）

```
music-reel/
├── adep.config.ts          # 结构声明：name / template / functionsDir / functions_prefix
├── package.json            # dev / build / preview + 容器入口（adep serve 口径）
├── vite.config.js          # Vue 3 插件 + adep() 云函数代理；构建产物输出到 site/
├── index.html              # SPA 入口（挂载 #app，加载 /web/src/main.js）
├── database/schema.sql     # 项目库结构（gitsync 与 serve --schema 同吃，幂等）
├── data.yml                # 模板参数声明（一键导入时弹参数表单）
├── functions/              # 云函数（.ts，HTTP 触发，前缀 /api）
│   ├── songs.ts            # 音乐：AI 生成适配层 / 上传 / 列表 / 详情
│   ├── videos.ts           # 视频项目：CRUD / 配置 / 成片登记与上传
│   ├── assets.ts           # 背景图等素材上传与列表
│   ├── lyrics.ts           # 歌词解析：LRC / 纯文本 → 句子结构
│   └── _shared/util.ts     # id / 时间戳 / 文本归一 / 歌词解析 / 路径切分
├── public/                 # Vite 原样拷贝的静态资源
│   └── assets/audio/demo.m4a
├── web/src/                # 前端源码（Vue 3 + vue-router）
│   ├── main.js / App.vue / router.js / api.js / state.js / ui.js
│   ├── components/         # RangeField 滑杆控件 / ToastHost 全局轻提示
│   ├── pages/              # Home 首页 / Composer 音乐台 / Editor 编排台 / Gallery 作品库
│   └── render/             # themes 主题 / particles 粒子 / engine 帧合成引擎 / pluck 拨弦音 / exporter 导出器
├── site/                   # vite build 产物（git / docker 忽略，发布时生成）
├── Dockerfile              # oven/bun:1，容器内 build 后 adep serve
├── compose.yaml            # 8108:8787 + env_file + .env 只读挂入 + app-data 卷 + ADEP_PUBLIC_URL + bun 探针
├── .env.example            # APP_PORT + 模板参数注释形态默认值
├── .dockerignore / .gitignore / LICENSE / preview.webp
```

## 模板参数（data.yml）

| 环境变量 | 说明 | 默认 |
|---|---|---|
| `MUSIC_PROVIDER` | 音乐服务商：`none` / `suno-compatible` / `suno` / `custom`（`suno-compatible` 为 Easel / 桥接认的值；上游只接受 `suno`/`custom` 时选 `suno`） | `none` |
| `MUSIC_API_BASE` | 外部音乐服务 API 地址（含路由前缀，如 `http://100.64.0.2:43140/suno`） | 空 |
| `MUSIC_MODEL` | 桥接实际模型（如 `minimax-music-3`） | `minimax-music-3` |
| `MUSIC_STYLE_DEFAULT` | 默认风格提示词 | 抒情，钢琴与人声，治愈氛围 |

> `MUSIC_API_KEY` 属于凭据类参数，**不进 data.yml**，在平台控制台标为 secret 配置；桥接默认不校验，以后设了 `BRIDGE_TOKEN` 再填。出网需在 `FUNCTIONS_FETCH_ALLOWLIST` 白名单内填桥接主机。
>
> **异步任务链路**：生成接口先落 `running` 并记录外部任务 ID，前端轮询详情时向后端续查；任务完成后由函数把桥接内网地址的音频下载下来回存项目存储，前端拿到的始终是项目存储直链。

### 后端接口（前缀 `/api`）

| 函数 | 方法 / 路径 | 职责 |
|---|---|---|
| `songs` | `GET /api/songs`、`GET /api/songs?id=`、`POST /api/songs/generate`、`POST /api/songs/upload`、`POST /api/songs`、`DELETE /api/songs?id=` | 歌曲元数据与音频文件 |
| `videos` | `GET /api/videos`、`GET /api/videos?id=`、`POST /api/videos`、`PUT /api/videos/:id`、`DELETE /api/videos/:id`、`POST /api/videos/:id/result`、`POST /api/videos/:id/upload-result` | 视频项目与配置、成片上传 |
| `assets` | `GET /api/assets`、`POST /api/assets` | 项目素材 |
| `lyrics` | `POST /api/lyrics/parse` | 歌词结构化 |

### 数据模型（SQLite，见 `database/schema.sql`）

- **songs**：id / title / source(`ai`|`upload`) / prompt / external_id（外部任务 ID）/ audio_url / duration_ms / lyrics_json / status / error / created_at。
- **videos**：id / title / song_id / config_json / status(`draft`|`exported`) / result_url / cover_url / created_at / updated_at。`config_json` 存视觉配置（模板 / 配色 / 背景 / 粒子 / 卡片 / 文字 / 气泡球 / 歌词模式）与 `overrideLines`（覆盖原曲的时间戳歌词 `[{ startMs, text }]`）。
- **assets**：id / kind / name / url / created_at。

## 数据与鉴权说明

当前版本为**开放调用**：作品与成片存入项目库，未接平台 OIDC 登录，不区分用户。涉及多设备同步 / 私有作品的场景，后续按平台 OIDC 登录教程接入（静态站开 SPA 回退、未登录放显性登录入口、登录前匿名数据并入）。

## 后续可扩展

- 拨片合成音混入导出成片音轨（当前拨弦音仅在编辑器预览命中时触发，导出成片仍只混背景曲）。
- 弹珠轨迹独立参数：间距 / 球速 / 跟随高度 / 拱起幅度，暴露为编辑器滑杆。
- 歌词逐字对齐（ASR 打轴）与逐字高亮。
- 更多模板：水彩、舞台烟火；模板市场。
- 封面自动生成（取高潮帧 + 标题排版）。
- 多比例导出：16:9 / 1:1；竖屏 / 横屏自适应。
- 云端渲染 Worker（长视频不占浏览器）。

## License

[MIT](LICENSE)
