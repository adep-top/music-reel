#!/usr/bin/env node
// CI 反馈事件只读抽取器（设计 §4.2 CI 通道 / 字段白名单）。
// 用法：
//   node docs/feedback/ci/extract-events.mjs \
//     [--verify-report <verify-all-report.json>] [--patrol-summary <patrol-summary.json>] \
//     --out artifacts/feedback/events.ndjson [--allow-missing]
// 行为：只读输入，输出 feedback-event/v1 的 NDJSON；同一 event_id 重放只保留一条。
// 允许字段（白名单，绝不透传原始日志/对象）：
//   schema, event_id, app, channel, app_ref, adep_ref, source_ref, step, attempt,
//   error_code, normalized_message, counts, repro, evidence, observed_at
// 拒收/不进入输出：Cookie、鉴权头、签名 URL 查询串、密钥/token、用户内容、原始堆栈、完整请求体、
//   访客 ID、完整 URL、runner 绝对路径。normalized_message 为固定模板，不拼接原始行。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve, basename } from 'node:path'

const ALLOWED_KEYS = new Set([
  'schema', 'event_id', 'app', 'channel', 'app_ref', 'adep_ref', 'source_ref', 'step', 'attempt',
  'error_code', 'normalized_message', 'counts', 'repro', 'evidence', 'observed_at',
])
const FORBIDDEN = [
  /https?:\/\//i, /cookie/i, /authorization/i, /bearer\s/i, /(?:api[_-]?key|token|secret|password)=/i,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, /\/home\/runner\//, /visitor[_-]?id/i, /\?[^\s]*=/,
]

function slug(s) {
  return String(s || 'step').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'step'
}

function isoCompact(iso) {
  const d = new Date(iso || Date.now())
  if (Number.isNaN(d.getTime())) return 'unknown-run'
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

function safeString(v, max = 240) {
  let s = String(v == null ? '' : v)
  s = s.replace(/https?:\/\/[^\s"'<>]+/gi, '[url]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\/home\/runner\/[^\s"'<>]*/g, '[path]')
    .replace(/\s+/g, ' ').trim()
  if (s.length > max) s = s.slice(0, max)
  return s
}

function assertSafe(ev) {
  for (const k of Object.keys(ev)) {
    if (!ALLOWED_KEYS.has(k)) throw new Error(`event 含非白名单字段: ${k}`)
  }
  const flat = JSON.stringify(ev)
  for (const re of FORBIDDEN) {
    if (re.test(flat)) throw new Error(`event 命中拒收模式 ${re}: ${flat.slice(0, 200)}`)
  }
  return ev
}

function runKeyFromPatrol(path, summary) {
  const dir = basename(dirname(resolve(path)))
  if (/^\d{8}-\d{6}$/.test(dir)) return dir
  return isoCompact(summary.startedAt)
}

function extractPatrol(path, summary) {
  const runKey = runKeyFromPatrol(path, summary)
  const workflow = 'patrol'
  const steps = Array.isArray(summary.steps) ? summary.steps : []
  const failed = steps.filter((s) => s && s.ok === false && s.skipped !== true)
  const observed = summary.finishedAt || summary.startedAt || new Date().toISOString()
  const events = []
  for (const s of failed) {
    const name = slug(s.name)
    const errors = Array.isArray(s.errors) ? s.errors.length : 0
    const exitCode = Number.isInteger(s.exitCode) ? s.exitCode : 1
    events.push(assertSafe({
      schema: 'feedback-event/v1',
      event_id: `music-reel-ci-${workflow}-${runKey}-${name}-1`,
      app: 'music-reel',
      channel: 'ci',
      app_ref: 'unknown',
      adep_ref: 'unknown',
      source_ref: `ci-workflow:${workflow}/${runKey}`,
      step: slug(s.name),
      attempt: 1,
      error_code: 'CI_STEP_FAILED',
      normalized_message: safeString(`CI step ${s.name} failed (exit=${exitCode}, errors=${errors})`),
      counts: { steps_total: steps.length, steps_failed: failed.length, errors, exit_code: exitCode },
      repro: safeString(`workflow:${workflow}; command:patrol:prod --quick`),
      evidence: `artifact://patrol/${runKey}/patrol-summary.json#steps[name=${slug(s.name)}]`,
      observed_at: observed,
    }))
  }
  return { events, workflow, runKey }
}

function extractVerify(path, report) {
  const runKey = isoCompact(report.startedAt)
  const workflow = 'verify'
  const steps = Array.isArray(report.steps) ? report.steps : []
  const failed = steps.filter((s) => s && s.ok === false && s.skipped !== true)
  const events = []
  for (const s of failed) {
    const id = slug(s.id || s.label || 'step')
    const exitCode = Number.isInteger(report.exitCode) ? report.exitCode : 1
    events.push(assertSafe({
      schema: 'feedback-event/v1',
      event_id: `music-reel-ci-${workflow}-${runKey}-${id}-1`,
      app: 'music-reel',
      channel: 'ci',
      app_ref: 'unknown',
      adep_ref: 'unknown',
      source_ref: `ci-workflow:${workflow}/${runKey}`,
      step: id,
      attempt: 1,
      error_code: 'CI_STEP_FAILED',
      normalized_message: safeString(`verify:all step ${s.id || s.label || id} failed${s.optional ? ' (optional)' : ''}`),
      counts: { steps_total: steps.length, steps_failed: failed.length, exit_code: exitCode },
      repro: safeString('workflow:verify; command:verify:all --no-browser'),
      evidence: `artifact://verify/${runKey}/verify-all-report.json#steps[id=${id}]`,
      observed_at: s.startedAt || report.startedAt || new Date().toISOString(),
    }))
  }
  return { events, workflow, runKey }
}

function parseArgs(argv) {
  const args = { verify: [], patrol: [], out: '', allowMissing: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--verify-report') args.verify.push(argv[++i])
    else if (a === '--patrol-summary') args.patrol.push(argv[++i])
    else if (a === '--out') args.out = argv[++i]
    else if (a === '--allow-missing') args.allowMissing = true
    else if (a === '--help' || a === '-h') {
      console.log('usage: node extract-events.mjs [--verify-report <json>] [--patrol-summary <json>] --out <ndjson> [--allow-missing]')
      process.exit(0)
    } else { console.error(`未知参数: ${a}`); process.exit(2) }
  }
  if (!args.out) { console.error('缺 --out <path>'); process.exit(2) }
  return args
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const inputs = []
  const warnings = []
  for (const p of args.verify) {
    if (!p) continue
    try {
      const report = JSON.parse(readFileSync(p, 'utf8'))
      inputs.push(extractVerify(p, report))
    } catch (e) {
      if (!args.allowMissing) throw e
      warnings.push(`verify report 不可读: ${p}: ${e.message}`)
    }
  }
  for (const p of args.patrol) {
    if (!p) continue
    try {
      const summary = JSON.parse(readFileSync(p, 'utf8'))
      inputs.push(extractPatrol(p, summary))
    } catch (e) {
      if (!args.allowMissing) throw e
      warnings.push(`patrol summary 不可读: ${p}: ${e.message}`)
    }
  }
  const byId = new Map()
  let rawCount = 0
  for (const { events } of inputs) {
    for (const ev of events) {
      rawCount++
      if (!byId.has(ev.event_id)) byId.set(ev.event_id, ev)
    }
  }
  const events = [...byId.values()].sort((a, b) => a.event_id.localeCompare(b.event_id))
  const outPath = resolve(args.out)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : ''), 'utf8')
  for (const w of warnings) console.error(`extract-events WARN ${w}`)
  const src = inputs.map((i) => `${i.workflow}/${i.runKey}`).join(',') || 'none'
  console.log(`extract-events: inputs=[${src}] steps_failed_events=${rawCount} unique_events=${events.length} replay_deduped=${rawCount - events.length} -> ${outPath}`)
}

main()
