# 真实歌曲节拍回归样本（T3）

把 6–10 首真实音频（mp3 / m4a / wav / flac / ogg，短曲 30s 起）放进本目录，运行：

```bash
bun run verify:rhythm            # 输出拍数/快段/拍距/分析耗时/落片/命中/时序/穿透对照表
bun run verify:rhythm --strict   # 硬门槛失败时退出码 1（CI 用）
```

- 目录内音频文件不入库（见 `.gitignore`），只保留本说明；样本清单与实测结果回写到 `docs/requirements-marbleFrost.md` §6.4c 与 `docs/TODO.md` T3。
- 脚本同时会跑 `public/assets/audio/demo.m4a`、`piano-slow-fast.m4a` 两首内置真实音频作为固定基线。
- 依赖本机 `ffmpeg` / `ffprobe`（把音频解码为 44.1kHz 单声道 f32le 喂给 `analyzeRhythm`，与浏览器解码口径一致）。
