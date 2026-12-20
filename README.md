# Music Reel · 音乐情绪卡片 MV 生成器

把一段音乐（**AI 按提示词生成**，或**自己上传**）自动编排成一支带歌词卡片的竖屏音乐短片：雾感磨砂背景、飘落落叶 / 光斑 / 气泡，每句歌词一张错落旋转的半透明毛玻璃卡片，随音乐逐句浮现，最后代码合成导出 1080×1920 WebM 成片。

**在线示例**：https://music-reel.adep.top

## 🚀 一键部署到 adep（推荐）

**[👉 点这里，把这个仓库变成你自己的在线应用](https://adep.top/dashboard?importRepo=https%3A%2F%2Fgit.a.jajabjbj.top%3A6602%2Fa%2Fmusic-reel.git)**

没有账号？点上面的链接，系统会引导你注册，注册完成后自动弹出导入窗口——仓库地址已填好，点「创建」即可：函数入库 + 自动建表 + 前端发布，参数表单按 `data.yml` 弹出。

## 玩法

1. **音乐台**：两种方式拿到曲目——
   - **AI 生成**：填主题 / 意象、情绪、风格、人声或纯音乐、时长；未配置外部音乐服务时，可一键载入内置示例纯音乐先跑通整条链路。
   - **上传音乐**：上传 mp3 / wav / m4a / ogg，粘贴纯文本或 LRC 歌词，也可留空走纯背景片。
2. **编排台**：左侧改歌词与时间，中间实时预览竖屏成片，右侧调视觉——模板、配色、背景、粒子、卡片、文字、歌词模式；草稿自动保存。
3. **导出**：Canvas 逐帧绘制 + `MediaRecorder` 代码合成 WebM（VP9 + Opus，30fps），成片与封面帧存入项目存储，作品库可在线预览 / 下载 / 继续编辑。

## 特性

- **两条生成路径**：提示词谱曲（适配层可插拔）/ 已有音频改造，同一套编排与导出管线。
- **六套视觉模板**：风铃挂卡（弧形挂杆串黑珠、窄 pastel 挂卡摇摆浮动、悬浮单字、中部虹彩气泡球，对标参考片）、雾感毛玻璃、极简卡片、霓虹描边、胶片怀旧（暗角 + 颗粒）、舞台聚光（双锥光束 + 居中发光）。
- **四套配色**：粉紫 / 薄荷 / 暖橘 / 暗夜，每句卡片从主题色板取柔和色相。
- **三类装饰粒子**：落叶 / 气泡 / 光斑，数量与速度可调，可开关。
- **歌词三种显示**：卡片歌词 / 纯文字 / 隐藏；LRC 时间戳与纯文本均分两种解析。
- **全程代码合成视频**：不调用任何文生视频模型，帧全部由浏览器 Canvas 渲染；AI 仅用于可选的音乐生成。
- **内置示例曲**：`web/assets/audio/demo.m4a`（30s 治愈纯音乐），零外部依赖即可演示闭环。

## 本地运行

```bash
# ① 纯静态（云函数与数据库走降级路径，预览与卡片渲染不受影响）
cd web && python3 -m http.server 8080

# ② 完整版（函数 + 静态 + SQLite，需 Bun 宿主）
bun install
bun run serve                 # http://127.0.0.1:8787（bun run dev 带热重载）

# ③ Docker 一键运行（与平台同款 serve 运行时）
cp .env.example .env          # 按需改端口（缺省 8108）
docker compose up --build     # http://localhost:8108
```

⚠️ **serve 需 Bun 宿主**：`@adep/cli` 的 dist 为 bun build 产物，scripts 已显式 `bun --bun adep serve …`。

## 目录结构（@adep/cli canonical）

```
music-reel/
├── adep.config.ts          # 结构声明：name / template / functionsDir / functions_prefix
├── package.json            # 本地服务 + 容器入口（adep serve 口径）
├── database/schema.sql     # 项目库结构（gitsync 与 serve --schema 同吃，幂等）
├── data.yml                # 模板参数声明（一键导入时弹参数表单）
├── functions/              # 云函数（.ts，HTTP 触发）
│   ├── songs.ts            # 音乐：AI 生成适配层 / 上传 / 列表 / 详情
│   ├── videos.ts           # 视频项目：CRUD / 配置 / 成片登记与上传
│   ├── assets.ts           # 背景图等素材上传与列表
│   ├── lyrics.ts           # 歌词解析：LRC / 纯文本 → 句子结构
│   └── _shared/util.ts     # id / 时间戳 / 文本归一 / 歌词解析 / 路径切分
├── web/                    # 静态前端（原生 ES Module，无构建链；gitsync 只收 web/**）
│   ├── index.html
│   ├── assets/audio/demo.m4a
│   └── src/
│       ├── main.js / router.js / api.js / state.js / ui.js
│       ├── pages/          # home / composer / editor / gallery
│       └── render/         # 主题、粒子、帧合成引擎、导出器
├── Dockerfile              # oven/bun:1 + adep serve
├── compose.yaml            # 8108:8787 + env_file + .env 只读挂入 + app-data 卷 + ADEP_PUBLIC_URL + bun 探针
├── .env.example            # APP_PORT + 模板参数注释形态默认值
├── .dockerignore
├── .gitignore
├── LICENSE
└── preview.webp            # 画廊展示图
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
- **videos**：id / title / song_id / config_json / status(`draft`|`exported`) / result_url / cover_url / created_at / updated_at。
- **assets**：id / kind / name / url / created_at。

## 数据与鉴权说明

当前版本为**开放调用**：作品与成片存入项目库，未接平台 OIDC 登录，不区分用户。涉及多设备同步 / 私有作品的场景，后续按平台 OIDC 登录教程接入（静态站开 SPA 回退、未登录放显性登录入口、登录前匿名数据并入）。

## 后续可扩展

- 歌词逐字对齐（ASR 打轴）与逐字高亮。
- 更多模板：水彩、舞台烟火；模板市场。
- 封面自动生成（取高潮帧 + 标题排版）。
- 多比例导出：16:9 / 1:1；竖屏 / 横屏自适应。
- 云端渲染 Worker（长视频不占浏览器）。

## License

[MIT](LICENSE)
