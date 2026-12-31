<script setup>
// E-31 拆分 Drop.vue（第十一步：运镜方式纯展示组件）。
// 只接收当前运镜档位与可选档位表，切换通过 emit 交回父页面；不持有 cfg。
import { CAMERA_MODES, cameraMode } from '../../render/directorPlan.js'

const props = defineProps({
  current: { type: String, default: 'auto' },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  silentBuilding: { type: Boolean, default: false },
})
const emit = defineEmits(['change'])
</script>

<template>
  <div class="split-box" data-testid="camera-card">
    <div class="row between">
      <h3>运镜方式</h3>
      <span class="dim" data-testid="camera-current">{{ cameraMode(current).name }}</span>
    </div>
    <div class="camera-grid" role="radiogroup" aria-label="运镜方式">
      <button
        v-for="m in CAMERA_MODES" :key="m.key" type="button"
        class="style-chip camera-chip" :class="{ active: current === m.key }"
        :aria-checked="current === m.key" role="radio"
        :data-testid="`camera-${m.key}`" :title="m.desc"
        :disabled="loading || exporting || silentBuilding"
        @click="emit('change', m.key)"
      ><b>{{ m.name }}</b></button>
    </div>
    <p class="hint tight">只改变观察视角和撞击推镜；拍点、弹道与碰撞次数不变。自动模式仍只使用真实拍点。</p>
  </div>
</template>
