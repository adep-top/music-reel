<script setup>
// E-31 拆分 Drop.vue（第三步：智能封面纯展示组件）。
// 只接收候选、已选封面与忙碌状态，动作通过 emit 交回父页面；不持有封面生成 / 导出画布。
import Icon from '../Icon.vue'

const props = defineProps({
  items: { type: Array, default: () => [] },
  selected: { type: Object, default: null },
  busy: { type: Boolean, default: false },
  stageReady: { type: Boolean, default: false },
  stageT0: { type: Number, default: 0 },
  fmtTime: { type: Function, required: true },
})
const emit = defineEmits(['refresh', 'choose', 'clear', 'download'])
</script>

<template>
  <div class="card" data-testid="cover-card">
    <div class="row between">
      <h2>智能封面</h2>
      <button
        class="btn ghost sm" data-testid="cover-refresh"
        :disabled="busy || !stageReady"
        @click="emit('refresh')"
      >
        <Icon :name="busy ? 'loader' : 'sparkles'" :size="14" :class="{ spin: busy }" />
        {{ busy ? '生成中…' : '推荐 6 帧' }}
      </button>
    </div>
    <div v-if="items.length" class="thumbs cover-thumbs">
      <button
        v-for="(it, i) in items" :key="`${it.t}-${i}`" type="button"
        class="cover-candidate"
        :class="{ active: selected && Math.abs(selected.t - it.t) < 0.001 }"
        data-testid="cover-candidate"
        :aria-label="`选择第 ${i + 1} 张封面候选`"
        @click="emit('choose', it)"
      >
        <img :src="it.url" :alt="`封面候选 ${i + 1}`" loading="lazy">
        <span class="cap">
          {{ fmtTime(Math.round((it.t - stageT0) * 1000)) }} · 强度 {{ Math.round(it.acc * 100) }}%
        </span>
      </button>
    </div>
    <p v-if="items.length && selected" class="meta" data-testid="cover-selected">
      已选封面会直接用于本次导出；不选时自动挑最强非空白撞击帧。
      <button class="mini" @click="emit('clear')">取消选择</button>
    </p>
    <div class="row wrap tight">
      <button
        class="btn ghost sm" data-testid="cover-download"
        :disabled="!stageReady || (!items.length && !selected)"
        @click="emit('download')"
      >
        <Icon name="download" :size="13" />下载封面
      </button>
    </div>
    <p class="hint">候选全部来自当前关卡的真实碰撞点，不虚构画面；重建/换一套后建议重新生成候选。</p>
  </div>
</template>
