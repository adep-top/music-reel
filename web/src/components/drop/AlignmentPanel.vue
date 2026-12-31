<script setup>
// E-31 拆分 Drop.vue（第十九步：相位与对位校准卡抽成纯展示组件）。
// 只接收自动对位报告 / 相位滑杆 / 吸附开关等展示状态，所有动作（对位 / A/B / 拖波形 / 滑杆 / 建议 / 归零 / 撤销 / 吸附）emit 回父页面。
import { onMounted, ref } from 'vue'
import Icon from '../Icon.vue'

const props = defineProps({
  running: { type: Boolean, default: false },
  ab: { type: Boolean, default: false },
  report: { type: Object, default: null },
  disabled: { type: Boolean, default: false },
  sliderDisabled: { type: Boolean, default: false },
  offsetMs: { type: Number, default: 0 },
  maxShift: { type: Number, default: 300 },
  suggested: { type: Number, default: null },
  snap: { type: Boolean, default: false },
  snapMs: { type: Number, default: 80 },
  lowConf: { type: Number, default: 0.5 },
  hasLineShifts: { type: Boolean, default: false },
  vocalLabel: { type: String, default: '' },
  alignLabel: { type: String, default: '' },
})
const emit = defineEmits([
  'auto-align', 'ab', 'offset', 'apply-suggested', 'zero', 'reset-shifts', 'update:snap',
  'wave-down', 'wave-move', 'wave-up', 'canvas-ready',
])

const cv = ref(null)
onMounted(() => emit('canvas-ready', cv.value))

const signed = (ms) => `${ms > 0 ? '+' : ''}${Math.round(Number(ms) || 0)}ms`
const offsetText = () => `${props.offsetMs > 0 ? '+' : ''}${props.offsetMs}ms`
</script>

<template>
  <div class="card" data-testid="alignment-card">
    <h2>相位与对位校准</h2>
    <div class="row wrap tight">
      <button
        class="btn primary sm" data-testid="auto-align"
        :disabled="running || disabled" @click="emit('auto-align')"
      >
        <Icon :name="running ? 'loader' : 'sparkles'" :size="14" :class="{ spin: running }" />
        {{ running ? '正在自动对位…' : '一键自动对位' }}
      </button>
      <button class="btn ghost sm" :disabled="!report || ab" @click="emit('ab')">
        {{ ab ? 'A/B 试听中…' : 'A/B 试听' }}
      </button>
    </div>
    <div v-if="report" class="report">
      <div>
        相位 <b>{{ signed(report.offsetMs) }}</b>
        <span class="dim">（原 {{ signed(report.prevOffsetMs) }}）</span>
        · 吸附 {{ report.snapped }}/{{ report.total }} 字
        · 平均 {{ report.meanShiftMs }}ms
      </div>
      <div>
        低置信 {{ report.lowConfidence }} 字 · 空白帧 {{ report.blank }}
        · 首尾差 {{ report.loopDiff }}
        · {{ report.onsetsSource === 'cache' ? '起音缓存' : '起音现场分析' }}
        · 用时 {{ (report.tookMs / 1000).toFixed(1) }}s
      </div>
      <p v-if="report.notes?.length" class="hint tight">{{ report.notes.join('；') }}</p>
    </div>
    <canvas
      ref="cv" class="wave"
      @pointerdown="emit('wave-down', $event)" @pointermove="emit('wave-move', $event)"
      @pointerup="emit('wave-up')" @pointercancel="emit('wave-up')"
    />
    <p class="hint tight">拖竖线可以把这一句往前/往后挪（松手重建）；点空白处跳转播放头。</p>
    <label class="slider-row">
      <span>全局相位</span>
      <b :class="{ warn: Math.abs(offsetMs) > 120 }">{{ offsetText() }}</b>
    </label>
    <input
      class="seek" type="range" :min="-maxShift" :max="maxShift" step="1"
      :value="offsetMs" :disabled="sliderDisabled"
      @input="emit('offset', Number($event.target.value) || 0)"
    >
    <div class="row wrap">
      <button class="btn ghost sm" :disabled="suggested === null" @click="emit('apply-suggested')">
        按人声建议 {{ suggested === null ? '—' : `${suggested > 0 ? '+' : ''}${suggested}ms` }}
      </button>
      <button class="btn ghost sm" :disabled="!offsetMs" @click="emit('zero')">归零</button>
      <button class="btn ghost sm" :disabled="!hasLineShifts" @click="emit('reset-shifts')">撤销逐句微调</button>
    </div>
    <label class="check">
      <input type="checkbox" :checked="snap" @change="emit('update:snap', $event.target.checked)">
      人声门控逐字吸附（±{{ snapMs }}ms）
    </label>
    <div class="meta">{{ vocalLabel }}<template v-if="alignLabel"> · {{ alignLabel }}</template></div>
    <p class="hint">
      吸附用中置声道 + 1–4kHz 强起音判断“这句到底从哪个音开始”，不加模型、不出网；
      置信度低于 {{ lowConf }} 的字（弱起音 / 贴着窗口边缘）会在波形上用琥珀点标出来，值得复核。
    </p>
  </div>
</template>
