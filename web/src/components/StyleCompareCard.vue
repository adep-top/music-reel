<script setup>
const props = defineProps({
  items: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  activeKey: { type: String, default: '' },
})
const emit = defineEmits(['refresh', 'preview', 'apply'])
const fmt = (seconds) => {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value < 0) return '0:00'
  const total = Math.round(value)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
</script>

<template>
  <div class="card compare-card" data-testid="compare-card">
    <div class="row between">
      <h2>同曲风格对比</h2>
      <button
        type="button" class="btn ghost sm" data-testid="compare-refresh"
        :disabled="busy" @click="emit('refresh')"
      >{{ busy ? '生成中…' : '生成预览' }}</button>
    </div>
    <div v-if="items.length" class="compare-grid">
      <button
        v-for="item in items" :key="item.key" type="button"
        class="compare-item" :class="{ active: item.key === activeKey }"
        :data-testid="`compare-${item.key}`"
        :aria-label="`预览${item.name}并应用方案`"
        @click="emit('apply', item)"
      >
        <img v-if="item.url" :src="item.url" :alt="`${item.name}预览`" loading="lazy">
        <span v-else class="compare-empty">未生成</span>
        <b>{{ item.name }}</b>
        <small>{{ item.fallback ? '候选帧' : fmt(item.t) }} · {{ item.hits }} 撞 · {{ item.balls || 1 }} 球</small>
      </button>
    </div>
    <p v-else class="hint">用当前舞台真实渲染的同一时刻做对比预览；不会同时创建多个舞台。</p>
  </div>
</template>

<style scoped>
.compare-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; margin-top: 8px; }
.compare-item { min-width: 0; padding: 0; background: rgba(0,0,0,.18); border: 1px solid rgba(255,255,255,.12); border-radius: 9px; color: inherit; cursor: pointer; text-align: left; }
.compare-item img { display: block; width: 100%; aspect-ratio: 9 / 16; object-fit: cover; border-radius: 8px; border: 0; }
.compare-item b { display: block; padding: 4px 6px 0; font-size: 11px; }
.compare-item small { display: block; padding: 0 6px 6px; font-size: 9px; opacity: .65; line-height: 1.4; }
.compare-empty { display: grid; place-items: center; aspect-ratio: 9 / 16; font-size: 10px; opacity: .55; }
.compare-item.active { border-color: rgba(143,212,255,.7); box-shadow: 0 0 0 1px rgba(143,212,255,.28); }
@media (max-width: 359.98px) { .compare-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
