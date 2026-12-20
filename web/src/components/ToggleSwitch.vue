<script setup>
// 果冻感开关：替代原生 checkbox，带一点弹性动画。
defineProps({
  modelValue: { type: Boolean, default: false },
  label: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])
</script>

<template>
  <button
    type="button"
    class="toggle-row"
    :class="{ on: modelValue, disabled }"
    role="switch"
    :aria-checked="modelValue"
    :disabled="disabled"
    @click="emit('update:modelValue', !modelValue)"
  >
    <span class="switch"><span class="knob" /></span>
    <span v-if="label || $slots.default" class="toggle-label"><slot>{{ label }}</slot></span>
  </button>
</template>