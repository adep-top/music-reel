<script setup>
// E-31 拆分 Drop.vue（第七步：作品版本卡纯展示组件）。
// 只接收版本 / 模板状态与开关，动作（撤销 / 重做 / 副本 / 恢复导出 / 保存版本 / 恢复删除版本 / 模板增删改）通过 emit 交回父页面；不持有 cfg。
const props = defineProps({
  exportState: { type: Object, required: true },
  canUndo: { type: Boolean, default: false },
  canRedo: { type: Boolean, default: false },
  hasExported: { type: Boolean, default: false },
  versions: { type: Array, default: () => [] },
  presets: { type: Array, default: () => [] },
  presetLabel: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  copying: { type: Boolean, default: false },
})
const emit = defineEmits([
  'undo', 'redo', 'copy', 'restore-export', 'save-version',
  'restore-version', 'delete-version',
  'save-preset', 'apply-preset', 'rename-preset', 'delete-preset', 'update:preset-label',
])
</script>

<template>
  <div class="card version-card" data-testid="version-card">
    <div class="row between">
      <h2>作品版本</h2>
      <span class="badge version-state" :class="exportState.key" data-testid="export-state">{{ exportState.label }}</span>
    </div>
    <p class="hint tight" data-testid="export-state-hint">{{ exportState.hint }}</p>
    <div class="row wrap tight">
      <button type="button" class="btn ghost sm" data-testid="undo-btn" :disabled="!canUndo || loading || exporting" @click="emit('undo')">撤销</button>
      <button type="button" class="btn ghost sm" data-testid="redo-btn" :disabled="!canRedo || loading || exporting" @click="emit('redo')">重做</button>
      <button type="button" class="btn ghost sm" data-testid="copy-btn" :disabled="loading || exporting || copying" @click="emit('copy')">另存为副本</button>
      <button type="button" class="btn ghost sm" data-testid="restore-export-btn" :disabled="loading || exporting || !hasExported" @click="emit('restore-export')">恢复上次导出配置</button>
      <button type="button" class="btn ghost sm" data-testid="save-version-btn" :disabled="loading || exporting" @click="emit('save-version')">保存当前版本</button>
    </div>
    <ul v-if="versions.length" class="version-list" data-testid="version-list">
      <li v-for="v in versions" :key="v.id">
        <span class="v-label">{{ v.label }}</span>
        <span class="dim">{{ new Date(v.at).toLocaleString('zh-CN', { hour12: false }) }}</span>
        <button type="button" class="mini" data-testid="restore-version" @click="emit('restore-version', v.id)">恢复</button>
        <button type="button" class="mini" data-testid="delete-version" @click="emit('delete-version', v.id)">删除</button>
      </li>
    </ul>
    <div class="preset-box" data-testid="preset-card">
      <div class="row between">
        <h3>个人模板</h3>
        <span class="dim">仅本机 · 最多 10 个</span>
      </div>
      <div class="row wrap tight">
        <input :value="presetLabel" class="preset-input" type="text" maxlength="40" placeholder="模板名称（如 星空合奏）" data-testid="preset-label" :disabled="loading || exporting" @input="emit('update:preset-label', $event.target.value)">
        <button type="button" class="btn ghost sm" data-testid="save-preset" :disabled="loading || exporting" @click="emit('save-preset')">保存当前模板</button>
      </div>
      <ul v-if="presets.length" class="version-list" data-testid="preset-list">
        <li v-for="p in presets" :key="p.id">
          <span class="v-label">{{ p.label }}</span>
          <button type="button" class="mini" data-testid="apply-preset" @click="emit('apply-preset', p.id)">应用</button>
          <button type="button" class="mini" data-testid="rename-preset" @click="emit('rename-preset', p.id)">改名</button>
          <button type="button" class="mini" data-testid="delete-preset" @click="emit('delete-preset', p.id)">删除</button>
        </li>
      </ul>
      <p class="hint">模板只保存画风、材质、运镜、乐器机关、分球方式和合奏策略，不改拍点与碰撞次数；不包含歌词、相位、分段和手工校准。</p>
    </div>
    <p class="hint">撤销 / 重做只回放编排设置，不改拍点与碰撞次数；另存副本会新建一个草稿作品（同一首歌），不复制成片、封面与分享；保存的版本只留在本机浏览器。</p>
  </div>
</template>
