<script setup>
// E-31 拆分 Drop.vue（第五步：诊断时间线纯展示组件）。
// 只接收时间线状态与取值函数，缩放 / 跳问题 / 清除循环 / 跳转事件通过 emit 交回父页面；不持有 diagnostic 状态。
import { DIAGNOSTIC_ZOOMS, PROBLEM_KINDS } from '../../render/diagnosticTimeline.js'

const props = defineProps({
  timeline: { type: Object, required: true },
  zoom: { type: String, default: 'full' },
  centerSec: { type: Number, default: 0 },
  loop: { type: Object, default: null },
  problems: { type: Array, default: () => [] },
  offSec: { type: Function, required: true },
})
const emit = defineEmits(['zoom', 'jump', 'clear-loop', 'seek'])
</script>

<template>
  <div class="card" data-testid="diagnostic-timeline">
    <div class="row between">
      <h2>诊断时间线</h2>
      <div class="row wrap">
        <button v-for="z in DIAGNOSTIC_ZOOMS" :key="z.key" class="mini" :class="{ active: zoom === z.key }"
          :data-testid="`diag-zoom-${z.key}`" @click="emit('zoom', z.key)">{{ z.label }}</button>
        <button class="mini" :disabled="!problems.length" data-testid="diag-problems" @click="emit('jump')">
          只看有问题的地方{{ problems.length ? `（${problems.length}）` : '' }}
        </button>
      </div>
    </div>
    <div class="diag-lanes">
      <div v-for="(ev, di) in timeline.events" :key="di" class="diag-lane"
        :class="{ warn: ev.level === 'warn', problem: PROBLEM_KINDS.includes(ev.kind) }"
        :title="`${ev.label} · ${ev.text}`" @click="emit('seek', ev.t)">
        <span class="diag-t">{{ ev.t.toFixed(1) }}s</span>
        <span class="diag-kind">{{ ev.label }}</span>
      </div>
    </div>
    <div class="row wrap">
      <span class="dim">缩放中心 {{ centerSec.toFixed(1) }}s</span>
      <button class="mini" :disabled="loop" @click="emit('clear-loop')">清除循环</button>
      <span v-if="loop" class="dim">循环 {{ loop.startSec.toFixed(1) }}–{{ loop.endSec.toFixed(1) }}s</span>
    </div>
    <p class="hint">时间线只做诊断与预览操作，不绕过导出预检；点击事件跳到可复现时间点，普通起音不标为问题。</p>
  </div>
</template>
