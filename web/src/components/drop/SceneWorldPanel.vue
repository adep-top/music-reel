<script setup>
// E-31 拆分 Drop.vue（第十二步：场景世界纯展示组件）。
// 只接收当前场景档位与忙碌开关，切换通过 emit 交回父页面；不持有 cfg。
import { SCENE_WORLDS, sceneInfo } from '../../render/sceneWorlds.js'

const props = defineProps({
  current: { type: String, default: 'none' },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  silentBuilding: { type: Boolean, default: false },
})
const emit = defineEmits(['change'])
</script>

<template>
  <div class="split-box" data-testid="scene-card">
    <div class="row between">
      <h3>场景世界</h3>
      <span class="dim" data-testid="scene-current">{{ sceneInfo(current).name }}</span>
    </div>
    <div class="camera-grid" role="radiogroup" aria-label="场景世界">
      <button
        v-for="s in SCENE_WORLDS" :key="s.key" type="button"
        class="style-chip camera-chip" :class="{ active: current === s.key }"
        :aria-checked="current === s.key" role="radio"
        :data-testid="`scene-${s.key}`" :title="s.desc"
        :disabled="loading || exporting || silentBuilding"
        @click="emit('change', s.key)"
      ><b>{{ s.name }}</b></button>
    </div>
    <p class="hint tight">{{ sceneInfo(current).desc }}；首批只开放云端音乐盒与赛博都市，只改视觉层与道具形态，不改拍点、弹道或碰撞。</p>
  </div>
</template>
