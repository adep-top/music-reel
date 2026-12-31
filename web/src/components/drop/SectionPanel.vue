<script setup>
// E-31 拆分 Drop.vue（第四步：分段方案纯展示组件）。
// 只接收分段列表、结构标签、失效提示与开关状态，动作通过 emit 交回父页面；不持有 cfg。
import { fmtTime } from '../../ui.js'
import { DENSITY_OPTIONS } from '../../render/mdPlan.js'

const props = defineProps({
  sections: { type: Array, required: true },
  structureLabelFor: { type: Function, required: true },
  themeOfSection: { type: Function, required: true },
  propOptions: { type: Function, required: true },
  propLabel: { type: Function, required: true },
  offSec: { type: Function, required: true },
  currentT: { type: Number, default: 0 },
  lostEdits: { type: Array, default: () => [] },
  exporting: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['edit', 'reset', 'clear-lost'])
</script>

<template>
  <div class="card">
    <h2>分段方案</h2>
    <ul class="secs">
      <li
        v-for="(s, i) in sections" :key="i"
        :class="{ off: s.t + offSec() > currentT, manual: !s.auto }"
      >
        <div class="head">
          <span class="dot" :style="{ background: s.wall }"></span>
          <span class="t">{{ fmtTime(Math.round((s.t + offSec()) * 1000)) }}</span>
          <span class="n">{{ s.name }}</span>
          <span v-if="structureLabelFor(s.t)" class="badge structure" data-testid="structure-label">{{ structureLabelFor(s.t) }}</span>
          <span v-if="!s.auto" class="badge">手动</span>
          <button v-if="!s.auto" class="mini" title="恢复自动" :disabled="exporting || busy" @click="emit('reset', i)">↺</button>
        </div>
        <div class="edits">
          <input
            type="color" class="color" :value="s.wall"
            :disabled="exporting || busy"
            @change="emit('edit', i, { wall: $event.target.value })"
          >
          <select class="sel" :value="Array.isArray(s.prop) ? s.prop[0] : s.prop" :disabled="exporting || busy" @change="emit('edit', i, { prop: $event.target.value })">
            <option v-for="p in propOptions(themeOfSection(s))" :key="p" :value="p">{{ propLabel(p) }}</option>
          </select>
          <select class="sel" :value="s.density || 'auto'" :disabled="exporting || busy" @change="emit('edit', i, { density: $event.target.value })">
            <option v-for="d in DENSITY_OPTIONS" :key="d.key" :value="d.key">{{ d.label }}</option>
          </select>
        </div>
      </li>
    </ul>
    <p class="hint">墙色 / 道具 / 节奏改过的段会标「手动」，不参与自动轮换；↺ 恢复自动。设置按「该段起点时间」记着，段落被重切也不会串到别的段。</p>
    <p v-if="lostEdits.length" class="hint warn">
      {{ lostEdits.length }} 段手动设置因段落边界变化已失效（不会套到别的段上）。
      <button class="mini" :disabled="exporting || busy" @click="emit('clear-lost')">清掉失效设置</button>
    </p>
  </div>
</template>
