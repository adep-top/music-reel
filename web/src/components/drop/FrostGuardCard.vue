<script setup>
// E-31 拆分 Drop.vue（第十七步：超域守卫卡纯展示组件）。
// 只接收守卫结论与字数上限，自动拆句 / 自动精简 / 换歌词 / 切纯音乐通过 emit 交回父页面；不持有 cfg。
import Icon from '../Icon.vue'

const props = defineProps({
  verdict: { type: Object, default: null },
  show: { type: Boolean, default: false },
  maxChars: { type: Number, default: 150 },
})
const emit = defineEmits(['split-lines', 'fit-lines', 'open-lyrics', 'pure-music'])
</script>

<template>
  <div v-if="show" class="card frost-guard">
    <div class="guard-title">{{ verdict.headline }}</div>
    <div class="guard-reason">{{ verdict.reason }}</div>
    <div class="guard-suggest">{{ verdict.suggestion }}</div>
    <div class="guard-actions">
      <button v-if="verdict.action === 'split-lines'" type="button" class="btn sm primary" @click="emit('split-lines')">
        <Icon name="wand" :size="14" /> 自动拆成短句
      </button>
      <button v-if="verdict.action === 'fit-lines'" type="button" class="btn sm primary" data-testid="auto-fit-lyrics" @click="emit('fit-lines')">
        <Icon name="wand" :size="14" /> 自动精简到 {{ maxChars }} 字
      </button>
      <button type="button" class="btn sm" @click="emit('open-lyrics')">换歌词</button>
      <button type="button" class="btn sm ghost" @click="emit('pure-music')">切纯音乐模式</button>
    </div>
    <details class="guard-detail">
      <summary>诊断详情</summary>
      <span v-if="verdict.detail">码：{{ verdict.detail.code }}<template v-if="verdict.detail.chars"> · 句长 {{ verdict.detail.chars }} 字</template><template v-if="verdict.detail.gapMs"> · 字间隔 {{ (verdict.detail.gapMs / 1000).toFixed(2) }}s</template></span>
    </details>
  </div>
</template>
