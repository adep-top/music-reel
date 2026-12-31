<script setup>
// E-31 拆分 Drop.vue（第六步：音乐结构候选卡纯展示组件）。
// 只接收结构候选、置信度、结构标签取值函数与标签表，结构标签修改通过 emit 交回父页面；不持有 cfg。
import { STRUCTURE_LABELS } from '../../render/structureDetect.js'
import { fmtTime } from '../../ui.js'

const props = defineProps({
  info: { type: Object, required: true },
  labelFor: { type: Function, required: true },
})
const emit = defineEmits(['change-label'])
</script>

<template>
  <div class="card" data-testid="structure-card">
    <h2>音乐结构（候选）</h2>
    <ul class="structure-list">
      <li v-for="(seg, i) in info.segments" :key="i">
        <span class="t">{{ fmtTime(Math.round(seg.startSec * 1000)) }}–{{ fmtTime(Math.round(seg.endSec * 1000)) }}</span>
        <b>{{ seg.label }}</b>
        <span class="conf">置信 {{ Math.round(info.confidence * 100) }}%</span>
        <select class="sel" :value="labelFor(seg.startSec)" @change="emit('change-label', seg, $event.target.value)">
          <option v-for="(label, key) in STRUCTURE_LABELS" :key="key" :value="label">{{ label }}</option>
        </select>
      </li>
    </ul>
    <p class="hint">候选段落只用于展示与人工修正，不自动改拍点、分段或歌词；修改后随作品保存。</p>
  </div>
</template>
