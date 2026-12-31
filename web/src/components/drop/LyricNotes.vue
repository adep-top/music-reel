<script setup>
// E-31 拆分 Drop.vue（第十步：歌词说明卡纯展示组件，覆盖纯音乐说明与适配说明两张卡）。
// 只接收适配结果、适配文案、纯音乐标记、自动氛围词与原始歌词；启用歌词 / 换歌词 / 切纯音乐 / 切氛围词 / 恢复完整歌词通过 emit 交回父页面。
import Icon from '../Icon.vue'
import { AUTO_LYRIC_STYLES } from '../../autoLyrics.js'

const props = defineProps({
  lyricsOff: { type: Boolean, default: false },
  fit: { type: Object, default: null },
  fitText: { type: String, default: '' },
  autoStyle: { type: String, default: 'default' },
  lyricsOrig: { type: Array, default: () => [] },
})
const emit = defineEmits(['enable-lyrics', 'open-lyrics', 'pure', 'switch-style', 'restore-original'])
</script>

<template>
  <div v-if="lyricsOff" class="card lyric-pure-note" data-testid="lyric-pure-note">
    <div class="fit-title">
      <span class="fit-ico pure"><Icon name="music" :size="12" /></span>
      <b>当前为纯音乐模式</b>
    </div>
    <p class="fit-text">不生成、不渲染歌词，只输出纯音乐氛围画面；可随时启用歌词，或先换歌词再开启。</p>
    <div class="fit-actions">
      <button type="button" class="btn sm" data-testid="enable-lyrics" @click="emit('enable-lyrics')">启用歌词</button>
      <button type="button" class="btn ghost sm" @click="emit('open-lyrics')">换歌词 / 自动获取</button>
    </div>
  </div>
  <div v-if="fit" class="card lyric-fit-note" data-testid="lyric-fit-note">
    <div class="fit-title">
      <span class="fit-ico"><Icon name="check" :size="12" /></span>
      <b>{{ fit.auto ? '已按节拍生成歌词' : '歌词已自动适配' }}</b>
    </div>
    <p class="fit-text">{{ fitText }}</p>
    <div v-if="fit.auto" class="auto-style-row" data-testid="auto-style-row">
      <span class="dim">氛围词</span>
      <button
        v-for="s in AUTO_LYRIC_STYLES" :key="s.key" type="button"
        class="style-chip" :class="{ active: autoStyle === s.key }"
        :aria-checked="autoStyle === s.key" role="radio"
        :data-testid="`autolyric-style-${s.key}`" :title="s.desc"
        @click="emit('switch-style', s.key)"
      ><b>{{ s.name }}</b></button>
    </div>
    <details v-if="fit.fitted && lyricsOrig.length" class="orig-lyrics" data-testid="orig-lyrics-detail">
      <summary>查看原始歌词（{{ fit.originalChars }} 字 · {{ lyricsOrig.length }} 句）</summary>
      <ol>
        <li v-for="(l, i) in lyricsOrig" :key="i">{{ l.text }}</li>
      </ol>
    </details>
    <div class="fit-actions">
      <button v-if="fit.fitted && lyricsOrig.length" type="button" class="btn ghost sm" data-testid="restore-original-lyrics" @click="emit('restore-original')">恢复完整歌词</button>
      <button type="button" class="btn ghost sm" @click="emit('open-lyrics')">换歌词</button>
      <button type="button" class="btn ghost sm" @click="emit('pure')">切纯音乐模式</button>
    </div>
  </div>
</template>
