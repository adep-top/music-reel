<script setup>
// E-31 拆分 Drop.vue（第九步：播放控制卡纯展示组件）。
// 只接收播放 / 速度 / 画质 / 进度状态与忙碌开关，播放 / 换一套 / 速度 / 画质 / 拖进度通过 emit 交回父页面。
// v3.200：收进侧栏常驻播放坞，压缩为「播放 + 速度 / 画质 / 进度」三行，长说明改走 title 不占版面。
import Icon from '../Icon.vue'

const props = defineProps({
  playing: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  stageReady: { type: Boolean, default: false },
  playbackSpeed: { type: Number, default: 1 },
  previewQuality: { type: String, default: 'full' },
  previewQualityReason: { type: String, default: '' },
  previewQualitySuggest: { type: Boolean, default: false },
  previewQualityFps: { type: [String, Number, null], default: null },
  pct: { type: Number, default: 0 },
  timeLabel: { type: String, default: '' },
  sectionCount: { type: Number, default: 0 },
  lineCount: { type: Number, default: 0 },
})
const emit = defineEmits(['play', 'rebuild', 'speed', 'quality', 'seek'])
</script>

<template>
  <div class="card playbar">
    <div class="row pb-top">
      <button class="btn primary play-btn" data-testid="play-btn" title="播完会自动回到第一帧继续播放，直到点暂停" :disabled="loading || exporting || !stageReady" @click="emit('play')">
        <Icon :name="playing ? 'pause' : 'play'" :size="15" />{{ playing ? '暂停' : '播放' }}
      </button>
      <button class="btn ghost" title="换一个 seed 重排当前关卡" :disabled="loading || exporting" @click="emit('rebuild')">换一套</button>
      <div class="speed-row" data-testid="speed-control" role="radiogroup" aria-label="预览速度" title="0.25× / 0.5× 只慢放画面，不伪装变调原声">
        <button
          v-for="rate in [0.25, 0.5, 1]" :key="rate" type="button"
          class="style-chip speed-chip" :class="{ active: playbackSpeed === rate }"
          :aria-checked="playbackSpeed === rate" role="radio"
          :data-testid="`speed-${rate}`"
          :disabled="loading || exporting || !stageReady"
          @click="emit('speed', rate)"
        ><b>{{ rate }}×</b></button>
      </div>
    </div>
    <div class="quality-row" data-testid="preview-quality" :title="previewQualityReason">
      <span class="lab">预览画质</span>
      <button
        v-for="tier in ['full', 'balanced', 'smooth']" :key="tier" type="button"
        class="style-chip quality-chip" :class="{ active: previewQuality === tier }"
        :aria-pressed="previewQuality === tier"
        :data-testid="`preview-quality-${tier}`"
        :disabled="loading || exporting || !stageReady"
        @click="emit('quality', tier)"
      >{{ { full: '完整', balanced: '均衡', smooth: '流畅' }[tier] }}</button>
      <span v-if="previewQualitySuggest && previewQuality !== 'smooth'" class="hint" data-testid="preview-quality-suggest">
        持续掉帧，建议流畅档
      </span>
      <span v-else-if="previewQualityFps" class="hint">{{ previewQualityFps }} fps · 导出不受预览档影响</span>
    </div>
    <div class="pb-seek">
      <input
        class="seek" type="range" min="0" max="1000" step="1"
        :value="pct * 10" :disabled="loading || exporting || !stageReady"
        @input="emit('seek', $event)"
      >
      <div class="meta"><span class="meta-time">{{ timeLabel }}</span><span class="meta-extra"> · {{ sectionCount }} 段 · {{ lineCount }} 句 · 播完自动回到开头循环</span></div>
    </div>
  </div>
</template>
