<script setup>
// 精致滑杆：数值气泡 + 渐变填充轨道（--pct 驱动）+ 可选双击恢复默认值。
import { computed } from 'vue'

const props = defineProps({
  label: { type: String, required: true },
  modelValue: { type: Number, required: true },
  min: { type: Number, default: 0 },
  max: { type: Number, default: 100 },
  step: { type: Number, default: 1 },
  resetValue: { type: Number, default: null },
})
const emit = defineEmits(['update:modelValue'])

const pct = computed(() => {
  const span = props.max - props.min
  if (!span) return 0
  return Math.max(0, Math.min(100, ((props.modelValue - props.min) / span) * 100))
})

const display = computed(() => {
  const n = Number(props.modelValue)
  if (!Number.isFinite(n)) return '—'
  if (props.step < 1) return String(Number(n.toFixed(2)))
  return String(Math.round(n))
})

function reset() {
  if (props.resetValue == null) return
  emit('update:modelValue', props.resetValue)
}
</script>

<template>
  <div class="range-field" :style="{ '--pct': pct + '%' }">
    <div class="range-head">
      <span class="range-label">{{ label }}</span>
      <span class="range-val">{{ display }}</span>
    </div>
    <div class="range-track-wrap">
      <input
        type="range"
        :min="min"
        :max="max"
        :step="step"
        :value="modelValue"
        :aria-label="label"
        :title="resetValue != null ? '双击恢复推荐值' : undefined"
        @input="emit('update:modelValue', Number($event.target.value))"
        @dblclick="reset"
      />
    </div>
  </div>
</template>