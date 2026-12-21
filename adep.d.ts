/**
 * AgentDeploy 云函数开发环境类型声明（部署包 / adep init 生成，请勿手改）。
 *
 * 本文件由「pnpm run generate:contracts」从 @adep/types 生成：为函数源码里的 ctx 提供
 * method/path/query/headers/body/files/user/env 与 cloud.db / cloud.kv / cloud.storage /
 * cloud.fetch / cloud.realtime 的完整补全。全局 ctx 与 AdepContext 是开发期上下文
 * （编辑器补全用）；函数运行期经参数注入，不读取全局。
 *
 * 契约唯一真相源 = packages/types/src/；同源产物还有 Web IDE 镜像
 * （app/components/ide/adep.d.ts，同一份生成器输出 + 浏览器测试全局）。
 * 漂移门 = scripts/lib/__tests__/contract-mirrors.test.ts。
 * 镜像版本 = @adep/types@0.4.10（generate:contracts 生成时戳）
 */

/* ---------- HTTP 触发上下文（FunctionContext 镜像） ---------- */

type AdepHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

/* ---------- 文件与存储（CloudStorage 镜像） ---------- */

/** 函数 HTTP 触发时 ctx.files 里的单个上传文件（multipart 解析产物）。 */
interface AdepFunctionFile {
  /** 客户端提供的文件名（含扩展名）。 */
  readonly name: string
  /** MIME 类型。 */
  readonly type: string
  /** 字节数。 */
  readonly size: number
  readonly data: Uint8Array
}

/** 上传数据：文本、二进制、或直接透传请求里的文件对象（PRD §2.1.3 示例的用法）。 */
type AdepStorageUploadData = string | Uint8Array | ArrayBuffer | AdepFunctionFile

type AdepFileVisibility = 'public' | 'private'

/** 上传选项。 */
interface AdepStorageUploadOptions {
  /** 可选 MIME（R2 迁移经 httpMetadata 映射；驱动侧持久化）。 */
  contentType?: string
  /**
   * 可见性，缺省 private。
   *
   * public 表示「拿到 URL 的任何人永久可读」（项目文件直连路由跳过签名），
   * 需要长期稳定的外链（getUrl）才显式传；其余情况保持 private。
   */
  visibility?: AdepFileVisibility
}

/** getUrl 的返回：稳定访问地址 + 过期语义。 */
interface AdepStorageFileUrl {
  /**
   * 访问地址：
   * - public 文件 → 无签名的稳定直链（expiresAt: null）；
   * - private 文件 → 带签名 URL（expiresAt 给出真实过期时间，**不要**把它当永久链接存库）。
   */
  readonly url: string
  /** ISO 8601 过期时间；null = 不过期（public 直链）。 */
  readonly expiresAt: string | null
}

/**
 * getUploadUrl 的返回（ST-124）：上传直传地址 + 过期语义 + 限定前缀回显。
 *
 * url 的路径末段是前缀目录名：客户端把目标文件相对前缀的剩余路径接在后面
 * （.../files/albums?x-prefix=albums%2F... → PUT .../files/albums/a.jpg?x-prefix=albums%2F...）。
 */
interface AdepStorageUploadUrl {
  /** PUT 直传地址（查询串含 x-expires / x-signature / x-prefix，原样保留）。 */
  readonly url: string
  /** ISO 8601 过期时间。 */
  readonly expiresAt: string
  /** 签名限定的前缀（原样回显）。 */
  readonly prefix: string
}

/** getSignedUrl 选项。 */
interface AdepStorageSignedUrlOptions {
  /**
   * 显式允许超过 7 天上限的私有签名 URL。
   *
   * 私有签名链接的语义是「临时访问」：过期前泄漏即长期可读。超长 TTL 必须显式承担风险；
   * 长期展示请改用 visibility: 'public' + getUrl()。
   */
  force?: boolean
}

/** getUploadUrl 选项（ST-125）：visibility 缺省 private；public 时签名 URL 带 x-visibility=public，PUT 后对象即公开可读。 */
interface AdepStorageUploadUrlOptions extends AdepStorageSignedUrlOptions {
  visibility?: AdepFileVisibility
}

/** 上传 / 列举返回的文件元数据（不含内容）。 */
interface AdepStoredFile {
  /** 桶内相对路径，如 avatars/avatar.png。 */
  readonly path: string
  readonly size: number
  readonly contentType?: string
  readonly visibility: AdepFileVisibility
  /** ISO 8601 时间戳。 */
  readonly updatedAt?: string
}

interface AdepCloudStorage {
  /**
   * 上传 / 覆盖文件；路径非法（穿越、超限）由实现抛错。
   * options.contentType：可选 MIME（R2 迁移经 httpMetadata 映射；驱动侧持久化）。
   * options.visibility：缺省 private；public 才能用 getUrl 拿不过期的稳定直链。
   */
  upload(
    path: string,
    data: AdepStorageUploadData,
    options?: AdepStorageUploadOptions
  ): Promise<AdepStoredFile>
  /** 读取文件内容；不存在时抛 STORAGE_NOT_FOUND。 */
  get(path: string): Promise<Uint8Array>
  /** 删除文件；不存在时抛 STORAGE_NOT_FOUND。 */
  remove(path: string): Promise<void>
  /** 按前缀列举（缺省全桶）。 */
  list(prefix?: string): Promise<AdepStoredFile[]>
  /**
   * 稳定访问地址（与 SDK 通道 getFileUrl 同语义）：
   * public → 无签名、不过期；private → 带签名并给出 expiresAt（显式区分，不返回会 403 的裸链接）。
   */
  getUrl(path: string): Promise<AdepStorageFileUrl>
  /** 生成签名 URL（private 文件的外发通道）；缺省 TTL 由实现定（M1：15 分钟），上限 7 天。 */
  getSignedUrl(
    path: string,
    ttlSeconds?: number,
    options?: AdepStorageSignedUrlOptions
  ): Promise<string>
  /**
   * 签发上传直传 URL（ST-124）：客户端拿 url 直接 PUT 平台路由，字节不过函数。
   *
   * prefix 是**目录形态**的限定前缀（以 / 结尾，如 'albums/'；空串 = 整桶授权）：
   * 实际写入路径超出前缀 → 403；超 TTL → 403。options.visibility 缺省 private；传 'public'（ST-125）时签名 URL
   * 带 x-visibility=public（纳入 HMAC 载荷，篡改会被拒 403），PUT 后对象即公开可读，getUrl 得到不过期直链。
   * 同一 URL 二次 PUT = 覆盖写（幂等 last-write-wins）。TTL 收口与 getSignedUrl 同一份
   * （缺省 15 分钟、上限 7 天、超缺省 deprecation 预警）。
   */
  getUploadUrl(
    prefix: string,
    ttlSeconds?: number,
    options?: AdepStorageUploadUrlOptions
  ): Promise<AdepStorageUploadUrl>
}

/* ---------- KV 存储（CloudKv 镜像） ---------- */

/**
 * cloud.kv 契约（ADR-0024 / CF-012）：项目级 KV 存储能力。
 *
 * 定位：Workers KV 的 adep 原生对应物——@adep/cf-compat 的 KVNamespace shim
 * 在其上提供 Workers 风格 API（text/json/arrayBuffer、TTL、list）。原生函数也可
 * 直接 cloud.kv 使用。
 *
 * 契约要点：
 * - 值为 string（二进制由 shim 层 base64 编解码后存取，能力本体保持简单）；
 * - TTL 以「秒」为单位（Workers expirationTtl 同语义）；未设 TTL 永不过期；
 * - list 返回键 + 过期时间（unix 秒），prefix 过滤在实现内完成；
 * - 实现落点：项目库 _adep_kv 保留表（_ 平台保留段，控制台/db.list_tables
 *   自动排除），SQL 严格保持在 sim 引擎子集内（CF-012）。
 */
interface AdepCloudKvEntry {
  /** 键名。 */
  readonly name: string
  /** 过期时间（unix 秒）；null = 永不过期。 */
  readonly expiration: number | null
}

interface AdepCloudKvListOptions {
  /** 前缀过滤。 */
  readonly prefix?: string
  /** 返回条数上限（缺省实现默认，如 100）。 */
  readonly limit?: number
}

interface AdepCloudKv {
  /** 读键；不存在或已过期返回 null。 */
  get(key: string): Promise<string | null>
  /**
   * 写键；expirationTtlSeconds 为存活秒数（到期后读取返回 null）。
   * 覆盖写不报错（Workers KV 同语义）。
   */
  put(
    key: string,
    value: string,
    options?: { readonly expirationTtlSeconds?: number }
  ): Promise<void>
  /** 删键；不存在不报错（幂等）。 */
  delete(key: string): Promise<void>
  /** 按前缀列举键（未过期的）；顺序与分页由实现定义。 */
  list(options?: AdepCloudKvListOptions): Promise<AdepCloudKvEntry[]>
}

/* ---------- 数据库（CloudDb 镜像） ---------- */

/** 可绑定到 SQLite 的参数值。 */
type AdepSqlValue = string | number | bigint | boolean | null | Uint8Array

/** where(col, op, value) 支持的比较符。 */
type AdepSqlOperator = '=' | '!=' | '>' | '>=' | '<' | '<=' | 'like' | 'in' | 'not in'

/** 一行查询结果。列类型编译期未知（运行时建表），由用户代码自行收窄。 */
type AdepRow = Record<string, unknown>

/** owned 表变更操作类型。 */
type AdepChangeOp = 'insert' | 'update' | 'delete'

/** owned 表 __changes 变更流记录（追加式、可重放；before/after 为整行，未涉及侧为 null）。 */
interface AdepChangeRecord {
  /** 表内自增序号（时间升序，重放顺序依据）。 */
  seq: number
  /** 变更时间（ISO 8601）。 */
  ts: string
  op: AdepChangeOp
  /** 行主键（ULID）。 */
  id: string
  /** 行归属分区（null = 未归属）。 */
  ownerKey: string | null
  /** 变更前整行（insert 为 null）。 */
  before: AdepRow | null
  /** 变更后整行（delete 为 null）。 */
  after: AdepRow | null
}

/** cloud.db.changes(table, query) 的过滤条件（全部可选）。 */
interface AdepChangeQuery {
  /** 只取 seq > afterSeq（增量拉取 / 收件批次）。 */
  afterSeq?: number
  /** 只取某分区行；null = 只取未归属行（缺省不过滤）。 */
  ownerKey?: string | null
  /** 最多返回条数（配合 afterSeq 做分页）。 */
  limit?: number
}

/**
 * 单表链式 Builder。所有链式方法返回新 Builder（不可变），终值方法（get/first/count/insert/update/delete）
 * 返回 Promise。复用同一 Builder 实例派生多个查询是安全的（实现不得有共享可变状态）。
 */
interface AdepCloudDbTable {
  /** 限定返回列；不调即 select *。 */
  select(...columns: string[]): AdepCloudDbTable
  /**
   * 声明为 owned 表（DB-006）：写入自动生成 ULID 主键 + 追加 __changes 变更流。
   * 表须已声明 owned（存在 _adep_changes_<table> 变更流表），否则抛 DB_UNSAFE_OP。
   */
  owned(): AdepCloudDbTable
  /** 等值过滤：where('status', 'active')。 */
  where(column: string, value: AdepSqlValue): AdepCloudDbTable
  /** 带操作符过滤：where('age', '>', 18)。 */
  where(
    column: string,
    operator: AdepSqlOperator,
    value: AdepSqlValue | readonly AdepSqlValue[]
  ): AdepCloudDbTable
  orderBy(column: string, direction?: 'asc' | 'desc'): AdepCloudDbTable
  limit(n: number): AdepCloudDbTable
  offset(n: number): AdepCloudDbTable
  /** 结果数组（可能为空）。 */
  get(): Promise<AdepRow[]>
  /** 首行或 null。 */
  first(): Promise<AdepRow | null>
  /** 行数（忽略 select/orderBy）。 */
  count(): Promise<number>
  /** 插入一行；where 对插入无意义，实现应忽略或拒绝。 */
  insert(row: Record<string, AdepSqlValue>): Promise<void>
  /** 批量插入。 */
  insertMany(rows: ReadonlyArray<Record<string, AdepSqlValue>>): Promise<void>
  /**
   * 插入或更新（INSERT ... ON CONFLICT (target) DO UPDATE SET ...）。
   * 替代「先查一遍、没有就 insert、有就 update」模板——那条路在并发下两个请求
   * 都会查到「没有」，然后双双 insert，撞唯一约束直接 500（复合主键表尤其常见）。
   *
   * target 必须命中表上的唯一约束（主键或 UNIQUE 索引），否则驱动层报错。
   * 冲突时的更新列由 options.update 指定（值取自 row），缺省 = row 中除 target
   * 外的全部列；显式 update: [] 表示冲突时保持旧行不变（DO NOTHING）。
   *
   * owned 表不支持（变更流无法表达 insert/update 二义），抛 DB_UNSAFE_OP。
   */
  upsert(row: Record<string, AdepSqlValue>, options: UpsertOptions): Promise<void>
  /** 更新（必须先 where，否则 DB_UNSAFE_OP）；返回受影响行数。 */
  update(values: Record<string, AdepSqlValue>): Promise<number>
  /** 删除（必须先 where，否则 DB_UNSAFE_OP）；返回受影响行数。 */
  delete(): Promise<number>
}

/**
 * 项目数据库句柄。句柄必须闭包封装：不得暴露连接串、schema 名（§4.5 硬规则 4）。
 */
interface AdepCloudDb {
  /** 打开单表 Builder。表名由运行时白名单校验（^[a-zA-Z_][a-zA-Z0-9_]{0,62}$）。 */
  table(name: string): AdepCloudDbTable
  /**
   * 事务：fn 收到同形状的受控事务句柄；抛错即整体回滚。
   * 事务内禁止 await 事务外的本库操作（实现可检测并拒绝）。
   */
  transaction<T>(fn: (tx: AdepCloudDb) => Promise<T>): Promise<T>
  /** 受控裸 SQL；params 必填（无参传 []），单语句，禁多语句堆叠。 */
  query(sql: string, params: readonly AdepSqlValue[]): Promise<AdepRow[]>
  /**
   * 受控裸 DML（ADR-0024 / CF-013）：单条 INSERT / UPDATE / DELETE，
   * 参数化绑定，返回值 = 受影响行数。DDL（CREATE/DROP/ALTER）拒绝（走控制台审计路径）。
   * 边界：本地模拟引擎要求 UPDATE/DELETE 必须带 WHERE（与线上行为分叉时以 sim 引擎
   * 约束为准，D1 shim 业务代码通常天然带 WHERE）。
   */
  writeQuery(sql: string, params: readonly AdepSqlValue[]): Promise<{ changes: number }>
  /**
   * 通用执行（2026-10-14，BUG-4）：query 只读、writeQuery 仅 DML 的历史 split 让
   * 「DDL 该走哪」成为模型的必错题（实测 db.execute 直接 500）。execute 收口为
   * 「query ∪ writeQuery ∪ 单条 DDL」的统一入口：读语句转发 query 语义、写语句转发
   * writeQuery 语义、CREATE/ALTER 等单条 DDL 直放（多语句仍然拒绝）。返回受影响行数；
   * SELECT 经它执行时返回 0（要行集请用 query）。
   */
  execute(sql: string, params?: readonly AdepSqlValue[]): Promise<{ changes: number }>
  /**
   * 读取 owned 表 __changes 变更流（按 seq 升序，可重放）。表非 owned → DB_UNSAFE_OP。
   * afterSeq / ownerKey / limit 过滤条件参数化绑定。
   */
  changes(table: string, query?: AdepChangeQuery): Promise<AdepChangeRecord[]>
}

/* ---------- 受控网络（CloudFetch 镜像） ---------- */

/** cloud.fetch 请求选项（受控子集，body 限制为字符串/JSON，二进制上传不在本能力范围）。 */
interface AdepCloudFetchInit {
  method?: string
  /** 请求头（小写化后逐条透传）。 */
  headers?: Record<string, string>
  body?: string
  /** 调用方中止信号（与平台超时叠加，二者任一触发即中止）。 */
  signal?: AbortSignal
}

/** cloud.fetch 的结构化响应（文本/JSON/二进制读取受响应体上限约束）。 */
interface AdepCloudFetchResponse {
  ok: boolean
  status: number
  statusText: string
  /** 归一化响应头（键小写）。 */
  headers: Record<string, string>
  text(): Promise<string>
  json(): Promise<unknown>
  arrayBuffer(): Promise<ArrayBuffer>
}

/** cloud.fetch：受控的 HTTPS 请求。URL 主机不在白名单则抛 FN_FETCH_FORBIDDEN。 */
type AdepCloudFetch = (url: string, init?: AdepCloudFetchInit) => Promise<AdepCloudFetchResponse>

/* ---------- 实时通道（CloudRealtime 镜像，FN-020） ---------- */

/**
 * 一条已投递的 channel 消息（RT-003 的派发队列输出）。
 * seq 为服务端在该 channel 内的单调递增序号（PRD §3.2.9 每 channel 串行保序）。
 */
interface AdepRealtimeChannelMessage {
  channel: string
  seq: number
  data: unknown
  publishedAt: string
  publisher?: string
}

/** publish 回执：delivered = 实际命中的订阅连接数（尽力投递，0 是合法结果）。 */
interface AdepCloudRealtimeReceipt {
  delivered: number
}

/**
 * 应用云函数签发实时票据的入参（RT-008）。
 * - subject：**应用侧用户标识**（非平台用户 id，本地 sim 与线上都不做解析，只当不透明串
 *   绑定进票据 claims，防票据跨主体复用）。
 * - channels：该票据可订阅的**精确 channel 白名单**。服务端与「订阅授权策略」求值取 AND
 *   （函数只能签发它自己 publish 面内的通道，不跨项目扩权）；role='app' 票缺省无该名单
 *   ⇒ 无任何订阅授权（fail closed）。
 * - ttlSeconds：过期秒数。线上平台侧有硬性上限（超上限抛 REALTIME_INVALID_ARG）；
 *   本地 sim 不与线上同参值时 fail loud。
 */
interface AdepCloudRealtimeTicketInput {
  subject: string
  channels: string[]
  ttlSeconds?: number
}

/** 签票回执：ticket 明文只在此出现一次，此后一律走打码（规范 §7；masked 供日志与展示）。 */
interface AdepCloudRealtimeTicketReceipt {
  ticket: string
  expiresIn: number
  masked: string
}

/** subscribe 回执：subscription 是后续 receive / unsubscribe 的句柄（不透明字符串）。 */
interface AdepCloudRealtimeSubscription {
  subscription: string
  channel: string
}

/** 退订回执（与本地 sim 同形：只报「已移除」，不报剩余缓冲量）。 */
interface AdepCloudRealtimeUnsubscribeReceipt {
  removed: true
}

/** 函数内可用的实时通道能力（PRD §2.12 / §2.14.2）。 */
interface AdepCloudRealtime {
  /**
   * 向 channel 投递一条消息（同步语义：不等订阅者确认，§2.12.3）。
   * except 为「不回发给该连接」的连接标识——**线上支持、本地 fail loud**
   * （单进程内存广播没有连接身份可比较，见 sim/boundary.ts）。
   */
  publish(channel: string, data: unknown, except?: string): Promise<AdepCloudRealtimeReceipt>
  /**
   * 以**函数身份**为应用用户签发一次性握手票据（RT-008）：应用自有账号体系在
   * 云函数内鉴权后，到这里换取短时效票据，前端凭票完成 WS 握手。
   * 不依赖平台 better-auth 会话（应用用户不是平台用户）。
   */
  issueTicket(input: AdepCloudRealtimeTicketInput): Promise<AdepCloudRealtimeTicketReceipt>
  /** 订阅 channel，取得一个轮询句柄；命中本订阅的消息留在宿主缓冲。 */
  subscribe(channel: string): Promise<AdepCloudRealtimeSubscription>
  /** 取回并清空该句柄的缓冲（非阻塞；无消息返回空数组）。 */
  receive(subscription: string): Promise<AdepRealtimeChannelMessage[]>
  /** 退订并丢弃缓冲。 */
  unsubscribe(subscription: string): Promise<AdepCloudRealtimeUnsubscribeReceipt>
}

/* ---------- 能力挂载点（Cloud / CapabilityRegistry 镜像） ---------- */

/** 已注册能力名 → 实现契约的映射（能力名的唯一登记处，规范 §4.5）。 */
interface AdepCapabilityRegistry {
  db: AdepCloudDb
  storage: AdepCloudStorage
  /**
   * 实时通道（FN-020）：项目装配了 realtime 域即注入；方法面与本地 sim 同源
   * （契约见 cloud-realtime.ts 的轮询语义警示）。
   */
  realtime: AdepCloudRealtime
  /**
   * 沙箱受控网络（GAME-007）：未配置 FUNCTIONS_FETCH_ALLOWLIST 时不注入（无网络安全默认）。
   * 注入时仅可访问白名单主机，受超时与响应体上限约束。
   */
  fetch: AdepCloudFetch
  /**
   * 项目级 KV 存储（ADR-0024 / CF-012）：backed by 项目库 _adep_kv 保留表；
   * @adep/cf-compat 的 KVNamespace shim 在其上提供 Workers 风格 API。
   */
  kv: AdepCloudKv
}

/**
 * 用户函数侧的 ctx.cloud：只能**访问**能力，不能注册/注销（那是 Provider/Consumer 的特权）。
 * 已知能力有精确类型补全；自定义能力经索引签名访问（运行时未注册即抛错）。
 */
type AdepCloud = {
  readonly [K in keyof AdepCapabilityRegistry]: AdepCapabilityRegistry[K]
} & {
  // 命名属性给出精确补全；索引签名放行自定义能力访问（运行时未注册即抛错）。
  readonly [capability: string]: unknown
}

/* ---------- 调用者身份（ExecutorUser 镜像） ---------- */

/**
 * 执行者身份投影（FN-010 auth-in-function）：网关解析会话后注入调用者身份。
 * 缺省 / 匿名 / 未接解析器时，ExecutorRequest.user 为 null——
 * 身份是**透传信息**（供函数自行做权限判断），不是强制门，缺身份不阻塞执行。
 */
interface AdepExecutorUser {
  /** 平台用户 id（= better-auth session.user.id）。 */
  id: string
  email?: string
  name?: string
}

/* ---------- 全局 ctx（FunctionContext 镜像） ---------- */

interface AdepContext {
  /** 请求方法。 */
  readonly method: AdepHttpMethod
  /** 触发路径（不含 host），如 /hello。 */
  readonly path: string
  /** 解析后的 query；同名多值收为数组。 */
  readonly query: Readonly<Record<string, string | readonly string[]>>
  /** 请求头（键为小写）。 */
  readonly headers: Readonly<Record<string, string>>
  /** 请求体；形状由用户用类型断言收窄（PRD §2.1.3 示例即 ctx.body as {...}）。 */
  readonly body: unknown
  /** multipart 上传的文件（无文件时为空数组）。 */
  readonly files: readonly AdepFunctionFile[]
  /** 平台能力挂载点：cloud.db / cloud.storage（M3 起 cloud.realtime）。 */
  readonly cloud: AdepCloud
  /**
   * 函数环境变量（CF-015）：部署/本地注入的项目环境（wrangler vars 迁移产物）。
   * 供 @adep/cf-compat 的 cfEnv 组装 Workers 风格 env（cf-compat 经真实模块系统加载，
   * 读不到 vm 沙箱的 process.env，故经 ctx 透传）；缺省 undefined（未配置）。
   */
  readonly env?: Readonly<Record<string, string>>
  /**
   * 调用者身份投影（FN-010）：网关解析会话后注入；null = 匿名 / 未注入。
   * 函数据此自行做成员 / 权限判断（身份是透传信息，不是强制门）。
   */
  readonly user: AdepExecutorUser | null
}

/** 全局开发期上下文（编辑器补全用；函数运行期经参数注入，不读取全局）。 */
declare const ctx: AdepContext
