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

-- 积分流水（PAY-01）：每笔变动记录变动后余额、业务类型/单号与用途备注；
-- 幂等兜底：旧 (order_id, reason) 唯一索引保留；新流水按 (biz_type, biz_id, reason) 唯一。
-- reason 取值：pay（充值入账）| consume（消费扣减）| refund（退款回补）| grant（赠送/发放）| expire（过期扣减）| admin_adjust（管理员调整）。
CREATE TABLE IF NOT EXISTS points_ledger (
  id             TEXT PRIMARY KEY,
  visitor_id     TEXT NOT NULL,
  delta          INTEGER NOT NULL,
  reason         TEXT NOT NULL,
  order_id       TEXT,                                 -- 兼容旧充值订单关联（新流水优先用 biz_id）
  biz_type       TEXT,                                 -- order | ai_music | manual | admin ...
  biz_id         TEXT,                                 -- 业务单号（与 biz_type、reason 组成幂等键）
  memo           TEXT,                                 -- 用途说明
  balance_after  INTEGER,                              -- 变动后余额（旧数据迁移回填运行余额）
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_points_ledger_visitor ON points_ledger (visitor_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_ledger_order_reason ON points_ledger (order_id, reason);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_ledger_biz ON points_ledger (biz_type, biz_id, reason);
CREATE INDEX IF NOT EXISTS idx_points_ledger_reason ON points_ledger (visitor_id, reason);

-- 积分预扣单（PAY-01）：消费链路 预扣 hold → 成功结算 settle / 失败退款 refund；
-- 同一业务键 (biz_type, biz_id) 唯一，重复扣费/退款由数据库索引兜底幂等。
CREATE TABLE IF NOT EXISTS points_holds (
  id           TEXT PRIMARY KEY,
  visitor_id   TEXT NOT NULL,
  biz_type     TEXT NOT NULL,
  biz_id       TEXT NOT NULL,
  amount       INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'held',           -- held | settled | refunded
  ledger_id    TEXT,                                   -- 预扣流水 id（consume 那条）
  memo         TEXT,
  created_at   INTEGER NOT NULL,
  settled_at   INTEGER,
  refunded_at  INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_points_holds_biz ON points_holds (biz_type, biz_id);
CREATE INDEX IF NOT EXISTS idx_points_holds_visitor ON points_holds (visitor_id, created_at DESC);

-- ---------- PAY-01 存量库幂等迁移（ADD COLUMN 由 CLI 预检去重；下面 UPDATE 均带 NULL 守卫，重复执行不丢数据、不覆盖） ----------
ALTER TABLE points_ledger ADD COLUMN biz_type TEXT;
ALTER TABLE points_ledger ADD COLUMN biz_id TEXT;
ALTER TABLE points_ledger ADD COLUMN memo TEXT;
ALTER TABLE points_ledger ADD COLUMN balance_after INTEGER;

-- 旧 reason 归一：spend → consume（幂等；已是 consume/pay 等不动）。
UPDATE points_ledger SET reason = 'consume' WHERE reason = 'spend';

-- 旧充值入账流水补齐业务关联与备注（只补 biz_type 为 NULL 的历史行）。
UPDATE points_ledger
SET biz_type = 'order',
    biz_id = COALESCE(biz_id, order_id),
    memo = COALESCE(memo, '充值入账')
WHERE reason = 'pay' AND biz_type IS NULL;

-- 回填变动后余额：按 created_at, id 顺序累计 delta（只补 balance_after 为 NULL 的行；重复执行不覆盖已有值）。
UPDATE points_ledger
SET balance_after = (
  SELECT COALESCE(SUM(l2.delta), 0)
  FROM points_ledger l2
  WHERE l2.created_at < points_ledger.created_at
     OR (l2.created_at = points_ledger.created_at AND l2.id <= points_ledger.id)
)
WHERE balance_after IS NULL;

-- ---------- v3.25：人声起音表缓存（存量库补列；CLI 对 ALTER 自带幂等预检，重复启动不报 duplicate column） ----------
ALTER TABLE songs ADD COLUMN onsets_json TEXT;
