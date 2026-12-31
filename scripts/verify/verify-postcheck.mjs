// E-19 编码后媒体复核：报告字段 / 判据 / UI / 导出链路接入。
// 不解码真实视频：真实产物仍由 verify:export:precise 用 ffprobe 复核。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildExportReport } from '../../web/src/render/exportReport.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 报告字段与语义 ==')
{
  const rep = buildExportReport({
    exportInfo: { frames: 900, fps: 30, durationMs: 30000, pipeline: 'webcodecs' },
    precheck: { ran: true, frames: 7, blank: 0, loopDiff: 3 },
    postCheck: {
      ran: true,
      ms: 1200,
      issues: [{ level: 'warn', key: 'frame-count', text: '媒体容器实际帧数 899 ≠ 预期 900' }],
      stats: {
        frames: 899, expectedFrames: 900, durationSec: 29.95, fpsDetected: 30,
        black: 1, frozen: 2, truncated: false, audioFrames: 120,
        audioDurationSec: 30, avGapMs: 50,
      },
    },
  })
  ok(rep.json.postCheck?.ran === true, '报告 JSON 有编码后复核块')
  ok(rep.json.postCheck?.frames === 899 && rep.json.postCheck?.expectedFrames === 900, '区分渲染提交帧数与媒体实际帧数')
  ok(rep.json.postCheck?.avGapMs === 50, '保留音视频时长偏差')
  ok(rep.issues.some((i) => i.key === 'post-frame-count' && i.level === 'warn'), '复核告警并入报告结论')
  ok(rep.json.verdict === 'warn', '复核告警影响最终 verdict')
  ok(rep.markdown.includes('## 编码后媒体复核'), 'Markdown 有媒体复核表')
  ok(rep.markdown.includes('实际帧数 | 899 / 预期 900'), 'Markdown 展示实际与预期帧数')
  ok(!rep.markdown.includes('undefined') && !rep.markdown.includes('NaN'), '报告无 NaN / undefined')
}

console.log('\n== 2. 未执行复核时安全回落 ==')
{
  const rep = buildExportReport({ precheck: { ran: true, frames: 7, blank: 0 } })
  ok(rep.json.postCheck?.ran === false, '缺省复核标记为未执行')
  ok(rep.issues.some((i) => i.key === 'post-check-skipped' && i.level === 'info'), '未执行只提示，不误判失败')
  ok(rep.json.verdict === 'ok', '环境不支持不判红')
  ok(rep.markdown.includes('是否跑过 | 否'), 'Markdown 如实显示未执行')
}

console.log('\n== 3. 导出链路集成 ==')
{
  const drop = read('../../web/src/pages/Drop.vue')
  ok(drop.includes("from '../render/postCheck.js'"), 'Drop 引入编码后复核模块')
  ok(drop.includes('const postCheck = await runPostCheck('), '成片编码后执行复核')
  ok(drop.includes('expectedFrames: pipe.frames'), '用渲染管线真实提交帧数做预期')
  const reportCard = read('../../web/src/components/drop/QualityReport.vue')
  ok(reportCard.includes('媒体复核') || drop.includes('媒体复核'), '报告卡展示媒体复核状态')
  const source = read('../../web/src/render/postCheck.js')
  ok(source.includes('MAX_FRAMES') && source.includes('7200'), '全帧解码有安全上限')
  ok(source.includes('avGapMs') && source.includes('AV_GAP_MS'), '检测音视频时长偏差')
  ok(source.includes('input.dispose()'), '解码器使用后释放')
  ok(source.includes('clipStats') && source.includes('CLIP_AMP') && source.includes('clipPeak'), '解码 PCM 统计削波 / 峰值')
  ok(source.includes("key: 'audio-clipping'") && source.includes('硬削波'), '硬削波作为提示项')
  ok(source.includes("key: 'audio-near-clipping'") && source.includes('info'), '轻微削波只作 info 提示')
  ok(source.includes('clipSampledValid'), '削波统计带「是否采样」标记，避免未采样误判')
}

console.log('\n== 4. 音频削波 / 爆音判定 ==')
{
  const rep = buildExportReport({
    exportInfo: { frames: 900, fps: 30, durationMs: 30000, pipeline: 'webcodecs' },
    precheck: { ran: true, frames: 7, blank: 0 },
    postCheck: {
      ran: true,
      ms: 1200,
      issues: [{ level: 'warn', key: 'audio-clipping', text: '音频检测到硬削波：峰值 1.000，硬削波采样占比 0.35%（可能爆音）' }],
      stats: {
        frames: 900, expectedFrames: 900, durationSec: 30, fpsDetected: 30,
        black: 0, frozen: 0, truncated: false, audioFrames: 120,
        audioDurationSec: 30, avGapMs: 10,
        clipPeak: 1.0, clippedSamples: 3500, nearClippedSamples: 900,
        clipSampled: 1000000, clipSampledValid: true,
      },
    },
  })
  ok(rep.issues.some((i) => i.key === 'post-audio-clipping'), '硬削波提示并入报告结论')
  ok(rep.json.verdict === 'warn', '硬削波影响最终 verdict')
  ok(rep.markdown.includes('## 编码后媒体复核'), 'Markdown 有媒体复核表')
  ok(rep.markdown.includes('峰值'), 'Markdown 展示音频峰值')
  ok(!rep.markdown.includes('undefined') && !rep.markdown.includes('NaN'), '报告无 NaN / undefined')

  const rep2 = buildExportReport({
    exportInfo: { frames: 900, fps: 30, durationMs: 30000, pipeline: 'webcodecs' },
    precheck: { ran: true, frames: 7, blank: 0 },
    postCheck: {
      ran: true,
      ms: 800,
      issues: [{ level: 'info', key: 'audio-near-clipping', text: '音频峰值 0.995，接近满幅采样 1200 个（轻微削波风险，不阻断导出）' }],
      stats: {
        frames: 900, expectedFrames: 900, durationSec: 30, fpsDetected: 30,
        black: 0, frozen: 0, truncated: false, audioFrames: 120,
        audioDurationSec: 30, avGapMs: 10,
        clipPeak: 0.995, clippedSamples: 0, nearClippedSamples: 1200,
        clipSampled: 1000000, clipSampledValid: true,
      },
    },
  })
  ok(rep2.issues.some((i) => i.key === 'post-audio-near-clipping'), '轻微削波作为 info 提示')
  ok(rep2.json.verdict === 'ok', '轻微削波不误判为warn')

  const rep3 = buildExportReport({ precheck: { ran: true, frames: 7, blank: 0 } })
  ok(!rep3.markdown.includes('削波'), '音频未采样时不展示削波结论')
}

console.log(`\nverify:postcheck ${fails ? '失败' : '全绿'}`)
if (fails) process.exit(1)
