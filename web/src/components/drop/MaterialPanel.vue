<script setup>
// E-31 拆分 Drop.vue（第十五步：弹珠材质纯展示组件）。
// 只接收当前材质档位与忙碌开关，切换通过 emit 交回父页面；不持有 cfg。
import { MARBLE_MATERIALS, materialMode } from '../../render/marbleMaterials.js'

const props = defineProps({
  current: { type: String, default: 'auto' },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  silentBuilding: { type: Boolean, default: false },
})
const emit = defineEmits(['change'])
</script>

<template>
  <div class="split-box" data-testid="material-card">
    <div class="row between">
      <h3>弹珠材质</h3>
      <span class="dim" data-testid="material-current">{{ materialMode(current).name }}</span>
    </div>
    <div class="camera-grid" role="radiogroup" aria-label="弹珠材质">
      <button
        v-for="m in MARBLE_MATERIALS" :key="m.key" type="button"
        class="style-chip camera-chip" :class="{ active: current === m.key }"
        :aria-checked="current === m.key" role="radio"
        :data-testid="`material-${m.key}`" :title="m.desc"
        :disabled="loading || exporting || silentBuilding"
        @click="emit('change', m.key)"
      ><b>{{ m.name }}</b></button>
    </div>
    <p class="hint tight">{{ materialMode(current).desc }}；只改球体外观与命中光效，不改拍点、弹道或碰撞音。</p>
  </div>
</template>
