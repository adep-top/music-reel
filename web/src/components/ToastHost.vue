<script setup>
import { toastState } from '../ui.js'
</script>

<template>
  <div v-if="toastState.visible" class="toast">{{ toastState.message }}</div>
</template>