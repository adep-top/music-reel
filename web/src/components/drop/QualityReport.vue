<script setup>
// E-31 拆分 Drop.vue（首步：纯展示组件）：把「成片自检报告卡」从 Drop.vue 抽成独立展示组件。
// 只接收报告对象与展示所需数据，不持有导出 / 分享状态；动作通过 emit 交回父页面。
import { computed } from 'vue'

const props = defineProps({
  report: { type: Object, default: null },
  hasResult: { type: Boolean, default: false },
})
const emit = defineEmits(['download-md', 'download-json', 'copy', 'share'])

const signed = (ms) => `${ms > 0 ? '+' : ''}${Math.round(Number(ms) || 0)}ms`
const rep = computed(() => props.report || {})
const verdict = computed(() => rep.value.verdict === 'ok' ? '自检通过' : '自检有告警')
const exportLine = computed(() => {
  const e = rep.value.json?.export || {}
  return `${(e.ext || '').toUpperCase()} · ${e.frames || 0} 帧 · ${((e.durationMs || 0) / 1000).toFixed(1)}s · ${((e.bytes || 0) / 1048576).toFixed(2)}MiB`
})
const mediaLine = computed(() => {
  const p = rep.value.json?.postCheck
  const a = rep.value.json?.anomaly
  return [
    p?.ran ? `${p.frames}/${p.expectedFrames} 帧` : '未执行',
    a?.ran ? (a.issues?.length ? `${a.issues.length} 项提示` : '未发现') : '未执行',
  ].join(' · ')
})
</script>

<template>
  <div v-if="report" class="report-card" data-testid="export-report">
    <div class="rc-head">
      <b :class="rep.verdict === 'ok' ? 'good' : 'warn'">{{ verdict }}</b>
      <span class="dim">{{ exportLine }}</span>
    </div>
    <p class="rc-line">
      相位 {{ signed(rep.json.alignment.offsetMs) }}
      · 吸附 {{ rep.json.alignment.snapped }}/{{ rep.json.alignment.total }} 字
      · 低置信 {{ rep.json.alignment.lowConfidence }} 字
      · 空白帧 {{ rep.json.precheck.blank }}/{{ rep.json.precheck.frames }}
      · 首尾差 {{ rep.json.precheck.loopDiff ?? '—' }}
      · 媒体复核 {{ mediaLine }}
    </p>
    <ul v-if="rep.issues.length" class="rc-issues">
      <li v-for="i in rep.issues" :key="i.key" :class="i.level">{{ i.text }}</li>
    </ul>
    <div class="rc-actions">
      <button class="btn ghost sm" @click="emit('download-md')">下载报告 .md</button>
      <button class="btn ghost sm" @click="emit('download-json')">.json</button>
      <button class="btn ghost sm" @click="emit('copy')">复制结论</button>
      <button v-if="hasResult" class="btn ghost sm" data-testid="share-entry" @click="emit('share')"><slot name="share-icon" /></button>
    </div>
  </div>
</template>
