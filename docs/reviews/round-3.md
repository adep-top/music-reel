# 评审报告 · 第 3 轮（线上深度验收 · 严格评审总裁视角）

- 时间：2026-12-21
- 对象：线上 `https://music-reel.adep.top`（commit `f2847cd`，云函数 `assets / lyrics / songs / tts / videos / audio / repo`）
- 方法：`scripts/review/capture.mjs`（20 张截图）+ `scripts/review/functional.mjs`（21 项断言）复跑；再追加「线上真实导出全流程 / 沉浸预览 / 歌词增删 / 最近作品 / 新建作品」深度走查，并用直接请求探测线上函数体积上限。
- 证据目录：`docs/reviews/round-3/shots/`（`prod-report.json`、`prod-functional.json`、`prod-immersive.png`、`prod-export-done.png`、`prod-gallery-exported.png`、`prod-home-recent.png` 等）

## 一、常规走查结果（通过项）

| 项目 | 结果 |
| --- | --- |
| `functional.mjs` 线上 21 项 | ✅ 全 PASS，`errors: []`（A1/A2×2/A4/A5/A6/A7/A8/A9/A10/A10b/B1/B2/B3/C1/C2/C4/C5/C6/C7/C8） |
| 线上横向溢出 | ✅ `overflow: []` |
| 截图复核：编辑器一屏、模板卡、物理说明折叠、深色播放器、草稿缩略图、移动标题两行、移动时长 4 列 | ✅ 与第 2 轮修复一致 |
| 沉浸预览（F） | ✅ `.immersive` 生效 |
| 歌词增删（添加一句 / 删除） | ✅ 5 句 → 6 句 → 5 句 |
| 作品库空态 / 新建作品 | ✅ 空态引导「去音乐台创作」；新建作品 → `#/composer` |
| 线上 `/api/tts` 33 字并发 | ✅ 全 200 |
| 线上 `/api/repo` | ✅ `{ok:true,stars:1}` |

> 第 2 轮遗留的三条 P2 **仍未修**（R3-03/R3-04/R3-05，见下）。另有本轮在线上深度走查中暴露的 **2 个 P0：线上「导出成片」和「上传 >6MB 歌曲」都必然失败**，本地 `adep serve` 不设平台函数限额，之前的 `verify:export*` 全在本地跑，所以一直没暴露。

---

## 二、P0 —— 线上核心链路不可用（必须本轮修）

### R3-01 线上「导出视频」必然失败：上传成片触发函数 RPC 帧上限 / 128MB OOM

- 现象：线上用示例作品点「导出视频（WEBM）」，等待 150s 仍无「下载成片」按钮；`POST /api/videos/id_8bdd74c20c70a7177be0/upload-result` 返回 **500**；`adep logs videos`：`FN_EXEC_OOM: 函数执行内存溢出（限制 128MB）`。页面无成功提示（`toast 导出失败` 一闪而过或被吞）。截图：`prod-export-done.png`。
- 直接探测线上 `upload-result`（multipart 上传随机字节 webm）得到明确阈值：

| 文件大小 | 结果 |
| --- | --- |
| 1 MB | 200（3.2s） |
| 4 MB | 200（4.6s） |
| 8 MB | 500 `FN_EXEC_CONTAINER_ERROR：RPC 帧编码后 11184939 字节，超过上限 8388608 字节` |
| 12 MB | 500 `FN_EXEC_OOM（128MB）` |

- 根因：平台函数与宿主之间单帧 RPC 上限 8MB（base64 膨胀约 1.33×），请求体 > ~6MB 即超帧限，> ~10MB 直接 OOM；128MB 内存限额是硬限制。**本项目默认 30s 成片约 14MB（VP9），180s 长曲实测 78.5MB —— 线上导出在当前实现下永远不可能成功。**
- 证据：`prod-export-done.png`、`docs/reviews/round-3/shots/prod-functional.json`（注意 functional 未覆盖导出，需要补）、`adep logs videos` OOM 记录、上述探测输出。

### R3-02 线上「上传音乐」> ~6MB 必然失败；`/api/audio` 整文件读取也会在 >6MB 时超限

- 现象：直接请求 `POST /api/songs/upload`（`x-visitor-id: r3probe_visitor_0002`）：
  - 5 MB → 200（6.2s），`audioUrl = https://adep.top/api/v1/projects/<uuid>/files/songs%2Fid_xxx.mp3`；`/api/audio?path=...&offset=0&len=1048576` → 200，可正常分片。
  - 8 MB → 500 `FN_EXEC_OOM（128MB）`。
- 隐患：`functions/audio.ts` 每个分片请求都 `ctx.cloud.storage.get(path)` 读**整个对象**再切片，>6MB 对象会撞同一个 8MB 帧上限（即使上传能成功）；5MB 歌曲取 5 片会重复整读 5 次，浪费流量与内存。
- 影响：常见 3–4 分钟 320kbps MP3 约 7–10MB，无损更大 —— 线上上传大歌曲、上传后的节拍分析、离线混音导出全链路不可用。首页/README 主推的「上传音乐，开始创作」对真实用户一半以上会失败。

### 修复方向（供参考，按平台实测约束选择）

1. **读大文件统一走 HTTP Range**：已实测公开直链 `https://adep.top/api/v1/projects/<uuid>/files/...` 支持 `Range: bytes=a-b` → `206` + `accept-ranges: bytes`（无 CORS 头、`OPTIONS` 404，只能服务端取）。把 `/api/audio`（或扩展为通用 `/api/media`）改成云函数用 `fetch`/`ctx.cloud.fetch` 带 `Range` 头向直链取 1–4MB 分片并 base64 返回；不再 `storage.get` 整对象。内存与响应都只与单片有关。
2. **写大文件分片上传**（每片 ≤ 4MB，实测 4MB 200；建议 2–3MB 留余量）：
   - 歌曲：Composer 上传前把音频按 3MB 切片，顺序 `POST` 到新的分片上传接口（或复用 `songs/upload` 的 `chunk` 模式），存 `songs/<id>.part0..N`；歌曲记录保存分片清单（或新列 `parts_json` / 约定 `audioUrl` 形态），兼容旧单文件记录。
   - 成片：Editor 导出后把 Blob 切片上传 `videos/<id>.part0..N.webm|mp4`（封面很小可继续走现有单文件）；`status=exported` + 清单。作品库悬停预览 / 下载：经前端 helper 用 Range 代理拉分片拼 Blob 后播放/下载（或悬停显示封面、点击播放再拼），旧的单文件成片记录保持兼容。
   - 可选先探一次 `cloud.storage.getUploadUrl('videos/')` 直传是否可行（预判：`adep.top` 存储路由 `OPTIONS` 404 无 CORS，跨域 PUT 大概率被浏览器拦；如可行则直传 + 签名读最简单）。
3. **前端统一 `mediaSource.js` helper**：`fetchBytes(url)`（同源直连 / 分片清单组装 / 跨域 Range 代理）、`playableUrl(url)`（`<audio>`/`<video>` 可用地址，必要时 blob URL）、`downloadBlob(url)`；接入 Composer 试听、Editor 音频与节拍分析、`exporter.renderMixedTrack`、Gallery 悬停预览/下载。
4. **验收（必须在线上实测，不能只跑本地）**：
   - 线上示例作品导出 WEBM 成功：`download-btn` 出现、下载文件非空且可被 ffmpeg 探测（时长/帧数正常）、作品库出现「已导出」卡片、悬停能预览、点下载能拿到完整文件；`upload-result` / 分片上传无 4xx/5xx。
   - 线上上传 ≥8MB 音频成功 → 进编排台节拍分析出结果 → 导出混音成功。
   - `verify:all` 全绿；`scripts/verify/` 增加大文件分片用例（≥8MB 假文件）并更新 `functional.mjs` 覆盖线上导出。

---

## 三、P1 / P2 —— 体验细节（本轮修）

| 编号 | 问题 | 证据 | 期望 |
| --- | --- | --- | --- |
| R3-03 | **「草稿已保存」toast 遮挡播放控件 / 状态条**（第 2 轮 R2-02 只提了移动端，实际桌面端也有）：移动端编辑器 toast 浮在播放键与进度条正中；桌面端 1440×900 下压在底部状态 chips 上（盖住「节拍已对齐 · 52 拍」/「雾感毛玻璃 已就绪」） | `prod-d-editor-play.png`、`prod-d-editor-later.png`、`prod-tpl-mist.png`、`prod-m-editor.png` | toast 固定到不与主控件重叠的位置（如右上角顶栏下方，或底部右侧留出安全边距），桌面与移动端各检查一次截图无遮挡 |
| R3-04 | 移动端首页样机右下浮签「弹一下，念一个字」压在样机曲名「月光落在旧窗台 / MUSIC REEL · 09:16」上（第 2 轮 R2-01 遗留） | `prod-m-home-full.png` | ≤760px 隐藏该浮签或移到样机上方空白，样机底部文案完整可读 |
| R3-05 | 移动端顶栏「AI 配置」只剩齿轮图标，无文字（第 2 轮 R2-03 遗留） | `prod-m-home.png`、`prod-m-editor.png` | 保留短文字（如「AI」/「AI 配置」）或加可见标识，保持 ≤760px 顶栏不换行 |
| R3-06 | 编辑台「画面」标签选中「渐变底色」时，下方仍有一行重复的「上传背景图 未选择」按钮，与上方分段「渐变底色 / 上传背景图」语义重复 | `prod-d-editor-tab-2.png` | 渐变模式下隐藏该行（或改为可选的「叠加背景图」说明），只在「上传背景图」模式显示 |
| R3-07 | 移动端音乐台「风格」7 个 chip（民谣…R&B），`R&B` 单独换行成孤行 | `prod-m-composer-ai-full.png` | 与「时长」同样用等宽网格或调小间距/字号，避免孤立 chip |

## 四、观察项 / 清理（顺手处理）

- **R3-08** 一次 `capture.mjs` 线上运行出现 1 条 console `429`（未记录到 URL）；随后单页探针与 33 并发 `/api/tts` 均无 4xx，未复现。建议 `capture.mjs` 记录 ≥400 的响应 URL 便于定位；若为平台网关瞬时限流可忽略。
- **R3-09** 清理本轮评审在线上留下的探针数据（都属于 `r3probe_visitor_*`，访客隔离下别人看不到，但占库/占存储）：
  - videos：`id_527e3aeeb63db4903473`（probe1048576）、`id_ec46f490dfcced7b6a68`（probe4194304）及对应 `videos/id_*.webm` 对象；
  - songs：`id_dd3edd863e48cf2a994f`（big5242880）及 `songs/id_dd3edd863e48cf2a994f.mp3` 对象。

## 五、复评标准（第 4 轮）

1. 线上真实导出闭环通过（R3-01）、线上 ≥8MB 歌曲上传→节拍→导出通过（R3-02），有截图与数值记录。
2. R3-03～R3-07 截图复核；R2-01/R2-02/R2-03 旧账一并关闭。
3. `verify:all`（含浏览器段）与本地/线上 `functional.mjs`（`errors: []`、`overflow: []`）全绿，并新增导出与分片覆盖。
4. 按 `AGENTS.md` 回写 `docs/requirements-marbleFrost.md`、`docs/plan-marbleFrost.md`、`README.md`，提交推送 `origin` 与 `github`，`adep publish` 后线上复验。
---

> **修复与线上复验结果**：见 [`round-3-result.md`](round-3-result.md)（2026-12-21）。R3-01~R3-09 全部关闭：线上真实导出 14.12MB / 28.88MB 成片并下载 ffprobe 校验通过、10.09MB WAV 分片上传→试听→节拍→导出通过；线上 `functional.mjs` 25/25 PASS（errors []）、`capture.mjs` overflow [] / errors []；证据在 `docs/reviews/round-3/shots/`（`prod-e2e-*-report.json`、`prod-functional.json`、`prod-report.json`、`prod-d*.png` 等）。
