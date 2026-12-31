<script setup>
// E-31 拆分 Drop.vue（第十四步：弹珠个性化纯展示组件）。
// 只接收当前拖尾档位与忙碌开关，切换通过 emit 交回父页面；不持有 cfg。
import { BALL_TRAILS } from '../../render/ballIdentity.js'

const props = defineProps({
  current: { type: String, default: 'auto' },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  silentBuilding: { type: Boolean, default: false },
})
const emit = defineEmits(['change'])
</script>

<template>
  <div class="split-box" data-testid="ball-identity-card">
    <div class="row between">
      <h3>弹珠个性化</h3>
      <span class="dim" data-testid="ball-identity-current">{{ current === 'auto' ? '画风默认拖尾' : BALL_TRAILS.find((x) => x.key === current)?.name }}</span>
    </div>
    <div class="camera-grid" role="radiogroup" aria-label="弹珠拖尾">
      <button
        v-for="t in BALL_TRAILS" :key="t.key" type="button"
        class="style-chip camera-chip" :class="{ active: current === t.key }"
        :aria-checked="current === t.key" role="radio"
        :data-testid="`ball-trail-${t.key}`" :title="t.desc"
        :disabled="loading || exporting || silentBuilding"
        @click="emit('change', t.key)"
      ><b>{{ t.name }}</b></button>
    </div>
    <p class="hint tight">每颗球独立颜色、拖尾与光效；标签只进预览与可选成片层，不遮挡歌词。只改球体外观，不改拍点、弹道或物理。</p>
  </div>
</template>
