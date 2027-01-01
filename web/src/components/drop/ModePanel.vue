<script setup>
// E-31 拆分 Drop.vue（第十三步：通用模式选择卡纯展示组件，覆盖音乐驱动环境 / 创意片头片尾等同构档位卡）。
// 只接收标题、当前档位、档位表、取名/描述函数与忙碌开关，切换通过 emit 交回父页面；不持有 cfg。
const props = defineProps({
  title: { type: String, required: true },
  testid: { type: String, required: true },
  current: { type: String, required: true },
  modes: { type: Array, required: true },
  info: { type: Function, required: true },
  ariaLabel: { type: String, required: true },
  hint: { type: String, required: true },
  loading: { type: Boolean, default: false },
  exporting: { type: Boolean, default: false },
  silentBuilding: { type: Boolean, default: false },
})
const emit = defineEmits(['change'])
const infoFn = (typeof props.info === 'function' ? props.info : props.info?.info || (() => ({ name: props.current })))
</script>

<template>
  <div class="split-box" :data-testid="testid">
    <div class="row between">
      <h3>{{ title }}</h3>
      <span class="dim" :data-testid="`${testid}-current`">{{ infoFn(current).name }}</span>
    </div>
    <div class="split-modes" role="radiogroup" :aria-label="ariaLabel">
      <button
        v-for="m in modes" :key="m.key" type="button"
        class="split-chip" :class="{ active: current === m.key }"
        :aria-checked="current === m.key" role="radio"
        :data-testid="`${testid}-${m.key}`" :title="m.desc"
        :disabled="loading || exporting || silentBuilding"
        @click="emit('change', m.key)"
      ><span>{{ m.name }}</span><span v-if="m.badge" class="mode-badge" :data-testid="`${testid}-${m.key}-badge`">{{ m.badge }}</span></button>
    </div>
    <p class="hint tight">{{ hint }}</p>
  </div>
</template>
