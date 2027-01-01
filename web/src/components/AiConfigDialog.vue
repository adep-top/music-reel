<script setup>
// AI 音乐服务配置弹窗：把站点 env（MUSIC_*）对应能力搬到前端，让访客填自己的 API 地址与 Key。
// 每个字段旁边带「如何申请 / 获取」跳转链接，以及一个帮助按钮（?）：鼠标悬浮或点按显示配置教程。
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Icon from './Icon.vue'
import { friendlyError, toast } from '../ui.js'
import { api } from '../api.js'
import {
  AI_DEFAULTS,
  AI_FIELDS,
  aiConfigState,
  clearAiConfig,
  closeAiConfig,
  isValidBaseUrl,
  saveAiConfig,
} from '../aiConfig.js'
import { openDemoProject } from '../demo.js'
import { trackFunnel } from '../funnel.js'

const router = useRouter()
const draft = reactive({ ...AI_DEFAULTS })
const helpOpen = ref('')
const showKey = ref(false)
const formError = ref('')
const demoBusy = ref(false)
const testState = reactive({ busy: false, kind: '', text: '' })

watch(
  () => aiConfigState.open,
  (open) => {
    if (!open) return
    Object.assign(draft, aiConfigState.config || AI_DEFAULTS)
    helpOpen.value = ''
    showKey.value = false
    formError.value = ''
    testState.busy = false
    testState.kind = ''
    testState.text = ''
  },
)

function onKeydown(e) {
  if (e.key === 'Escape' && aiConfigState.open) closeAiConfig()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

function toggleHelp(key) {
  helpOpen.value = helpOpen.value === key ? '' : key
}

function validate() {
  const base = String(draft.base || '').trim()
  if (base && !isValidBaseUrl(base)) {
    return 'API 地址格式不正确：需以 http:// 或 https:// 开头，并包含完整主机与路由前缀'
  }
  return ''
}

async function testConnection() {
  formError.value = validate()
  if (formError.value) return
  if (!String(draft.base || '').trim()) {
    formError.value = '请先填写 API 地址，再测试连接'
    return
  }
  testState.busy = true
  testState.kind = ''
  testState.text = '正在测试连接…'
  try {
    const res = await api.songs.testProvider({ ...draft })
    testState.kind = 'ok'
    testState.text = res.message || '连接成功'
  } catch (e) {
    testState.kind = 'error'
    testState.text = friendlyError(e, '连接失败，请检查地址与密钥后重试')
  } finally {
    testState.busy = false
  }
}

function save() {
  formError.value = validate()
  if (formError.value) return
  const next = saveAiConfig({ ...draft })
  toast(isValidBaseUrl(next.base) ? 'AI 配置已保存到本机浏览器' : '已保存（未填 API 地址时走站点默认服务）', 'success')
  closeAiConfig()
}

function reset() {
  Object.assign(draft, AI_DEFAULTS)
  clearAiConfig()
  helpOpen.value = ''
  formError.value = ''
  testState.busy = false
  testState.kind = ''
  testState.text = ''
  toast('已清空本机的 AI 配置', 'info')
}

async function tryDemo() {
  if (demoBusy.value) return
  demoBusy.value = true
  try {
    const id = await openDemoProject()
    trackFunnel('demo_open', id)
    closeAiConfig()
    router.push(`/drop/${id}`)
  } catch (e) {
    toast(`载入示例作品失败：${friendlyError(e)}`, 'error')
  } finally {
    demoBusy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="aiConfigState.open" class="ai-mask" @click.self="closeAiConfig">
        <div class="ai-dialog" role="dialog" aria-modal="true" aria-labelledby="ai-cfg-title">
          <div class="ai-head">
            <span class="ai-head-ico"><Icon name="gear" :size="19" /></span>
            <div class="ai-head-text">
              <h3 id="ai-cfg-title">AI 音乐服务配置</h3>
              <p>填写你自己的 AI API 地址与密钥；配置只保存在当前浏览器，生成时随请求转发，不写入站点数据库。</p>
            </div>
            <button type="button" class="icon-btn ai-close" aria-label="关闭配置弹窗" @click="closeAiConfig">
              <Icon name="x" :size="16" />
            </button>
          </div>

          <form class="ai-body" novalidate @submit.prevent="save">
            <div v-for="field in AI_FIELDS" :key="field.key" class="ai-field">
              <div class="ai-field-head">
                <label class="ai-label" :for="`ai-f-${field.key}`">
                  {{ field.label }}
                  <code class="ai-env">{{ field.envKey }}</code>
                </label>
                <div class="ai-tools">
                  <span class="ai-help" :class="{ open: helpOpen === field.key }">
                    <button
                      type="button"
                      class="ai-help-btn"
                      :aria-label="`${field.label} 配置教程`"
                      :aria-expanded="helpOpen === field.key"
                      :aria-describedby="`ai-tip-${field.key}`"
                      @click="toggleHelp(field.key)"
                    ><Icon name="help" :size="15" /></button>
                    <span :id="`ai-tip-${field.key}`" class="ai-tip" role="tooltip">{{ field.help }}</span>
                  </span>
                  <a
                    class="ai-apply"
                    :href="field.apply.url"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ field.apply.label }}<Icon name="external" :size="12" /></a>
                </div>
              </div>

              <select
                v-if="field.type === 'select'"
                :id="`ai-f-${field.key}`"
                v-model="draft[field.key]"
                class="ai-input"
              >
                <option v-for="opt in field.options" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>

              <div v-else-if="field.type === 'password'" class="ai-key-wrap">
                <input
                  :id="`ai-f-${field.key}`"
                  v-model="draft[field.key]"
                  class="ai-input ai-key-input"
                  :type="showKey ? 'text' : 'password'"
                  :placeholder="field.placeholder"
                  autocomplete="off"
                  spellcheck="false"
                />
                <button
                  type="button"
                  class="ai-eye"
                  :aria-label="showKey ? '隐藏 API Key' : '显示 API Key'"
                  :title="showKey ? '隐藏' : '显示'"
                  @click="showKey = !showKey"
                ><Icon :name="showKey ? 'eyeOff' : 'eye'" :size="15" /></button>
              </div>

              <input
                v-else
                :id="`ai-f-${field.key}`"
                v-model="draft[field.key]"
                class="ai-input"
                type="text"
                :inputmode="field.type === 'url' ? 'url' : 'text'"
                :placeholder="field.placeholder"
                autocomplete="off"
                spellcheck="false"
              />
            </div>

            <p v-if="formError" class="ai-form-err" role="alert"><Icon name="alert" :size="13" />{{ formError }}</p>

            <div class="ai-foot">
              <div class="ai-foot-left">
                <button type="button" class="btn ghost sm" :disabled="testState.busy" @click="testConnection">
                  <Icon :name="testState.busy ? 'loader' : 'zap'" :size="13" :class="{ spin: testState.busy }" />
                  {{ testState.busy ? '测试中…' : '测试连接' }}
                </button>
                <button type="button" class="btn ghost sm" @click="reset">
                  <Icon name="trash" :size="13" />清空
                </button>
                <span v-if="testState.text" class="ai-test-msg" :class="testState.kind">{{ testState.text }}</span>
              </div>
              <div class="ai-foot-right">
                <button type="button" class="btn primary ai-save" @click="save">
                  <Icon name="check" :size="15" />保存配置
                </button>
              </div>
            </div>

            <div class="ai-demo-row">
              <span>没有 API 或暂时不想配置？</span>
              <button type="button" class="ai-demo-btn" :disabled="demoBusy" @click="tryDemo">
                <Icon :name="demoBusy ? 'loader' : 'play'" :size="13" :class="{ spin: demoBusy }" />
                {{ demoBusy ? '正在载入示例…' : '载入示例作品，先体验完整流程' }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ai-mask {
  position: fixed; inset: 0; z-index: 210;
  display: grid; place-items: center; padding: 16px;
  background: rgba(5, 3, 12, 0.72); backdrop-filter: blur(8px);
}
.ai-dialog {
  width: min(620px, 100%); max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); overflow-y: auto;
  padding: 20px 22px 18px; border-radius: 24px;
  background: linear-gradient(180deg, #1e1738, #141026 70%);
  border: 1px solid var(--line-2);
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.ai-head { display: flex; align-items: flex-start; gap: 12px; }
.ai-head-ico {
  width: 40px; height: 40px; flex: none; border-radius: 13px; display: grid; place-items: center;
  background: var(--grad-soft); border: 1px solid var(--line-2); color: var(--accent);
}
.ai-head-text { flex: 1; min-width: 0; }
.ai-head-text h3 { margin: 2px 0 4px; font-size: 17px; font-weight: 650; }
.ai-head-text p { margin: 0; font-size: 12px; line-height: 1.6; color: var(--muted); }
.ai-close { flex: none; }

.ai-body { margin-top: 16px; }
.ai-field { margin-bottom: 14px; position: relative; }
.ai-field-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  flex-wrap: wrap; margin-bottom: 6px;
}
.ai-label {
  margin: 0; display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;
  font-size: 12.5px; font-weight: 600; color: var(--text-2); letter-spacing: 0.02em;
}
.ai-env {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px; padding: 1px 6px; border-radius: 6px;
  color: #a8dcff; background: rgba(125, 211, 252, 0.1); border: 1px solid rgba(125, 211, 252, 0.22);
}
.ai-tools { display: inline-flex; align-items: center; gap: 8px; }
.ai-help { position: relative; display: inline-flex; }
.ai-help-btn {
  width: 22px; height: 22px; padding: 0; border-radius: 50%;
  display: grid; place-items: center; cursor: help;
  color: var(--muted); background: rgba(255, 255, 255, 0.06); border: 1px solid var(--line);
  transition: color 0.15s, background 0.15s, border-color 0.15s;
}
.ai-help-btn:hover, .ai-help:focus-within .ai-help-btn, .ai-help.open .ai-help-btn {
  color: #0b1220; background: #9bdcff; border-color: #9bdcff;
}
.ai-tip {
  position: absolute; right: -4px; top: calc(100% + 8px); z-index: 6;
  width: min(320px, 76vw); padding: 10px 12px; border-radius: 12px;
  font-size: 12px; line-height: 1.65; color: var(--text-2); text-align: left; font-weight: 400;
  background: #241c47; border: 1px solid rgba(155, 220, 255, 0.32);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
  opacity: 0; visibility: hidden; transform: translateY(-4px);
  transition: opacity 0.16s ease, transform 0.16s ease, visibility 0.16s;
  pointer-events: none;
}
.ai-tip::before {
  content: ''; position: absolute; top: -5px; right: 7px; width: 9px; height: 9px;
  background: #241c47; border-left: 1px solid rgba(155, 220, 255, 0.32); border-top: 1px solid rgba(155, 220, 255, 0.32);
  transform: rotate(45deg);
}
.ai-help:hover .ai-tip, .ai-help:focus-within .ai-tip, .ai-help.open .ai-tip {
  opacity: 1; visibility: visible; transform: translateY(0);
}
.ai-apply {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 11.5px; color: #9bdcff; white-space: nowrap;
  border-bottom: 1px dashed rgba(155, 220, 255, 0.4);
}
.ai-apply:hover { color: #c9ecff; border-bottom-color: #c9ecff; }

.ai-input {
  width: 100%; background: rgba(8, 6, 18, 0.56); border: 1px solid var(--line);
  border-radius: 12px; color: var(--text); padding: 10px 13px;
  font-family: inherit; font-size: 13px; outline: none;
  transition: border-color 0.18s, box-shadow 0.18s, background 0.18s;
}
.ai-input::placeholder { color: var(--faint); }
.ai-input:hover { border-color: var(--line-2); }
.ai-input:focus {
  border-color: rgba(255, 143, 192, 0.65); background: rgba(8, 6, 18, 0.74);
  box-shadow: 0 0 0 3px rgba(255, 143, 192, 0.13);
}
select.ai-input {
  appearance: none; -webkit-appearance: none; padding-right: 34px; cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%239a93b9' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 12px center;
}
select.ai-input option { background: #17122b; color: var(--text); }
.ai-key-wrap { position: relative; }
.ai-key-input { padding-right: 42px; }
.ai-eye {
  position: absolute; right: 5px; top: 50%; transform: translateY(-50%);
  width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center;
  background: transparent; border: none; color: var(--muted); cursor: pointer;
}
.ai-eye:hover { color: var(--text); background: rgba(255, 255, 255, 0.08); }

.ai-form-err {
  display: flex; align-items: center; gap: 6px; margin: 2px 0 10px;
  font-size: 12.5px; color: #ffb3be;
}
.ai-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding-top: 12px; margin-top: 4px; border-top: 1px dashed var(--line);
}
.ai-foot-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: 1; min-width: 0; }
.ai-foot-right { display: flex; align-items: center; gap: 8px; }
.ai-save { padding: 9px 18px; border-radius: 12px; }
.ai-test-msg { font-size: 12px; line-height: 1.5; color: var(--muted); word-break: break-word; }
.ai-test-msg.ok { color: var(--mint); }
.ai-test-msg.error { color: #ffb3be; }

.ai-demo-row {
  display: flex; align-items: center; justify-content: center; gap: 6px; flex-wrap: wrap;
  margin-top: 14px; font-size: 12px; color: var(--muted);
}
.ai-demo-btn {
  display: inline-flex; align-items: center; gap: 5px;
  background: transparent; border: none; padding: 3px 4px; cursor: pointer;
  color: #ffb0d4; font-size: 12.5px; font-weight: 600; text-decoration: underline;
  text-decoration-style: dashed; text-underline-offset: 3px;
}
.ai-demo-btn:hover { color: #ffd1e6; }
.ai-demo-btn:disabled { opacity: 0.6; cursor: wait; }

@media (max-width: 560px) {
  /* 手机当底部抽屉：贴底、满宽、留出手势条安全区，滚动区更大 */
  .ai-mask { padding: 0; align-items: end; }
  .ai-dialog {
    max-height: 100dvh; padding: 18px 14px max(14px, env(safe-area-inset-bottom));
    border-radius: 22px 22px 0 0; border-bottom: none;
  }
  .ai-head-text p { font-size: 12.5px; }
  .ai-field-head { align-items: flex-start; position: relative; }
  .ai-tools { gap: 6px; }
  .ai-apply { font-size: 11px; }
  /* 移动端工具行会换到第二行：把帮助提示改为相对字段标题区整行定位，避免左右溢出屏幕 */
  .ai-help { position: static; }
  .ai-tip { left: 0; right: 0; width: auto; top: calc(100% + 4px); transform: translateY(-4px); }
  .ai-tip::before { display: none; }
  /* 避免 iOS 聚焦输入框时整页放大 */
  .ai-input { font-size: 16px; min-height: 44px; }
  .ai-help-btn { width: 32px; height: 32px; }
  .ai-close { width: 40px; height: 40px; margin: -4px -4px 0 0; }
  .ai-key-input { padding-right: 46px; }
  .ai-eye { width: 40px; height: 40px; }
  /* 保存配置不再滚到最底部才能点：底栏吸底常驻 */
  .ai-foot {
    position: sticky; bottom: 0; z-index: 3;
    margin: 8px -14px 0; padding: 10px 14px calc(6px + env(safe-area-inset-bottom));
    background: linear-gradient(180deg, rgba(20, 16, 38, 0.98), #141026 40%);
    box-shadow: 0 -14px 28px rgba(0, 0, 0, 0.38); border-top: 1px solid var(--line);
  }
  .ai-foot .btn { min-height: 42px; }
  .ai-foot-right { width: 100%; }
  .ai-save { width: 100%; justify-content: center; min-height: 46px; font-size: 15px; }
  .ai-demo-row { padding-bottom: 8px; }
}
</style>
