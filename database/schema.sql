-- Music Reel 项目数据库结构（SQLite）。
-- 裸逐条执行、可重复执行：表 / 索引全部带 IF NOT EXISTS。

-- 歌曲：AI 生成或用户上传的音频及其歌词结构化数据。
CREATE TABLE IF NOT EXISTS songs (
  id           TEXT PRIMARY KEY,
  visitor_id   TEXT,                                 -- 匿名访客归属（R1-01；历史无主数据为 NULL，不再对外可见）
  title        TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'upload',      -- ai | upload
  prompt       TEXT,                                 -- AI 生成提示词
  external_id  TEXT,                                 -- 外部音乐服务任务 ID（异步轮询续查用）
  audio_url    TEXT,                                 -- 音频存储路径 / URL（分片上传时为第 0 片地址）
  parts_json   TEXT,                                 -- R3-02 分片清单 { mime, urls: [part0, part1, ...] }；单文件记录为 NULL
  duration_ms  INTEGER,                              -- 时长（毫秒，可空）
  lyrics_json  TEXT,                                 -- { lines: [{ startMs, text }] }
  rhythm_json  TEXT,                                 -- R8 节拍预分析缓存 { version, beats, fast, beatPeriod }（≤32KB；老歌 / AI 歌为 NULL）
  onsets_json  TEXT,                                 -- v3.25 人声起音缓存 { version, onsets:[{t,v}], peaks? }（≤96KB；没跑过人声分析的歌为 NULL）
  status       TEXT NOT NULL DEFAULT 'succeeded',   -- queued | running | succeeded | failed
  error        TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_songs_created_at ON songs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_songs_visitor ON songs (visitor_id, created_at DESC);

-- 视频项目：一次 MV 编排的配置、状态与成片。
CREATE TABLE IF NOT EXISTS videos (
  id           TEXT PRIMARY KEY,
  visitor_id   TEXT,                                 -- 匿名访客归属（R1-01；历史无主数据为 NULL，不再对外可见）
  title        TEXT NOT NULL,
  song_id      TEXT,
  config_json  TEXT NOT NULL DEFAULT '{}',           -- 视觉配置（模板/配色/背景/粒子/卡片/文字）
  status       TEXT NOT NULL DEFAULT 'draft',       -- draft | exported
  result_url   TEXT,                                 -- 成片地址（分片上传时为第 0 片地址）
  result_parts_json TEXT,                            -- R3-01 成片分片清单 { mime, urls: [...] }；单文件记录为 NULL
  cover_url    TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_videos_created_at ON videos (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_visitor ON videos (visitor_id, created_at DESC);

-- 素材：可复用的背景图 / 装饰图。
CREATE TABLE IF NOT EXISTS assets (
  id           TEXT PRIMARY KEY,
  visitor_id   TEXT,                                 -- 匿名访客归属（R1-01）
  kind         TEXT NOT NULL DEFAULT 'background', -- background | decoration
  name         TEXT NOT NULL,
  url          TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets (kind);
CREATE INDEX IF NOT EXISTS idx_assets_visitor ON assets (visitor_id, created_at DESC);

-- 直传上传凭证（R5，平台 ST-125 getUploadUrl public 直传）：签发时记归属访客 / 用途 / 目标对象路径，
-- PUT 直传完成后凭 uploadId 登记，云函数据此校验「只给归属访客签发、只允许本人登记自己签发的对象」。
CREATE TABLE IF NOT EXISTS uploads (
  id          TEXT PRIMARY KEY,                      -- 服务端签发的 uploadId（24 位 hex）
  visitor_id  TEXT NOT NULL,                         -- 签发时的访客归属（x-visitor-id）
  kind        TEXT NOT NULL,                         -- song | video-result | video-cover
  video_id    TEXT,                                  -- kind=video-* 时的作品 id；song 为 NULL
  path        TEXT NOT NULL,                         -- 目标对象路径（songs/up_<id>.<ext> / videos/<id>.<ext> / videos/<id>-cover.jpg）
  ext         TEXT,                                  -- 扩展名（m4a / webm / jpg …）
  mime        TEXT,                                  -- 预期 MIME
  created_at  INTEGER NOT NULL,
  used_at     INTEGER                                -- 已登记时间（NULL = 尚未使用；一个凭证只能登记一次）
);

CREATE INDEX IF NOT EXISTS idx_uploads_visitor ON uploads (visitor_id, created_at DESC);

-- ---------- 积分与平台支付（2026-12-22） ----------
-- 积分账户：匿名访客（x-visitor-id）维度余额；支付成功入账、消费扣减都写 points_ledger。
CREATE TABLE IF NOT EXISTS points_accounts (
  visitor_id   TEXT PRIMARY KEY,
  balance      INTEGER NOT NULL DEFAULT 0,
  updated_at   INTEGER NOT NULL
);

-- 积分充值订单：id 同时作为平台 outTradeNo；状态只由 pending → paid / closed 迁移一次。
CREATE TABLE IF NOT EXISTS points_orders (
  id                 TEXT PRIMARY KEY,
  visitor_id         TEXT NOT NULL,
  package_id         TEXT NOT NULL,
  points             INTEGER NOT NULL,
  amount_fen         INTEGER NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending',  -- pending | paid | closed
  platform_order_no  TEXT,                              -- adep 平台收款单号
  pay_url            TEXT,                              -- 平台托管收银页地址（iframe 嵌入）
  channel            TEXT,                              -- wechatpay | alipay | sandbox
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  paid_at            INTEGER
);

CREATE INDEX IF NOT EXISTS idx_points_orders_visitor ON points_orders (visitor_id, created_at DESC);

-- 积分流水：order_id + reason 唯一索引兜底幂等入账（同一订单最多一条 pay 入账流水）。
CREATE TABLE IF NOT EXISTS points_ledger (
  id           TEXT PRIMARY KEY,
  visitor_id   TEXT NOT NULL,
  delta        INTEGER NOT NULL,
  reason       TEXT NOT NULL,                           -- pay | spend
  order_id     TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_points_ledger_visitor ON points_ledger (visitor_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_ledger_order_reason ON points_ledger (order_id, reason);

-- ---------- v3.25：人声起音表缓存（存量库补列；CLI 对 ALTER 自带幂等预检，重复启动不报 duplicate column） ----------
ALTER TABLE songs ADD COLUMN onsets_json TEXT;
