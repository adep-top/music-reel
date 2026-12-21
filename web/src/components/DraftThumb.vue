<script setup>
// 草稿作品缩略图（R1-09）：没有成片 / 封面时按「配色 + 模板 + 首句歌词」生成可辨识的预览，
// 同模板不同配色 / 歌词一眼可区分，纯 CSS 元素（不进 canvas，不额外加载资源）。
import { computed } from 'vue'
import { PALETTES, TEMPLATES, normalizeTemplate } from '../render/themes.js'

const props = defineProps({
  video: { type: Object, required: true },
})

const cfg = computed(() => props.video?.config || {})
const pal = computed(() => PALETTES[cfg.value.palette] || PALETTES.pink)
const tpl = computed(() => TEMPLATES[normalizeTemplate(cfg.value.template)] || TEMPLATES.mist)

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''))
  if (!m) return `rgba(255, 143, 192, ${a})`
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

// 首句歌词 → 最多 7 个字片（没有歌词时退回标题 / 「音」）
const chars = computed(() => {
  const lines = Array.isArray(cfg.value.overrideLines) ? cfg.value.overrideLines : []
  const first = String(lines.find((l) => l && String(l.text || '').trim())?.text || '').replace(/\s/g, '')
  const src = Array.from(first || String(props.video?.title || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '') || '音')
  return src.slice(0, 7)
})

// 按 id 做稳定的小幅错落，让同配色不同作品也有细微差别
const seed = computed(() => {
  let h = 0
  for (const ch of String(props.video?.id || 'seed')) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h
})

const tiles = computed(() => chars.value.map((ch, i) => {
  const colors = pal.value.cardColors
  const c = colors[(i + seed.value) % colors.length]
  const dy = ((seed.value >> (i % 8)) % 5) * 2.2
  const rot = ((seed.value >> (i % 6)) % 9) - 4
  return {
    ch,
    style: {
      background: hexA(c, 0.24),
      borderColor: hexA(c, 0.62),
      boxShadow: `0 6px 14px ${hexA(c, 0.22)}, inset 0 1px 0 rgba(255,255,255,.35)`,
      transform: `translateY(${dy - 4}px) rotate(${rot}deg)`,
    },
  }
}))

// v3.37：纸墙作品（config.stage='drop'，新建作品与纸墙保存时都会写入）给一张专属卡面——
// 之前默认模板仍是 marbleFrost，作品库里纸墙作品显示的是旧 2D 霜玻风铃的卡面，和实际成片完全不是一个视觉。
const isPaper = computed(() => cfg.value.stage === 'drop')
// 纸墙瓷片：一字一片，按种子做高低错落（模拟弹珠撞亮的那一排）
const paperPaddles = computed(() => chars.value.map((ch, i) => {
  const colors = pal.value.cardColors
  const c = colors[(i + seed.value) % colors.length]
  return {
    ch,
    style: {
      background: `linear-gradient(160deg, rgba(255,255,255,.92), ${hexA(c, 0.55)})`,
      borderColor: hexA(c, 0.75),
      boxShadow: `0 4px 10px ${hexA(c, 0.35)}, inset 0 1px 0 rgba(255,255,255,.85)`,
      transform: `translateY(${((seed.value >> (i % 8)) % 7) - 3}px) rotate(${((seed.value >> (i % 5)) % 7) - 3}deg)`,
    },
  }
}))
const isMarble = computed(() => !!tpl.value.marble)
const marbleDots = computed(() => [0, 1, 2, 3, 4].map((i) => ({
  left: `${14 + ((seed.value >> (i * 3)) % 68)}%`,
  top: `${18 + ((seed.value >> (i * 2 + 1)) % 60)}%`,
  background: hexA(pal.value.cardColors[i % pal.value.cardColors.length], 0.9),
  opacity: 0.55,
})))
</script>

<template>
  <div
    class="draft-thumb" :class="{ paper: isPaper }"
    :style="isPaper ? null : { background: `linear-gradient(158deg, ${pal.bg[0]}, ${pal.bg[1]})` }"
  >
    <i class="dt-orb a" :style="{ background: pal.cardColors[0] }"></i>
    <i class="dt-orb b" :style="{ background: pal.cardColors[2] || pal.cardColors[1] }"></i>
    <template v-if="isPaper">
      <!-- 纸墙卡面：纸背景 + 一根挂线 + 玻璃球 + 一排瓷片（一字一片） -->
      <i class="dt-paper-rail" :style="{ background: hexA(pal.cardColors[1], 0.45) }"></i>
      <i class="dt-paper-ball" :style="{ background: `radial-gradient(circle at 34% 30%, #fff, ${hexA(pal.cardColors[0], 0.95)} 62%, ${hexA(pal.cardColors[2] || pal.cardColors[1], 0.9)})` }"></i>
      <div class="dt-paper-row">
        <span v-for="(p, i) in paperPaddles" :key="i" class="dt-paddle" :style="p.style">{{ p.ch }}</span>
      </div>
    </template>
    <template v-else>
      <template v-if="isMarble">
        <i v-for="(d, i) in marbleDots" :key="i" class="dt-marble" :style="d"></i>
        <i class="dt-rail" :style="{ background: hexA(pal.cardColors[1], 0.35) }"></i>
      </template>
      <div class="dt-tiles">
        <span v-for="(t, i) in tiles" :key="i" class="dt-tile" :style="t.style">{{ t.ch }}</span>
      </div>
    </template>
    <span class="dt-tpl" :style="{ borderColor: hexA(pal.cardColors[0], 0.5), color: hexA(pal.cardColors[0], 0.95) }">{{ isPaper ? '3D 纸墙' : tpl.name }}</span>
  </div>
</template>

<style scoped>
.draft-thumb {
  position: relative; width: 100%; height: 100%; overflow: hidden;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
}
.dt-orb {
  position: absolute; border-radius: 50%; filter: blur(26px); opacity: 0.4; pointer-events: none;
}
.dt-orb.a { width: 70%; aspect-ratio: 1; left: -18%; top: -10%; }
.dt-orb.b { width: 60%; aspect-ratio: 1; right: -16%; bottom: -8%; opacity: 0.3; }
.dt-marble {
  position: absolute; width: 10px; height: 10px; border-radius: 50%;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 2px 8px rgba(0, 0, 0, 0.35);
}
.dt-rail {
  position: absolute; left: 12%; right: 12%; top: 62%; height: 3px; border-radius: 99px;
  transform: rotate(-9deg); opacity: 0.8;
}
.dt-tiles {
  position: relative; z-index: 1; display: flex; flex-wrap: wrap; justify-content: center;
  gap: 5px; padding: 0 12%; max-width: 100%;
}
.dt-tile {
  display: inline-grid; place-items: center; min-width: 24px; height: 28px; padding: 0 4px;
  border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.4);
  font-size: 14px; font-weight: 700; color: #fff; letter-spacing: 0;
  backdrop-filter: blur(4px); text-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
}
/* 纸墙卡面（v3.37）：亚麻纸纹 + 悬着的玻璃球 + 一字一片的瓷片，和成片一个视觉语言 */
.draft-thumb.paper {
  background-image:
    repeating-linear-gradient(94deg, rgba(255, 255, 255, .16) 0 1px, transparent 1px 3px),
    repeating-linear-gradient(4deg, rgba(0, 0, 0, .05) 0 1px, transparent 1px 4px),
    linear-gradient(160deg, #efe6d6, #d9cbb4);
}
/* 纸面上去掉彩色光斑：纸墙成片是亚麻纸 + 冷白光，不铺彩色雾 */
.draft-thumb.paper .dt-orb { display: none; }
.dt-paper-rail {
  position: absolute; left: 10%; right: 10%; top: 40%; height: 2px; border-radius: 99px;
  transform: rotate(-4deg);
}
.dt-paper-ball {
  position: absolute; width: 18px; height: 18px; border-radius: 50%; left: 16%; top: 24%;
  box-shadow: 0 6px 14px rgba(40, 26, 12, .28), inset 0 1px 2px rgba(255, 255, 255, .9);
}
.dt-paper-row {
  position: relative; z-index: 1; display: flex; flex-wrap: wrap; justify-content: center;
  gap: 5px; padding: 0 6%; max-width: 100%;
}
.dt-paddle {
  display: inline-grid; place-items: center; min-width: 24px; height: 28px; padding: 0 4px;
  border-radius: 9px; border: 1px solid rgba(255, 255, 255, .8);
  font-size: 14px; font-weight: 800; color: #2a2036;
  text-shadow: 0 1px 0 rgba(255, 255, 255, .75);
}
.dt-tpl {
  position: absolute; z-index: 1; left: 10px; bottom: 10px; max-width: calc(100% - 20px);
  padding: 3px 8px; border-radius: 999px; font-size: 10px; line-height: 1.4;
  background: rgba(10, 8, 22, 0.55); border: 1px solid rgba(255, 255, 255, 0.2);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; backdrop-filter: blur(6px);
}
</style>