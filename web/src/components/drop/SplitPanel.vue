<script setup>
// E-31 拆分 Drop.vue（第二十步：分球方式卡抽成纯展示组件）。
// 只接收分球 / 合奏 / 声部 / 球数的展示状态与设置，切分球 / 双球合奏 / 动态合奏 / 声部开关 / 球数 / 试听 / 音色 / 重试保存均 emit 回父页面。
import EnsemblePanel from '../EnsemblePanel.vue'

const props = defineProps({
  duet: { type: Boolean, default: false },
  canDuet: { type: Boolean, default: false },
  ensembleEnabled: { type: Boolean, default: false },
  ensembleEvents: { type: Number, default: 0 },
  ensemblePlan: { type: Object, default: null },
  settings: { type: Object, required: true },
  splitKey: { type: String, default: 'auto' },
  splitEffective: { type: String, default: 'count' },
  ballsEffective: { type: Number, default: 1 },
  splitFallback: { type: String, default: '' },
  saveState: { type: String, default: '' },
  activeBands: { type: Array, default: () => [] },
  enabledBands: { type: Array, default: () => [] },
  bandInfo: { type: Object, default: null },
  disabledBands: { type: Array, default: () => [] },
  balls: { type: Number, default: null },
  sections: { type: Array, default: () => [] },
  durationMs: { type: Number, default: 0 },
  time: { type: Number, default: 0 },
  looping: { type: Boolean, default: false },
  ensembleNote: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  silentBuilding: { type: Boolean, default: false },
})
const emit = defineEmits(['split', 'toggle-duet', 'ensemble', 'listen', 'sound', 'toggle-band', 'balls', 'flush-save'])
</script>

<template>
  <!-- P2-78 多球分球：默认按声部（B 档），按数量轮转为 A 档；均不改拍点 -->
  <div class="split-box" data-testid="split-card">
    <div class="row between">
      <h3>分球方式</h3>
      <span class="dim" data-testid="split-current">{{ duet && ensemblePlan ? ensembleEvents + ' 撞 · 双球合奏' : ensemblePlan ? ensembleEvents + ' 撞 · 动态合奏' : splitEffective === 'bands' ? `${ballsEffective} 颗球 · 按声部` : `${ballsEffective} 颗球 · 按数量` }}</span>
    </div>
    <div class="split-modes" role="radiogroup" aria-label="分球方式">
      <button
        type="button" class="split-chip" :class="{ active: !ensembleEnabled && splitKey !== 'count' }"
        :aria-checked="!ensembleEnabled && splitKey !== 'count'" role="radio"
        :disabled="loading || exporting" data-testid="split-auto" @click="emit('split', 'auto')"
      >自动 · 按声部</button>
      <button
        type="button" class="split-chip" :class="{ active: !ensembleEnabled && splitKey === 'count' }"
        :aria-checked="!ensembleEnabled && splitKey === 'count'" role="radio"
        :disabled="loading || exporting" data-testid="split-count" @click="emit('split', 'count')"
      >按数量</button>
      <button type="button" class="split-chip" :class="{ active: duet }"
        :aria-checked="duet" role="radio" data-testid="split-duet"
        :disabled="loading || exporting || !canDuet" @click="!duet && emit('toggle-duet')">双球合奏</button>
      <button type="button" class="split-chip" :class="{ active: ensembleEnabled && !duet }"
        :aria-checked="ensembleEnabled && !duet" role="radio" data-testid="split-ensemble"
        :disabled="loading || exporting" @click="emit('ensemble', {})">动态合奏 · 试验</button>
    </div>

    <p v-if="saveState === 'failed'" class="hint tight" role="alert" data-testid="drop-save-failed">
      编排设置尚未保存，请检查网络。
      <button type="button" class="btn ghost" @click="emit('flush-save')">重试保存</button>
    </p>
    <p v-else-if="ensembleEnabled && saveState" class="hint tight" role="status" data-testid="drop-save-state">
      {{ saveState === 'pending' ? '正在保存编排设置…' : '编排设置已保存' }}
    </p>
    <EnsemblePanel v-if="ensembleEnabled" :inert="loading || exporting || silentBuilding"
      :plan="ensemblePlan" :settings="settings"
      :sections="sections" :duration="durationMs" :time="time"
      :looping="looping" :message="ensembleNote"
      @change="emit('ensemble', $event)" @listen="emit('listen', $event)" @sound="emit('sound', $event)" />
    <p v-if="!ensemblePlan && splitFallback && !loading" class="hint tight" data-testid="split-fallback-note">{{ splitFallback }}</p>
    <template v-if="!ensemblePlan && splitEffective === 'bands'">
      <div v-if="activeBands.length <= 1" class="hint tight" data-testid="split-single-note">
        本次起音集中在一个频段，用 1 颗球
      </div>
      <template v-else>
        <div class="band-row" data-testid="band-row">
          <button
            v-for="b in activeBands" :key="b.id" type="button"
            class="band-seg" :class="{ disabled: disabledBands.includes(b.id) }"
            :disabled="loading || exporting || (enabledBands.length === 1 && enabledBands[0].id === b.id)"
            :aria-pressed="!disabledBands.includes(b.id)"
            :style="{ '--band-color': b.color }"
            :data-testid="`band-${b.id}`"
            :title="`点击${disabledBands.includes(b.id) ? '启用' : '禁用'}${b.name}（音并入最近声部，不丢撞）`"
            @click="emit('toggle-band', b.id)"
          >
            <i class="dot" />
            <span>{{ b.name }}<template v-if="b.id === bandInfo?.melodyBand">（主）</template></span>
            <em>{{ Math.round((b.share || 0) * 100) }}%</em>
          </button>
        </div>
        <p class="hint tight">按声部（低 / 中 / 高）分球，不是乐器分离。百分比表示频段功率占比。禁用后，起音并入最近的可用声部，选择随作品保存。</p>
      </template>
    </template>

    <div v-else-if="!ensemblePlan" class="balls-row" data-testid="balls-row">
      <span class="dim">球数</span>
      <button
        type="button" class="ball-num" :class="{ active: balls === null }"
        :disabled="loading || exporting" data-testid="balls-auto" @click="emit('balls', null)"
      >自动</button>
      <button
        v-for="n in 6" :key="n" type="button" class="ball-num" :class="{ active: balls === n }"
        :disabled="loading || exporting" :data-testid="`balls-${n}`" @click="emit('balls', n)"
      >{{ n }}</button>
    </div>
  </div>
</template>
