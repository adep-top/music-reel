<script setup>
// E-31 拆分 Drop.vue（第八步：歌词卡纯展示组件）。
// 只接收歌词来源、来源标签、句数、纯音乐标记与歌词面板状态；换歌词 / 检索 / 应用结果 / 导入文本 / 选择文件 / 恢复歌曲歌词通过 emit 交回父页面。
import { fmtTime } from '../../ui.js'

const props = defineProps({
  panel: { type: Object, required: true },
  source: { type: String, default: 'song' },
  sourceLabel: { type: String, default: '' },
  lineCount: { type: Number, default: 0 },
  lyricsOff: { type: Boolean, default: false },
})
const emit = defineEmits(['toggle', 'search', 'apply', 'import', 'file', 'clear'])
</script>

<template>
  <div class="card">
    <div class="row between">
      <h2>歌词</h2>
      <button class="btn ghost sm" @click="emit('toggle')">{{ panel.open ? '收起' : '换歌词 / 自动获取' }}</button>
    </div>
    <div class="meta">
      当前：{{ sourceLabel }} · {{ lineCount }} 句<template v-if="lyricsOff"> · 纯音乐模式</template>
    </div>
    <div v-if="panel.open" class="lyric-panel">
      <div class="row">
        <input v-model="panel.query" class="txt" placeholder="歌名 或 歌名 歌手" @keydown.enter="emit('search')">
        <button class="btn ghost sm" :disabled="panel.busy" @click="emit('search')">
          {{ panel.busy ? '检索中…' : 'lrclib 检索' }}
        </button>
      </div>
      <ul v-if="panel.results.length" class="results">
        <li v-for="r in panel.results" :key="r.id">
          <button class="link" @click="emit('apply', r)">
            <b>{{ r.title }}</b>
            <span>{{ r.artist || '未知歌手' }} · {{ fmtTime(r.durationMs) }}</span>
            <i :class="{ good: r.synced }">{{ r.synced ? '逐句同步' : '纯文本' }}</i>
          </button>
        </li>
      </ul>
      <p v-if="panel.err" class="err small">{{ panel.err }}</p>
      <textarea v-model="panel.text" class="txt area" placeholder="也可以直接粘贴 LRC / SRT / VTT / 纯歌词文本…" />
      <div class="row wrap">
        <button class="btn ghost sm" :disabled="!panel.text.trim()" @click="emit('import')">导入文本</button>
        <label class="btn ghost sm file">
          选择文件
          <input type="file" accept=".lrc,.srt,.vtt,.txt" @change="emit('file', $event)">
        </label>
        <button v-if="source !== 'song'" class="btn ghost sm" @click="emit('clear')">恢复歌曲歌词</button>
      </div>
    </div>
  </div>
</template>
