// 关卡生成：音乐的拍点 → 每一次碰撞的位置、速度、挡板法线（先定落点时刻，再反解弹道）。
// 纯 JS，node 里跑（scripts/build.mjs），也在浏览器里跑（attach 之后才有 posAt / camAt）。

// 布局引擎版本号（P2-49）：布局缓存键必须带上它。改 level.js 的排布/选版/选点语义就递增；
// 跨会话缓存命中比对到这个号，旧引擎产出的布局不会被套到新引擎上。
export const LEVEL_VERSION = 13; // v3.209：碰撞目标统一原版（v1）分段道具 + 原版风味定稿（移除风味切换）；旧布局缓存必须失效

export const G = 28;      // 重力（世界单位 / s²）
export const R = 0.3;     // 小球半径
export const ZB = 1.0;    // 小球运动平面离墙的距离

const GR = G * 5 / 7;     // 实心球沿轨道滚动的等效重力
const ENTRY = [3.2, -6.5]; // 落到轨道入口时的速度（方向 = 轨道入口切线）

// 让出一次真实绘制：rAF 对齐帧边界（让浏览器有机会在同帧重绘）+ setTimeout 超时兜底。
// 页面/iframe 不可见时 rAF 可能永不回调，50ms 超时兜底回落，绝不能把建台挂住；
// Node 离线环境无 rAF，直接走 setTimeout。不碰任何排布/选版输入，结果一字节不变。
const yieldTask = () => new Promise((resolve) => {
  let done = false
  const finish = () => { if (!done) { done = true; resolve() } }
  if (typeof requestAnimationFrame !== 'function') { setTimeout(finish, 0); return }
  const rafDone = new Promise((res) => requestAnimationFrame(() => res()))
  const fallback = new Promise((res) => setTimeout(res, 50))
  Promise.race([rafDone, fallback]).then(finish)
})
const D2 = 0.46;          // 离开轨道到第一次碰撞的飞行时间
const VUP = 9.0;          // 碰撞后向上的速度上限（= 最多弹起约 1.45 个单位）

// 道具：kind=flat 是一块板（球落在板面上），round 是近似圆形的物体（球碰在圆周上）
export const PROPS = {
  bar: { kind: 'flat', rad: 0.55, smin: 0.4, fx: 'note' },
  tile: { kind: 'flat', rad: 0.52, smin: 0.5, fx: 'spark' },
  book: { kind: 'flat', rad: 0.56, smin: 0.5, fx: 'paper' },
  drum: { kind: 'flat', rad: 0.48, smin: 0.55, fx: 'spark' },
  flower: { kind: 'round', rad: 0.5, smin: 0.62, fx: 'petal' },
  cloud: { kind: 'round', rad: 0.5, smin: 0.62, fx: 'drop' },
  umbrella: { kind: 'round', rad: 0.5, smin: 0.62, fx: 'drop' },
  sun: { kind: 'round', rad: 0.5, smin: 0.62, fx: 'spark' },
  heart: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'heart' },
  star: { kind: 'round', rad: 0.44, smin: 0.62, fx: 'star' },
  bell: { kind: 'round', rad: 0.45, smin: 0.62, fx: 'note' },
  mushroom: { kind: 'round', rad: 0.5, smin: 0.62, fx: 'spark' },
  // 通用版新增
  piano: { kind: 'flat', rad: 0.56, smin: 0.5, fx: 'note' },
  cassette: { kind: 'flat', rad: 0.52, smin: 0.55, fx: 'note' },
  cymbal: { kind: 'flat', rad: 0.52, smin: 0.55, fx: 'spark' },
  donut: { kind: 'flat', rad: 0.5, smin: 0.6, fx: 'spark' },
  macaron: { kind: 'flat', rad: 0.48, smin: 0.6, fx: 'spark' },
  lotus: { kind: 'flat', rad: 0.54, smin: 0.55, fx: 'drop' },
  keycap: { kind: 'flat', rad: 0.48, smin: 0.55, fx: 'spark' },
  tamb: { kind: 'flat', rad: 0.48, smin: 0.55, fx: 'spark' },
  note: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'note' },
  vinyl: { kind: 'round', rad: 0.48, smin: 0.62, fx: 'note' },
  moon: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'star' },
  cat: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'heart' },
  bear: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'heart' },
  bunny: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'heart' },
  duck: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'drop' },
  balloon: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'spark' },
  lollipop: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'star' },
  strawberry: { kind: 'round', rad: 0.45, smin: 0.62, fx: 'heart' },
  lantern: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'spark' },
  planet: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'star' },
  snowflake: { kind: 'round', rad: 0.47, smin: 0.62, fx: 'spark' },
  leaf: { kind: 'round', rad: 0.45, smin: 0.62, fx: 'petal' },
  fish: { kind: 'round', rad: 0.44, smin: 0.62, fx: 'drop' },
  mic: { kind: 'round', rad: 0.46, smin: 0.62, fx: 'note' },
};

// 走位风格：u 横向速度，k 每秒下落，dropFlip / dropRun 折返 / 同向时的最小落差，
// flipDur 上一段飞行时间 ≥ 它就折返，maxRun 同向最多连跳几次，W 离中线多远必须折回
const ZIG = { u: 4.0, k: 1.3, dropFlip: 0.54, dropRun: 0.28, dxMin: 1.25, dxMax: 2.3, flipDur: 0.3, maxRun: 3, W: 1.5 };
const RUN = { u: 3.3, k: 0.95, dropFlip: 0.55, dropRun: 0.16, dxMin: 0.8, dxMax: 2.4, flipDur: 0.5, maxRun: 4, W: 1.3 };
export const STYLES = {
  bar: { ...RUN, maxRun: 4 },
  tile: { ...ZIG, maxRun: 2 },
  book: { ...RUN, u: 3.4, maxRun: 3, dxMin: 1.2, dropRun: 0.3 },
  drum: { ...RUN, maxRun: 3, flipDur: 0.45 },
  flower: { ...ZIG },
  cloud: { ...ZIG, u: 4.2, dxMax: 2.5, maxRun: 2, flipDur: 0.45 },
  umbrella: { ...ZIG, u: 4.1 },
  sun: { ...RUN, u: 3.6, dxMin: 1.15, maxRun: 3, dropRun: 0.3 },
  heart: { ...ZIG, u: 4.3, dxMax: 2.5 },
  star: { ...RUN, u: 3.5, dxMin: 1.05, maxRun: 3, dropRun: 0.28 },
  bell: { ...ZIG, maxRun: 2, flipDur: 0.45 },
  mushroom: { ...ZIG },
  piano: { ...RUN, maxRun: 4 },
  cassette: { ...RUN, u: 3.4, maxRun: 3, dxMin: 1.2, dropRun: 0.3 },
  cymbal: { ...ZIG, maxRun: 2 },
  donut: { ...RUN, maxRun: 3, flipDur: 0.45 },
  macaron: { ...RUN, maxRun: 3, flipDur: 0.45 },
  lotus: { ...ZIG, maxRun: 2 },
  keycap: { ...RUN, maxRun: 4 },
  tamb: { ...RUN, maxRun: 3, flipDur: 0.45 },
  note: { ...ZIG },
  vinyl: { ...ZIG, maxRun: 2, flipDur: 0.45 },
  moon: { ...RUN, u: 3.5, dxMin: 1.05, maxRun: 3, dropRun: 0.28 },
  cat: { ...ZIG },
  bear: { ...ZIG },
  bunny: { ...ZIG },
  duck: { ...ZIG, u: 4.1 },
  balloon: { ...ZIG, u: 4.2, dxMax: 2.5, maxRun: 2, flipDur: 0.45 },
  lollipop: { ...ZIG },
  strawberry: { ...ZIG, u: 4.3, dxMax: 2.5 },
  lantern: { ...ZIG, maxRun: 2, flipDur: 0.45 },
  planet: { ...RUN, u: 3.5, dxMin: 1.05, maxRun: 3, dropRun: 0.28 },
  snowflake: { ...RUN, u: 3.5, dxMin: 1.05, maxRun: 3, dropRun: 0.28 },
  leaf: { ...ZIG, u: 4.2, dxMax: 2.5, maxRun: 2 },
  fish: { ...ZIG, u: 4.1 },
  mic: { ...ZIG },
};

// 诊断（v3.57 / P2-39）：profile 模式下记录 tries 循环每版耗时与违规曲线；默认关闭，生产零开销。
// 开关由 host.build 传 profile / 父页面 ?profile=1 调 enableProfile() 打开，不读全局变量（模块导入早于模块体）。
const PROF = { on: false, versions: [], decorateMs: 0 }
function enableProfile() { PROF.on = true }
export { enableProfile }

// 图片立牌道具（assets/props 里的图，plan 里写 "pic:pets" / "pic:pets/cat"）：碰撞外形一律按圆算。
// build 时登记一次；浏览器里读 level.json 时（attach）再登记一次
export function registerPics(pics) {
  for (const [name, p] of Object.entries(pics || {})) {
    PROPS[name] = { kind: 'round', rad: 0.47, smin: 0.62, fx: p.fx || 'spark', pic: true };
    STYLES[name] = { ...ZIG, maxRun: 2, flipDur: 0.45 };
  }
}

// 氛围（plan 里每段的 fx）：一种、"rain+wind" 这样加起来写、或数组都行；每种怎么画在 scene.js 的 AMBIENT / FX_LAYERS
export const FX_NAMES = ['rain', 'storm', 'wind', 'petal', 'leaf', 'note', 'heart', 'spark', 'star', 'snow', 'bubble'];

export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function distSeg(x, y, s) {
  const dx = s[2] - s[0], dy = s[3] - s[1];
  const u = clamp(((x - s[0]) * dx + (y - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(x - s[0] - dx * u, y - s[1] - dy * u);
}

function surfDist(o, x, y) {
  return o.seg ? distSeg(x, y, o.seg) - 0.05 : Math.hypot(x - o.x, y - o.y) - o.r;
}

// ---------------------------------------------------------------- 选出碰撞时刻

// 没有人声的地方：beats.grid 里每一拍都碰一次——点必须来自音频真实检出的拍/音节。
// 有人声的地方（lyrics.windows）：只踩人声起音（lyrics.onsets，每个音节唱出来的那一刻），不踩鼓点；
// 两个音节之间空得太久（长音、换气）才用拍点补上。轨道仅使用已有空档。
// v3.109：half/quarter 密度已下线（旧配置读到时退化成每拍一碰），不再靠拍号虚构空碰。
export function selectHits(plan, beats, lyrics) {
  const secs = plan.sections;
  const beat = 60 / beats.bpm;
  const offset = plan.offset ?? 0;
  const start = plan.start ?? beats.first ?? 0;
  const end = plan.end ?? beats.last ?? beats.duration;
  const secAt = (t) => { let k = 0; while (k + 1 < secs.length && secs[k + 1].t <= t + 0.06) k++; return k; };
  if (plan.ensemble) {
    const { events, input } = plan.ensemble;
    if ((input === 'mix' || input === 'relay') && (beats.uniformFallback || events.length !== beats.grid.length ||
        events.some((e, i) => e.tMs !== Math.round(beats.grid[i].t * 1000)))) throw Error('合奏起音表已改变，请重新分析');
    return events.map(e => ({ ...e, t: e.tMs / 1000, s: e.strength, sec: secAt(e.tMs / 1000) }));
  }
  const normDensity = (d) => (d === 'half' || d === 'quarter' ? 'beat' : (d || 'beat'));
  // 默认每拍一碰：慢歌也不再自动补半拍（那一下往往没有对应的音）
  const auto = 'beat';
  const b0 = (beats.grid.find(p => p.level === 0 && p.t >= start - 0.03) || { beat: 0 }).beat;
  let ev = [];
  for (const p of beats.grid) {
    if (p.t < start - 0.03 || p.t > end + 0.03) continue;
    const k = secAt(p.t), sec = secs[k];
    const half = sec.half ?? plan.half ?? 0.3, quarter = sec.quarter ?? plan.quarter ?? 0.4;
    const dens = normDensity(sec.density || plan.density || auto);
    const every = sec.every ?? plan.every ?? 1;
    let take;
    if (p.level === 0) take = (dens !== 'onset' || p.s >= 0.15) && (p.beat - b0) % every === 0;
    else if (p.level === 1) take = every === 1 && dens !== 'beatonly' && (dens === 'half' || p.s >= half);
    else take = every === 1 && dens === 'half' && p.s >= quarter;
    if (!take) continue;
    const t = (p.s >= 0.3 && Math.abs(p.tp - p.t) < 0.05 ? p.tp : p.t) + offset;
    ev.push({ t, grid: p.t, s: p.s, lo: p.lo, hi: p.hi, level: p.level, sec: k });
  }
  // 'onset' 密度下空档不超过 2 拍
  const filled = [];
  for (let i = 0; i < ev.length; i++) {
    filled.push(ev[i]);
    if (i + 1 < ev.length && ev[i + 1].t - ev[i].t > beat * 2.2) {
      for (const p of beats.grid) {
        if (p.level === 0 && p.t > ev[i].t + beat * 0.9 && p.t < ev[i + 1].t - beat * 0.9) {
          filled.push({ t: p.t + offset, grid: p.t, s: p.s, lo: p.lo, hi: p.hi, level: 0, sec: secAt(p.t) });
        }
      }
    }
  }
  const minGap = plan.minGap ?? 0.12;
  const minMs = Math.round(minGap * 1000);
  let lastMs = -Infinity;
  ev = filled.sort((a, b) => a.t - b.t).filter(e => {
    const ms = Math.round(e.t * 1000);
    if (ms - lastMs < minMs) return false;
    lastMs = ms;
    return true;
  });
  if (lyrics && lyrics.onsets && plan.vocal !== false) {
    const isCtc = lyrics.align === 'ctc';
    const vmin = plan.vocalMin ?? 0.25;
    const voff = plan.vocalOffset ?? (isCtc ? 0 : 0.015);
    const hold = plan.vocalHold ?? 0.95, guard = plan.vocalGuard ?? 0.27;
    const inWin = (t) => lyrics.windows.some(w => t >= w[0] && t <= w[1]);
    const vq = plan.vocalQuantize ?? (isCtc ? 0 : 0.045), G16 = beats.grid.map(g => g.t);
    // 够强的人声起音都算；弱一点的（被长音盖住的快嘴段落）只要歌词里有字落在它上面也算
    const cand = lyrics.onsets.filter(([t, v, w]) => (v >= vmin || (w && v >= vmin * 0.45)) && inWin(t) && t >= start - 0.03 && t <= end + 0.03)
      .map(([t, v, w]) => {
        // 人声大多唱在十六分音符的格点上（略微抢拍）：离格点不到 45 ms 就落到格点上，和伴奏的拍子对齐；离得远的保持原样
        let tt = t + voff;
        if (vq > 0) {
          let lo = 0, hi = G16.length - 1;
          while (lo < hi) { const m = (lo + hi) >> 1; if (G16[m] < tt) lo = m + 1; else hi = m; }
          const g = lo > 0 && tt - G16[lo - 1] < G16[lo] - tt ? G16[lo - 1] : G16[lo];
          if (Math.abs(g - tt) < vq) tt = g;
        }
        return { t: tt + offset, grid: t, s: Math.min(1, v + (w ? 0.2 : 0)), lo: 0, hi: 0, level: 1, vocal: true };
      });
    // 挨得太近的两个起音留强的那个
    const V = [];
    for (const c of cand.slice().sort((a, b) => b.s - a.s)) if (!V.some(v => Math.abs(Math.round(v.t * 1000) - Math.round(c.t * 1000)) < minMs)) V.push(c);
    V.sort((a, b) => a.t - b.t);
    const covered = (t) => {
      let lo = 0, hi = V.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (V[m].t <= t) lo = m; else hi = m - 1; }
      const a = V[lo], b = V[lo + 1];
      if (a && Math.abs(a.t - t) < guard) return true;
      if (b && Math.abs(b.t - t) < guard) return true;
      return !!(a && b && a.t <= t && b.t - a.t <= hold);
    };
    if (V.length) {
      ev = ev.filter(e => !covered(e.t));
      for (const v of V) { v.sec = secAt(v.t); ev.push(v); }
      ev.sort((a, b) => a.t - b.t);
    }
  }
  // 波形校准工作台手工拖拽过的单点时间覆盖（work/hit_overrides.json）
  const ov = plan.hitOverrides;
  if (ov && Array.isArray(ov.edits) && ov.edits.length) {
    for (const ed of ov.edits) {
      let best = -1, bd = 0.08;
      for (let i = 0; i < ev.length; i++) {
        const d = Math.abs(ev[i].t - ed.orig);
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0 && Number.isFinite(ed.t)) {
        ev[best].t = ed.t;
        ev[best].sec = secAt(ed.t);
      }
    }
    ev.sort((a, b) => a.t - b.t);
  }
  return ev;
}

// ---------- 贴纸采样窗口 / 主题候选纯函数（v3.56 / P2-38，引擎与建台前预取预测共用同一份） ----------
// 禁止预测端另写「哪些段算尾奏 / 哪些段出贴纸」的启发式：两侧必须走这一份代码。
// 窗口口径与下面 decorate 的贴纸采样循环一致：tm 从 T0+0.2 起、步长 every，到 tStick 为止；
// 循环片 tStick = 最后一次碰撞时刻，非循环片 tStick = T1 - 0.5。

/**
 * 算采样窗口。引擎侧传 T0/T1/loop/lastHitT（建成关卡的真实值）；预测侧只拿到 plan/beats，
 * 用 beats.last 近似最后碰撞时刻，T1 取 beats.duration。
 */
export function stickerSamplingWindow({ plan, beats, lastHitT, T0, T1, loop }) {
  const t0 = T0 ?? -(plan?.lead ?? 2.2)
  const lp = loop ?? plan?.loop !== false
  const every = plan?.stickerEvery ?? 1.5
  const t1 = T1 ?? beats?.duration ?? beats?.last ?? 0
  const tStick = lp ? (Number.isFinite(lastHitT) ? lastHitT : t1) : t1 - 0.5
  return { T0: t0, T1: t1, loop: lp, every, tStick }
}

/** 段索引：与 attach 里 lv.secAt 同口径（段 t0 起点比较）；plan.sections 用 t 字段时先归一化成 t0。 */
export function secIndexAt(secs, t) {
  let k = 0
  while (k + 1 < secs.length && secs[k + 1].t0 <= t) k++
  return k
}

/**
 * 窗口内候选主题：某段被采样点命中、且段内主题在清单里有图。
 * 注意：这只覆盖「采样窗口 + 清单过滤」两道闸；落位判据（best.cl ≥ 0.42）依赖几何位置，
 * 离线预测端拿不到，引擎仍可能在落位失败时跳过该主题——候选集合 ⊇ 实际放置集合。
 */
export function candidateThemesInWindow({ T0, tStick, every, secs, manifest }) {
  const out = new Set()
  for (let tm = T0 + 0.2; tm < tStick; tm += every) {
    const sec = secs[secIndexAt(secs, tm)]
    if (!sec) continue
    for (const name of [].concat(sec.stickers || [])) {
      if (manifest?.[name]?.length) out.add(name)
    }
  }
  return [...out]
}

// ---------------------------------------------------------------- 轨道

function makeRail({ E, ve, sp, d, L, shape, r, t0, idx, dropK = 1, vmin2 = 6 }) {
  const vl = Math.hypot(ve[0], ve[1]);
  const te = [ve[0] / vl, ve[1] / vl];
  const phi = (34 + r[0] * 10) * Math.PI / 180;
  const lip = [d * Math.cos(phi), Math.sin(phi)];
  let way;
  if (shape === 'wave') {
    way = [
      { p: E, dir: te },
      { p: [E[0] + d * L * 0.3, E[1] - (1.9 + r[1] * 0.2) * dropK], dir: [d, 0] },
      { p: [E[0] + d * L * 0.6, E[1] - (1.4 + r[2] * 0.15) * dropK], dir: [d, 0] },
      { p: [E[0] + d * L, E[1] - (2.2 + r[3] * 0.3) * dropK], dir: lip },
    ];
  } else {
    way = [{ p: E, dir: te }, { p: [E[0] + d * L, E[1] - (0.8 + r[1] * 0.4) * dropK], dir: lip }];
  }
  const pts = [];
  const NS = 30;
  for (let w = 0; w < way.length - 1; w++) {
    const a = way[w], b = way[w + 1];
    const m = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
    for (let j = w ? 1 : 0; j <= NS; j++) {
      const s = j / NS, s2 = s * s, s3 = s2 * s;
      const h0 = 2 * s3 - 3 * s2 + 1, h1 = s3 - 2 * s2 + s, h2 = -2 * s3 + 3 * s2, h3 = s3 - s2;
      pts.push({
        x: h0 * a.p[0] + h1 * m * a.dir[0] + h2 * b.p[0] + h3 * m * b.dir[0],
        y: h0 * a.p[1] + h1 * m * a.dir[1] + h2 * b.p[1] + h3 * m * b.dir[1],
      });
    }
  }
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b.x - a.x, ty = b.y - a.y;
    const l = Math.hypot(tx, ty);
    tx /= l; ty /= l;
    if (i === 0) { tx = te[0]; ty = te[1]; }
    if (i === n - 1) { tx = lip[0]; ty = lip[1]; }
    const q = pts[i];
    q.tx = tx; q.ty = ty; q.nx = d * ty; q.ny = -d * tx;
    q.v = Math.sqrt(Math.max(sp * sp + 2 * GR * (E[1] - q.y), vmin2));
    if (i === 0) { q.s = 0; q.t = t0; } else {
      const p = pts[i - 1], ds = Math.hypot(q.x - p.x, q.y - p.y);
      q.s = p.s + ds; q.t = p.t + ds / ((p.v + q.v) / 2);
    }
  }
  const e = pts[n - 1];
  return { idx, d, pts, t0, t1: e.t, len: e.s, shape, L, r, exitPos: [e.x, e.y], exitVel: [e.v * lip[0], e.v * lip[1]] };
}

// 找一条滚动时间正好是 Tr 的轨道（对长度二分）
function fitRail(o, Tr, rnd) {
  const r = [rnd(), rnd(), rnd(), rnd()];
  let best = null;
  const order = o.shapes || (o.idx % 2 ? ['wave', 'simple'] : ['simple', 'wave']);
  for (const shape of order) {
    let lo = shape === 'wave' ? 4.6 : 2.2, hi = shape === 'wave' ? 13 : 6.4;
    const time = (L) => { const q = makeRail({ ...o, L, shape, r }); return q.t1 - q.t0; };
    if (time(lo) > Tr || time(hi) < Tr) {
      const L = time(lo) > Tr ? lo : hi, rail = makeRail({ ...o, L, shape, r });
      const err = Math.abs(rail.t1 - rail.t0 - Tr);
      if (!best || err < best.err) best = { rail, err };
      continue;
    }
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (time(m) < Tr) lo = m; else hi = m; }
    const rail = makeRail({ ...o, L: (lo + hi) / 2, shape, r });
    return { rail, err: 0 };
  }
  return best;
}

function railAt(rail, t) {
  const pts = rail.pts;
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].t <= t) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi], f = clamp((t - a.t) / (b.t - a.t || 1), 0, 1);
  return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f];
}

// ---------------------------------------------------------------- 道具的碰撞外形

function setGeom(h) {
  const sh = PROPS[h.prop], s = h.s, tx = h.ny, ty = -h.nx;
  const o = { id: h.id };
  if (sh.kind === 'flat') {
    const hw = sh.rad * s, off = h.off * hw;
    o.x = h.x - h.nx * (R + 0.05) + tx * off;
    o.y = h.y - h.ny * (R + 0.05) + ty * off;
    o.r = hw;
    o.seg = [o.x - tx * hw, o.y - ty * hw, o.x + tx * hw, o.y + ty * hw];
  } else {
    o.x = h.x - h.nx * (R + sh.rad * s);
    o.y = h.y - h.ny * (R + sh.rad * s);
    o.r = sh.rad * s;
  }
  h.cx = o.x; h.cy = o.y; h.cr = o.r;
  return o;
}

function proxy(id, pos, sh, s) {
  const o = { id, x: pos[0], y: pos[1] - R - 0.05, r: sh.rad * s };
  if (sh.kind === 'flat') o.seg = [o.x - o.r, o.y, o.x + o.r, o.y];
  else o.y = pos[1] - R - o.r;
  return o;
}

// ---------------------------------------------------------------- 分球（M1：多球骨架）

// 每颗球的起始位置：链 0（主球）在原点（开场沿轨道滚下来、被挡销拦着）；其余球错开左右站好。
// 起始位置只影响开场那一屏，之后由各球自己的弹道决定，不参与任何判分。
function startPos(k) {
  if (k === 0) return [0, 0];
  const side = k % 2 ? 1 : -1;
  const row = Math.floor((k + 1) / 2);
  return [side * (1.7 + (row - 1) * 1.5), 0.6];
}

/**
 * 分球（一音一球、归属唯一）：返回 [{ id, band, name, color, radius, melody, idx: [事件下标...] }]。
 *
 * · count 档：按时间序第 i 个音归 i % N 号球（道具总数恒等于起音数，N 只改「同时有几颗球在飞」）。
 * · bands 档（plan.ballPlan 由父页面 analyzeBands 产出）：每个起音按**原始起音时间**（ev.grid，未加 offset）
 *   就近匹配某个声部的起音表，命中容差 60ms；匹配不到（平滑/量化漂移）退到「时间最近」，再不行归 0 号——
 *   **任何情况下都不丢音**（覆盖恒 100%），也不会让一个音归两颗球。
 * · 旋律球（melody=true）排到 0 号：链 0 独占轨道、开场轨道与挡销都给它。
 * · 某个声部 0 个音 → 该球不创建（不摆空球）。
 */
export function splitBalls(plan, ev) {
  if (plan.ensemble) {
    if (!Array.isArray(plan.ensemble.tracks) || plan.ensemble.tracks.length > 4)
      throw Error('当前最多展示四轨，请先分组或选择轨道');
    const specs = plan.ensemble.tracks.map(track => ({ ...track, idx: [], radius: 1,
      band: track.order, melody: track.trackId === 'lead' }));
    const ids = new Set();
    ev.forEach((e, i) => {
      const sp = specs.find(b => b.trackId === e.trackId);
      if (!sp || ids.has(e.eventId) || (i && e.t < ev[i - 1].t) || ev[sp.idx.at(-1)]?.t === e.t)
        throw Error('合奏轨道或事件编号不合法');
      ids.add(e.eventId);
      sp.idx.push(i);
    });
    return specs.filter(sp => sp.idx.length).map((sp, id) => ({ ...sp, id }));
  }
  const nRaw = Number(plan.balls);
  const N = clamp(Math.round(Number.isFinite(nRaw) && nRaw > 0 ? nRaw : 1), 1, 6);
  const bp = plan.split === 'bands' && Array.isArray(plan.ballPlan)
    ? plan.ballPlan.filter((b) => b && Array.isArray(b.onsets)).slice(0, 6)
    : [];
  const mk = (b, k) => ({
    id: k,
    band: Number.isFinite(Number(b.band)) ? Number(b.band) : k,
    name: b.name || `${k + 1}号球`,
    color: b.color || null,
    radius: clamp(Number(b.radius) || 1, 0.6, 1.4),
    melody: !!b.melody,
    idx: [],
  });
  let specs;
  if (bp.length) {
    specs = bp.map((b, k) => ({ ...mk(b, k), onsets: b.onsets.map((v) => (typeof v === 'number' ? v : Number(v && v.t))).filter(Number.isFinite) }));
    // 旋律球排第一（链 0）：球序只决定「谁是主球」，不改变归属
    specs.sort((a, b) => (b.melody ? 1 : 0) - (a.melody ? 1 : 0) || a.band - b.band);
    specs.forEach((s, k) => { s.id = k; });
    for (let i = 0; i < ev.length; i++) {
      const t = Number.isFinite(ev[i].grid) ? ev[i].grid : ev[i].t;
      let hit = -1, hd = 0.06;
      for (let k = 0; k < specs.length; k++) {
        for (const o of specs[k].onsets) { const d = Math.abs(o - t); if (d <= hd) { hd = d; hit = k; } }
      }
      if (hit < 0) {          // 兜底：时间最近（不许漏音）
        let bd = 1e9;
        for (let k = 0; k < specs.length; k++) {
          for (const o of specs[k].onsets) { const d = Math.abs(o - t); if (d < bd) { bd = d; hit = k; } }
        }
      }
      specs[Math.max(0, hit)].idx.push(i);
    }
    specs = specs.filter((s) => s.idx.length);
    if (!specs.length) specs = [{ ...mk({}, 0), onsets: [], idx: ev.map((_, i) => i) }];
    specs.sort((a, b) => (b.melody ? 1 : 0) - (a.melody ? 1 : 0));
    specs.forEach((s, k) => { s.id = k; });
  } else {
    specs = Array.from({ length: N }, (_, k) => ({ ...mk({}, k), idx: [] }));
    for (let i = 0; i < ev.length; i++) specs[i % N].idx.push(i);
    specs = specs.filter((s) => s.idx.length);
    specs.forEach((s, k) => { s.id = k; });
  }
  return specs;
}

// ---------------------------------------------------------------- 生成

// Non-overlapping lanes bound the swept volumes even during entry, support
// and free fall. All positions are evaluated from stage time, never integrated
// from the previously rendered frame.
const easeLane = u => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
function lastAt(list, t, key) {
  let lo = -1, hi = list.length;
  while (hi > lo + 1) {
    const m = (lo + hi) >> 1;
    if (list[m][key] <= t) lo = m; else hi = m;
  }
  return lo;
}
// The wall is stationary. This descending reference is only a camera path
// and a way to assign world heights once. Each lane needs headroom for
// the ball below the previous shelf, including on 120 ms runs.
const SHELF_GAP = 1.4;
function wallPath(lives, events) {
  const spans = [];
  for (const l of lives.slice().sort((a,b) => a.start - b.start)) {
    const prev = spans.at(-1);
    if (prev && prev.end >= l.start) prev.end = Math.max(prev.end, l.end);
    else spans.push({ start: l.start, end: l.end });
  }
  const path = [], last = new Map();
  let y = 0, i = 0;
  for (const {start,end} of spans) {
    path.push({ t: start, y });
    while (i < events.length && events[i].t < end) {
      const t = events[i].t;
      y -= 2.2 * (t - Math.max(path.at(-1).t, events[0].t));
      let j = i;
      while (j < events.length && events[j].t === t) {
        y = Math.min(y, (last.get(events[j++].trackId) ?? Infinity) - SHELF_GAP);
      }
      while (i < j) last.set(events[i++].trackId, y);
      path.push({ t, y });
    }
    y -= 2.2 * (end - path.at(-1).t);
    path.push({ t: end, y });
  }
  return path;
}
function ensembleWall(path, t) {
  const i = lastAt(path, t, 't');
  if (i < 0) return path[0].y;
  const a = path[i], b = path[i + 1];
  return b ? a.y + (b.y - a.y) * (t - a.t) / (b.t - a.t) : a.y;
}

// Pick a route once, in wall space. Short runs can continue in the same
// direction. At the lane boundary the next attack turns the ball back in.
function ensembleRoute(life, hits, lane, swing, rnd, Y, d0) {
  let side = rnd() < .5 ? d0 : -d0;
  let x = side * (.5 + .48 * rnd()), y = Infinity;
  let turns = 0, continuing = false;
  for (const [j, id] of life.hitIds.entries()) {
    const h = hits[id];
    if (j) {
      const prev = hits[life.hitIds[j - 1]];
      const dt = h.t - prev.t;
      const stride = clamp(dt * 2.5, .35, 1);
      if (!continuing && (side * x > .48 || (side * x > -.25 && rnd() < .32))) {
        side *= -1;
        turns++;
      }
      const target = .55 + .42 * rnd();
      // Break a run of alternating rebounds with a two-hop traverse.
      const carry = !continuing && (rnd() < .32 || turns >= 4) && side * x < -.35;
      continuing = carry;
      if (carry) turns = 0;
      const step = carry ? .38 + .43 * rnd() : target - side * x;
      x += side * Math.min(step, stride * (1.32 + .68 * prev.acc));
    }
    h.x = lane + x * swing;
    // Independent heights break the ladder pattern. Maintain the vertical
    // clearance even when another voice forces the wall down in a hurry.
    y = Math.min(y - SHELF_GAP, Y(h.t) + (rnd() - .5) * .76);
    h.y = y;
  }
  const first = hits[life.hitIds[0]];
  life.entryX = lane - Math.sign(first.x - lane) * swing * (.35 + .6 * rnd());
  life.entryY = Y(life.start) + (life.opening ? 1.26 : 9);
  life.exitX = lane - Math.sign(hits[life.hitIds.at(-1)].x - lane) * swing * .64;
}

// Arc is half g·dt². Use the original ball's gravity in the playable range.
// For tight subdivisions and sustained notes, retime the parabola as a whole
// to keep a visible takeoff and an in-frame apex. No mid-flight easing in XY.
function ensembleFlights(life, hits, cup, Y) {
  const entry = life.first - life.start;
  const first = hits[life.hitIds[0]];
  let vxIn = (first.x - life.entryX) / entry;
  let vyIn = 2 * (first.y - life.entryY) / entry;
  return life.hitIds.map((id, j) => {
    const h = hits[id], next = hits[life.hitIds[j + 1]];
    const landing = !next && cup.lifeId === life.lifeId;
    const end = next ? next.t : landing ? cup.tLand : life.release;
    const dt = end - h.t;
    const dx = (next ? next.x : life.exitX) - h.x;
    const endY = next ? next.y : landing ? cup.y + R : Math.min(h.y, Y(end));
    const dy = endY - h.y;
    const coast = dt > 2.1 || dy < -5.5;
    const exiting = !next && !landing;
    const minArc = exiting ? 1.4 * dt - dy : Math.max(2.65, .22 - 1.48 * dy);
    const maxArc = 8 + 1.8 * h.acc + 1.1 * h.r2;
    const arc = coast ? 0 : clamp(.5 * G * dt * dt, minArc, maxArc);
    const vx = dx / (exiting ? life.end - h.t : dt);
    const vy = coast ? 6 : (dy + arc) / dt;
    // The same frictionless impulse construction as the original solo
    // solver: the tangent velocity survives, the normal component flips.
    const ax = vx - vxIn, ay = vy - vyIn;
    const impulse = Math.hypot(ax, ay);
    h.vin = [vxIn, vyIn];
    h.vout = [vx, vy];
    h.nx = ax / impulse;
    h.ny = ay / impulse;
    h.dir = Math.sign(vx);
    // Centre the support under the contact, leaving room for both pins.
    h.off = clamp(.42 * h.nx / (h.ny * PROPS[h.prop].rad * h.s), -.58, .58);
    vxIn = vx;
    vyIn = coast ? -10 : (dy - arc) / dt;
    return { id, t: h.t, end, vx, vy, arc, coast, landing, exiting, endY };
  });
}

function generateEnsemble(plan, ev, beats, seed, d0, items) {
  const specs = splitBalls(plan, ev), rnd = mulberry32(seed);
  const lives = plan.ensemble.lives.map(l => ({
    ...l, start: l.enterMs / 1000, first: l.firstHitMs / 1000,
    release: l.releaseMs / 1000, end: l.exitMs / 1000,
  }));
  const windows = wallPath(lives, ev);
  const Y = t => ensembleWall(windows, t);
  const hits = new Array(ev.length), groups = [], obst = [], smp = [];
  // Keep entire flights disjoint, including both ends of an inclined plate.
  const pitch = [0, 0, 2.62, 1.86, 1.44][specs.length];
  const swing = [0, 1.86, .81, .48, .30][specs.length];
  const barScale = [0, 1, .83, .65, .5][specs.length];
  const firstOfSec = new Map();
  ev.forEach((e, i) => { if (!firstOfSec.has(e.sec)) firstOfSec.set(e.sec, i); });
  const propOf = (i) => {
    const sec = plan.sections[ev[i].sec];
    const list = Array.isArray(sec.prop) ? sec.prop : [sec.prop || 'bar'];
    return list[(i - firstOfSec.get(ev[i].sec)) % list.length];
  };
  const balls = specs.map((sp, k) => {
    const lane = (k - (specs.length - 1) / 2) * pitch;
    const own = lives.filter(l => l.trackId === sp.trackId);
    const indices = new Map(own.map(l => [l.lifeId, l]));
    const hs = sp.idx.map(i => {
      const e = ev[i], life = indices.get(e.lifeId);
      if (!life || e.t < life.first || e.t >= life.release) throw Error('合奏事件与出场区间不匹配');
      (life.hitIds ||= []).push(i);
      // 碰撞目标只用原版（v1）分段道具：按段内事件顺序轮换 sec.prop，不再强制多球固定 bar 挡板。
      const prop = propOf(i), sh = PROPS[prop] || PROPS.bar;
      const h = hits[i] = {
        id: i, eventId: e.eventId, lifeId: e.lifeId, t: e.t, sec: e.sec, ball: k,
        acc: e.s, prop,
        s: clamp((sp.melody ? .82 : 1.08) * barScale, sh.smin, 1),
        r1: rnd(), r2: rnd(), color: sp.color,
      };
      return h;
    });
    for (const l of own) ensembleRoute(l, hits, lane, swing, rnd, Y, d0);
    return { ...sp, lane, lives: own, hits: hs, n: hs.length };
  });
  for (const h of hits) {
    const tMs = Math.round(h.t * 1000);
    if (groups.at(-1)?.tMs !== tMs) groups.push({ tMs, hitIds: [], acc: 0 });
    const group = groups.at(-1);
    h.group = groups.length - 1;
    group.hitIds.push(h.id);
    group.acc = Math.max(group.acc, h.acc);
  }
  const finale = hits[groups.at(-1).hitIds[0]];
  const last = lives.find(l => l.lifeId === finale.lifeId);
  const tLand = last.release + .42;
  const cup = { x: last.exitX, y: Y(tLand) - 1.7 - R, tLand, lifeId: last.lifeId, ball: finale.ball };
  for (const b of balls) {
    for (const l of b.lives) l.segments = ensembleFlights(l, hits, cup, Y);
    b.segs = b.lives.flatMap(l => l.segments);
  }
  for (const h of hits) {
    obst.push(setGeom(h));
    // 原版道具外形（板类/圆类/图片立牌）的横向占位：道具中心到接触点的偏移 + 自身半径余量。
    h.reach = Math.abs(h.cx - h.x) + h.cr + 0.25 * Math.abs(h.nx);
  }
  const lv = {
    seed, d0, T0: -(plan.lead ?? 2.2), T1: Math.max(beats.duration, tLand + 1.25, ...lives.map(l => l.end + .3)),
    beat: 60 / beats.bpm, hits, hitGroups: groups, windows, balls, ballCount: balls.length, segs: balls[0].segs,
    rails: [], gate: null, loop: null, cup, items, obst, smp, split: 'ensemble',
    ensemble: { input: plan.ensemble.input, tracks: balls.length, lives: lives.length, events: hits.length,
      groups: groups.length, unisons: groups.filter(g => g.hitIds.length > 1).length },
    pen: 0, penCross: 0, soft: 0, violations: 0,
  };
  attachEnsemble(lv);
  // The lane bound covers all t. Sample the path separately to reserve
  // lettering space, including the incoming and outgoing portions.
  for (const b of balls) {
    for (const other of balls) if (other !== b) {
      const reach = Math.max(...other.hits.map(h => Math.abs(h.x - other.lane) + h.reach));
      if (Math.abs(other.lane - b.lane) < reach + R + swing) lv.penCross++;
    }
    for (const l of b.lives) for (let t = l.start; t < l.end; t += 1/30) {
      const p = b.sampleAt(t);
      if (p) smp.push({ x: p.x, y: p.y, a: p.id, b: p.id });
    }
  }
  lv.violations = lv.penCross;
  return lv;
}

function attachEnsemble(lv) {
  const { hits, cup, balls } = lv;
  const Y = t => ensembleWall(lv.windows, t);
  lv.wallAt = Y;
  for (const b of balls) {
    b.sampleAt = t => {
      const l = b.lives[lastAt(b.lives, t, 'start')];
      if (!l || t >= l.end) return null;
      const first = hits[l.hitIds[0]];
      const clear = R + .14;
      let phase = 'enter', x, y, z = ZB, id = first.id;
      if (t < l.first) {
        const u = (t - l.start) / (l.first - l.start);
        x = l.entryX + (first.x - l.entryX) * u;
        y = first.y + (l.entryY - first.y) * (1 - u * u);
        z += clear * easeLane((y - first.y) / .48);
      } else {
        const seg = l.segments[lastAt(l.segments, t, 't')], h = hits[seg.id];
        id = h.id;
        const dt = seg.end - h.t, elapsed = Math.min(t, seg.end) - h.t;
        const u = elapsed / dt;
        phase = t >= l.release ? 'exit' : 'flight';
        x = h.x + seg.vx * (seg.landing ? elapsed : t - h.t);
        y = h.y + seg.vy * elapsed - seg.arc * u * u;
        if (seg.coast) {
          // A voice can sustain while the other descends many floors.
          // Clear the lip, coast in front of the wall and rejoin the
          // approach without adding a contact to the audio timeline.
          const back = dt - elapsed, blend = Math.min(.48, dt * .45);
          // One broad arc relative to the moving frame, not a stationary
          // ball or a succession of extra bounces during a long sustain.
          const cruise = Y(t) + .54 + (5.4 + 1.6 * h.acc) * u * (1 - u);
          y += (cruise - y) * easeLane(elapsed / blend);
          y += (seg.endY + 10 * back - y) * easeLane(1 - back / blend);
        }
        // Move out in depth as the ball rises, then stay in front of the
        // bracket until the final descent. Never translate the shelf.
        const lift = easeLane(Math.max(elapsed / .14, u / .24, (y - h.y) / .48));
        const approach = seg.exiting ? 1 : easeLane((y - seg.endY) / .48);
        z += clear * lift * approach;
        if (t >= seg.end && seg.exiting) {
          const fall = t - seg.end;
          y -= (seg.coast ? 10 : 2 * seg.arc / dt - seg.vy) * fall + 13 * (fall / (l.end - seg.end)) ** 2;
        }
      }
      const active = b.activeSpans[lastAt(b.activeSpans, t * 1000, 'startMs')];
      const sounding = !!active && t * 1000 < active.endMs;
      const energy = sounding ? (b.envelope[Math.floor(t * 10)] ?? 70) / 100 : 0;
      return { x, y, z, phase, id, lifeId: l.lifeId, energy, spin: (l.entryX - x) / R };
    };
    b.posAt = t => { const p = b.sampleAt(t); return p ? [p.x, p.y] : [b.lane, Y(t) + 20]; };
    b.spinAt = t => b.sampleAt(t)?.spin ?? 0;
  }
  lv.posAt = balls[0].posAt;
  lv.spinAt = balls[0].spinAt;
  lv.hitBefore = t => lastAt(hits, t, 't');
  lv.groupAt = t => lv.hitGroups[hits[lv.hitBefore(t)]?.group];
  lv.secAt = t => Math.max(0, lastAt(lv.secs, t, 't0'));
  // Each lane envelope includes all possible landings, approach bars
  // and flights. Its extent is constant during a phrase so dense runs do
  // not pan the lens back and forth. Fade the envelope, never chase exits.
  const bounds = balls.map(b => Math.max(...b.hits.map(h => Math.abs(h.x - b.lane) + Math.max(h.reach, R))));
  lv.framingAt = t => {
    let left = 0, right = 0, lo = 0, hi = 0;
    for (const b of balls) {
      const i = lastAt(b.lives, t + .6, 'start');
      const l = b.lives[i];
      if (!l) continue;
      const weight = easeLane((t + .6 - l.start) / .6) * (1 - easeLane((t - l.release) / .85));
      left = Math.min(left, b.lane * weight);
      right = Math.max(right, b.lane * weight);
      lo = Math.min(lo, (b.lane - bounds[b.id]) * weight);
      hi = Math.max(hi, (b.lane + bounds[b.id]) * weight);
    }
    const x = (left + right) * .72;
    // Keep a margin for pitch, yaw and the outer edge of a contact.
    const reach = Math.max(hi - x, x - lo);
    const punchScale = 1 - .75 * easeLane((reach - 2.35) / .45);
    const distance = .91 + .09 * easeLane((reach - 1.55) / .8)
      + .14 * easeLane((reach - 2.38) / .46);
    return { x, y: Y(t), distance, punchScale };
  };
  lv.camAt = t => { const f = lv.framingAt(t); return [f.x, f.y]; };
  return lv;
}

function generate(plan, ev, beats, seed, d0, items) {
  if (plan.ensemble) return generateEnsemble(plan, ev, beats, seed, d0, items);
  let rnd = mulberry32(seed);
  const secs = plan.sections;
  const S = secs.length;
  const beat = 60 / beats.bpm;
  const T0 = -(plan.lead ?? 2.2);
  const specs = splitBalls(plan, ev);
  const NB = specs.length;
  // 多球首尾闭合要每颗球都回到各自起点，第一版不做：N ≥ 2 走淡入淡出（循环只在单球时开）
  const loopOn = plan.loop !== false && NB === 1;
  const lp = (typeof plan.loop === 'object' && plan.loop) || {};
  const hits = [], rails = [], obst = [], smp = [];
  const segsAll = specs.map(() => []);
  let soft = 0, gate = null;
  // 每颗球一个状态机：各自 pos / vin / t / d / xc / dPrev / run / prevDur；
  // 道具池、轨迹池仍然共享（互相排斥、互不误撞）
  const st = specs.map((sp, k) => {
    const p0 = startPos(k);
    return {
      k, idx: sp.idx, cur: -1, pos: p0.slice(), d: k === 0 ? d0 : (k % 2 ? -d0 : d0),
      vin: [0, 0], t: T0, xc: p0[0], dPrev: 9, run: 1, prevDur: D2, out: false,
    };
  });
  // 同球相邻对：歌词横带、飞行落点都按「同一颗球相邻两跳」算（跨球之间没有球经过，不能让横带）
  const nextOfBall = new Array(ev.length).fill(-1);
  const prevOfBall = new Array(ev.length).fill(-1);
  for (const s of st) for (let q = 0; q < s.idx.length; q++) {
    const a = s.idx[q];
    ev[a].ball = s.k;
    if (q) { prevOfBall[a] = s.idx[q - 1]; nextOfBall[s.idx[q - 1]] = a; }
  }
  const landBall = Math.max(0, st.findIndex((s) => s.idx[s.idx.length - 1] === ev.length - 1));

  const first = Array(S).fill(-1), last = Array(S).fill(-1);
  ev.forEach((e, i) => { if (first[e.sec] < 0) first[e.sec] = i; last[e.sec] = i; });
  const order = [];
  for (let k = 0; k < S; k++) if (first[k] >= 0) order.push(k);
  const propOf = (i) => {
    const sec = secs[ev[i].sec], list = Array.isArray(sec.prop) ? sec.prop : [sec.prop || 'bar'];
    return list[(i - first[ev[i].sec]) % list.length];
  };

  // 墙上的歌词：每一句在球的路线上挑一次飞行，把这一跳的落差加大，上下两个道具之间空出一条横带写字
  const bandAt = new Map();
  if (items) {
    let used = -1, nCta = 0, lastCta = -1e9;
    const railSpans = [];
    for (let i = 0; i + 1 < ev.length; i++) if (i === last[ev[i].sec] && secs[ev[i + 1].sec].rail) railSpans.push([ev[i].t, ev[i + 1].t]);
    // 只有「同一颗球相邻的两跳」才能给歌词让横带：跨球的两次碰撞之间没有球经过
    const normal = (i) => {
      const j = nextOfBall[i];
      if (j < 0) return false;
      if (k0InSection(i) && ev[i].sec !== ev[j].sec && secs[ev[j].sec].rail) return false;
      return true;
    };
    const k0InSection = (i) => ev[i].ball === 0 && (prevOfBall[i] < 0 || ev[prevOfBall[i]].sec !== ev[i].sec);
    for (const it of items) {
      const T = it.t1 - it.t0, tc = it.t0 + clamp(0.5 * T - 0.2, 0.3, 2.0);      // 字在画面里大约能待 4.5 s：让球在这一句唱到一半时经过它
      let best = null;
      // 歌词要踩着唱的时间；“记得点赞”这类提示早一点晚一点都行，在它那一格时间里挑落差最宽敞的一跳（和上一条至少隔 4.5 s）
      const cta = it.kind === 'cta';
      const tLo = cta ? Math.max(it.t0 + 0.3, lastCta + 4.5) : it.t0 - 0.3, tHi = cta ? it.tMax : it.t0 + Math.min(Math.max(0.65 * T, 1.3), 2.1);
      for (let i = used + 1; i < ev.length - 1; i++) {
        const t = ev[i].t;
        if (t < tLo) continue;
        if (t > tHi) break;      // 再晚的话，开唱时字还在画面下沿外面
        if (!normal(i)) continue;
        const j = nextOfBall[i];
        const dt = ev[j].t - t;
        if (dt < 0.36 || dt > 1.0) continue;
        const cap = 0.5 * G * dt * dt + 2.2 * dt;                    // 这一跳最多能落多少：允许球被挡板斜着往下拨出去（向下不超过 2.2）
        const allow = PROPS[propOf(i)].kind === 'round' ? 1.15 : 0.95; // 上面那个道具自己占掉的高度（板类会斜着）
        const fit = Math.min(1, (cap - allow - 0.45) / it.h);
        if (fit < (it.kind === 'cta' ? 0.85 : 0.6)) continue;
        // 轨道前后镜头要横着摇很远，字会被甩出画面：尽量别把字放在那附近（“记得点赞”这类提示干脆不放）
        const nearRail = railSpans.some(([a, b]) => t > a - 2.4 && t < b + 1.0);
        if (nearRail && it.kind === 'cta') continue;
        const score = cta ? fit * 1.2 - Math.abs(t - (it.t0 + 0.3 + it.tMax) / 2) / 6 : fit * 1.2 - Math.abs(t - tc) / 0.6 - (nearRail ? 1.6 : 0);
        if (!best || score > best.score) best = { i, score, need: Math.min(cap, it.h + allow + 0.45) };
      }
      if (best) { bandAt.set(best.i, best.need); used = best.i; it.hit = best.i; it.hitNext = nextOfBall[best.i]; }
      if (best && cta) {      // 点赞、关注轮着写：按真正写上墙的顺序轮
        const tp = Math.max(ev[best.i].t - 1.3, it.t0);
        lastCta = ev[best.i].t;
        it.rows = [{ text: it.alts[nCta++ % it.alts.length], t: tp }]; it.t0 = tp; it.t1 = tp + 3.2;
      }
    }
  }

  // 不改变旧版每跳 9 点的统计。多球另按路程采样，包含端点、入场和滑轨。
  // 最大道具半径 0.56，含板厚和球半径仍小于 1。按 y 分桶只需查相邻三行。
  // 记录每次追加到的桶，段落重试时按相反顺序撤销，避免复用失败布局的点。
  const pathLog = [], rows = new Map();
  const track = (k, x, y) => {
    const row = Math.floor(y);
    if (!rows.has(row)) rows.set(row, []);
    const bucket = rows.get(row);
    bucket.push({ k, x, y });
    pathLog.push(bucket);
  };
  // 抛物线的速度上界取两端较大值，每步最多移动 0.1。预留 0.05 的半步余量。
  const clearance = R * 0.9 + 0.05;
  const stepsFor = (v, dt) => {
    const speed = Math.hypot(v[0], Math.max(Math.abs(v[1]), Math.abs(v[1] - G * dt)));
    return Math.max(10, Math.ceil(dt * speed / 0.1));
  };
  const crosses = (o, k) => {
    for (let row = Math.floor(o.y) - 1; row <= Math.floor(o.y) + 1; row++) {
      const pts = rows.get(row);
      if (!pts) continue;
      for (const p of pts) {
        if (p.k !== k && Math.abs(o.x - p.x) < 1 && surfDist(o, p.x, p.y) < clearance) return true;
      }
    }
    return false;
  };
  const addFlight = (k, t0, dt, p, v, a, b) => {
    segsAll[k].push({ kind: 0, t0, t1: t0 + dt, x: p[0], y: p[1], vx: v[0], vy: v[1] });
    if (NB > 1) {
      const n = stepsFor(v, dt);
      for (let j = 0; j <= n; j++) {
        const t = dt * j / n;
        track(k, p[0] + v[0] * t, p[1] + v[1] * t - 0.5 * G * t * t);
      }
    }
    for (let j = 1; j <= 9; j++) {
      const s = dt * j / 10;
      smp.push({ x: p[0] + v[0] * s, y: p[1] + v[1] * s - 0.5 * G * s * s, a, b });
    }
  };
  const pathHits = (p, v, dt, a) => {
    let c = 0;
    const q0 = Math.max(0, obst.length - 140);
    if (NB > 1) {
      // 先排除飞行包围盒外的道具。跨球按路程细查，同球沿用九点采样。
      const x1 = p[0] + v[0] * dt, y1 = p[1] + (v[1] - G * dt * 0.5) * dt;
      const xLo = Math.min(p[0], x1) - 1, xHi = Math.max(p[0], x1) + 1;
      const yLo = Math.min(p[1], y1) - 1, yHi = p[1] + Math.max(0, v[1]) ** 2 / (2 * G) + 1;
      const n = stepsFor(v, dt);
      for (let q = obst.length - 1; q >= q0; q--) {
        const o = obst[q];
        if (o.id === a || o.x < xLo || o.x > xHi || o.y < yLo || o.y > yHi) continue;
        const foreign = o.id >= 0 && ev[o.id].ball !== ev[a].ball;
        const steps = foreign ? n : 10;
        for (let j = 1; j < steps; j++) {
          const t = dt * j / steps, x = p[0] + v[0] * t, y = p[1] + (v[1] - G * t * 0.5) * t;
          if (Math.abs(o.x - x) < 1 && Math.abs(o.y - y) < 1 && surfDist(o, x, y) < (foreign ? clearance : R * 0.95)) {
            c += foreign ? 4 : 1;
            break;
          }
        }
      }
      return c;
    }
    for (let j = 1; j <= 9; j++) {
      const s = dt * j / 10, x = p[0] + v[0] * s, y = p[1] + v[1] * s - 0.5 * G * s * s;
      for (let q = obst.length - 1; q >= q0; q--) {
        const o = obst[q];
        if (o.id !== a && surfDist(o, x, y) < R * 0.95) { c++; break; }
      }
    }
    return c;
  };
  const spotHits = (o, a) => {
    let c = 0;
    const q0 = Math.max(0, obst.length - 140), s0 = Math.max(0, smp.length - 1400);
    for (let q = obst.length - 1; q >= q0; q--) {
      const b = obst[q];
      if (b.id !== a && Math.hypot(o.x - b.x, o.y - b.y) < (o.r + b.r) * 0.95 + 0.04) c++;
    }
    for (let q = smp.length - 1; q >= s0; q--) {
      if (Math.abs(o.x - smp[q].x) < 2 && Math.abs(o.y - smp[q].y) < 2 && surfDist(o, smp[q].x, smp[q].y) < R * 0.95) { c++; break; }
    }
    return c;
  };
  const sizeFor = (sh, dist) => clamp((dist - 0.07) / (2 * sh.rad), sh.smin, 1);

  const addRail = (k, rail, rid) => {
    rails.push(rail);
    segsAll[k].push({ kind: 1, t0: rail.t0, t1: rail.t1, rail: rails.length - 1 });
    rail.pts.forEach((q, j) => {
      if (NB > 1) track(k, q.x, q.y);
      if (j % 3) return;
      obst.push({ id: rid, x: q.x + q.nx * 0.3, y: q.y + q.ny * 0.3, r: 0.1 });
      smp.push({ x: q.x, y: q.y, a: rid, b: rid });
    });
  };

  // 一段 = 这一段里所有球按全局时间序各走一步；版间擅长/重试把**所有球**的状态一起回滚
  const genSection = (oi, attempt) => {
    const kSec = order[oi], sec = secs[kSec];
    let bad = 0;
    const i0 = first[kSec], i1 = last[kSec];
    const P = { ...STYLES[propOf(i0)], ...(sec.style || {}) };
    const rid = -2 - kSec;
    for (const s of st) { s.dPrev = 9; s.run = 1; s.prevDur = D2; }

    for (let i = i0; i <= i1; i++) {
      const s = st[ev[i].ball], e = ev[i];
      s.cur++;
      const id = i, prop = propOf(i), sh = PROPS[prop];
      const j = nextOfBall[i];
      const isLastOfBall = j < 0;
      const final = i === ev.length - 1;
      const dirIn = Math.sign(s.vin[0]) || s.d;
      const gap = e.t - s.t;                 // 距这颗球上一次落到道具（或开场）有多久
      s.t = e.t;

      // ① 到点前的路：开场轨道（链 0）/ 段落轨道（只给链 0）/ 这颗球第一次露面时的入画飞行
      const prevId = prevOfBall[i];
      const firstOfBallInSec = prevId < 0 || ev[prevId].sec !== kSec;
      let arrived = false;
      if (s.k === 0 && s.cur === 0 && kSec === 0) {
        // 开场：球被一根小挡销拦在轨道口（这时候看标题），挡销缩回去，球从静止滚下来
        const Tr = e.t - D2 - T0;
        const o = { E: s.pos, ve: [s.d * 0.9, -0.5], sp: 0, d: s.d, t0: T0, idx: 0, dropK: 0.6, vmin2: 0.5, shapes: ['simple'] };
        let fit = fitRail(o, Math.min(Tr, plan.introRoll ?? 1.3), rnd);
        const hold = Tr - (fit.rail.t1 - fit.rail.t0);
        if (hold > 1e-3) {
          segsAll[0].push({ kind: 2, t0: T0, t1: T0 + hold, x: s.pos[0], y: s.pos[1] });
          fit = { rail: makeRail({ ...o, t0: T0 + hold, L: fit.rail.L, shape: fit.rail.shape, r: fit.rail.r }) };
          const n = Math.hypot(0.9, 0.5);
          gate = { x: s.pos[0] + s.d * 0.9 / n * (R + 0.07), y: s.pos[1] - 0.5 / n * (R + 0.07), t: T0 + hold };
        }
        const rail = fit.rail;
        rail.sec = kSec;
        addRail(0, rail, rid);
        const dExit = e.t - rail.t1;           // 轨道时间有误差时由出口飞行时间吸收
        if (dExit < 0.3 || dExit > 0.75) bad += 3;
        s.t = rail.t1;
        addFlight(0, s.t, dExit, rail.exitPos, rail.exitVel, rid, id);
        s.pos = [rail.exitPos[0] + rail.exitVel[0] * dExit, rail.exitPos[1] + rail.exitVel[1] * dExit - 0.5 * G * dExit * dExit];
        s.vin = [rail.exitVel[0], rail.exitVel[1] - G * dExit];
        s.t = e.t;
        s.xc = s.pos[0] - s.d * P.W * 0.4;
        s.prevDur = dExit;
        obst.push(proxy(id, s.pos, sh, 1));
        bad += spotHits(obst[obst.length - 1], id) ? 1 : 0;
        arrived = true;
      } else if (s.k === 0 && s.cur > 0 && firstOfBallInSec && sec.rail && gap > D2 + 0.45 && gap < 6) {
        // 段落轨道：只有链 0 允许（其余球在轨道段照常砸音：v3.112 砍掉的轨道视觉靠多球救回来）
        const Tr = gap - D2;
        const fit = fitRail({ E: s.pos, ve: [s.d * ENTRY[0], ENTRY[1]], sp: Math.hypot(ENTRY[0], ENTRY[1]), d: s.d, t0: s.t - gap, idx: rails.length }, Tr, rnd);
        const rail = fit.rail;
        rail.sec = kSec;
        addRail(0, rail, rid);
        const dExit = e.t - rail.t1;
        if (dExit < 0.3 || dExit > 0.75) bad += 3;
        s.t = rail.t1;
        addFlight(0, s.t, dExit, rail.exitPos, rail.exitVel, rid, id);
        s.pos = [rail.exitPos[0] + rail.exitVel[0] * dExit, rail.exitPos[1] + rail.exitVel[1] * dExit - 0.5 * G * dExit * dExit];
        s.vin = [rail.exitVel[0], rail.exitVel[1] - G * dExit];
        s.t = e.t;
        s.xc = s.pos[0] - s.d * P.W * 0.4;
        s.prevDur = dExit;
        obst.push(proxy(id, s.pos, sh, 1));
        bad += spotHits(obst[obst.length - 1], id) ? 1 : 0;
        arrived = true;
      } else if (s.cur === 0 || gap > (NB > 1 ? 1.2 : 3.2)) {
        // 这颗球第一次露面（或距上一次碰撞太久，多球按声部分配时某颗球可能静默好几秒）：
        // 先在原地静止、再飞向这一拍——不凭空出现在半空，也不把一条抛物线拉成 6 秒把球甩出画面。
        // N=1 保持旧口径（阈值 3.2 / 入画 1.4s），单球成片逐点一致。
        const maxFly = NB > 1 ? 0.9 : 1.4;
        const dt1 = clamp(s.cur === 0 ? gap : Math.min(gap, maxFly), 0.35, maxFly);
        const rest = gap - dt1;
        if (rest > 1e-3) segsAll[s.k].push({ kind: 2, t0: s.t - gap, t1: s.t - dt1, x: s.pos[0], y: s.pos[1] });
        // 入画那一段也挑一条不穿别人道具的路（原来只有一段固定弹道，多球后别人可能已经在墙上摆好了东西）
        let pick = null;
        // 重试时在同样安全的入场路线间按种子换位，给后面的球留出空间。
        const vary = NB > 1 && attempt > 0;
        for (const dd of [dirIn, -dirIn]) {
          for (const dx of (vary ? [1.5, 2.1, 1.1, 0.6, 2.7] : [1.5, 2.1, 1.1])) {
            for (const drop of [1.0, 1.5, 0.6]) {
              const cvx = dd * dx / dt1, cvy = (-drop + 0.5 * G * dt1 * dt1) / dt1;
              let hitsN = pathHits(s.pos, [cvx, cvy], dt1, id);
              if (NB > 1) {
                const end = proxy(id, [s.pos[0] + dd * dx, s.pos[1] - drop], sh, 1);
                hitsN += spotHits(end, id) + Number(crosses(end, s.k));
              }
              const cost = hitsN * 100 + (vary ? rnd() : (dd !== dirIn ? 6 : 0) + Math.abs(dx - 1.5) + Math.abs(drop - 1.0));
              if (!pick || cost < pick.cost) pick = { cvx, cvy, cost };
            }
          }
        }
        const vx = pick.cvx, vy = pick.cvy;
        const p0 = s.pos.slice();
        addFlight(s.k, e.t - dt1, dt1, p0, [vx, vy], -1 - s.k, id);
        s.pos = [p0[0] + vx * dt1, p0[1] + vy * dt1 - 0.5 * G * dt1 * dt1];
        s.vin = [vx, vy - G * dt1];
        s.t = e.t;
        s.xc = s.pos[0] - s.d * P.W * 0.4;
        s.prevDur = dt1;
        arrived = true;
      }
      if (!arrived) s.t = e.t;
      // 多球按声部分配时某颗球可能静默好几秒：别用一条 6 秒抛物线把球甩到 y=-500、
      // 把镜头拖进空白，改成停在原处，到下一拍前 0.9 s 再短距入画。
      let flightStart = e.t;
      const toRail = s.k === 0 && j >= 0 && ev[j].sec !== kSec && secs[ev[j].sec].rail;
      if (NB > 1 && !toRail && j >= 0 && ev[j].t - e.t > 1.2) {
        const rest = ev[j].t - e.t - 0.9;
        segsAll[s.k].push({ kind: 2, t0: e.t, t1: e.t + rest, x: s.pos[0], y: s.pos[1] });
        flightStart = e.t + rest;
        s.t = flightStart;
      }

      // ② 这一拍落在哪：反解下一段弹道（落点 = 球碰到的道具位置），顺便给这句歌词让出横带
      let best = null, strict = NB > 1;   // 多球：候选一律做穿模/落位检查（单球保持旧口径，逐点一致）
      const off = NB > 1 ? (rnd() - 0.5) * 0.5 : null;
      const consider = (c) => {
        const ax = c.vx - s.vin[0], ay = c.vy - s.vin[1], al = Math.hypot(ax, ay) || 1;
        c.nx = ax / al; c.ny = ay / al;
        if (c.ny < 0.3) c.cost += 500;
        else if (c.ny < 0.62) c.cost += (0.62 - c.ny) * 50;      // 挡板太陡不好看，优先换小一点的横向跨度
        if (c.vx * c.nx + c.vy * c.ny < 0.4) c.cost += 500;
        // 多球避障时若只按 pathHits 罚分，会一直挑「落差最大的那一跳」把球推到墙底外→镜头被拖进空白。
        // 单球（NB=1）不加任何额外项，保持旧版逐点一致。
        if (NB > 1 && !c.force) {
          const nextY = s.pos[1] + (c.vy - 0.5 * G * c.dt) * c.dt;
          const dy = s.pos[1] - nextY;
          // 罚分封顶 <500，避免被计成几何软违规（bad 只看真实穿模/陡板问题）
          if (dy > 3.5) c.cost += Math.min(80, (dy - 3.5) * 20);
          if (nextY < -12) c.cost += Math.min(120, (-12 - nextY) * 40);
          if (nextY > 3) c.cost += Math.min(120, (nextY - 3) * 40);
        }
        if ((c.force || strict || c.cost < 1000) && (!best || c.cost < best.cost)) {
          if (NB > 1) {
            // 落点的临时水平外形不足以反映实际碰撞角度。
            const shape = setGeom({ id, prop, x: s.pos[0], y: s.pos[1], nx: c.nx, ny: c.ny, off, s: sh.smin });
            if (crosses(shape, s.k)) c.cost += 3000;
          }
          c.cost += 1000 * pathHits(s.pos, [c.vx, c.vy], c.dt, id);
          if (c.spot) c.cost += 1000 * c.spot(c);
        }
        if (!best || c.cost < best.cost) best = c;
      };
      if (final && loopOn) {
        // 收尾（循环）：从最后一个道具一路落下去，正好落回“开头那一屏”的轨道口（下面摆着开头场景的副本），
        // 最后一帧和第一帧一模一样。落差要够大：落地时上面的道具、歌词都得在画面外
        for (const dn of [d0, -d0]) {
          for (const [ci, dx] of [0.9, 1.4, 0.5].entries()) {
            for (const [di, vy] of [2.2, 0.8, 3.8].entries()) {
              for (const [ki, kd] of [1, 1.08].entries()) {
                const drop = (lp.drop ?? 10) * kd, dt = (vy + Math.sqrt(vy * vy + 2 * G * drop)) / G;
                consider({ dt, vx: dn * dx / dt, vy, dd: dn, cost: (dn !== d0 ? 6 : 0) + ci * 2 + di + ki * 3 });
              }
            }
          }
        }
      } else if (final) {
        // 收尾：飞进小碗
        const pref = s.pos[0] > s.xc ? -1 : 1;
        for (const dn of [pref, -pref]) {
          for (const [ci, dx] of [1.3, 1.7, 1.0].entries()) {
            for (const [di, drop] of [1.5, 2.1, 1.1].entries()) {
              const dt = beat * (beat < 0.34 ? 2 : 1);
              const vx = dn * dx / dt, vy = (-drop + 0.5 * G * dt * dt) / dt;
              const cup = { id: -1, x: s.pos[0] + dn * dx, y: s.pos[1] - drop - R + 0.2, r: 0.85 };
              consider({ dt, vx, vy, dd: dn, cup, cost: (dn !== pref ? 6 : 0) + ci * 2 + di, spot: () => spotHits(cup, id) });
            }
          }
        }
      } else if (isLastOfBall) {
        // 这颗球唱完了（不是全曲最后一拍）：往下掉出画面（主球落杯，其余球滑出视口）
        const pref = s.pos[0] > s.xc ? 1 : -1;
        for (const dn of [pref, -pref]) {
          for (const [ci, dx] of [1.6, 2.3, 0.6, 3.2].entries()) {
            for (const [di, vy] of [2.0, 0.6].entries()) {
              const drop = 9.5, dt = (vy + Math.sqrt(vy * vy + 2 * G * drop)) / G;
              // 下滑出画面这一路也要避开墙上的道具（它会穿过半个场地，不检查就会从别人道具里穿过去）
              consider({ dt, vx: dn * dx / dt, vy, dd: dn, cost: (dn !== pref ? 6 : 0) + ci * 2 + di, force: true });
            }
          }
        }
      } else if (toRail) {
        // 主球要滑进下一条轨道：先把这一跳落到轨道入口
        const gapRail = ev[j].t - e.t;
        const pref = s.pos[0] > s.xc + 0.5 ? -1 : s.pos[0] < s.xc - 0.5 ? 1 : dirIn;
        for (const dn of [pref, -pref]) {
          for (const [ci, dt] of [beat, beat * 0.85, beat * 1.15].map((v) => clamp(v, 0.3, 0.52)).entries()) {
            const vx = dn * ENTRY[0], vy = G * dt + ENTRY[1];
            const ex = s.pos[0] + vx * dt, ey = s.pos[1] + vy * dt - 0.5 * G * dt * dt;
            const Tr = gapRail - dt - D2;
            consider({
              dt, vx, vy, dd: dn,
              cost: (dn !== pref ? 10 : 0) + ci * 3 + (Tr < 0.25 ? 400 : 0),
              spot: () => {
                let c = 0;
                const probe = fitRail({ E: [ex, ey], ve: [vx, vy - G * dt], sp: Math.hypot(ENTRY[0], ENTRY[1]), d: dn, t0: 0, idx: rails.length }, Tr, () => 0.5).rail;
                probe.pts.forEach((q, qj) => {
                  if (qj % 2 === 0) c += spotHits({ x: q.x + q.nx * 0.15, y: q.y + q.ny * 0.15, r: 0.5 }, id) ? 1 : 0;
                });
                return c;
              },
            });
          }
        }
      } else {
        const dt = ev[j].t - flightStart;
        const nsh = PROPS[propOf(j)];
        let pd = (s.prevDur >= P.flipDur || s.run >= P.maxRun) ? -dirIn : dirIn;
        if (s.pos[0] - s.xc > P.W) pd = -1; else if (s.pos[0] - s.xc < -P.W) pd = 1;
        const jit = 0.92 + rnd() * 0.3;
        const runSearch = (wide) => {
          const spans = wide ? [0.45, 1.75, 2, 0.7, 1.1] : [1, 1.25, 0.8, 0.6, 1.5];
          search:
          for (const dd of [pd, -pd]) {
            const flip = dd !== dirIn;
            for (let di = 0; di < 5; di++) {
              for (let xi = 0; xi < 5; xi++) {
                const dx = clamp(P.u * dt, P.dxMin, P.dxMax) * spans[xi] * (flip ? jit : 1);
                // 长音（两次碰撞隔得久）：落差加大，不让球弹回去太高（最多升 0.9）撞到上面的道具
                const rise = 0.5 * G * dt * dt - VUP * dt;
                let drop = Math.max(P.k * dt, flip ? P.dropFlip : P.dropRun, rise) * [1, 1.3, 1.7, 2.3, 3][di];
                const band = bandAt.get(id);
                if (band) drop = Math.max(drop, band * [1, 1.06, 0.94, 1.12, 1.2][di]);      // 给歌词让出一条横带
                else if (!flip && rise <= 0) drop = Math.min(drop, 0.7 * 0.5 * G * dt * dt);
                const vx = dd * dx / dt, vy = (-drop + 0.5 * G * dt * dt) / dt;
                const dist = Math.hypot(dx, drop);
                const np = proxy(j, [s.pos[0] + dd * dx, s.pos[1] - drop], nsh, sizeFor(nsh, dist));
                consider({
                  dt, vx, vy, dd, flip, dist, np,
                  cost: (dd !== pd ? 40 : 0) + di * 4 + xi,
                  spot: () => spotHits(np, id) + (NB > 1 && crosses(np, s.k) ? 3 : 0),
                });
                if (best.cost === 0) break search;
              }
            }
          }
        };
        runSearch(false);
        // 首轮未找到可行解时才扩展横向跨度，保留已找到的较优解。
        if (NB > 1 && best.cost >= 500) runSearch(true);
      }

      if (best.cost >= 500) bad++;
      const h = {
        id, ball: s.k, t: e.t, x: s.pos[0], y: s.pos[1], vin: s.vin, vout: [best.vx, best.vy], nx: best.nx, ny: best.ny,
        sec: kSec, i: i - i0, prop, level: e.level, vocal: !!e.vocal, acc: clamp(Math.max(e.lo, e.s * (e.vocal ? 0.75 : 0.6)), 0, 1),
        off: off ?? (rnd() - 0.5) * 0.5, s: sizeFor(sh, Math.min(s.dPrev, best.dist ?? 9)), r1: rnd(), r2: rnd(),
      };
      hits.push(h);
      if (obst.length && obst[obst.length - 1].id === id) obst[obst.length - 1] = setGeom(h); else obst.push(setGeom(h));
      addFlight(s.k, flightStart, best.dt, s.pos, h.vout, id, final ? -1 : toRail ? -3 - order[oi + 1] : j >= 0 ? j : -1 - s.k);
      s.pos = [s.pos[0] + best.vx * best.dt, s.pos[1] + best.vy * best.dt - 0.5 * G * best.dt * best.dt];
      s.vin = [best.vx, best.vy - G * best.dt];
      s.t += best.dt;
      if (final) {
        if (best.cup) obst.push(best.cup);
        s.d = best.dd;
      } else if (toRail) {
        s.d = best.dd;
      } else if (isLastOfBall) {
        s.out = true;
        segsAll[s.k].push({ kind: 2, t0: s.t, t1: s.t + 12, x: s.pos[0], y: s.pos[1] });
      } else {
        s.run = best.flip ? 1 : s.run + 1;
        s.prevDur = best.dt;
        s.dPrev = best.dist;
        obst.push(best.np);
      }
    }
    return bad;
  };

  // 逐段快照/重试：快照要包含**所有球**的状态与所有池的长度，重试才是同一输入同一版
  const snapshot = () => ({
    hits: hits.length, rails: rails.length, obst: obst.length, smp: smp.length, pathLog: pathLog.length,
    segs: segsAll.map((a) => a.length),
    st: st.map((s) => ({ cur: s.cur, pos: s.pos.slice(), d: s.d, vin: s.vin.slice(), t: s.t, xc: s.xc, dPrev: s.dPrev, run: s.run, prevDur: s.prevDur, out: s.out })),
  });
  const restore = (sn) => {
    hits.length = sn.hits; rails.length = sn.rails; obst.length = sn.obst; smp.length = sn.smp;
    while (pathLog.length > sn.pathLog) pathLog.pop().pop();
    segsAll.forEach((a, k) => { a.length = sn.segs[k]; });
    st.forEach((s, k) => {
      const q = sn.st[k];
      s.cur = q.cur; s.pos = q.pos.slice(); s.d = q.d; s.vin = q.vin.slice(); s.t = q.t;
      s.xc = q.xc; s.dPrev = q.dPrev; s.run = q.run; s.prevDur = q.prevDur; s.out = q.out;
    });
  };

  for (let oi = 0; oi < order.length; oi++) {
    const snap = snapshot();
    const attempt = (a) => {
      restore(snap);
      rnd = mulberry32(seed * 131 + oi * 17 + a * 7919);
      return genSection(oi, a);
    };
    // 软违规相同时优先选择最少跨球相交的布置。按可缩到的最小外形复核，
    // 避免把尚可通过缩放解决的冲突算进去，不重复加到 soft 或 pen。
    let bestA = 0, bestBad = Infinity, bestCross = Infinity, bad, cross;
    for (let a = 0; a < 14; a++) {
      bad = attempt(a);
      if (bad > bestBad) continue;
      cross = 0;
      if (NB > 1) {
        for (let i = snap.hits; i < hits.length; i++) {
          const h = hits[i];
          if (crosses(setGeom({ ...h, s: PROPS[h.prop].smin }), h.ball)) cross++;
        }
      }
      if (bad < bestBad || cross < bestCross) { bestBad = bad; bestCross = cross; bestA = a; }
      if (!bad && !cross) break;
    }
    if (bad !== bestBad || cross !== bestCross) bad = attempt(bestA);
    soft += bad;
  }

  const land = st[landBall];
  let cup = null, loop = null, Tend;
  let v = [land.vin[0], land.vin[1]];
  let t = land.t, pos = land.pos.slice();
  if (loopOn) {
    // 收尾（循环）：落在轨道口、被挡销拦住，原地轻轻弹两下停住——这就是第一帧的样子
    const tLand = t;
    for (let b = 0; b < 4; b++) {
      const vy = -v[1] * 0.28;
      if (vy < 0.9) break;
      const dt = 2 * vy / G;
      segsAll[0].push({ kind: 0, t0: t, t1: t + dt, x: pos[0], y: pos[1], vx: 0, vy, soft: 1 });
      v = [0, -vy];
      t += dt;
    }
    // 片长取 0.1 s 的整数倍（60 / 30 fps 下都是整数帧）：成片最后一帧的下一帧正好是第一帧
    Tend = T0 + Math.ceil((Math.max(t + 0.6, plan.videoEnd ?? beats.duration) - T0) * 10 - 1e-6) / 10;
    loop = { dx: pos[0], dy: pos[1], d: d0, tLeave: hits[hits.length - 1].t, tLand, tRest: t };
  } else {
    // 收尾：在碗里弹几下停住（多球时由最后一拍那颗球落碗，其余球已滑出视口）
    cup = { x: pos[0], y: pos[1] - R, d: land.d };
    for (let b = 0; b < 6; b++) {
      const vy = -v[1] * 0.42, vx = v[0] * 0.22;
      if (vy < 0.9) break;
      const dt = 2 * vy / G;
      segsAll[landBall].push({ kind: 0, t0: t, t1: t + dt, x: pos[0], y: pos[1], vx, vy, soft: 1 });
      pos = [pos[0] + vx * dt, pos[1]];
      v = [vx, -vy];
      t += dt;
    }
    Tend = Math.max(t + 1.5, (plan.videoEnd ?? beats.duration));
    cup.rest = [pos[0], pos[1]];
    cup.tLand = hits[hits.length - 1].t + (segsAll[landBall].find((s) => s.t0 === hits[hits.length - 1].t)?.t1 - hits[hits.length - 1].t || beat);
  }
  segsAll[landBall].push({ kind: 2, t0: t, t1: Tend + 10, x: pos[0], y: pos[1] });

  // 同段落里相邻道具互相让开（道具是同一面墙上的东西，跨球也一起让）
  for (let i = 0; i < hits.length; i++) {
    const sh = PROPS[hits[i].prop];
    let nn = 1e9;
    for (let j = Math.max(0, i - 40); j < Math.min(hits.length, i + 40); j++) {
      if (j !== i) nn = Math.min(nn, Math.hypot(hits[i].cx - hits[j].cx, hits[i].cy - hits[j].cy) - (hits[j].cr - PROPS[hits[j].prop].rad * hits[j].s * 0) * 0);
    }
    hits[i].s = Math.min(hits[i].s, clamp((nn - 0.07) / (2 * sh.rad), sh.smin, 1));
  }
  const owner = new Map();
  for (const h of hits) owner.set(h.id, h.ball);
  // 多球的弹道与道具交错生成：后放的道具可能正好压在别的球已经画好的弹道上（生成时看不到）。
  // 只缩有冲突的道具，在第一个可用尺寸停下，接触点和时间不动。
  if (NB > 1) {
    for (const h of hits) {
      if (!crosses(setGeom(h), h.ball)) continue;
      const size = h.s;
      for (let step = 1; step <= 8; step++) {
        h.s = size + (PROPS[h.prop].smin - size) * step / 8;
        if (!crosses(setGeom(h), h.ball)) break;
      }
    }
  }
  const finalObst = obst.filter((o) => o.id < 0);
  for (const h of hits) finalObst.push(setGeom(h));
  let pen = 0;
  const byY = finalObst.slice().sort((a, b) => b.y - a.y);
  let j0 = 0;
  const sm = smp.slice().sort((a, b) => b.y - a.y);
  for (const s of sm) {
    while (j0 < byY.length && byY[j0].y > s.y + 2) j0++;
    for (let j = j0; j < byY.length && byY[j].y > s.y - 2; j++) {
      const o = byY[j];
      if (o.id === s.a || o.id === s.b || o.id === -1) continue;
      if (Math.abs(o.x - s.x) > 2) continue;
      if (surfDist(o, s.x, s.y) < R * 0.9) { pen++; break; }
    }
  }
  // 跨球穿模：某颗球的弹道线穿过**别人**的道具（自己的道具不算：那是碰撞本身）
  let penCross = 0;
  for (const s of sm) {
    if (!(s.a >= 0)) continue;          // 轨道 / 挡销的采样不属于任何一颗球（a<0），不计球与球的穿模
    const bk = owner.get(s.a);
    for (const o of finalObst) {
      if (o.id < 0 || Math.abs(o.x - s.x) > 1 || Math.abs(o.y - s.y) > 1) continue;
      const ow = owner.get(o.id);
      if (ow === undefined || ow === bk) continue;
      if (surfDist(o, s.x, s.y) < R * 0.9) { penCross++; break; }
    }
  }
  return {
    seed, d0, T0, T1: Tend, beat, hits, segs: segsAll[0], rails, cup, loop, gate, items, obst: finalObst, smp, soft, pen, penCross,
    violations: soft + pen, split: plan.split || 'count', ballCount: NB,
    balls: specs.map((sp, k) => ({
      id: sp.id, band: sp.band, name: sp.name, color: sp.color || null, radius: sp.radius, melody: !!sp.melody,
      start: startPos(k), segs: segsAll[k], hits: hits.filter((h) => h.ball === sp.id), n: sp.idx.length,
      out: !!st[k].out, exitAt: st[k].out ? st[k].t : null,
    })),
  };
}

// ---------------------------------------------------------------- 运行时：位置 / 自转 / 镜头

// 一维高斯平滑（sigma 以采样数为单位；src 两端各留 pad 个采样作余量）
function gaussArr(src, sigma, pad) {
  const n = src.length, out = new Float64Array(n - 2 * pad);
  const K = Math.max(1, Math.ceil(sigma * 2.6));
  const w = new Float64Array(2 * K + 1);
  let tot = 0;
  for (let j = -K; j <= K; j++) { const a = Math.exp(-(j * j) / (2 * sigma * sigma)); w[j + K] = a; tot += a; }
  for (let m = pad; m < n - pad; m++) {
    let acc = 0;
    for (let j = -K; j <= K; j++) acc += src[clamp(m + j, 0, n - 1)] * w[j + K];
    out[m - pad] = acc / tot;
  }
  return out;
}

// 三角窗（±K 采样）抹平最后一次抖动
function triArr(src, K) {
  const n = src.length, out = new Float64Array(n);
  for (let m = 0; m < n; m++) {
    let a = 0, w = 0;
    for (let j = -K; j <= K; j++) { const ww = K + 1 - Math.abs(j); a += src[clamp(m + j, 0, n - 1)] * ww; w += ww; }
    out[m] = a / w;
  }
  return out;
}

export function attach(lv) {
  if (lv.ensemble) return attachEnsemble(lv);
  registerPics(lv.pics);
  const { T0, T1 } = lv;
  const balls = lv.balls && lv.balls.length
    ? lv.balls
    : [{ id: 0, band: 0, radius: 1, segs: lv.segs, hits: lv.hits }];
  lv.balls = balls;
  lv.ballCount = balls.length;
  const rails = lv.rails;
  const posRawOf = (segs) => (tau) => {
    let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m].t0 <= tau) lo = m; else hi = m - 1; }
    const s = segs[lo];
    if (s.kind === 1) return railAt(rails[s.rail], clamp(tau, s.t0, s.t1));
    if (s.kind === 2) return [s.x, s.y];
    const dt = clamp(tau, s.t0, s.t1) - s.t0;
    return [s.x + s.vx * dt, s.y + s.vy * dt - 0.5 * G * dt * dt];
  };
  // 循环片：把主球的路线当成周期的（下一圈 = 这一圈整体挪到“开头副本”的位置），镜头在首尾两头才接得上
  const lp = lv.loop, L = T1 - T0;
  const exts = balls.map((b, k) => {
    const raw = posRawOf(b.segs);
    b.posAt = raw;
    if (!lp || k > 0) return raw;
    return (tau) => {
      if (tau < T0) { const p = raw(tau + L); return [p[0] - lp.dx, p[1] - lp.dy]; }
      if (tau > T1) { const p = raw(tau - L); return [p[0] + lp.dx, p[1] + lp.dy]; }
      return raw(tau);
    };
  });
  lv.posAt = balls[0].posAt;

  // 自转：每颗球按自己的横向位移积分（球在墙上滚，花纹跟着走）
  balls.forEach((b, k) => {
    const raw = b.posAt;
    const N = Math.ceil((T1 - T0) * 240), h = (T1 - T0) / N;
    const spin = new Float64Array(N + 1);
    let prev = raw(T0);
    for (let i = 1; i <= N; i++) {
      const p = raw(T0 + i * h);
      spin[i] = spin[i - 1] - (p[0] - prev[0]) / R;
      prev = p;
    }
    // 循环片：最后那一段长长的下落里把球多转（少转）一点，落地时花纹朝向和第一帧一样
    const rem = lp && k === 0 ? spin[N] - Math.round(spin[N] / (2 * Math.PI)) * 2 * Math.PI : 0;
    b.spinAt = (tau) => {
      const f = clamp((tau - T0) / h, 0, N - 1e-6), i = Math.floor(f);
      let s = spin[i] + (spin[i + 1] - spin[i]) * (f - i);
      if (rem) { const u = clamp((tau - lp.tLeave) / (lp.tLand - lp.tLeave), 0, 1); s -= rem * u * u * (3 - 2 * u); }
      return s;
    };
  });
  lv.spinAt = balls[0].spinAt;

  // 镜头：单球时与原来同口径；多球时 x / y 取「当前在场球」的平均，左右限幅以在场球的中线为准，
  // 上下跟得紧（σ 0.3 s）。已滑出视口的球（out=true）不再参与包络，否则会把镜头拖进空白。
  const M = Math.ceil((T1 - T0) * 60), hc = (T1 - T0) / M, sx = lv.camSx ?? 2.4, sy = 0.3, LIM = 2.0;
  const pad = Math.ceil(3.2 / hc);
  const X = [], Y = [], exitAt = balls.map((b) => (Number.isFinite(b.exitAt) ? b.exitAt : null));
  for (const ext of exts) {
    const xs = new Float64Array(M + 1 + 2 * pad), ys = new Float64Array(M + 1 + 2 * pad);
    for (let m = -pad; m <= M + pad; m++) {
      const q = ext(T0 + m * hc + 0.1);
      xs[m + pad] = q[0]; ys[m + pad] = q[1];
    }
    X.push(xs); Y.push(ys);
  }
  const meanX = new Float64Array(M + 1), midX = new Float64Array(M + 1), meanY = new Float64Array(M + 1);
  for (let m = 0; m <= M; m++) {
    const tau = T0 + m * hc + 0.1;
    let ax = 0, ay = 0, mn = 1e9, mx = -1e9, cnt = 0;
    for (let k = 0; k < X.length; k++) {
      if (exitAt[k] !== null && tau > exitAt[k]) continue;
      const x = X[k][m + pad], y = Y[k][m + pad];
      ax += x; ay += y; if (x < mn) mn = x; if (x > mx) mx = x;
      cnt++;
    }
    if (!cnt) { ax = X[0][m + pad]; ay = Y[0][m + pad]; mn = mx = ax; cnt = 1; }
    meanX[m] = ax / cnt; meanY[m] = ay / cnt; midX[m] = (mn + mx) / 2;
  }
  const gx = gaussArr(meanX, sx / hc, 0);
  const raw = new Float64Array(M + 1);
  for (let m = 0; m <= M; m++) raw[m] = clamp(gx[m], midX[m] - LIM, midX[m] + LIM);
  const camX = triArr(raw, 27);                 // ±0.45 s 的三角窗
  const camY = gaussArr(meanY, sy / hc, 0);
  // 声部可能静默数秒，仍在场的两球相隔很远时，均值会落到空墙上。
  // 在原平滑镜头上只修正越界量。碰撞前后留出至少一个 30fps 帧间隔，
  // 其余时间在两次碰撞的修正量之间平滑过渡，不依赖上一渲染帧。
  if (balls.length > 1) {
    const anchors = [{ t: T0, dx: 0, dy: 0 }];
    for (const h of lv.hits) {
      const m = clamp(Math.round((h.t - T0) / hc), 0, M);
      const x = h.x - camX[m], y = h.y - camY[m];
      anchors.push({ t: h.t, dx: x - clamp(x, -1.7, 1.7), dy: y - clamp(y, -3.2, 2.4) });
    }
    anchors.push({ t: T1, dx: 0, dy: 0 });
    let i = 0;
    for (let m = 0; m <= M; m++) {
      const t = T0 + m * hc;
      while (i + 2 < anchors.length && anchors[i + 1].t < t) i++;
      const a = anchors[i], b = anchors[i + 1], gap = b.t - a.t;
      const hold = Math.min(0.08, gap / 3);
      const u = clamp((t - a.t - hold) / (gap - 2 * hold), 0, 1);
      const w = u * u * (3 - 2 * u);
      camX[m] += a.dx + w * (b.dx - a.dx);
      camY[m] += a.dy + w * (b.dy - a.dy);
    }
  }
  lv.camAt = (tau) => {
    const f = clamp((tau - T0) / hc, 0, M - 1e-6), i = Math.floor(f), u = f - i;
    return [camX[i] + (camX[i + 1] - camX[i]) * u, camY[i] + (camY[i + 1] - camY[i]) * u];
  };
  // 按时间找最近一次碰撞
  lv.hitBefore = (tau) => {
    const hs = lv.hits;
    let lo = -1, hi = hs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (hs[m].t <= tau) lo = m; else hi = m - 1; }
    return lo;
  };
  lv.secAt = (tau) => {
    const ss = lv.secs;
    let k = 0;
    while (k + 1 < ss.length && ss[k + 1].t0 <= tau) k++;
    return k;
  };
  return lv;
}

// ---------------------------------------------------------------- 墙上的字和贴纸

const textWidth = (text) => [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 1 : 0.55), 0);

function decorate(lv, plan, manifest) {
  const { hits } = lv;
  const rnd = mulberry32((plan.seed || 1) * 977 + 5);
  // 原版风味定稿（v3.209）：多球模式贴纸不再为整条球道让位（回 v1 单球口径，只改视觉层）；歌词仍保留多球可读性兜底
  const classicFlavor = plan.wallFlavor === 'classic';
  const obst = lv.obst.map(o => [o.x, o.y, o.r]).sort((a, b) => b[1] - a[1]);
  const path = lv.smp.map(s => [s.x, s.y, R]).sort((a, b) => b[1] - a[1]);
  const near = (arr, y, span, fn) => {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][1] > y + span) lo = m + 1; else hi = m; }
    for (let i = lo; i < arr.length && arr[i][1] > y - span; i++) fn(arr[i]);
  };
  const decals = [], stickers = [];
  const rectGap = (b, x, y, hw, hh) => Math.hypot(Math.max(0, Math.abs(b[0] - x) - hw), Math.max(0, Math.abs(b[1] - y) - hh)) - b[2];

  // 文字：离道具和球的路线越远越好
  // 一行放不下（两列道具中间没空）就拆成两行，挤到道具旁边的窄条里
  const twoLines = (text) => {
    const cs = [...text];
    if (text.includes('\n') || cs.length < 4) return null;
    const sp = text.indexOf(' ');
    const cut = sp > 0 ? sp : Math.ceil(cs.length / 2);
    return (cs.slice(0, cut).join('').trim() + '\n' + cs.slice(cut).join('').trim());
  };
  const put = (text, size, ax, ay, o = {}) => {
    const a = place(text, size, ax, ay, o);
    let dc = a;
    // 没有横带的快句也可换行或缩小，不能为排字删掉起音。
    if ((!o.kind && a.c < 0.2) || (o.kind === 'lyric' && !a.ok)) {
      const alt = twoLines(text);
      // 换行后行宽变窄，可以在镜头安全边界内向两侧多找几个位置。
      const search = o.kind === 'lyric' ? { ...o, xr: 2.8 } : o;
      for (const [tx, k] of [[alt, 0.92], [text, 0.8], [alt, 0.76]]) {
        if (!tx || dc.c >= 0.2) continue;
        const b = place(tx, size * k, ax, ay, search);
      if (b.c > dc.c + 0.08 || ((lv.ballCount > 1) && o.kind === 'lyric' && b.ok && !dc.ok)) dc = b;
      }
    }
    // 多球占满行首附近的空间时，在同一镜头内再检查下半屏，仍保留原行的起音（原版风味下也保留此可读性兜底）。
    if ((lv.ballCount > 1) && o.kind === 'lyric' && !dc.ok) {
      const cy = lv.camAt(o.t + 0.3)[1];
      for (const tx of [text, twoLines(text)]) {
        if (!tx || dc.ok) continue;
        const b = place(tx, size * 0.8, ax, cy, { ...o, xr: 2.8, yr: 4 });
        if (b.c > dc.c) dc = b;
      }
    }
    decals.push(dc);
    return dc;
  };
  const place = (text, size, ax, ay, o = {}) => {
    const lines = text.split('\n');
    const hw = size * 0.5 * Math.max(2, ...lines.map(textWidth)) + 0.1, hh = size * 0.62 * lines.length;
    const xr = o.xr ?? 2.2, yr = o.yr ?? 2, cap = o.cap ?? 0.8;
    const lim = o.cx === undefined ? 1e9 : Math.max(0.2, 2.95 - hw);   // 字不能出画（9:16 时墙面可见半宽约 3.3）
    let best = null;
    for (let gy = -yr; gy <= yr + 1e-6; gy += 0.4) {
      for (let gx = -xr; gx <= xr + 1e-6; gx += 0.4) {
        const x = clamp(ax + gx, (o.cx ?? 0) - lim, (o.cx ?? 0) + lim), y = ay + gy;
        let c = 1e9;
        near(obst, y, hh + 3, b => { c = Math.min(c, rectGap(b, x, y, hw, hh)); });
        near(path, y, hh + 3, b => { c = Math.min(c, rectGap(b, x, y, hw, hh) + 0.15); });
        for (const dc of decals) {
          if (Math.abs(dc.y - y) < dc.hh + hh + 0.5 && Math.abs(dc.x - x) < dc.hw + hw + 0.6) c = Math.min(c, -0.5);
        }
        const score = Math.min(c, cap) - 0.14 * Math.hypot(gx, gy * 1.2)
          + ((lv.ballCount > 1) && o.kind === 'lyric' && c > 0.05 ? 1 : 0);
        if (!best || score > best.score) best = { score, x, y, c };
      }
    }
    return { text, size, x: best.x, y: best.y, hw, hh, rot: o.rot ?? (rnd() - 0.5) * 0.16, t: o.t, color: o.color, kind: o.kind || 'word', ok: best.c > 0.05, c: best.c, clear: +best.c.toFixed(2) };
  };

  const c0 = lv.camAt(lv.T0);
  // Keep lyrics below the active balls. Opening lettering sits above them.
  const caption = (text, kind, t, tEnd, size, dy, color) => {
    const width = Math.max(2, textWidth(text));
    size = Math.min(size, 4.9 / width);
    const [x, y] = lv.camAt(t);
    decals.push({ text, kind, t, tEnd, size, dy, color, x, y: y + dy,
      hw: width * size / 2, hh: size * .62, rot: 0, ok: true });
  };
  const credits = (text, sub, t, end, color, y = -2.65) => {
    if (end <= t) return;
    caption(text, 'title', t, end, .78, y, color);
    if (sub) caption(sub, 'sub', t, end, .37, y - .78);
  };
  const phrases = lv.ensemble ? lv.items.filter(i => i.kind !== 'cta') : [];
  if (plan.title && lv.ensemble) {
    credits(plan.title, plan.subtitle ?? plan.artist, lv.T0, Math.min(1.5, phrases[0]?.t0 ?? Infinity), plan.titleColor, 2.65);
  } else if (plan.title) {
    const size = clamp(4.6 / Math.max(2, textWidth(plan.title)), 0.5, 1.5);
    const tt = put(plan.title, size, c0[0], c0[1] + 2.6, { xr: 0.8, yr: 1.2, cap: 1.6, rot: -0.05, kind: 'title', cx: c0[0], color: plan.titleColor });
    const sub = plan.subtitle ?? plan.artist;
    if (sub) put(sub, 0.5, tt.x, tt.y - size * 0.62 - 0.66, { xr: 0.8, yr: 0.4, rot: -0.05, kind: 'sub' });
  }
  let n = 0;
  for (const w of plan.words || []) {
    const c = lv.camAt(w.t + 0.25), side = w.side ?? (n % 2 ? 1 : -1);
    const sec = lv.secs[lv.secAt(w.t)];
    put(w.text, w.size ?? 0.52, c[0] + side * 1.5, c[1] + (w.dy ?? 1.2), { t: w.t, color: w.color ?? sec.accent, xr: 1.6, yr: 2.4, cx: c[0] });
    n++;
  }
  const ending = plan.ending === false ? null : { text: plan.title, sub: plan.artist, ...(plan.ending || {}) };
  if (ending?.text && lv.cup && lv.ensemble) {
    const start = Math.max(lv.cup.tLand + .15, phrases.at(-1)?.t1 ?? 0);
    if (lv.T1 - start > .5) credits(ending.text, ending.sub, start, lv.T1, ending.color, 2.35);
  } else if (ending?.text && lv.cup) {
    const cu = lv.cup;
    const size = ending.size ?? clamp(3.2 / Math.max(2, textWidth(ending.text)), 0.45, 0.9);
    const tt = put(ending.text, size, cu.x, cu.y + 2.7, { t: cu.tLand + 0.15, xr: 1.6, yr: 1.2, cap: 1.2, kind: 'title', color: ending.color, cx: lv.camAt(lv.T1)[0] });
    if (ending.sub) put(ending.sub, 0.4, tt.x, tt.y - size * 0.62 - 0.55, { t: cu.tLand + 0.6, xr: 0.8, yr: 0.4, kind: 'sub' });
  }

  // 整句歌词：写在上下两个道具之间空出来的那条横带里，唱到的时候弹出来
  let phraseIndex = 0;
  for (const it of lv.items || []) {
    const sec = lv.secs[lv.secAt((it.t0 + it.t1) / 2)];
    const color = it.color || (it.kind === 'cta' ? (/关注|订阅/.test(it.rows[0].text) ? '#74c0fc' : /藏/.test(it.rows[0].text) ? '#ffd43b' : '#ffa8b8') : sec.accent);
    const ic = it.kind === 'cta' ? CTA_ICON : 0;      // 提示前面带一个小图标（爱心 / 加号），占一个多字宽
    if (it.hit === undefined && it.kind === 'cta') continue;      // 提示没挑到宽敞的横带就不写，不往道具旁边挤
    if (lv.ensemble) {
      const next = phrases[++phraseIndex];
      const end = Math.min(it.t1, next?.t0 ?? Infinity);
      for (const [i, row] of it.rows.entries()) {
        caption(row.text, 'lyric', Math.min(row.t, Math.max(it.t0, end - .18)), end, .48, -2.8 + ((it.rows.length - 1) / 2 - i) * .69, color);
      }
      continue;
    }
    if (it.hit === undefined) {      // 没挑到合适的落差：退回老办法，挤在道具旁边
      const c = lv.camAt(it.t0 + 0.3);
      for (const [r, row] of it.rows.entries()) put(row.text, Math.min(it.size, 0.44), c[0], c[1] + 1.2 - r * 0.7, { t: row.t, color, xr: 1.6, yr: 2.4, cx: c[0], kind: 'lyric' });
      continue;
    }
    const A = hits[it.hit], Bh = hits[it.hitNext];
    const tilt = (h) => Math.abs(h.nx) * PROPS[h.prop].rad * h.s;                        // 板类斜着放时两头翘起 / 垂下多少
    const top = PROPS[A.prop].kind === 'round' ? A.cy - A.cr - 0.15 : A.cy - 0.3 - tilt(A);      // 上面道具的下沿
    const bot = Bh.y - R + (PROPS[Bh.prop].kind === 'round' ? 0.1 : 0.1 + tilt(Bh));             // 下面道具的上沿
    const room = top - bot - 0.3;
    // 镜头从斜上方往下看，立在墙外的道具看起来比它在墙上的位置低半个单位左右，字跟着往下挪
    const yc = (top + bot) / 2 - 0.45;
    // 左右位置：这行字在画面里的那几秒，镜头会跟着球左右摆；取摆动范围的中点，摆得太开就把字缩小，保证不出画
    const xs = [];
    // 只看字真正在墙上的那几秒（从开始唱到这一句唱完）；取镜头左右摆动范围的正中间，而不是中位数——
    // 一字一拍的快歌里镜头在字弹出来那一刻常常还在一边，取中位数的话字一出来就被切掉半截
    for (let t = Math.max(it.t0, A.t - 3.5); t <= Math.min(it.t1 + 0.3, A.t + 3.5); t += 0.1) {
      const c = lv.camAt(t);
      if (Math.abs(yc - (c[1] - 0.9)) < 5.2) xs.push(c[0]);
    }
    if (!xs.length) xs.push(lv.camAt(A.t)[0]);
    xs.sort((p, q) => p - q);
    const xa = xs[Math.floor(xs.length * 0.05)], xb = xs[Math.floor(xs.length * 0.95)];
    const xc = (xa + xb) / 2, spread = (xb - xa) / 2;
    const hw0 = it.size * 0.5 * Math.max(...it.rows.map(r => Math.max(2, textWidth(r.text) + ic))) + 0.1;
    const k = clamp(Math.min(room / it.h, (3.15 - spread) / hw0), 0.6, 1), size = it.size * k, rowH = size * 1.3;
    it.rows.forEach((row, r) => {
      const hw = size * 0.5 * Math.max(2, textWidth(row.text) + ic) + 0.1;
      decals.push({
        text: row.text, size, x: xc, y: yc + ((it.rows.length - 1) / 2 - r) * rowH, hw, hh: size * 0.62,
        rot: (rnd() - 0.5) * (ic ? 0.12 : 0.04), t: row.t, ...(ic ? {} : { tEnd: it.t1 }), color, kind: it.kind || 'lyric', ok: room >= it.h * 0.6, clear: +(room - it.h * k).toFixed(2),
      });
    });
  }

  // 贴纸：沿着镜头路线，左右交替，挑离道具远的位置
  if (manifest) {
    const used = {};
    let side = rnd() < 0.5 ? 1 : -1;
    // Reserve the full lane for the fixed shelves and moving ball. Include depth
    // parallax and use the sticker's full rotating diagonal below.
    // 原版风味时 lanes 置空：贴纸不再为多球球道整体避让，回到 v1 单球口径。
    const lanes = (lv.ensemble && !classicFlavor)
      ? lv.balls.map(b => ({
        x: b.lane, reach: Math.max(...b.hits.map(h => Math.abs(h.x - b.lane) + Math.max(R, h.reach))),
      }))
      : null;
    const relay = lv.ensemble?.input === 'relay';
    const clearAt = (x, y) => {
      let c = 1e9;
      // With a known alternating route, use the swept path rather than
      // excluding both entire columns. Allow for depth parallax and spin.
      if (relay) {
        near(path, y, 4, p => { c = Math.min(c, Math.hypot(p[0]-x, p[1]-y) - R - .36); });
        near(obst, y, 4, p => { c = Math.min(c, Math.hypot(p[0]-x, p[1]-y) - p[2] - .35); });
      } else if (lanes) for (const lane of lanes) c = Math.min(c, Math.abs(lane.x - x) - lane.reach - .26);
      near(obst, y, 4, b => { c = Math.min(c, Math.hypot(b[0] - x, b[1] - y) - b[2]); });
      for (let i = stickers.length - 1; i >= Math.max(0, stickers.length - 12); i--) {
        const s = stickers[i];
        c = Math.min(c, Math.hypot(s.x - x, s.y - y) - s.r - 0.3);
      }
      for (const dc of decals) c = Math.min(c, rectGap([x, y, 0], dc.x, dc.y, dc.hw, dc.hh) - 0.15);
      return c;
    };
    // 循环片：最后一次碰撞之后是一段空墙（落回开头），那里不贴贴纸，开头那一屏的副本由 scene.js 照搬
    const win = stickerSamplingWindow({ plan, T0: lv.T0, T1: lv.T1, loop: !!lv.loop, lastHitT: lv.loop?.tLeave })
    const tStick = win.tStick, yStick = lv.loop ? hits[hits.length - 1].y - 1.2 : -1e9;
    // Anchor the opening with the same illustrated night stickers as
    // the lyric-driven paper wall. Recheck against the actual seeded path.
    if (relay && lv.secs[0].stickers?.includes('night')) {
      for (const [name, x, y, r] of [
        ['meteor', -2.68, 4.02, .85], ['star', 2.40, 3.95, .49],
        ['fireflyjar', -2.53, 1.16, .76], ['nightwindow', 0, -1.48, .76],
        ['owl', -2.55, -5.18, .69], ['stars', 2.58, -3.86, .76],
      ]) {
        const f = manifest.night?.find(icon => icon.file.endsWith('/' + name + '.webp'));
        const size = Math.min(r, clearAt(x,y) / 1.14);
        if (f && size > .35) stickers.push({ file:f.file, x, y, r:size, ar:f.w/f.h,
          rot:x > 0 ? -.08 : .12, hit:-1, tw:0 });
      }
    }
    for (let tm = win.T0 + 0.2; tm < win.tStick; tm += win.every) {
      const sec = lv.secs[lv.secAt(tm)];
      const names = [].concat(sec.stickers || []).filter(s => manifest[s]?.length);
      if (!names.length) continue;
      const c = lv.camAt(tm + 1.2);
      side = -side;
      let best = null;
      for (const sd of [side, -side]) {
        for (let gy = -1.6; gy <= 1.6; gy += 0.4) {
          for (let gx = 1.3; gx <= 2.9; gx += 0.4) {
            const x = c[0] + sd * (relay ? gx - .16 : lanes ? gx + .12 : gx), y = c[1] - 0.8 + gy;
            if (y < yStick) continue;
            const cl = clearAt(x, y);
            const score = Math.min(cl, 1.15) - 0.12 * Math.abs(gy) - 0.1 * Math.abs(gx - 2.2) - (sd !== side ? 0.25 : 0);
            if (!best || score > best.score) best = { score, x, y, cl };
          }
        }
      }
      if (!best || best.cl < 0.42) continue;
      const set = names[Math.floor(rnd() * names.length)];
      const list = manifest[set];
      used[set] = used[set] || [];
      if (used[set].length >= list.length) used[set] = used[set].slice(-2);
      let idx;
      do idx = Math.floor(rnd() * list.length); while (used[set].includes(idx) && used[set].length < list.length);
      used[set].push(idx);
      const r = lanes ? Math.min(best.cl / (Math.SQRT2 * 1.13), sec.stickerSize ?? 1)
        : clamp(best.cl * 0.92, 0.5, sec.stickerSize ?? 1.0);
      const f = list[idx];
      // 找最近的一次碰撞，被球震一下
      let hb = -1, hd = 1e9;
      const i0 = lv.hitBefore(tm - 3), i1 = lv.hitBefore(tm + 6);
      for (let i = Math.max(0, i0); i <= i1; i++) {
        const dd = Math.hypot(hits[i].x - best.x, hits[i].y - best.y);
        if (dd < hd) { hd = dd; hb = i; }
      }
      stickers.push({ file: f.file, x: best.x, y: best.y, r, ar: f.w / f.h, rot: (rnd() - 0.5) * 0.5, hit: hd < 3.2 ? hb : -1, tw: rnd() });
    }
  }
  lv.decals = decals;
  lv.stickers = stickers;
}

// 歌词 → 墙上的一条条字：一句歌词一条；句子里有停顿（空格）且前后两半都唱得够久时，两半各占一条
function lyricItems(lyrics, plan) {
  const maxW = plan.lyricWidth ?? 5.4, maxSize = plan.lyricSize ?? 0.62, items = [];
  // 没有停顿的长句（超过 9 个字）从中间分两行，字才够大

  const one = (rows, t0, t1) => {
    const size = clamp(maxW / Math.max(...rows.map(r => textWidth(r.text))), 0.3, maxSize);
    items.push({ rows, t0, t1, size, h: rows.length * size * 1.3 });
  };
  // 两行各自都唱得够久（≥ 2.2 s）就拆成两条，各占一条横带、各自在唱到的时候经过；否则两行写在一起
  const mk = (rows, t0, t1) => {
    if (rows.length === 2 && rows[1].t - rows[0].t >= 2.2 && t1 - rows[1].t >= 2.2) {
      one([rows[0]], rows[0].t, rows[1].t);
      one([rows[1]], rows[1].t, t1);
    } else one(rows, t0, t1);
  };
  for (const ln of lyrics.lines) {
    const parts = [[]];
    for (const u of ln.units) { parts[parts.length - 1].push(u); if (u.gap) parts.push([]); }
    let ph = parts.filter(p => p.length).map(p => ({ text: p.map(u => u.c).join(/[A-Za-z]/.test(p[0].c) ? ' ' : ''), t: p[0].t, n: p.length }));
    if (!ph.length) continue;
    // 只有一两个字的零头（句尾的“耶”“喔”）并到前一段，不单独占一行
    for (let i = ph.length - 1; i > 0; i--) if (ph[i].n <= 2 && !/[A-Za-z]/.test(ph[i].text)) { ph[i - 1] = { ...ph[i - 1], text: ph[i - 1].text + ' ' + ph[i].text, n: ph[i - 1].n + ph[i].n }; ph.splice(i, 1); }
    const ends = ph.map((p, i) => (i + 1 < ph.length ? ph[i + 1].t : ln.t1));
    // 合成一条：字少就一行，多了在最靠中间的停顿处分两行；没有停顿就一行（字小一点）
    const whole = ph.map(p => p.text).join(' ');
    if (textWidth(whole) <= 9) { mk([{ text: whole, t: ph[0].t }], ln.t0, ln.t1); continue; }
    if (ph.length === 1) {
      // 没有空格的长句：在靠中间、唱的时候停顿最长的地方断开（多半是词和词之间），不从正中间硬劈
      const us = ln.units, mid = us.length / 2, latin = /[A-Za-z]/.test(us[0].c);
      let cut = Math.ceil(mid), bg = -1;
      for (let q = Math.max(2, Math.floor(mid) - 1); q <= Math.min(us.length - 2, Math.ceil(mid) + 1); q++) {
        const g = us[q].t - us[q - 1].t - 0.08 * Math.abs(q - mid);
        if (g > bg) { bg = g; cut = q; }
      }
      const join = (arr) => arr.map(u => u.c).join(latin ? ' ' : '');
      mk([{ text: join(us.slice(0, cut)), t: us[0].t }, { text: join(us.slice(cut)), t: us[cut].t }], ln.t0, ln.t1);
      continue;
    }
    let cut = 1, bd = 1e9, acc = 0;
    const total = ph.reduce((n, p) => n + textWidth(p.text), 0);
    ph.forEach((p, i) => { acc += textWidth(p.text); if (i < ph.length - 1 && Math.abs(acc - total / 2) < bd) { bd = Math.abs(acc - total / 2); cut = i + 1; } });
    mk([{ text: ph.slice(0, cut).map(p => p.text).join(' '), t: ph[0].t }, { text: ph.slice(cut).map(p => p.text).join(' '), t: ph[cut].t }], ln.t0, ln.t1);
  }
  return items;
}

// 没有人声的间隔（前奏、间奏、尾奏、两句之间的长停顿）里，隔一阵在墙上写一条“记得点赞”“记得关注”。
// 和歌词一样走横带：球的路线在那里多落一截，字写在上下两个道具之间，球经过之前弹出来
export const CTA_ICON = 1.15;
function ctaItems(plan, lyrics, ev) {
  if (plan.cta === false) return [];
  const o = (typeof plan.cta === 'object' && plan.cta) || {};
  const lines = (lyrics && lyrics.lines) || [];
  const texts = o.texts || ['记得点赞', '记得关注'];
  const minGap = o.minGap ?? 5, every = o.every ?? (lines.length ? 7 : 16), size = o.size ?? 0.54;
  const tA = ev[0].t + (o.after ?? 2), tB = ev[ev.length - 1].t - 2.5;      // 开头留给歌名，结尾留给落回开头的那一段
  const gaps = [];
  let a = tA;
  for (const ln of lines) { gaps.push([a, ln.t0]); a = Math.max(a, ln.t1); }
  gaps.push([a, tB]);
  const items = [];
  for (let [g0, g1] of gaps) {
    g0 = Math.max(g0, tA); g1 = Math.min(g1, tB);
    if (g1 - g0 < minGap) continue;
    // 这个间隔里写几条：每 every 秒一条；间隔均分成几格，每格里挑一跳（最晚的一跳离这一格结束还有 2.2 s，字来得及看）
    const n = Math.floor((g1 - g0 - 3) / every) + 1, W = (g1 - g0 - 0.5) / n;
    for (let k = 0; k < n; k++) {
      const t = g0 + 0.3 + k * W;
      items.push({ kind: 'cta', alts: texts, rows: [{ text: texts[0], t }], t0: t, t1: t + W, tMax: t + W - 2.2, size, h: size * 1.3, ...(o.color ? { color: o.color } : {}) });
    }
  }
  return items;
}

// ---------------------------------------------------------------- 入口

export async function buildLevel(plan, beats, manifest, lyrics, pics, director = null, onProgress = null) {
  registerPics(pics);
  const ev = selectHits(plan, beats, lyrics);
  if (ev.length < (plan.ensemble ? 1 : 2)) throw new Error('可用的拍点太少，检查 plan.sections 的时间和 beats.json');
  const mode = plan.lyricMode || 'wall';      // wall = 写在墙上（默认）；hud = 画面下方卡拉OK；none = 不显示
  const lyr = lyrics && mode === 'wall' ? lyricItems(lyrics, plan) : [];
  // 歌词只借用同球相邻两跳间的横带。密集段没有空间时由 decorate 在道具旁寻位，保留全部碰撞。
  const items = [...lyr, ...ctaItems(plan, lyrics, ev)].sort((a, b) => a.t0 - b.t0);
  const seed0 = plan.seed || 1;
  // 确定性预算（P2-49）：停止判据只允许 tries（版数上限）+ 连续 staleStop 无改善 + violations===0 提前收，
  // 禁止任何墙钟（Date.now/performance.now）参与继续/停止判断——同一输入必须恒产同一版。
  // 旧调用方（旧视频 config / 旧 localStorage）可能仍带 plan.deadlineMs：忽略并记 deadlineIgnored=true，
  // 时间只进 lv.build.ms 观测字段，不影响选版结果。
  const tries = Math.max(1, Math.min(24, plan.tries ?? 24));
  const deadlineIgnored = Object.prototype.hasOwnProperty.call(plan, 'deadlineMs') && Number(plan.deadlineMs) > 0;
  // 锁定某一版（布局缓存命中复用）：只跑 plan.lockVersion 指定的那版，generate 的 seed/方向与全量搜索完全一致
  const lockVersion = Number.isInteger(plan.lockVersion) && plan.lockVersion >= 0 && plan.lockVersion < tries ? plan.lockVersion : -1;
  const benchT0 = Date.now();
  if (PROF.on) { PROF.versions = []; PROF.decorateMs = 0; }
  let best = null;
  let bestA = -1;                // 入选版号（缓存复访时用它锁定同一版）
  let stale = 0;                 // 连续多少版没有改善
  let used = 0;                  // 实际跑了几版（诊断用）
  const evals = [];               // 逐版违规数（确定性工作量观测，不含墙钟）
  const staleStop = Math.max(1, plan.staleStop ?? 3);
  const vStart = lockVersion >= 0 ? lockVersion : 0;
  const vEnd = lockVersion >= 0 ? lockVersion + 1 : tries;
  // P2-53 逐版进度回调：onProgress 只做观测上报（phase open/done、version/tries/used/ms/violations），
  // 不参与继续/停止判断，不改排布与选版结果；回调异常一律静默，缺省调用方不传即为空。
  const reportProgress = (payload) => {
    if (typeof onProgress !== 'function') return
    try { onProgress(payload) } catch { /* 进度通道异常不得影响建台 */ }
  }
  for (let a = vStart; a < vEnd; a++) {
    used = a - vStart + 1;
    let lv;
    const v0 = PROF.on ? performance.now() : Date.now();
    reportProgress({ phase: 'open', version: a, tries, used, locked: lockVersion >= 0 })
    if (PROF.on) {
      const g0 = performance.now();
      lv = generate(plan, ev, beats, seed0 + a * 1000, (seed0 + a) % 2 ? 1 : -1, items.map(it => ({ ...it })));
      PROF.versions.push({ ms: +(performance.now() - g0).toFixed(2), violations: lv.violations });
    } else {
      lv = generate(plan, ev, beats, seed0 + a * 1000, (seed0 + a) % 2 ? 1 : -1, items.map(it => ({ ...it })));
    }
    const vMs = Math.round((PROF.on ? performance.now() : Date.now()) - v0)
    evals.push({ version: a, violations: lv.violations });
    reportProgress({ phase: 'done', version: a, tries, used, violations: lv.violations, ms: vMs, locked: lockVersion >= 0 })
    if (!best || lv.violations < best.violations) { best = lv; bestA = a; stale = 0; } else stale++;
    if (lockVersion < 0 && best.violations === 0) break;
    // 长曲（312 拍 / 450+ 次碰撞）单版就要 1s 以上，而且 violations 常常停在同一个数上再也不降：
    // 连续 3 版没有改善就收手，避免白跑 20 多版（线上实测 24 版 29s × 6 次 = 128s 卡在「正在搭建 3D 舞台」）
    if (lockVersion < 0 && stale >= staleStop) break;
    // 本版收尾后让出事件循环：父页/iframe 主线程先重绘、再处理下一条进度，逐版版次才画得出来
    await yieldTask()
  }
  const lv = best;
  if (lv.ensemble && lv.penCross) throw Error('合奏空间不足，请校对分轨或切换分球方式');
  // 诊断：实际跑了几版、预算多少、入选版号、是否锁定版、旧 deadlineMs 是否被忽略、逐版违规数
  // （线上 `__dropTiming` 与巡检靠这几个数判断「建台慢」是版数问题还是引擎问题）
  lv.build = {
    tries, used, evals, locked: lockVersion >= 0, version: bestA, versionCap: tries,
    deadlineIgnored, ms: Date.now() - benchT0,
    prof: PROF.on ? { versions: PROF.versions, decorateMs: +PROF.decorateMs.toFixed(2) } : null,
  };
  const ss = plan.sections;
  lv.camSx = plan.camera?.lazy;
  lv.secs = ss.map((s, k) => {
    const hs = lv.hits.filter(h => h.sec === k);
    return {
      k, name: s.name || `段落${k + 1}`, t0: k === 0 ? lv.T0 : (hs.length ? hs[0].t : s.t), tPlan: s.t,
      first: hs.length ? hs[0].id : -1, last: hs.length ? hs[hs.length - 1].id : -1, n: hs.length,
      prop: s.prop, palette: s.palette, wall: s.wall, light: s.light ?? 1, fx: s.fx, fxAmt: s.fxAmt ?? 1, fxColor: s.fxColor,
      stickers: s.stickers, stickerSize: s.stickerSize, accent: s.accent, rail: !!s.rail,
    };
  });
  // 带轨道的段落从球落上轨道那一刻算起（墙色、氛围跟着换）
  for (const r of lv.rails) if (r.sec > 0) lv.secs[r.sec].t0 = r.t0;
  lv.pics = Object.fromEntries(Object.entries(pics || {}).filter(([n]) => lv.hits.some(h => h.prop === n)));
  // 全版跑完、进入贴花/装饰前再让出一次，避免装饰段把最后一条进度消息压在建完之后
  await yieldTask()
  attach(lv);
  const d0 = PROF.on ? performance.now() : 0;
  decorate(lv, plan, manifest);
  if (PROF.on) { PROF.decorateMs = +(performance.now() - d0).toFixed(2); lv.build.prof.decorateMs = PROF.decorateMs; }
  // 逐句歌词（画面下方一句一句显示，唱到哪个字哪个字亮）
  lv.lyrics = lyrics && mode === 'hud' ? lyrics.lines.map(l => ({
    t0: l.t0, t1: l.t1, text: l.text, units: l.units.map(u => ({ c: u.c, t: u.t, ...(u.gap ? { gap: 1 } : {}) })),
  })) : [];
  lv.director = director || plan.director || null;
  lv.meta = {
    title: plan.title || '', artist: plan.artist || '', subtitle: plan.subtitle ?? plan.artist ?? '', lyricColor: plan.lyricColor || '', lyricY: plan.lyricY, lyricMode: mode, lead: -lv.T0, duration: beats.duration, bpm: beats.bpm,
    audio: plan.audio || '', ball: plan.ball || {}, font: plan.font || '', loop: !!lv.loop,
    fadeOut: lv.loop ? 0 : plan.fadeOut ?? 1.2, fadeIn: lv.loop ? 0 : plan.fadeIn ?? 0.5,      // 循环片不淡入淡出
    introOutro: plan.introOutro || 'off',
    wall: plan.wall || '#e4dcd2', camera: plan.camera || {},
    themeMode: plan.themeMode || 'pastel',
    hitStyle: plan.hitStyle || 'flash',
    hitLight: !!plan.hitLight,
    instrument: plan.instrument || null,
    chain: plan.chain || 'auto',
    scene: plan.scene || 'none',
    ballIdentity: plan.ballIdentity || { version: 1, trail: 'auto', label: 'none', colors: {} },
    musicAmbient: plan.musicAmbient || 'auto',
  };
  return lv;
}

export function serialize(lv) {
  const { posAt, spinAt, camAt, hitBefore, secAt, obst, smp, ...rest } = lv;
  return JSON.stringify(rest);
}
