<script setup>
import { toastState } from '../ui.js'
import Icon from './Icon.vue'

const ICON = { success: 'check', error: 'alert', info: 'info' }
</script>

<template>
  <div class="toast-host" aria-live="polite">
    <TransitionGroup name="toast">
      <div
        v-for="t in toastState.items"
        :key="t.id"
        class="toast-pill"
        :class="[t.kind, { leaving: t.leaving }]"
      >
        <span class="toast-ico"><Icon :name="ICON[t.kind] || 'info'" :size="15" /></span>
        <span class="toast-text">{{ t.message }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>