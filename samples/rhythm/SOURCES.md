# 真实歌曲样本来源（T3）

目录内音频文件按 `.gitignore` 不入库，仅本清单与 `README.md` 入库；按下列地址可随时重新拉取复现 `bun run verify:rhythm`。

| 本地文件名 | 原仓库路径 | 时长 | 大小 | 来源 / 许可 |
|---|---|---|---|---|
| `mdn-outfoxing.mp3` | `mdn/webaudio-examples@main: audio-basics/outfoxing.mp3` | 97.4s | 1,831,788B | GitHub `mdn/webaudio-examples`，仓库许可 **CC0-1.0** |
| `mdn-viper.mp3` | `audio-analyser/viper.mp3` | 40.9s | 654,942B | 同上，CC0-1.0 |
| `mdn-multitrack-drums.mp3` | `multi-track/drums.mp3` | 83.3s | 670,114B | 同上，CC0-1.0（多轨分轨之一：鼓） |
| `mdn-multitrack-bass.mp3` | `multi-track/bassguitar.mp3` | 80.3s | 646,500B | 同上（贝斯） |
| `mdn-multitrack-leadguitar.mp3` | `multi-track/leadguitar.mp3` | 83.3s | 670,114B | 同上（主音吉他） |
| `mdn-multitrack-clav.mp3` | `multi-track/clav.mp3` | 83.3s | 670,114B | 同上（Clavinet 键盘） |
| `mdn-multitrack-horns.mp3` | `multi-track/horns.mp3` | 83.3s | 670,114B | 同上（铜管） |

下载方式（raw 直链，2026-12-21 实测可达）：

```bash
B=https://raw.githubusercontent.com/mdn/webaudio-examples/main
curl -L -o samples/rhythm/mdn-outfoxing.mp3        "$B/audio-basics/outfoxing.mp3"
curl -L -o samples/rhythm/mdn-viper.mp3            "$B/audio-analyser/viper.mp3"
curl -L -o samples/rhythm/mdn-multitrack-drums.mp3 "$B/multi-track/drums.mp3"
# 其余四轨同理，见上表「原仓库路径」
```

> 说明：CC0-1.0 为公有领域贡献，无署名义务，这里仍保留来源便于追溯。多轨五首为同一首编曲的分轨，节拍结构相近；如需覆盖面更广的真实曲库，可把本地 MP3/M4A 直接放进本目录（不入库）后重跑 `bun run verify:rhythm --strict`。
