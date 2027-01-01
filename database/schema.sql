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
  bands_json   TEXT,                                 -- P2-78 多球声部归属缓存 { version, active, melodyBand, assign, bands }（≤96KB；缺省前端现算）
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

-- P2-57 布局结论服务端缓存：同一作品跨浏览器/跨会话复用首建锁版结论（seed / 入选版号 / 引擎版本 / 配置哈希…）。
-- cache_key 与前端 render/layoutCache.js 的 layoutCacheKey 同源（含 mr-drop-layout: 前缀），禁止两侧各拼一套口径；
-- owner 取 identity 口径（访客 visitor_id 或账号 account_ref），读取强制 owner 匹配，禁止跨访客读；
-- 配置哈希 / LEVEL_VERSION 变、作品删改 → 键不同天然未命中；作品删除时在 videos.ts DELETE 分支级联清理本人行。
CREATE TABLE IF NOT EXISTS drop_layouts (
  cache_key     TEXT PRIMARY KEY,
  owner         TEXT NOT NULL,
  video_id      TEXT,
  seed          INTEGER NOT NULL,
  version       INTEGER NOT NULL,
  level_version INTEGER NOT NULL,
  config_hash   TEXT NOT NULL,
  hits          INTEGER,
  violations    INTEGER,
  build_ms      INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drop_layouts_owner_video ON drop_layouts (owner, video_id);

-- P2-59 作品分享：只读分享页（/api/share/<code>）的分享码与快照。
-- code 为 crypto 随机 8 位（去掉易混字符 0/O/1/l/I），不含 owner 任何标识；video_id 唯一（一个作品一份分享）。
-- 页面展示信息全部来自快照（title_snapshot / meta_json / media_json / cover_url），避免分享页读不到歌就空白；
-- 作品删除时由 videos.ts DELETE 分支级联清理本人行；公开页绝不回显 owner / visitor id / 昵称 / 邮箱。
CREATE TABLE IF NOT EXISTS video_shares (
  code          TEXT PRIMARY KEY,
  video_id      TEXT NOT NULL UNIQUE,
  owner         TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',      -- active | revoked
  title_snapshot TEXT NOT NULL,
  cover_url     TEXT,
  meta_json     TEXT,                                 -- { durationMs, lines, chars, beats } 快照
  media_json    TEXT,                                  -- { resultUrl, mime, parts: { mime, urls } | null } 快照
  created_at    INTEGER NOT NULL,
  revoked_at    INTEGER
);

CREATE INDEX IF NOT EXISTS idx_video_shares_owner ON video_shares (owner);

-- E-29 每周主题挑战：管理员发布当前主题，访客投稿（投稿行挂在主动公开的 share code 上，不自动公开草稿）。
-- 主题只包含标题 / 描述 / 时间窗（毫秒时间戳）/ 场景标签 / 封面；投稿只记录 code + 访客归属，不携带音频歌词。
-- 主题结束（end_at 已过）不再接受新投稿，历史投稿不自动清理；投稿列表按 code 聚合，只回公开可见作品摘要。
CREATE TABLE IF NOT EXISTS theme_challenges (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT,
  start_at     INTEGER NOT NULL,
  end_at       INTEGER NOT NULL,
  scene        TEXT,                                 -- 场景标签（云端音乐盒 / 赛博都市 …）
  cover_url    TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_theme_challenges_end ON theme_challenges (end_at);

-- E-29 主题投稿：只记录 theme_id + 访客归属 + 分享 code（不携带音频歌词，不泄露归属）。
-- 列表按 owner 聚合回公开可见作品摘要；作品删除 / 关闭分享后投稿行保留但展示层自动过滤。
CREATE TABLE IF NOT EXISTS theme_submissions (
  id           TEXT PRIMARY KEY,
  theme_id     TEXT NOT NULL,
  owner        TEXT NOT NULL,
  code         TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_theme_submissions_theme ON theme_submissions (theme_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_theme_submissions_owner ON theme_submissions (theme_id, owner);

-- E-30 模板市场 · 社区模板：用户发布 / 版本 / 下架 / 举报。
-- 模板只落视觉与编排白名单字段（config_json），绝不携带歌词 / 分段 / 起音 / 音频 / 归属凭据。
-- status: published（公开可展示）| removed（作者下架，仅本人可见）；跨归属读写按 404，不泄露存在性。
CREATE TABLE IF NOT EXISTS community_templates (
  id            TEXT PRIMARY KEY,
  owner         TEXT NOT NULL,
  title         TEXT NOT NULL,
  description   TEXT,
  config_json   TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  status        TEXT NOT NULL DEFAULT 'published',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  published_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_community_templates_status ON community_templates (status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_templates_owner ON community_templates (owner, updated_at DESC);

-- E-30 模板举报：同一访客对同一模板只记一条（幂等），不携带举报人展示信息。
CREATE TABLE IF NOT EXISTS template_reports (
  id           TEXT PRIMARY KEY,
  template_id  TEXT NOT NULL,
  reporter     TEXT NOT NULL,
  reason       TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_template_reports_tid ON template_reports (template_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_template_reports_once ON template_reports (template_id, reporter);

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
  status             TEXT NOT NULL DEFAULT 'pending',  -- pending | paid | closed | refunded（平台退款后落本地口径）
  platform_order_no  TEXT,                              -- adep 平台收款单号
  pay_url            TEXT,                              -- 平台托管收银页地址（iframe 嵌入）
  channel            TEXT,                              -- wechatpay | alipay | sandbox
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  paid_at            INTEGER,
  expires_at        INTEGER                            -- PAY-07 待支付订单超时时间（毫秒）；NULL = 未开启超时/永不过期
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

-- ---------- PAY-07 运营与风控：积分批次 / 批次使用 / 兑换码 ----------
-- 积分批次（lots）：每笔正流入账（充值入账 / 兑换码 / 赠送 / 退款补回）生成一个批次，
-- 记录来源、剩余与到期时间；扣减按「先到期先扣（FIFO by expires_at，永不过期排最后）」消耗批次。
-- 旧数据 / 无批次的历史余额按「永不过期遗留余额」兼容，不强制迁移改写。
CREATE TABLE IF NOT EXISTS points_lots (
  id           TEXT PRIMARY KEY,
  visitor_id   TEXT NOT NULL,
  reason       TEXT NOT NULL,                           -- pay | grant | refund | admin_adjust（批次来源 reason）
  biz_type     TEXT,                                    -- order | redeem | ai_music ...
  biz_id       TEXT,                                    -- 来源业务单号（与 biz_type 组成来源幂等键）
  points       INTEGER NOT NULL,                        -- 批次原始发放积分
  remaining    INTEGER NOT NULL,                        -- 批次剩余积分（>= 0）
  expires_at   INTEGER,                                 -- 到期时间（毫秒）；NULL = 永不过期
  status       TEXT NOT NULL DEFAULT 'active',          -- active | expired（remaining=0）
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_points_lots_visitor ON points_lots (visitor_id, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_lots_biz ON points_lots (biz_type, biz_id, reason);

-- 批次使用记录（lot_usages）：每次消费扣减记录从哪些批次扣了多少，供退款冲正恢复 / 对账。
CREATE TABLE IF NOT EXISTS points_lot_usages (
  id           TEXT PRIMARY KEY,
  lot_id       TEXT NOT NULL,
  visitor_id   TEXT NOT NULL,
  biz_type     TEXT NOT NULL,                           -- 消费业务类型（如 ai_music）
  biz_id       TEXT NOT NULL,                           -- 消费业务单号
  amount       INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_points_lot_usages_biz ON points_lot_usages (lot_id, biz_type, biz_id);
CREATE INDEX IF NOT EXISTS idx_points_lot_usages_visitor ON points_lot_usages (visitor_id, created_at DESC);

-- 兑换码（redeem_codes）：env `POINTS_REDEEM_CODES`（`CODE:POINTS[:MAX_USES]`，逗号分隔）
-- 解析后落库记录已用次数；原子扣减 max_uses，耗尽 409、未知/禁用 404。同访客同码幂等。
CREATE TABLE IF NOT EXISTS points_redeem_codes (
  code         TEXT PRIMARY KEY,
  points       INTEGER NOT NULL,
  max_uses     INTEGER NOT NULL DEFAULT 0,              -- 0 = 不限次数
  used_count   INTEGER NOT NULL DEFAULT 0,
  enabled      INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_points_redeem_enabled ON points_redeem_codes (enabled);
-- ---------- PAY-14 运营后台：兑换码（仅存哈希）/ 审计日志 ----------
CREATE TABLE IF NOT EXISTS points_ops_vouchers (
  id            TEXT PRIMARY KEY,
  code_hash     TEXT NOT NULL UNIQUE,                    -- sha256(规范化大写兑换码)；不落明文
  code_mask     TEXT NOT NULL,                           -- 仅展示末 4 位，如 MR-****-****-7K2P
  points        INTEGER NOT NULL,
  max_uses      INTEGER NOT NULL DEFAULT 1,              -- 0 = 不限次数
  used_count    INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'active',          -- active | disabled
  note          TEXT,
  batch_id      TEXT,
  expires_at    INTEGER,                                 -- 毫秒；NULL = 不过期
  created_by    TEXT NOT NULL DEFAULT 'ops',
  created_at    INTEGER NOT NULL,
  disabled_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_points_ops_vouchers_status ON points_ops_vouchers (status, created_at);

CREATE TABLE IF NOT EXISTS points_ops_audit (
  id            TEXT PRIMARY KEY,
  actor         TEXT NOT NULL,                           -- 操作人标签（后台输入，默认 ops-admin）
  action        TEXT NOT NULL,                           -- voucher_create / voucher_disable / voucher_enable / manual_grant
  target        TEXT,                                    -- 批量 id / 兑换码 id / 归属 owner
  detail        TEXT,                                    -- JSON 摘要（不含密钥、兑换码明文）
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_points_ops_audit_created ON points_ops_audit (created_at);

-- ---------- 免费领积分：公众号关注奖励 / 每日签到幂等台账（WECHAT-APP-REWARD） ----------
-- 平台侧按 (appKey, userId, reason, periodKey) 幂等发放并返回 entryId / periodKey；
-- 本应用再用 (owner_id, claim_key) 主键兜底本地入账幂等：同一账号同一关注奖励（mp_follow，终身一次）
-- 或同一自然日签到（mp_checkin:YYYY-MM-DD）只入账一次，平台重放 / 重复点击不重复加分。
CREATE TABLE IF NOT EXISTS points_mp_claims (
  owner_id          TEXT NOT NULL,                        -- 数据归属：登录账号 ref（奖励绑定账号跨设备同步）
  claim_key         TEXT NOT NULL,                        -- mp_follow | mp_checkin:YYYY-MM-DD（平台 periodKey）
  platform_entry_id TEXT NOT NULL DEFAULT '',             -- 平台发放流水 id（对账用）
  points            INTEGER NOT NULL,
  created_at        INTEGER NOT NULL,
  PRIMARY KEY (owner_id, claim_key)
);


-- ---------- PAY-09 账号登录绑定与资产归属 ----------
-- 账号会话：前端 localStorage 保存会话 token（`mrs_` 前缀 + 32 字节 base64url）；
-- 服务端只存 sha256 摘要，不落明文 token/code/Key；会话过期或撤销后旧 token 一律 401，不回落游客态。
CREATE TABLE IF NOT EXISTS account_sessions (
  id            TEXT PRIMARY KEY,
  token_hash    TEXT NOT NULL UNIQUE,                    -- sha256(token)，唯一索引兜底重放
  account_ref   TEXT NOT NULL,                           -- 账号归属标识：adep_user_<平台 userId>
  adep_user_id  TEXT,                                    -- 平台用户 id（审计/排查用）
  display_name  TEXT,
  email         TEXT,
  expires_at    INTEGER NOT NULL,                        -- 过期时间（毫秒）；过期即失效
  revoked_at    INTEGER,                                 -- 主动退出时间（NULL = 未撤销）
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER                                  -- 最近一次有效使用时间（可空）
);

CREATE INDEX IF NOT EXISTS idx_account_sessions_account ON account_sessions (account_ref);

-- 访客 ↔ 账号绑定：一个 visitor_id 只能绑定一个账号（唯一约束）；账号间互并由服务端拒绝。
-- merge_summary 为平台/本地归并计数的 JSON 文本（可空），供审计与排查，不落敏感信息。
CREATE TABLE IF NOT EXISTS account_bindings (
  id              TEXT PRIMARY KEY,
  account_ref     TEXT NOT NULL,
  visitor_id      TEXT NOT NULL UNIQUE,
  adep_user_id    TEXT,
  merge_summary   TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

-- 账号审计：登录成功 / 绑定冲突 / 归并失败 / 退出等事件留痕；不记录明文 token、code、Key、邮箱等敏感信息。
CREATE TABLE IF NOT EXISTS account_audit (
  id           TEXT PRIMARY KEY,
  action       TEXT NOT NULL,                           -- login_success | login_conflict_visitor | login_conflict_account | login_merge_failure | logout
  account_ref  TEXT,
  visitor_id   TEXT,
  outcome      TEXT NOT NULL,                           -- success | conflict | failure | revoked
  detail       TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_account_audit_account ON account_audit (account_ref, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_account_audit_visitor ON account_audit (visitor_id, created_at DESC);

-- ---------- PAY-11 每日资金对账与补单 ----------
-- 对账运行记录：每轮定时/手动对账落一条摘要（即使无差异也写 ok）；error 记录平台拉取失败摘要（不含 Key）。
CREATE TABLE IF NOT EXISTS points_reconcile_runs (
  id              TEXT PRIMARY KEY,
  trigger         TEXT NOT NULL,                        -- schedule | manual
  scope_json      TEXT,                                  -- { from, to, orderId, platformOrderNo, date }
  status          TEXT NOT NULL DEFAULT 'ok',           -- ok | diff | error
  started_at      INTEGER NOT NULL,
  finished_at     INTEGER,
  platform_count  INTEGER NOT NULL DEFAULT 0,
  local_count     INTEGER NOT NULL DEFAULT 0,
  diff_count      INTEGER NOT NULL DEFAULT 0,
  new_diff_count  INTEGER NOT NULL DEFAULT 0,
  alerted_count   INTEGER NOT NULL DEFAULT 0,
  summary_json    TEXT,
  error           TEXT
);

CREATE INDEX IF NOT EXISTS idx_reconcile_runs_started ON points_reconcile_runs (started_at DESC);

-- 差异明细：一轮对账识别出的不一致；fingerprint 用于告警去重（同类型 + 本地订单/平台单号）。
CREATE TABLE IF NOT EXISTS points_reconcile_diffs (
  id                 TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL,
  type               TEXT NOT NULL,
  order_id           TEXT,
  platform_order_no  TEXT,
  severity           TEXT NOT NULL DEFAULT 'error',     -- warn | error
  fingerprint        TEXT NOT NULL,
  message            TEXT,
  detail_json        TEXT,
  created_at         INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reconcile_diffs_run ON points_reconcile_diffs (run_id);
CREATE INDEX IF NOT EXISTS idx_reconcile_diffs_order ON points_reconcile_diffs (order_id);
CREATE INDEX IF NOT EXISTS idx_reconcile_diffs_fp ON points_reconcile_diffs (fingerprint);

-- 并发锁：对账 / 单笔修复互斥；过期锁可被抢占（条件 update），finally 只释放 owner 匹配行。
CREATE TABLE IF NOT EXISTS points_reconcile_locks (
  lock_key    TEXT PRIMARY KEY,
  owner       TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

-- 告警去重记录：同一 fingerprint 在 dedupe 窗口内不重复告警；窗口外可再告警，alert_count 累计。
CREATE TABLE IF NOT EXISTS points_reconcile_alerts (
  fingerprint      TEXT PRIMARY KEY,
  last_alerted_at INTEGER NOT NULL,
  last_run_id      TEXT,
  alert_count      INTEGER NOT NULL DEFAULT 1
);

-- 受保护修复审计：单笔 recheck / credit 每次落一条；不落 Key / 敏感字段。
CREATE TABLE IF NOT EXISTS points_reconcile_repairs (
  id             TEXT PRIMARY KEY,
  order_id       TEXT NOT NULL,
  mode           TEXT NOT NULL,                         -- recheck | credit
  before_status  TEXT,
  after_status   TEXT,
  credited       INTEGER NOT NULL DEFAULT 0,
  result         TEXT NOT NULL,                         -- ok | conflict | error
  detail_json    TEXT,
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reconcile_repairs_order ON points_reconcile_repairs (order_id);

-- ---------- PAY-01 存量库幂等迁移 ----------
-- 新列（biz_type/biz_id/memo/balance_after）由迁移按 CREATE TABLE 声明自动补齐缺列；
-- 下面 UPDATE 均带 NULL 守卫，重复执行不丢数据、不覆盖已有余额。

-- 旧 reason 归一：spend → consume（幂等；已是 consume/pay 等不动）。
UPDATE points_ledger SET reason = 'consume' WHERE reason = 'spend';

-- 旧充值入账流水补齐业务关联与备注（只补 biz_type 为 NULL 的历史行）。
UPDATE points_ledger
SET biz_type = 'order',
    biz_id = COALESCE(biz_id, order_id),
    memo = COALESCE(memo, '充值入账')
WHERE reason = 'pay' AND biz_type IS NULL;

-- balance_after（变动后余额）运行余额回填：迁移通道不支持相关子查询，由维护脚本
-- scripts/maintenance/backfill-legacy-points-balance.mjs 按 (visitor_id, created_at, id)
-- 顺序累计 delta 补齐 NULL 行；脚本幂等——只写 balance_after IS NULL 的行，可重复执行不覆盖已有值。

-- ---------- v3.206 转化漏斗埋点 ----------
-- 主流程事件（示例→播放→换一套→导出开始/成功→分享）尽力落库；visitor/owner 取自身份层。
CREATE TABLE IF NOT EXISTS funnel_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT NOT NULL,
  owner_ref  TEXT,
  video_id   TEXT,
  event      TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_funnel_events_owner ON funnel_events (owner_ref, created_at);
CREATE INDEX IF NOT EXISTS idx_funnel_events_visitor ON funnel_events (visitor_id, created_at);
CREATE INDEX IF NOT EXISTS idx_funnel_events_event ON funnel_events (event, created_at);
