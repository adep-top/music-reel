# music-reel · 后续 TODO 清单（T1–T9）

- 版本：v1.0（2026-12-21）｜来源：P1 全清后的下一步建议评审（上线可用性 / 真实素材泛化 / 产出兼容性 / 工程化）
- 关联文档：[`requirements-marbleFrost.md`](requirements-marbleFrost.md)（需求基线）、[`plan-marbleFrost.md`](plan-marbleFrost.md)（路线图，§4 P2 指向本文）、[`../AGENTS.md`](../AGENTS.md)（强制规则：需求变更须同步回写文档）
- 状态图例：☐ 待做｜◐ 进行中｜✅ 已完成（完成时在这一行写日期、改动文件与实测数字，并同步需求文档 / 路线图 / README）

## P0 —— 上线前必须处理

| ID | 事项 | 现状与问题 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| T1 | 生产单字念白链路 | `/baidutts`、`/dictvoice` 只是 Vite dev 代理，生产构建不存在；平台 env（dev/prod）当前 0 键，`FUNCTIONS_FETCH_ALLOWLIST` 未配置 → 云函数 `cloud.fetch` 被禁，线上念白静默降级 | 平台 dev/prod env 写入 `FUNCTIONS_FETCH_ALLOWLIST=fanyi.baidu.com,dict.youdao.com`（保留桥接主机）；对部署后的 `/api/tts?ch=窗` 实测返回 `ok:true`；`.env.example` 写明 | ☐ |
| T2 | 念白服务端按字缓存 | 每次请求都回源公开词典接口，慢且易触发限流 | `functions/tts.ts` 用 `ctx.cloud.kv` 按字缓存（TTL 30 天），命中不再回源；KV 异常不影响出音；单测 `verify:tts` 覆盖命中/回填/失败不缓存 | ☐ |

## P1 —— 质量泛化

| ID | 事项 | 现状与问题 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| T3 | 真实歌曲节拍回归样本 | 现有 6 条节拍夹具全为合成音频；真实混音下的人声清唱/钢琴召回率未知 | 新增 `verify:rhythm` 脚本：对 `samples/rhythm/` 与 `public/assets/audio/` 的真实音频跑 `analyzeRhythm` + 排布/物理命中，输出「拍数 / 快段数 / 拍距 / 命中 / 最大时序偏差」表；真实样本 ≥6 首并记录到需求文档 §6.4c；偏差超标曲风给出调参结论 | ☐ |
| T4 | 多音字 / 非汉字发音纠正 | `firstChar` 取首字直接送 TTS，多音字（长/重/行/了）脱离上下文可能读错 | 编辑器新增「发音纠正」（`原字=同音字`，空格分隔，存 `config.voice.overrides`）；预览与离线导出统一走映射后的同音字；单测覆盖解析与映射 | ☐ |
| T5 | 180s 真实歌曲解码内存实测 | `verify:long` 用 8kHz 静音 WAV，未覆盖真实编码音频解码 | `verify:long` 支持 `--audio=<file>`；用 ffmpeg 合成 180s 旋律 m4a 实测解码内存/导出耗时/无报错并记入需求文档风险表 | ☐ |

## P2 —— 体验与工程化（可暂缓）

| ID | 事项 | 现状与问题 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| T6 | 导出 MP4 选项 | 现在只出 WebM（VP9），导入部分剪辑软件/平台不兼容 | 检测 `MediaRecorder.isTypeSupported` MP4(H.264/AAC) 时导出面板可选 MP4（否则禁用并说明）；文件名/上传扩展名随格式变化；`verify:export` 覆盖可选格式 | ☐ |
| T7 | 声音可调 | 念白音量固定 0.8、不可关闭、无叮当/念白比例 | `config.voice = { enabled, gain, overrides }`；编辑器加开关与音量滑杆；预览与导出共用；关掉后导出音轨不含念白 | ☐ |
| T8 | 多比例导出与移动端验收 | 画布固定 1080×1920；P0 只验桌面 Chrome | 16:9 / 1:1 布局参数按画布尺寸泛化；iOS Safari / Android Chrome 预览帧率与导出成功率记录（原路线图 P2，暂不排期） | ☐ |
| T9 | 一键验收 `verify:all` 与 CI | 验证命令分散、无 CI | `bun run verify:all` 串起 marble/tts/voice/rhythm/build（dev server 在线时追加 render/export）；`.github/workflows/verify.yml` 跑无浏览器部分 | ☐ |

## 建议顺序

1. T1 → T2（上线能不能出声）
2. T5 → T3（真实素材与长曲稳定性）
3. T4 → T7（编辑体验与发音正确性）
4. T6 → T9（产出兼容与工程化）
5. T8 留在路线图 P2，有真机需求再排