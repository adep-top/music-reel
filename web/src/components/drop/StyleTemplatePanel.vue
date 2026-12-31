<script setup>
// E-31 拆分 Drop.vue（第十八步：画风模板纯展示组件）。
// 只接收当前画风、方案名、画风表、忙碌开关与色板生成函数，切换通过 emit 交回父页面；不持有 cfg。
import Icon from '../Icon.vue'

const props = defineProps({
  style: { type: String, default: 'auto' },
  schemeName: { type: String, default: '' },
  styles: { type: Array, required: true },
  current: { type: Object, required: true },
  swatch: { type: Function, required: true },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
})
const emit = defineEmits(['change'])
</script>

<template>
  <div class="card style-card" data-testid="style-card">
    <div class="row between">
      <h2>画风模板</h2>
      <span class="dim" data-testid="style-current"><span data-testid="scheme-current">{{ schemeName }}</span> · {{ current.name }}</span>
    </div>
    <div class="style-grid" role="radiogroup" aria-label="画风模板">
      <button
        v-for="s in styles" :key="s.key" type="button"
        class="style-chip" :class="{ active: style === s.key }"
        :aria-checked="style === s.key" role="radio"
        :disabled="loading || exporting"
        :data-style="s.key" :data-testid="`style-${s.key}`"
        :title="s.desc"
        @click="emit('change', s.key)"
      >
        <span class="sw" :style="s.key === 'auto' ? null : { background: swatch(s) }">
          <Icon v-if="s.key === 'auto'" name="wand" :size="14" />
        </span>
        <b>{{ s.name }}</b>
      </button>
    </div>
    <p class="hint tight">{{ current.desc }}</p>
    <p class="hint tight">换模板只改贴纸 / 道具 / 墙色 / 氛围，拍点和碰撞次数不变；分段里手动改过的墙色、道具仍然优先。</p>
  </div>
</template>
