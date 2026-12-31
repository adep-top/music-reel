<script setup>
// E-31 拆分 Drop.vue（第十六步：乐器机关纯展示组件）。
// 只接收当前乐器计划、标签、模式表、声部表与乐器表，切模式 / 切声部机关通过 emit 交回父页面；不持有 cfg。
import { INSTRUMENT_MODES, INSTRUMENT_ROLES, INSTRUMENTS } from '../../render/instrumentPlan.js'

const props = defineProps({
  plan: { type: Object, required: true },
  label: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  silentBuilding: { type: Boolean, default: false },
})
const emit = defineEmits(['mode', 'role'])
</script>

<template>
  <div class="split-box" data-testid="instrument-card">
    <div class="row between">
      <h3>乐器机关</h3>
      <span class="dim" data-testid="instrument-current">{{ label }}</span>
    </div>
    <div class="split-modes instrument-modes" role="radiogroup" aria-label="乐器机关模式">
      <button
        v-for="m in INSTRUMENT_MODES" :key="m.key" type="button"
        class="split-chip" :class="{ active: plan.mode === m.key }"
        :aria-checked="plan.mode === m.key" role="radio"
        :data-testid="`instrument-${m.key}`" :title="m.desc"
        :disabled="loading || exporting || silentBuilding"
        @click="emit('mode', m.key)"
      >{{ m.name }}</button>
    </div>
    <div class="instrument-role-grid" aria-label="声部机关映射">
      <label v-for="r in INSTRUMENT_ROLES" :key="r.key">
        <span>{{ r.name }}</span>
        <select
          class="sel"
          :value="plan.map[r.key]"
          :disabled="loading || exporting || silentBuilding || plan.mode === 'off'"
          :aria-label="`${r.name}机关`"
          :data-testid="`instrument-role-${r.key}`"
          @change="emit('role', r.key, $event.target.value)"
        >
          <option v-for="ins in INSTRUMENTS" :key="ins.key" :value="ins.key">{{ ins.name }}</option>
        </select>
      </label>
    </div>
    <p class="hint tight">机关动画只由真实命中触发；主旋律、伴奏、和声、鼓点映射随作品保存，不改拍点、弹道、碰撞数量与物理。画风自动按当前模板选用机关。</p>
  </div>
</template>
