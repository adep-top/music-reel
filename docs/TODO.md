# music-reel · 后续 TODO 清单（T1–T10 / O1–O5 / P6–P7）

- 版本：v1.7（2026-12-22）｜来源：P1 全清后的下一步建议评审（上线可用性 / 真实素材泛化 / 产出兼容性 / 工程化）+ 开源发布收尾
- 本轮进展：T1–T7/T9 ✅；T3 ✅（7 首 CC0 真实样本 + 内置 2 首共 9 首跑通，硬门槛 9/9，5 PASS + 4 WARN 见下）；T8 暂不排期；O1–O5 全部完成（O5 四平台已发布：B站公开可读、抖音/小红书审核中、视频号已发表）；T10 ✅（快歌时序优化完成：真实样本 max 9.2–11.7ms vs 80ms 观测线，详见需求 v3.219）
- 关联文档：[`requirements-marbleFrost.md`](requirements-marbleFrost.md)（需求基线）、[`plan-marbleFrost.md`](plan-marbleFrost.md)（路线图，§6 P3 / §7 P4 / §8 P5 指向本文）、[`roadmap-enhancements.md`](roadmap-enhancements.md)（P7 候选扩展）、[`points-payment.md`](points-payment.md)（积分支付现状）、[`AGENTS.md`](../AGENTS.md)（强制规则：需求变更须同步回写文档）
- 状态图例：☐ 待做｜◐ 进行中｜✅ 已完成（完成时写日期、改动文件与实测数字，并同步需求文档 / 路线图 / README）
- 结构说明：本文件为索引，各阶段全文（条目、验收标准、状态）已按阶段拆分到 [`docs/todo/`](todo/)（原单文件 43.9KB 超出单次 Read 上限，常被工具拒绝，拆分后各文件均 ≤16KB）；建议顺序与阶段导航见 [`docs/todo/README.md`](todo/README.md)。

| 阶段 | 全文 | 一句话状态 |
| --- | --- | --- |
| P0 上线前必须处理 | [`docs/todo/P0-上线前.md`](todo/P0-上线前.md) | T1 生产念白链路、T2 念白服务端按字缓存 ✅ 已完成并上线（2026-12-21） |
| P1 质量泛化 | [`docs/todo/P1-质量泛化.md`](todo/P1-质量泛化.md) | T3 真实歌曲节拍回归、T4 多音字纠正、T5 180s 解码内存实测 ✅ 已完成（2026-12-21） |
| P2 体验与工程化（可暂缓） | [`docs/todo/P2-体验与工程化.md`](todo/P2-体验与工程化.md) | T6 MP4 导出 / O1–O5 开源与四平台发布 / T7 声音可调 / T9 verify:all 与 CI ✅；T8 ◐ 真机帧率与导出未验；T10 ✅；P2-53-D ❌ 不做；P2-54-3 ✅ |
| P3 积分商业化扩展 | [`docs/todo/P3-积分商业化扩展.md`](todo/P3-积分商业化扩展.md) | PAY-01~PAY-08 ✅ 全部完成（PAY-08 支付宝 2026-12-24） |
| P4 积分资产安全与资金闭环 | [`docs/todo/P4-积分资产安全与资金闭环.md`](todo/P4-积分资产安全与资金闭环.md) | PAY-09 账号绑定归并 / PAY-10 生产真实闭环 / PAY-11 每日对账 ✅ 全部完成（2026-12-22） |
| P5 积分商业化体验与运营 | [`docs/todo/P5-积分商业化体验与运营.md`](todo/P5-积分商业化体验与运营.md) | PAY-12 消费场景扩容 / PAY-13 积分中心独立页 / PAY-14 运营后台 ✅ 全部完成（2026-12-22） |
| P6 多球引擎与分球策略 | [`docs/todo/P6-多球引擎与分球策略.md`](todo/P6-多球引擎与分球策略.md) | M1~M5（MB-1~MB-5）✅ 已完成（v3.126 / v3.127） |
| P7 体验扩展与下一阶段路线 | [`docs/todo/P7-体验扩展与下一阶段路线.md`](todo/P7-体验扩展与下一阶段路线.md) | ☐ 待拍板（E-01~E-30 候选，详见 roadmap-enhancements.md） |
