// 关卡生成：音乐的拍点 → 每一次碰撞的位置、速度、挡板法线（先定落点时刻，再反解弹道）。
// 纯 JS，node 里跑（scripts/build.mjs），也在浏览器里跑（attach 之后才有 posAt / camAt）。

// 布局引擎版本号（P2-49）：布局缓存键必须带上它。改 level.js 的排布/选版/选点语义就递增；
// 跨会话缓存命中比对到这个号，旧引擎产出的布局不会被套到新引擎上。
export const LEVEL_VERSION = 2; // v3.109：碰撞点只取真实拍点（去掉虚构半拍/十六分点），旧布局缓存必须失效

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
// 两个音节之间空得太久（长音、换气）才用拍点补上。带轨道的段落开头留出一段空档给轨道。
// v3.109：half/quarter 密度已下线（旧配置读到时退化成每拍一碰），不再靠拍号虚构空碰。
export function selectHits(plan, beats, lyrics) {
  const secs = plan.sections;
  const beat = 60 / beats.bpm;
  const offset = plan.offset ?? 0;
  const start = plan.start ?? beats.first ?? 0;
  const end = plan.end ?? beats.last ?? beats.duration;
  const secAt = (t) => { let k = 0; while (k + 1 < secs.length && secs[k + 1].t <= t + 0.06) k++; return k; };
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
  const minGap = plan.minGap ?? 0.19;
  ev = filled.sort((a, b) => a.t - b.t).filter((e, i, arr) => i === 0 || e.t - arr[i - 1].t > minGap);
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
    for (const c of cand.slice().sort((a, b) => b.s - a.s)) if (!V.some(v => Math.abs(v.t - c.t) < minGap)) V.push(c);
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
  // 轨道：段落第一次碰撞之前清出 railBeats 拍
  const railBeats = plan.railBeats ?? 4;
  for (let k = 1; k < secs.length; k++) {
    if (!secs[k].rail) continue;
    const first = ev.find(e => e.sec === k);
    if (!first) continue;
    const gap = (secs[k].railBeats ?? railBeats) * beat;
    ev = ev.filter(e => !(e.t < first.t - 0.01 && e.t > first.t - gap + 0.06));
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

// ---------------------------------------------------------------- 生成

function generate(plan, ev, beats, seed, d0, items) {
  let rnd = mulberry32(seed);
  const secs = plan.sections;
  const S = secs.length;
  const beat = 60 / beats.bpm;
  const T0 = -(plan.lead ?? 2.2);
  const loopOn = plan.loop !== false, lp = (typeof plan.loop === 'object' && plan.loop) || {};
  const hits = [], segs = [], rails = [], obst = [], smp = [];
  let soft = 0, t = T0, pos = [0, 0], d = d0, vin = [0, 0], xc = 0, gate = null;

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
    const normal = (i) => i + 1 < ev.length && !(i === last[ev[i].sec] && secs[ev[i + 1].sec].rail);
    for (const it of items) {
      const T = it.t1 - it.t0, tc = it.t0 + clamp(0.5 * T - 0.2, 0.3, 2.0);      // 字在画面里大约能待 4.5 s：让球在这一句唱到一半时经过它
      let best = null;
      // 歌词要踩着唱的时间；“记得点赞”这类提示早一点晚一点都行，在它那一格时间里挑落差最宽敞的一跳（和上一条至少隔 4.5 s），
      // 字在球到之前 1.3 s 弹出来
      const cta = it.kind === 'cta';
      const tLo = cta ? Math.max(it.t0 + 0.3, lastCta + 4.5) : it.t0 - 0.3, tHi = cta ? it.tMax : it.t0 + Math.min(Math.max(0.65 * T, 1.3), 2.1);
      for (let i = used + 1; i < ev.length - 1; i++) {
        const t = ev[i].t;
        if (t < tLo) continue;
        if (t > tHi) break;      // 再晚的话，开唱时字还在画面下沿外面
        if (!normal(i)) continue;
        const dt = ev[i + 1].t - t;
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
      if (best) { bandAt.set(best.i, best.need); used = best.i; it.hit = best.i; }
      if (best && cta) {      // 点赞、关注轮着写：按真正写上墙的顺序轮
        const tp = Math.max(ev[best.i].t - 1.3, it.t0);
        lastCta = ev[best.i].t;
        it.rows = [{ text: it.alts[nCta++ % it.alts.length], t: tp }]; it.t0 = tp; it.t1 = tp + 3.2;
      }
    }
  }

  const addFlight = (t0, dt, p, v, a, b) => {
    segs.push({ kind: 0, t0, t1: t0 + dt, x: p[0], y: p[1], vx: v[0], vy: v[1] });
    for (let j = 1; j <= 9; j++) {
      const s = dt * j / 10;
      smp.push({ x: p[0] + v[0] * s, y: p[1] + v[1] * s - 0.5 * G * s * s, a, b });
    }
  };
  const pathHits = (p, v, dt, a) => {
    let c = 0;
    const q0 = Math.max(0, obst.length - 140);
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
      if (surfDist(o, smp[q].x, smp[q].y) < R * 0.95) { c++; break; }
    }
    return c;
  };
  const sizeFor = (sh, dist) => clamp((dist - 0.07) / (2 * sh.rad), sh.smin, 1);

  const addRail = (rail, rid) => {
    rails.push(rail);
    segs.push({ kind: 1, t0: rail.t0, t1: rail.t1, rail: rails.length - 1 });
    rail.pts.forEach((q, j) => {
      if (j % 3) return;
      obst.push({ id: rid, x: q.x + q.nx * 0.3, y: q.y + q.ny * 0.3, r: 0.1 });
      smp.push({ x: q.x, y: q.y, a: rid, b: rid });
    });
  };

  const genSection = (oi) => {
    const k = order[oi], sec = secs[k];
    let bad = 0;
    const i0 = first[k], i1 = last[k];
    const P = { ...STYLES[propOf(i0)], ...(sec.style || {}) };
    const rid = -2 - k;
    const withRail = oi === 0 || sec.rail;
    let dPrev = 9, run = 1, prevDur = D2;

    if (withRail) {
      const tHit = ev[i0].t;
      let fit;
      if (oi === 0) {
        // 开场：球从静止沿轨道滚下来；滚不满前奏空档就先停在轨道口
        // 开场：球被一根小挡销拦在轨道口（这时候看标题），挡销缩回去，球从静止滚下来
        const Tr = tHit - D2 - T0;
        const o = { E: pos, ve: [d * 0.9, -0.5], sp: 0, d, t0: T0, idx: 0, dropK: 0.6, vmin2: 0.5, shapes: ['simple'] };
        fit = fitRail(o, Math.min(Tr, plan.introRoll ?? 1.3), rnd);
        const hold = Tr - (fit.rail.t1 - fit.rail.t0);
        if (hold > 1e-3) {
          segs.push({ kind: 2, t0: T0, t1: T0 + hold, x: pos[0], y: pos[1] });
          fit = { rail: makeRail({ ...o, t0: T0 + hold, L: fit.rail.L, shape: fit.rail.shape, r: fit.rail.r }) };
          const n = Math.hypot(0.9, 0.5);
          gate = { x: pos[0] + d * 0.9 / n * (R + 0.07), y: pos[1] - 0.5 / n * (R + 0.07), t: T0 + hold };
        }
      } else {
        const Tr = tHit - D2 - t;
        fit = fitRail({ E: pos, ve: [d * ENTRY[0], ENTRY[1]], sp: Math.hypot(ENTRY[0], ENTRY[1]), d, t0: t, idx: rails.length }, Tr, rnd);
      }
      const rail = fit.rail;
      rail.sec = k;
      addRail(rail, rid);
      const dExit = tHit - rail.t1;           // 轨道时间有误差时由出口飞行时间吸收
      if (dExit < 0.3 || dExit > 0.75) bad += 3;
      t = rail.t1;
      addFlight(t, dExit, rail.exitPos, rail.exitVel, rid, i0);
      pos = [rail.exitPos[0] + rail.exitVel[0] * dExit, rail.exitPos[1] + rail.exitVel[1] * dExit - 0.5 * G * dExit * dExit];
      vin = [rail.exitVel[0], rail.exitVel[1] - G * dExit];
      t = tHit;
      xc = pos[0] - d * P.W * 0.4;
      prevDur = dExit;
      obst.push(proxy(i0, pos, PROPS[propOf(i0)], 1));
      bad += spotHits(obst[obst.length - 1], i0) ? 1 : 0;
    }

    for (let i = i0; i <= i1; i++) {
      const id = i, e = ev[i], prop = propOf(i), sh = PROPS[prop];
      const isLast = i === i1, final = i === ev.length - 1;
      const nextRail = isLast && !final && secs[order[oi + 1]].rail;
      const dirIn = Math.sign(vin[0]) || d;
      t = e.t;
      let best = null;
      const consider = (c) => {
        const ax = c.vx - vin[0], ay = c.vy - vin[1], al = Math.hypot(ax, ay) || 1;
        c.nx = ax / al; c.ny = ay / al;
        if (c.ny < 0.3) c.cost += 500;
        else if (c.ny < 0.62) c.cost += (0.62 - c.ny) * 50;      // 挡板太陡不好看，优先换小一点的横向跨度
        if (c.vx * c.nx + c.vy * c.ny < 0.4) c.cost += 500;
        if (c.cost < 1000 && (!best || c.cost < best.cost)) {
          c.cost += 1000 * pathHits(pos, [c.vx, c.vy], c.dt, id);
          if (c.spot) c.cost += 1000 * c.spot();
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
        const pref = pos[0] > xc ? -1 : 1;
        for (const dn of [pref, -pref]) {
          for (const [ci, dx] of [1.3, 1.7, 1.0].entries()) {
            for (const [di, drop] of [1.5, 2.1, 1.1].entries()) {
              const dt = beat * (beat < 0.34 ? 2 : 1);
              const vx = dn * dx / dt, vy = (-drop + 0.5 * G * dt * dt) / dt;
              const cup = { id: -1, x: pos[0] + dn * dx, y: pos[1] - drop - R + 0.2, r: 0.85 };
              consider({ dt, vx, vy, dd: dn, cup, cost: (dn !== pref ? 6 : 0) + ci * 2 + di, spot: () => spotHits(cup, id) });
            }
          }
        }
      } else if (nextRail) {
        const gap = ev[i + 1].t - e.t;
        const pref = pos[0] > xc + 0.5 ? -1 : pos[0] < xc - 0.5 ? 1 : dirIn;
        for (const dn of [pref, -pref]) {
          for (const [ci, dt] of [beat, beat * 0.85, beat * 1.15].map(v => clamp(v, 0.3, 0.52)).entries()) {
            const vx = dn * ENTRY[0], vy = G * dt + ENTRY[1];
            const ex = pos[0] + vx * dt, ey = pos[1] + vy * dt - 0.5 * G * dt * dt;
            const Tr = gap - dt - D2;
            consider({
              dt, vx, vy, dd: dn,
              cost: (dn !== pref ? 10 : 0) + ci * 3 + (Tr < 0.25 ? 400 : 0),
              spot: () => {
                let c = 0;
                const probe = fitRail({ E: [ex, ey], ve: [vx, vy - G * dt], sp: Math.hypot(ENTRY[0], ENTRY[1]), d: dn, t0: 0, idx: rails.length }, Tr, () => 0.5).rail;
                probe.pts.forEach((q, j) => {
                  if (j % 2 === 0) c += spotHits({ x: q.x + q.nx * 0.15, y: q.y + q.ny * 0.15, r: 0.5 }, id) ? 1 : 0;
                });
                return c;
              },
            });
          }
        }
      } else {
        const dt = ev[i + 1].t - e.t;
        const nsh = PROPS[propOf(i + 1)];
        let pd = (prevDur >= P.flipDur || run >= P.maxRun) ? -dirIn : dirIn;
        if (pos[0] - xc > P.W) pd = -1; else if (pos[0] - xc < -P.W) pd = 1;
        const jit = 0.92 + rnd() * 0.3;
        search:
        for (const dd of [pd, -pd]) {
          const flip = dd !== dirIn;
          for (let di = 0; di < 5; di++) {
            for (let xi = 0; xi < 5; xi++) {
              const dx = clamp(P.u * dt, P.dxMin, P.dxMax) * [1, 1.25, 0.8, 0.6, 1.5][xi] * (flip ? jit : 1);
              // 长音（两次碰撞隔得久）：落差加大，不让球弹回去太高（最多升 0.9）撞到上面的道具
              const rise = 0.5 * G * dt * dt - VUP * dt;
              let drop = Math.max(P.k * dt, flip ? P.dropFlip : P.dropRun, rise) * [1, 1.3, 1.7, 2.3, 3][di];
              const band = bandAt.get(id);
              if (band) drop = Math.max(drop, band * [1, 1.06, 0.94, 1.12, 1.2][di]);      // 给歌词让出一条横带
              else if (!flip && rise <= 0) drop = Math.min(drop, 0.7 * 0.5 * G * dt * dt);
              const vx = dd * dx / dt, vy = (-drop + 0.5 * G * dt * dt) / dt;
              const dist = Math.hypot(dx, drop);
              const np = proxy(id + 1, [pos[0] + dd * dx, pos[1] - drop], nsh, sizeFor(nsh, dist));
              consider({
                dt, vx, vy, dd, flip, dist, np,
                cost: (dd !== pd ? 40 : 0) + di * 4 + xi,
                spot: () => spotHits(np, id),
              });
              if (best.cost === 0) break search;
            }
          }
        }
      }
      if (best.cost >= 500) bad++;
      const h = {
        id, t, x: pos[0], y: pos[1], vin, vout: [best.vx, best.vy], nx: best.nx, ny: best.ny,
        sec: k, i: i - i0, prop, level: e.level, vocal: !!e.vocal, acc: clamp(Math.max(e.lo, e.s * (e.vocal ? 0.75 : 0.6)), 0, 1),
        off: (rnd() - 0.5) * 0.5, s: sizeFor(sh, Math.min(dPrev, best.dist ?? 9)), r1: rnd(), r2: rnd(),
      };
      hits.push(h);
      if (obst.length && obst[obst.length - 1].id === id) obst[obst.length - 1] = setGeom(h); else obst.push(setGeom(h));
      addFlight(t, best.dt, pos, h.vout, id, final ? -1 : nextRail ? -3 - order[oi + 1] : id + 1);
      pos = [pos[0] + best.vx * best.dt, pos[1] + best.vy * best.dt - 0.5 * G * best.dt * best.dt];
      vin = [best.vx, best.vy - G * best.dt];
      t += best.dt;
      if (final) {
        if (best.cup) obst.push(best.cup);
        d = best.dd;
      } else if (nextRail) {
        d = best.dd;
      } else {
        run = best.flip ? 1 : run + 1;
        prevDur = best.dt;
        dPrev = best.dist;
        obst.push(best.np);
      }
    }
    return bad;
  };

  for (let oi = 0; oi < order.length; oi++) {
    const snap = [hits.length, segs.length, rails.length, obst.length, smp.length, t, pos, d, vin, xc];
    const attempt = (a) => {
      [hits.length, segs.length, rails.length, obst.length, smp.length, t, pos, d, vin, xc] = snap;
      rnd = mulberry32(seed * 131 + oi * 17 + a * 7919);
      return genSection(oi);
    };
    let bestA = 0, bestBad = 1e9, bad = 0;
    for (let a = 0; a < 14; a++) {
      bad = attempt(a);
      if (bad < bestBad) { bestBad = bad; bestA = a; }
      if (!bad) break;
    }
    if (bad !== bestBad) bad = attempt(bestA);
    soft += bad;
  }

  let cup = null, loop = null, Tend;
  let v = [vin[0], vin[1]];
  if (loopOn) {
    // 收尾（循环）：落在轨道口、被挡销拦住，原地轻轻弹两下停住——这就是第一帧的样子
    const tLand = t;
    for (let b = 0; b < 4; b++) {
      const vy = -v[1] * 0.28;
      if (vy < 0.9) break;
      const dt = 2 * vy / G;
      segs.push({ kind: 0, t0: t, t1: t + dt, x: pos[0], y: pos[1], vx: 0, vy, soft: 1 });
      v = [0, -vy];
      t += dt;
    }
    // 片长取 0.1 s 的整数倍（60 / 30 fps 下都是整数帧）：成片最后一帧的下一帧正好是第一帧
    Tend = T0 + Math.ceil((Math.max(t + 0.6, plan.videoEnd ?? beats.duration) - T0) * 10 - 1e-6) / 10;
    loop = { dx: pos[0], dy: pos[1], d: d0, tLeave: hits[hits.length - 1].t, tLand, tRest: t };
  } else {
    // 收尾：在碗里弹几下停住
    cup = { x: pos[0], y: pos[1] - R, d };
    for (let b = 0; b < 6; b++) {
      const vy = -v[1] * 0.42, vx = v[0] * 0.22;
      if (vy < 0.9) break;
      const dt = 2 * vy / G;
      segs.push({ kind: 0, t0: t, t1: t + dt, x: pos[0], y: pos[1], vx, vy, soft: 1 });
      pos = [pos[0] + vx * dt, pos[1]];
      v = [vx, -vy];
      t += dt;
    }
    Tend = Math.max(t + 1.5, (plan.videoEnd ?? beats.duration));
    cup.rest = [pos[0], pos[1]];
    cup.tLand = hits[hits.length - 1].t + (segs.find(s => s.t0 === hits[hits.length - 1].t)?.t1 - hits[hits.length - 1].t || beat);
  }
  segs.push({ kind: 2, t0: t, t1: Tend + 10, x: pos[0], y: pos[1] });

  // 同段落里相邻道具互相让开
  for (let i = 0; i < hits.length; i++) {
    const sh = PROPS[hits[i].prop];
    let nn = 1e9;
    for (let j = Math.max(0, i - 40); j < Math.min(hits.length, i + 40); j++) {
      if (j !== i) nn = Math.min(nn, Math.hypot(hits[i].cx - hits[j].cx, hits[i].cy - hits[j].cy) - (hits[j].cr - PROPS[hits[j].prop].rad * hits[j].s * 0) * 0 );
    }
    hits[i].s = Math.min(hits[i].s, clamp((nn - 0.07) / (2 * sh.rad), sh.smin, 1));
  }
  const finalObst = obst.filter(o => o.id < 0);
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
  return { seed, d0, T0, T1: Tend, beat, hits, segs, rails, cup, loop, gate, items, obst: finalObst, smp, soft, pen, violations: soft + pen };
}

// ---------------------------------------------------------------- 运行时：位置 / 自转 / 镜头

export function attach(lv) {
  registerPics(lv.pics);
  const { segs, T0, T1 } = lv;
  const posRaw = (tau) => {
    let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m].t0 <= tau) lo = m; else hi = m - 1; }
    const s = segs[lo];
    if (s.kind === 1) return railAt(lv.rails[s.rail], clamp(tau, s.t0, s.t1));
    if (s.kind === 2) return [s.x, s.y];
    const dt = clamp(tau, s.t0, s.t1) - s.t0;
    return [s.x + s.vx * dt, s.y + s.vy * dt - 0.5 * G * dt * dt];
  };
  lv.posAt = posRaw;
  // 循环片：把球的路线当成周期的（下一圈 = 这一圈整体挪到“开头副本”的位置），镜头在首尾两头才接得上
  const lp = lv.loop, L = T1 - T0;
  const posExt = !lp ? posRaw : (tau) => {
    if (tau < T0) { const p = posRaw(tau + L); return [p[0] - lp.dx, p[1] - lp.dy]; }
    if (tau > T1) { const p = posRaw(tau - L); return [p[0] + lp.dx, p[1] + lp.dy]; }
    return posRaw(tau);
  };

  const N = Math.ceil((T1 - T0) * 240), h = (T1 - T0) / N;
  const spin = new Float64Array(N + 1);
  let prev = posRaw(T0);
  for (let i = 1; i <= N; i++) {
    const p = posRaw(T0 + i * h);
    spin[i] = spin[i - 1] - (p[0] - prev[0]) / R;
    prev = p;
  }
  // 循环片：最后那一段长长的下落里把球多转（少转）一点，落地时花纹朝向和第一帧一样
  const rem = lp ? spin[N] - Math.round(spin[N] / (2 * Math.PI)) * 2 * Math.PI : 0;
  lv.spinAt = (tau) => {
    const f = clamp((tau - T0) / h, 0, N - 1e-6), i = Math.floor(f);
    let s = spin[i] + (spin[i + 1] - spin[i]) * (f - i);
    if (rem) { const u = clamp((tau - lp.tLeave) / (lp.tLand - lp.tLeave), 0, 1); s -= rem * u * u * (3 - 2 * u); }
    return s;
  };

  // 镜头：上下跟得紧（σ 0.3 s）；左右几乎不跟球，只跟着“两列道具的中线”慢慢走（σ 2.4 s）——
  // 球在画面里左右弹，墙上的整句歌词才不会被甩出画面。但球不能离画面中线超过 2.0（滚轨道时会横着跑很远），
  // 超了就把镜头拉过去，再轻轻抹平
  const M = Math.ceil((T1 - T0) * 60), hc = (T1 - T0) / M, sx = lv.camSx ?? 2.4, sy = 0.3, lead = 0.1, step = 1 / 20;
  const W = Math.ceil(sx * 2.6 / step), LIM = 2.0;
  const cam = new Float64Array((M + 1) * 2), raw = new Float64Array(M + 1);
  for (let m = 0; m <= M; m++) {
    let ax = 0, ay = 0, wx = 0, wy = 0;
    const tc = T0 + m * hc + lead;
    for (let j = -W; j <= W; j++) {
      const o = j * step, p = posExt(tc + o);
      const a = Math.exp(-o * o / (2 * sx * sx));
      ax += p[0] * a; wx += a;
      if (Math.abs(o) < 1) { const b = Math.exp(-o * o / (2 * sy * sy)); ay += p[1] * b; wy += b; }
    }
    const bx = posExt(tc)[0];
    raw[m] = clamp(ax / wx, bx - LIM, bx + LIM);
    cam[m * 2 + 1] = ay / wy;
  }
  const K = 27;      // ±0.45 s 的三角窗
  for (let m = 0; m <= M; m++) {
    let a = 0, w = 0;
    for (let j = -K; j <= K; j++) {
      const ww = K + 1 - Math.abs(j);
      let q = m + j, sh = 0;
      if (!lp) q = clamp(q, 0, M); else if (q < 0) { q += M; sh = -lp.dx; } else if (q > M) { q -= M; sh = lp.dx; }
      a += (raw[q] + sh) * ww; w += ww;
    }
    cam[m * 2] = a / w;
  }
  lv.camAt = (tau) => {
    const f = clamp((tau - T0) / hc, 0, M - 1e-6), i = Math.floor(f), u = f - i;
    return [cam[i * 2] + (cam[i * 2 + 2] - cam[i * 2]) * u, cam[i * 2 + 1] + (cam[i * 2 + 3] - cam[i * 2 + 1]) * u];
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
    const alt = o.kind || a.c > 0.2 ? null : twoLines(text);
    let dc = a;
    if (!o.kind && a.c < 0.2) {
      for (const [tx, k] of [[alt, 0.92], [text, 0.8], [alt, 0.76]]) {
        if (!tx || dc.c >= 0.2) continue;
        const b = place(tx, size * k, ax, ay, o);
        if (b.c > dc.c + 0.08) dc = b;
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
        const score = Math.min(c, cap) - 0.14 * Math.hypot(gx, gy * 1.2);
        if (!best || score > best.score) best = { score, x, y, c };
      }
    }
    return { text, size, x: best.x, y: best.y, hw, hh, rot: o.rot ?? (rnd() - 0.5) * 0.16, t: o.t, color: o.color, kind: o.kind || 'word', ok: best.c > 0.05, c: best.c, clear: +best.c.toFixed(2) };
  };

  const c0 = lv.camAt(lv.T0);
  if (plan.title) {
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
  if (ending?.text && lv.cup) {
    const cu = lv.cup;
    const size = ending.size ?? clamp(3.2 / Math.max(2, textWidth(ending.text)), 0.45, 0.9);
    const tt = put(ending.text, size, cu.x, cu.y + 2.7, { t: cu.tLand + 0.15, xr: 1.6, yr: 1.2, cap: 1.2, kind: 'title', color: ending.color, cx: lv.camAt(lv.T1)[0] });
    if (ending.sub) put(ending.sub, 0.4, tt.x, tt.y - size * 0.62 - 0.55, { t: cu.tLand + 0.6, xr: 0.8, yr: 0.4, kind: 'sub' });
  }

  // 整句歌词：写在上下两个道具之间空出来的那条横带里，唱到的时候弹出来
  for (const it of lv.items || []) {
    const sec = lv.secs[lv.secAt((it.t0 + it.t1) / 2)];
    const color = it.color || (it.kind === 'cta' ? (/关注|订阅/.test(it.rows[0].text) ? '#74c0fc' : /藏/.test(it.rows[0].text) ? '#ffd43b' : '#ffa8b8') : sec.accent);
    const ic = it.kind === 'cta' ? CTA_ICON : 0;      // 提示前面带一个小图标（爱心 / 加号），占一个多字宽
    if (it.hit === undefined && it.kind === 'cta') continue;      // 提示没挑到宽敞的横带就不写，不往道具旁边挤
    if (it.hit === undefined) {      // 没挑到合适的落差：退回老办法，挤在道具旁边
      const c = lv.camAt(it.t0 + 0.3);
      for (const [r, row] of it.rows.entries()) put(row.text, Math.min(it.size, 0.44), c[0], c[1] + 1.2 - r * 0.7, { t: row.t, color, xr: 1.6, yr: 2.4, cx: c[0], kind: 'lyric' });
      continue;
    }
    const A = hits[it.hit], Bh = hits[it.hit + 1];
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
    const clearAt = (x, y) => {
      let c = 1e9;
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
            const x = c[0] + sd * gx, y = c[1] - 0.8 + gy;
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
      const r = clamp(best.cl * 0.92, 0.5, sec.stickerSize ?? 1.0);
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
  let ev = selectHits(plan, beats, lyrics);
  if (ev.length < 2) throw new Error('可用的拍点太少，检查 plan.sections 的时间和 beats.json');
  const mode = plan.lyricMode || 'wall';      // wall = 写在墙上（默认）；hud = 画面下方卡拉OK；none = 不显示
  const lyr = lyrics && mode === 'wall' ? lyricItems(lyrics, plan) : [];
  // 一字一个八分音符的快歌（《爱在西元前》）：整句里每一跳都不到 0.36 s，挑不出给歌词让横带的那一跳 →
  // 在这句唱到一半附近去掉一次最弱的人声碰撞，把两跳并成一跳（这个字不碰，换来字写在墙上不被道具挡住）
  if (plan.bandMerge !== false) for (const it of lyr) {
    const T = it.t1 - it.t0, tc = it.t0 + clamp(0.5 * T - 0.2, 0.3, 2.0);
    const lo = it.t0 - 0.3, hi = it.t0 + Math.min(Math.max(0.65 * T, 1.3), 2.1);
    const ok = (dt) => dt >= 0.36 && dt <= 1.0;
    if (ev.some((e, i) => i + 1 < ev.length && e.t >= lo && e.t <= hi && ok(ev[i + 1].t - e.t))) continue;
    let bj = -1, bs = 1e9;
    for (let j = 1; j + 1 < ev.length; j++) {
      const a = ev[j - 1], e = ev[j];
      if (a.t < lo || a.t > hi || e.sec !== a.sec || ev[j + 1].sec !== e.sec || !ok(ev[j + 1].t - a.t)) continue;
      const sc = Math.abs(a.t - tc) / 0.6 + (e.s ?? 0.5);
      if (sc < bs) { bs = sc; bj = j; }
    }
    if (bj > 0) ev = ev.filter((_, i) => i !== bj);
  }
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
    wall: plan.wall || '#e4dcd2', camera: plan.camera || {},
    themeMode: plan.themeMode || 'pastel',
    hitStyle: plan.hitStyle || 'flash',
    hitLight: !!plan.hitLight,
  };
  return lv;
}

export function serialize(lv) {
  const { posAt, spinAt, camAt, hitBefore, secAt, obst, smp, ...rest } = lv;
  return JSON.stringify(rest);
}
