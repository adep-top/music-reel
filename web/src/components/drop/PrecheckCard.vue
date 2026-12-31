<script setup>
// E-31 拆分 Drop.vue（第二步：渲染前预检纯展示组件）。
// 只接收预检结果、视觉异常与三个开关状态，动作通过 emit 交回父页面；不持有预检执行 / 忽略状态。
const props = defineProps({
  precheck: { type: Object, required: true },
  precheckAnomaly: { type: Object, default: null },
  ensemble: { type: Boolean, default: false },
  loop: { type: Boolean, default: false },
  safe: { type: Boolean, default: false },
  ignorePrecheck: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  stageReady: { type: Boolean, default: false },
})
const emit = defineEmits(['run', 'ignore', 'restore', 'update:loop', 'update:safe', 'update:ignorePrecheck'])
</script>

<template>
  <div class="card">
    <div class="row between">
      <h2>渲染前预检</h2>
      <button class="btn ghost sm" :disabled="precheck.running || busy || !stageReady" @click="emit('run')">
        {{ precheck.running ? '抽帧中…' : '抽 7 帧' }}
      </button>
    </div>
    <div v-if="precheck.items.length" class="thumbs">
      <figure v-for="(it, i) in precheck.items" :key="i" :class="{ bad: it.blank }">
        <img :src="it.url" :alt="`第 ${i + 1} 帧`">
        <figcaption>{{ Math.round(it.r * 100) }}% · σ{{ it.sd }}</figcaption>
      </figure>
    </div>
    <div v-if="precheck.loopDiff !== null" class="meta">
      首尾帧差 {{ precheck.loopDiff }} / 255
      <span :class="{ good: precheck.loopDiff < 24 }">{{ precheck.loopDiff < 24 ? '· 衔接顺滑' : '· 循环位会跳' }}</span>
    </div>
    <div v-if="precheckAnomaly" class="anomaly-box" data-testid="anomaly-panel">
      <div v-if="precheckAnomaly.ran" class="meta">
        视觉异常：{{ precheckAnomaly.issues.length ? `${precheckAnomaly.issues.length} 项提示` : '未发现异常' }}
        <span v-if="precheckAnomaly.stats?.samples" class="dim">· 采样 {{ precheckAnomaly.stats.samples }} 帧</span>
        <span v-if="precheckAnomaly.ignored.length" class="dim">· 已忽略 {{ precheckAnomaly.ignored.length }} 项</span>
      </div>
      <div v-if="precheckAnomaly?.ran && !precheckAnomaly.issues.length" class="meta good">悬空停滞 / 遮挡 / 丢球 / 拥挤 / 突跳 / 弹道均未发现异常</div>
      <ul v-if="precheckAnomaly?.issues?.length" class="anomaly-list">
        <li v-for="issue in precheckAnomaly.issues" :key="issue.key" :class="issue.level">
          <span>{{ issue.text }}</span>
          <button class="mini" :data-testid="`anomaly-ignore-${issue.key}`" @click="emit('ignore', issue.key)">忽略</button>
        </li>
      </ul>
      <div v-if="precheckAnomaly?.ignored?.length" class="meta anomaly-ignored-list">
        已忽略：
        <span v-for="item in precheckAnomaly.ignored" :key="item.key">
          {{ item.label }}
          <button class="mini" :data-testid="`anomaly-restore-${item.key}`" @click="emit('restore', item.key)">恢复</button>
        </span>
      </div>
      <div v-if="precheckAnomaly && !precheckAnomaly.ran" class="meta">视觉异常检测未执行（不影响导出）</div>
      <p class="hint">初始检测只作提示，不阻断导出；忽略项会记入自检报告。</p>
    </div>
    <p v-if="ensemble" class="meta">合奏结束时，最后接拍的球落入杯中，画面淡出。</p>
    <label v-else class="check">
      <input type="checkbox" :checked="loop" @change="emit('update:loop', $event.target.checked)">
      成片末尾 0.5s 淡回首帧（循环播放无缝）
    </label>
    <label class="check">
      <input type="checkbox" :checked="safe" @change="emit('update:safe', $event.target.checked)">
      显示平台安全区（上 8% / 下 20%）
    </label>
    <label class="check">
      <input type="checkbox" :checked="ignorePrecheck" @change="emit('update:ignorePrecheck', $event.target.checked)">
      忽略预检（有空白帧也导出）
    </label>
    <p class="hint">导出前会自动跑一遍抽帧预检：任何一帧几乎空白就拦下来，避免白渲染 30 秒。</p>
  </div>
</template>
