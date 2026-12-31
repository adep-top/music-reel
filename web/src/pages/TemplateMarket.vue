<script setup>
// E-30 模板市场：站内精选模板（内置）+「我的模板」（本机收藏）+ 社区模板（用户发布 / 版本 / 下架 / 举报）。
// 应用模板生成新草稿作品，不覆盖任何作品；社区模板只含视觉 / 编排白名单字段，服务端再次清洗。
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { toast } from '../ui.js'
import { SCHEME_PRESETS } from '../render/schemePresets.js'
import { readPresets } from '../render/dropPresets.js'
import { friendlyError } from '../ui.js'

const router = useRouter()
const featured = SCHEME_PRESETS.map((p) => ({ key: p.key, name: p.name, desc: p.desc, swatches: p.swatches, source: 'featured' }))
const mine = ref([])
const community = ref([])
const minePublished = ref([])
const communityLoading = ref(true)
const search = ref('')
const publishingId = ref('')
const publishForm = reactive({ title: '', desc: '' })
const reportingId = ref('')
const reportForm = reactive({ reason: '' })

const filteredFeatured = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return featured
  return featured.filter((t) => t.name.toLowerCase().includes(q) || (t.desc || '').toLowerCase().includes(q))
})

/** 模板白名单快照 → 新建作品 config（只覆盖视觉 / 编排字段，不带歌曲 / 歌词）。 */
function buildConfig(snap = {}, presetKey = '') {
  const ensemble = snap.ensemble || {}
  const config = {
    renderLyrics: true, genLyrics: false, autoLyrics: false, stage: 'drop',
    style: snap.style || 'auto', material: snap.material || 'auto', camera: snap.camera || 'auto',
    instrument: snap.instrument || { mode: 'auto', map: {} },
    split: snap.split || 'auto', balls: snap.balls ?? null, disabledBands: [...(snap.disabledBands || [])],
    ensemble: {
      enabled: ensemble.enabled === true, relay: ensemble.relay === true, input: 'mix',
      maxTracks: ensemble.maxTracks === 3 || ensemble.maxTracks === 4 ? ensemble.maxTracks : 2,
      edits: {}, gains: {}, sound: ensemble.sound === true,
    },
  }
  if (presetKey) config.scheme = presetKey
  return config
}

function createFromConfig(config, title) {
  api.videos.create({ title, songId: null, config }).then((res) => {
    router.push(`/drop/${res.video.id}`)
  }).catch((err) => {
    toast(friendlyError(err, '应用模板失败'), 'error')
  })
}

async function refreshMine() {
  mine.value = readPresets()
}

async function loadCommunity() {
  communityLoading.value = true
  try {
    const res = await api.templates.community()
    community.value = res.items || []
  } catch {
    community.value = []
  } finally {
    communityLoading.value = false
  }
}

async function loadMinePublished() {
  try {
    const res = await api.templates.mine()
    minePublished.value = res.items || []
  } catch {
    minePublished.value = []
  }
}

function useFeatured(preset) {
  const config = buildConfig(preset.drop, preset.key)
  api.videos.create({ title: `${preset.name} 草稿`, songId: null, config }).then((res) => {
    toast('已应用精选模板，正在进入编排台', 'success')
    router.push(`/drop/${res.video.id}`)
  }).catch((err) => {
    toast(friendlyError(err, '应用模板失败'), 'error')
  })
}

function useMine(item) {
  createFromConfig(buildConfig(item.snapshot || {}), `${item.label} 草稿`)
}

function useCommunity(t) {
  createFromConfig(buildConfig(t.config || {}), `${t.title} 草稿`)
}

function startPublish(item) {
  publishingId.value = item.id
  publishForm.title = item.label
  publishForm.desc = ''
}

function cancelPublish() {
  publishingId.value = ''
}

async function confirmPublish(item) {
  const title = publishForm.title.trim()
  if (!title) { toast('请填写模板标题', 'error'); return }
  try {
    await api.templates.publish({ title, description: publishForm.desc.trim(), config: item.snapshot })
    toast('已发布到社区模板', 'success')
    publishingId.value = ''
    await Promise.all([loadCommunity(), loadMinePublished()])
  } catch (err) {
    toast(friendlyError(err, '发布模板失败'), 'error')
  }
}

async function removePublished(t) {
  try {
    await api.templates.remove(t.id)
    toast('已下架该模板', 'success')
    await Promise.all([loadCommunity(), loadMinePublished()])
  } catch (err) {
    toast(friendlyError(err, '下架模板失败'), 'error')
  }
}

function startReport(t) {
  reportingId.value = t.id
  reportForm.reason = ''
}

function cancelReport() {
  reportingId.value = ''
}

async function confirmReport(t) {
  try {
    const res = await api.templates.report(t.id, { reason: reportForm.reason.trim() })
    toast(res.already ? '你已举报过该模板' : '已提交举报，感谢反馈', 'success')
    reportingId.value = ''
  } catch (err) {
    toast(friendlyError(err, '举报失败'), 'error')
  }
}

onMounted(() => {
  refreshMine()
  loadCommunity()
  loadMinePublished()
})
</script>

<template>
  <div class="tpl-market">
    <div class="head">
      <h1>模板市场</h1>
      <p class="dim">精选模板只含可公开视觉与编排参数，不携带音频、歌词与归属凭据；应用模板生成新草稿，不覆盖任何作品。</p>
    </div>

    <div class="search">
      <input v-model="search" type="text" placeholder="搜索模板名称或描述" />
    </div>

    <section>
      <h2>精选模板</h2>
      <div class="grid">
        <div v-for="t in filteredFeatured" :key="t.key" class="card">
          <div class="swatches">
            <span v-for="(c, i) in t.swatches" :key="i" :style="{ background: c }"></span>
          </div>
          <div class="meta">
            <b>{{ t.name }}</b>
            <p class="dim">{{ t.desc }}</p>
          </div>
          <button class="btn primary" @click="useFeatured(t)">用此模板创作</button>
        </div>
      </div>

      <h2>社区模板（用户发布）</h2>
      <div v-if="communityLoading" class="state small">加载中…</div>
      <div v-else-if="!community.length" class="state small">还没有社区模板；在下方「我的模板」里把一套收藏发布到社区即可。</div>
      <div v-else class="grid">
        <div v-for="t in community" :key="t.id" class="card" :data-testid="`community-${t.id}`">
          <div class="meta">
            <b>{{ t.title }} <span class="ver">v{{ t.version }}</span><span v-if="t.mine" class="mine-tag">我的</span></b>
            <p class="dim">{{ t.description || '（无描述）' }}</p>
          </div>
          <div class="row-actions">
            <button class="btn primary" @click="useCommunity(t)">用此模板创作</button>
            <button class="btn ghost sm" :data-testid="`report-btn-${t.id}`" @click="startReport(t)">举报</button>
          </div>
          <div v-if="reportingId === t.id" class="inline-form">
            <input v-model="reportForm.reason" type="text" maxlength="200" placeholder="举报原因（可选）" :data-testid="`report-reason-${t.id}`" />
            <button class="btn primary sm" :data-testid="`report-confirm-${t.id}`" @click="confirmReport(t)">提交举报</button>
            <button class="btn ghost sm" @click="cancelReport">取消</button>
          </div>
        </div>
      </div>

      <h2>我的模板（本机收藏）</h2>
      <div v-if="!mine.length" class="state small">还没有收藏模板；在纸墙「作品版本」里保存当前模板即可出现在这里。</div>
      <div v-else class="grid">
        <div v-for="t in mine" :key="t.id" class="card">
          <div class="meta">
            <b>{{ t.label }}</b>
            <p class="dim">{{ new Date(t.at).toLocaleDateString('zh-CN') }}</p>
          </div>
          <div class="row-actions">
            <button class="btn primary" @click="useMine(t)">用此模板创作</button>
            <button class="btn ghost sm" :data-testid="`publish-btn-${t.id}`" @click="startPublish(t)">发布到社区</button>
          </div>
          <div v-if="publishingId === t.id" class="inline-form">
            <input v-model="publishForm.title" type="text" maxlength="60" placeholder="模板标题" :data-testid="`publish-title-${t.id}`" />
            <input v-model="publishForm.desc" type="text" maxlength="200" placeholder="一句话说明（可选）" />
            <button class="btn primary sm" :data-testid="`publish-confirm-${t.id}`" @click="confirmPublish(t)">确认发布</button>
            <button class="btn ghost sm" @click="cancelPublish">取消</button>
          </div>
        </div>
      </div>

      <h2 v-if="minePublished.length">我发布的模板</h2>
      <div v-if="minePublished.length" class="grid">
        <div v-for="t in minePublished" :key="t.id" class="card">
          <div class="meta">
            <b>{{ t.title }} <span class="ver">v{{ t.version }}</span>
              <span v-if="t.status === 'removed'" class="removed-tag">已下架</span></b>
            <p class="dim">{{ t.description || '（无描述）' }}</p>
          </div>
          <button v-if="t.status === 'published'" class="btn ghost sm" :data-testid="`unpublish-btn-${t.id}`" @click="removePublished(t)">下架</button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.tpl-market { padding: 18px 16px 40px; }
.head h1 { font-size: 20px; margin-bottom: 6px; }
.head .dim { font-size: 12px; }
.search { margin: 14px 0; }
.search input { width: 100%; max-width: 360px; padding: 8px 12px; border-radius: 10px; background: rgba(255,255,255,.06); border: 1px solid var(--line); color: inherit; }
.state { padding: 40px 0; text-align: center; color: var(--muted); }
.state.small { padding: 18px 0; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.card { border-radius: 14px; background: rgba(255,255,255,.05); border: 1px solid var(--line); padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.swatches { display: flex; gap: 6px; }
.swatches span { width: 26px; height: 26px; border-radius: 50%; border: 1px solid rgba(255,255,255,.18); }
.meta b { font-size: 14px; }
.meta .dim { font-size: 12px; margin: 4px 0 10px; }
.ver { font-size: 11px; font-weight: 500; opacity: .7; margin-left: 4px; }
.mine-tag, .removed-tag { font-size: 10px; font-weight: 500; padding: 1px 6px; border-radius: 6px; margin-left: 6px; }
.mine-tag { background: rgba(143,212,255,.18); color: #8fd4ff; }
.removed-tag { background: rgba(255,255,255,.1); color: var(--muted); }
.row-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.inline-form { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.inline-form input { width: 100%; padding: 7px 10px; border-radius: 9px; background: rgba(255,255,255,.06); border: 1px solid var(--line); color: inherit; font-size: 12px; }
.btn.sm { padding: 5px 10px; font-size: 12px; }
</style>
