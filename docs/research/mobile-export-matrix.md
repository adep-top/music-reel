# P2-62 移动端 / iOS 导出能力矩阵（先量后改）

> 探测脚本：`scripts/research/capability-probe.mjs`（可复跑）；原始 JSON：`~/Doubao/chats/38461369028996354/evidence-p262/`（不入库）。
> 纪律：**WebKit 模拟结论不得写成真机结论**；桌面 Safari 与 WebKit 结论不同分别标注；拿不到真机的格子如实写「未验证 / 未真机验证」，不补假数据。

## 1. 探测口径

导出双通道（`web/src/render/exporter.js` / `preciseExport.js`）：

- **精确帧通道（WebCodecs）**：`hasWebCodecs()` 要求 `VideoEncoder` + `AudioEncoder` + `VideoFrame` 均为函数；逐帧 `add(i/fps, 1/fps)` 编码，帧数恒等时长×fps。
- **实时录制通道（回退）**：`canvas.captureStream` + `MediaRecorder` + `AudioContext`；WebCodecs 缺失 / 编码报错 / 离线混音失败时回落。

探测项：`MediaRecorder.isTypeSupported`（vp9 / vp8 / avc1 / avc1,aac / 工程内全候选）、`WebGL2`、`WebCodecs`（三个编码器类）、`OffscreenCanvas`、`MediaSource` 存在性 + `isTypeSupported('video/mp4;codecs=avc1')`、`captureStream`、`AudioContext`、`OfflineAudioContext`、UA 原文、`deviceMemory` / `hardwareConcurrency` / 触屏点数 / 视口。

## 2. 实测矩阵（2026-12-24，本机 macOS 27.2.1 / Chrome 159 / Safari 27.2）

| 平台 | 结论等级 | UA 原文（截录） | MediaRecorder | WebGL2 | OffscreenCanvas | captureStream | AudioContext | OfflineAudio | WebCodecs (VideoEncoder/AudioEncoder/VideoFrame) | MSE 存在 / mp4 avc1 | vp9 | vp8 | mp4 avc1 | avc1,aac | 裸 mp4 | 裸 webm |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 桌面 Chrome（headless Chromium 159，playwright） | 实测 | `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36` | true | true | true | true | true | true | function / function / function | true / **false** | true | true | true | true | true | true |
| 桌面 Safari（本机真 Safari 27.2，本地 HTTP 探针回执） | 实测 | `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15` | true | true | true | true | true | true | function / function / function | true / **true** | true | true | true | true | true | true |
| WebKit（playwright WebKit 27.2 headless） | **模拟**（非真机、非桌面 Safari） | 同 UA 串 `Version/27.2 Safari/605.1.15` | true | true | true | true | true | true | function / function / function | true / true | true | true | true | true | true | true |
| Android Chrome | **未验证**（当前环境无设备 / 接入方式） | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| iPhone Safari | **未真机验证**（当前环境无 iPhone 接入） | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |

补充实测环境：桌面 Chrome `hardwareConcurrency=10`、`deviceMemory=16`、`maxTouchPoints=0`、视口 1280×720 dpr 1；桌面 Safari `hardwareConcurrency=8`、`deviceMemory=null`、`maxTouchPoints=0`、视口 1324×888；WebKit 模拟 `hardwareConcurrency=8`、视口 1280×720。

### 2.1 读数注意

- `isTypeSupported` 是「应当可录制」的能力提示，不等于实际编码必成功；表格里的 true 只代表该 mime 未被内核拒绝。
- 桌面 Chrome 的 MSE 对 `video/mp4;codecs=avc1` 回 false（本工程成片不走 MSE 拼播，仅记录）；桌面 Safari / WebKit 回 true。
- WebKit playwright 的 `isTypeSupported` 为 permissive 实现倾向，且其 headless 内核不等于 iOS 上的 Safari，该行**只能作为参考**，不能据其 true/false 下移动端结论。
- 桌面两档的 `video/webm` 均回 true：本机 Safari 27.2 ≥ 18.4，WebM（VP8/VP9 + Opus）在该版本已放开，与外部版本表一致。

## 3. 外部版本支持口径（非本机实测，仅作风险与排期参考，来源见 §6）

| 能力 | 桌面 Safari | iOS Safari | 备注 |
|---|---|---|---|
| `MediaRecorder` 存在 | 14.1+ | 14（MDN）/ 14.5+（第三方整理） | 14.5–18.3 仅 MP4（H.264 + AAC）；18.4+ 放开 WebM（VP8/VP9 + Opus） |
| `VideoEncoder`（WebCodecs 视频编码） | 16.4+ | 16.4+ | 本工程精确通道还需 `AudioEncoder` |
| `AudioEncoder`（WebCodecs 音频编码） | 26+ | 26+ | iOS 16.4–25 有 `VideoEncoder` 但无 `AudioEncoder` → `hasWebCodecs()` 判 false，自动回落录制通道 |

对照本工程双通道：

- **精确帧通道**：iOS ≥ 26 且三编码器类齐全时可用；iOS 16.4–25 缺 `AudioEncoder`，走录制通道。
- **录制通道**：iOS 14.5+ 可录 MP4；18.4+ 可录 WebM。工程默认格式 `mp4`，与 iOS 早期版本的容器支持方向一致。

## 4. 行为判定与落地口径

**结论（v3.95 更新）**：矩阵实测数据不变；在矩阵复核后，先落地了与真机无关的「能力条件降级」基线 UI（默认格式不支持自动落可用格式；部分格式被禁即出中文说明；全部不可用时按钮禁用 + 可读面板 + 保留下载/分享出口），负向断言 `verify:export-unsupported` 守护。真机分支 A 仍待 iPhone 接入。

理由：

1. **实测覆盖的两档桌面浏览器均无降级失败案例**：桌面 Chrome 159 与真 Safari 27.2 的 MP4 / WebM mime 都被 `isTypeSupported` 判 true，双通道所需 API（`MediaRecorder` / `captureStream` / `AudioContext` / `OfflineAudioContext` / WebCodecs 三编码器类 / WebGL2）在位；现有离线门禁 `verify:export` / `verify:export2` / `verify:export:precise` 守护既有链路，未发现实测平台落在「无任何可用格式」分支。
2. **移动端缺真机证据，分支 A 不能落**：
   - 分支 A（移动端默认 MP4 + 必须实测导出成功：帧数 / 体积 / blob `readyState≥2` / 自检报告无 NaN）——无 iPhone 接入，无法产出真机导出证据；
   - 分支 B 的可读指引部分已作为通用防御基线落地（不依赖真机失败平台）；真机接入后若测出某移动浏览器无任何可用格式，再对照真机文案校准。
   外部版本表只能说明「某版本大概支持什么」，不能替代真机 `MediaRecorder` 实际编码出片的验证。
3. **真机待办**：接入 iPhone 后先按分支 A 实测 MP4 出片（帧数 / 体积 / `readyState≥2` / 自检无 NaN），再定移动端默认通道；iOS 100MB 级音频上传挂起风险见 §5.1，本轮不动上传链路。

## 5. 风险与未验证项

### 5.1 iOS Safari 上传 100MB 级音频（只观测，不改上传链路）

- **状态：未真机验证。** 当前环境无 iPhone 接入，不上传链路做任何改动。
- **推测机理**：iOS Safari 在页面切后台 / 锁屏 / 内存压力下会挂起或回收标签页；大音频（100MB 级 WAV）在解码、离线混音、分片上传任一阶段被挂起，都可能导致上传中断或页面被回收；`deviceMemory` 在 Safari 恒为 `null`，前端无法按内存预判。
- **后续真机验证方法**：iPhone 上打开作品上传页，上传 100MB 级 WAV，过程中分别测试「切后台 30s」「锁屏」「切换其它 App 再切回」三档；观察是否触发页面回收（`onpagehide` / 重载）、分片是否续传、内存峰值；Wi-Fi 与蜂窝网络各一轮。若复现中断，再评估上传分片续传 / 后台上传兜底，本轮不动。

### 5.2 未覆盖探测

- Android Chrome 全项未验证；真机 iPhone 全项未真机验证。
- 录制通道在弱机 / 后台标签下的实际丢帧率（外部已知：录制通道按真实时钟抓帧，慢机会丢帧；精确帧通道不受影响）未在移动端复测。

## 6. 来源（外部版本口径，非本机实测）

- MDN `MediaRecorder` 浏览器兼容：<https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder>
- MDN `VideoEncoder` 浏览器兼容：<https://developer.mozilla.org/en-US/docs/Web/API/VideoEncoder>
- WebKit 博客 Safari 18.4（WebM 录制 / fragmented MP4 / HEVC/AV1）：<https://webkit.org/blog/16574/webkit-features-in-safari-18-4/>
- MediaRecorder Safari/iOS 容器版本整理（14.5–18.3 仅 MP4；18.4+ WebM）：<https://www.testmuai.com/learning-hub/mediarecorder-browser-support/>
- WebCodecs 音频编码器 Safari 26 节点整理：<https://loopdesk.ai/blog/webcodecs-api-explained-browser-video-editing>
