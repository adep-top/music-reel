<script setup>
// 自定义确认弹层（替代浏览器原生 confirm，风格统一）。
import Icon from './Icon.vue'

defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '确认操作' },
  message: { type: String, default: '' },
  confirmText: { type: String, default: '确定' },
  cancelText: { type: String, default: '取消' },
  danger: { type: Boolean, default: false },
})
const emit = defineEmits(['confirm', 'cancel'])
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="open" class="modal-mask" @click.self="emit('cancel')">
        <div class="modal-card" role="dialog" aria-modal="true">
          <div class="modal-ico" :class="{ danger }"><Icon :name="danger ? 'trash' : 'info'" :size="20" /></div>
          <h3>{{ title }}</h3>
          <p v-if="message">{{ message }}</p>
          <div class="modal-actions">
            <button class="btn ghost" @click="emit('cancel')">{{ cancelText }}</button>
            <button class="btn" :class="danger ? 'danger-solid' : 'primary'" @click="emit('confirm')">{{ confirmText }}</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>