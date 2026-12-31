<script setup>
import { computed, ref } from 'vue'
import { normalizeScore } from '../render/ensemblePlan.js'
import { parseMidiToEvents } from '../render/midiImport.js'
import { ensembleLifeAt } from '../render/ensembleLives.js'

const props = defineProps({
  plan: Object, settings: Object, sections: Array, time: Number, duration: Number,
  looping: Boolean, message: String,
})
const emit = defineEmits(['change', 'listen', 'sound'])
const pendingScore = ref(null)
let fileRevision = 0
const selected = ref(''), warning = ref('')
const relay = computed(() => props.plan?.input === 'relay')
const score = computed(() => props.plan?.input === 'score')
const choices = computed(() => props.plan?.events.filter(e => score.value || !e.eventId.endsWith('-dual')) || [])
const event = computed(() => choices.value.find(e => e.eventId === selected.value) || choices.value[0])
const uncertain = computed(() => choices.value.filter(e => e.confidence < .35))
const live = computed(() => ensembleLifeAt(props.plan.lives, props.time))
const moving = computed(() => live.value.filter(l => l.phase !== 'active').length)
const sounding = computed(() => props.plan.tracks.filter(t => t.activeSpans.some(s => s.startMs <= props.time && props.time < s.endMs)).length)
const bands = computed(() => props.plan.tracks.filter(t => !score.value || t.activeSpans.length)
  .map(t => ({ ...t, hits: props.plan.events.filter(e => e.trackId === t.trackId) })))
const stale = computed(() => {
  const r = props.plan.report
  return r.staleIdentity || r.invalidSections.length || r.invalidEvents.length
})
const section = computed(() => {
  const starts = props.sections.map(s => Math.round(s.t * 1000))
  const startMs = starts.filter(t => t <= event.value.tMs).at(-1) ?? 0
  const end = starts.find(t => t > event.value.tMs) ?? Infinity
  const count = choices.value.filter(e => e.tMs >= startMs && e.tMs < end).length
  return { startMs, count }
})
const percent = ms => Math.min(100, Math.max(0, ms / props.duration * 100)) + '%'
function nextUncertain() {
  const next = uncertain.value.find(e => e.tMs > (selected.value ? event.value.tMs : -1)) || uncertain.value[0]
  selected.value = next.eventId
  emit('listen', next.tMs)
}
function selectAt(ev, hits) {
  if (!hits.length) return
  const box = ev.currentTarget.getBoundingClientRect()
  const ms = (ev.clientX - box.left) * props.duration / box.width
  const pick = hits.reduce((a,b) => Math.abs(a.tMs - ms) <= Math.abs(b.tMs - ms) ? a : b)
  selected.value = score.value ? pick.eventId : pick.eventId.replace(/-dual$/, '')
  emit('listen', pick.tMs)
}
function reset() {
  selected.value = ''
  warning.value = ''
  emit('change', { input: 'mix', edits: {}, score: null, maxTracks: 2 })
}
function edit(action) {
  const { eventId, trackId } = event.value
  const edits = { events: [], sections: [], dual: [], ...props.settings.edits, identity: props.plan.identity }
  if (action === 'other') {
    edits.events = edits.events.filter(e => e.eventId !== eventId)
    edits.events.push({ eventId, trackId: trackId === 'lead' ? 'backing' : 'lead' })
  } else if (action === 'dual') {
    const set = new Set(edits.dual)
    if (set.has(eventId)) set.delete(eventId)
    else if (confirm('确认此处主伴同时起音？将按两条独立事件各撞一次。')) set.add(eventId)
    else return
    edits.dual = [...set]
  } else {
    const { startMs, count } = section.value
    if (!confirm('本段有 ' + count + ' 个起音，逐击校对和已确认齐奏优先。确认重新分工？')) return
    const anchor = props.plan.report.sections.find(s => s.matchedStartMs === startMs)?.anchorMs
    edits.sections = edits.sections.filter(e => e.startMs !== (anchor ?? startMs))
    edits.sections.push({ startMs, action })
  }
  emit('change', { edits })
}
async function importScore(ev) {
  const file = ev.target.files?.[0]
  ev.target.value = ''
  if (!file) return
  const revision = ++fileRevision
  pendingScore.value = null
  warning.value = ''
  try {
    if (file.size > 2 * 1024 * 1024) throw Error('文件超过 2 MB，请精简后再试')
    if (/\.midi$/i.test(file.name) || file.type === 'audio/midi') {
      const parsed = parseMidiToEvents(await file.arrayBuffer(), { durationMs: props.duration })
      const events = normalizeScore(parsed.events, props.duration)
      const ids = [...new Set(events.map(e => e.trackId))]
      if (!import.meta.env.DEV && ids.length > 2) throw Error('当前最多展示两轨，请先分组或选择轨道。未导入 ' + ids.join('、'))
      pendingScore.value = { rows: events, ids, count: events.length, meta: parsed.meta }
      return
    }
    const text = await file.text()
    if (revision !== fileRevision) return
    const raw = JSON.parse(text)
    const events = normalizeScore(raw, props.duration)
    const ids = [...new Set(events.map(e => e.trackId))]
    if (!import.meta.env.DEV && ids.length > 2) throw Error('当前最多展示两轨，请先分组或选择轨道。未导入 ' + ids.join('、'))
    const rows = raw.map(({ trackId, eventId, tMs, endMs, strength }) => ({ trackId, eventId, tMs, endMs, strength }))
    pendingScore.value = { rows, ids, count: events.length }
  } catch (err) {
    if (revision === fileRevision) warning.value = err instanceof SyntaxError ? '无法读取 JSON，请检查文件格式' : err.message
  }
}
function applyScore() {
  const { rows, ids } = pendingScore.value
  pendingScore.value = null
  emit('change', { input: 'score', score: rows, maxTracks: Math.max(2, ids.length) })
  selected.value = ''
}
</script>

<template>
  <div class="ensemble" :style="{ '--cursor': percent(time) }" data-testid="ensemble-panel">
    <p v-if="message" role="status">{{ message }}</p>
    <template v-if="plan">
      <strong>{{ relay ? '双球合奏 · 轮流接拍' : score ? '精确合奏' : '主旋律 / 伴奏（估计）' }}</strong>
      <p v-if="relay">金球和蓝球轮流接拍。挡板以不同角度固定在墙上，引导球弹向下一拍。选「动态合奏」可按声部校对。</p>
      <p v-if="plan.input === 'confirmed'">已按确认的齐奏点启用多轨事件，原始节拍表保留。</p>
      <p>在场 {{ live.length }} 颗 · {{ relay ? '接拍中' : '演奏中' }} {{ sounding }} · 进退场 {{ moving }}</p>
      <div v-for="b in bands" :key="b.trackId" v-memo="[b, duration]" class="lane" :style="{ color: b.color }">
        <b>{{ b.name }} {{ b.hits.length }}</b>
        <button type="button" :aria-label="b.name + '时间线'" @click="selectAt($event, b.hits)">
          <i v-for="s in b.activeSpans" :key="s.startMs" :style="{ left: percent(s.startMs), width: percent(s.endMs - s.startMs) }"/>
          <span v-for="e in b.hits" :key="e.eventId" :class="{ low: e.confidence < .35 }" :style="{ left: percent(e.tMs) }"/>
          <em/>
        </button>
      </div>
      <p v-if="relay">点击时间线可循环试听每次接拍。</p>
      <p v-else>实点为撞击，浅条为延音，空白为休止。白圈表示待校对。点击时间线可循环试听。声部停顿时该球退场，下一次起音时新球再落下。</p>
      <p v-if="stale" role="alert">曲目、起音或段落已变化，失效校对未应用。请恢复自动后重新确认。</p>
      <div class="controls" v-memo="[plan, selected, looping, settings.edits]">
        <select v-model="selected" aria-label="选择起音">
          <option value="" disabled>选择起音（{{ uncertain.length }} 处待校对）</option>
          <option v-for="e in choices" :key="e.eventId" :value="e.eventId">{{ (e.tMs / 1000).toFixed(3) }}s · {{ bands.find(t => t.trackId === e.trackId)?.name }} {{ e.confidence < .35 ? '待校对' : '' }}</option>
        </select>
        <button type="button" @click="emit('listen', looping ? null : event.tMs)">{{ looping ? '停止循环' : '循环试听' }}</button>
        <template v-if="!score && !relay && !stale">
          <button v-if="uncertain.length" type="button" @click="nextUncertain">下一处待校对</button>
          <button type="button" data-testid="ensemble-other" @click="edit('other')">这一击交给另一球</button>
          <button type="button" @click="edit('dual')">{{ settings.edits?.dual?.includes(event.eventId) ? '撤销齐奏' : '标记主伴齐奏' }}</button>
          <p>本段从 {{ section.startMs / 1000 }} 秒开始 · {{ section.count }} 个起音</p>
          <button type="button" @click="edit('swap')">交换主伴</button>
          <button type="button" @click="edit('lead')">仅主旋律</button>
          <button type="button" @click="edit('backing')">仅伴奏</button>
        </template>
        <button v-if="!relay" type="button" @click="reset">恢复自动</button>
      </div>
      <label><input type="checkbox" data-testid="ensemble-sound" :checked="settings.sound" @change="emit('sound', { sound: $event.target.checked })"> 碰撞音色 · 不改变原曲分工</label>
      <template v-if="settings.sound">
        <label v-for="b in bands" :key="b.trackId">{{ b.name }}
          <input type="range" min="0" max="1" step=".05" :value="settings.gains[b.trackId] ?? .55"
            @input="emit('sound', { gains: { ...settings.gains, [b.trackId]: Number($event.target.value) } })">
        </label>
      </template>
    </template>
    <div v-else-if="message" class="controls">
      <button type="button" @click="reset">恢复自动并重试</button>
    </div>
    <details>
      <summary>导入多轨事件表</summary>
      <p>选择与原曲同步的 JSON 数组。每项需含 trackId 和 tMs（毫秒），可选 endMs、strength（0–1）、eventId。可用轨道为 lead、backing、harmony 和 drums。同轨同刻的和弦合并。</p>
      <input type="file" accept=".json,.mid,.midi" aria-label="导入多轨事件表" data-testid="ensemble-midi" @change="importScore">
      <div v-if="pendingScore" class="controls" role="group" aria-label="核对多轨事件">
        <p>将用 {{ pendingScore.ids.join('、') }} 共 {{ pendingScore.count }} 个事件驱动画面，保留原曲。确认后替换当前事件表。</p>
        <button type="button" data-testid="ensemble-confirm-import" @click="applyScore">确认导入</button>
        <button type="button" @click="pendingScore = null">取消</button>
      </div>
      <p v-if="warning" role="alert">{{ warning }}</p>
    </details>
  </div>
</template>
<style scoped>
.ensemble { font-size: 13px; margin-top: 12px; line-height: 1.6; overflow-wrap: anywhere }
p { margin: 5px 0; color: #bcbcd0 }
[role=alert] { color: #ffc779 }
.lane { display: grid; grid-template-columns: 76px 1fr; align-items: center; margin: 5px 3px }
.lane button { position: relative; height: 32px; border-radius: 5px; border: none; background: #ffffff09; color: inherit; cursor: pointer }
.lane i,.lane span,.lane em { position: absolute; background: currentColor }
.lane i { height: 10px; top: 11px; opacity: .28 }
.lane span { width: 5px; height: 5px; border-radius: 50%; top: 13px; transform: translateX(-50%) }
.lane span.low { outline: 1px solid white }
.lane em { left: var(--cursor); height: 100%; top: 0; width: 1px; background: white }
.controls { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 }
.controls p { width: 100% }
.controls button, select { background: #292b40; color: #eee; border: 1px solid #ffffff24; padding: 7px; border-radius: 8px; cursor: pointer; max-width: 100% }
.controls button:hover { border-color: #ada1ff }
label, summary { display: block; margin: 6px 0; cursor: pointer }
input { max-width: 100%; vertical-align: middle }
</style>
