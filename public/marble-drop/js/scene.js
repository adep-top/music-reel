// 舞台：墙、灯、球、轨道、道具、贴纸、墙上的字、碰撞粒子、氛围粒子、镜头。
// 画面是时间 t（= 音乐时间，秒；片头导入段是负数）的纯函数，所以可以任意跳帧、多进程并行渲染。
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { R, ZB, PROPS, CTA_ICON, mulberry32 } from './level.js';
import { makeProp, makeCup, sharedMaterials, setEnvMap, loadPics } from './props.js';
import { instrumentForHit } from './instruments.js';
import { trailStrength, trailStrengthForColor } from './ballIdentity.js';
import { makeIntroMusicBox, makeOutroConverge, normalizeIntroOutroMode } from './introOutro.js';
import { DirectorFX } from './director_fx.js';

const FOV = 30;
const FONT = '"HanziPen SC","Wawati SC","Hannotate SC","BallHand","Kaiti SC","STKaiti","KaiTi","PingFang SC","Microsoft YaHei",sans-serif';
const LIGHT_DIR = new THREE.Vector3(-0.5, 0.78, 0.92).normalize();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
const mod = (a, n) => ((a % n) + n) % n;
const WHITE = new THREE.Color(0xffffff);
const wob = (age, amp, f = 20, d = 6) => amp * Math.exp(-age * d) * Math.sin(age * f);

// ---------------------------------------------------------------- 小贴图（白色形状，用材质颜色上色）

function canvasTex(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function shapeTextures() {
  const S = 96, white = '#fff';
  const tex = {};
  const mk = (name, paint) => { tex[name] = canvasTex(S, S, (g) => { g.fillStyle = white; g.strokeStyle = white; paint(g); }); };
  mk('dot', (g) => {
    const gr = g.createRadialGradient(48, 48, 0, 48, 48, 46);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.6, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
  });
  mk('streak', (g) => {
    const gr = g.createLinearGradient(0, 0, 0, S);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = gr;
    g.beginPath(); g.roundRect(36, 2, 24, 92, 12); g.fill();
  });
  mk('petal', (g) => {
    g.beginPath(); g.moveTo(48, 6); g.bezierCurveTo(88, 26, 84, 78, 48, 92); g.bezierCurveTo(12, 78, 8, 26, 48, 6); g.fill();
    g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 0.18;
    g.beginPath(); g.moveTo(48, 20); g.lineTo(48, 86); g.lineWidth = 3; g.stroke();
  });
  mk('leaf', (g) => {
    g.beginPath(); g.moveTo(8, 48); g.bezierCurveTo(30, 12, 70, 14, 90, 48); g.bezierCurveTo(70, 82, 30, 84, 8, 48); g.fill();
    g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 0.25;
    g.beginPath(); g.moveTo(10, 48); g.lineTo(88, 48); g.lineWidth = 3; g.stroke();
  });
  mk('drop', (g) => {
    g.beginPath(); g.moveTo(48, 6); g.bezierCurveTo(60, 34, 78, 48, 78, 64); g.arc(48, 64, 30, 0, Math.PI); g.bezierCurveTo(18, 48, 36, 34, 48, 6); g.fill();
  });
  mk('heart', (g) => {
    g.beginPath(); g.moveTo(48, 86); g.bezierCurveTo(-6, 50, 14, 8, 36, 12); g.bezierCurveTo(44, 13, 48, 22, 48, 28);
    g.bezierCurveTo(48, 22, 52, 13, 60, 12); g.bezierCurveTo(82, 8, 102, 50, 48, 86); g.fill();
  });
  const starPath = (g, n, r1, r2) => {
    g.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = i / (n * 2) * Math.PI * 2, r = i % 2 ? r2 : r1;
      g[i ? 'lineTo' : 'moveTo'](48 + Math.sin(a) * r, 48 - Math.cos(a) * r);
    }
    g.closePath(); g.fill();
  };
  mk('star', (g) => starPath(g, 5, 44, 19));
  mk('spark', (g) => starPath(g, 4, 46, 11));
  mk('paper', (g) => { g.beginPath(); g.roundRect(18, 26, 60, 44, 4); g.fill(); });
  mk('note', (g) => {
    g.beginPath(); g.ellipse(34, 72, 17, 12, -0.4, 0, Math.PI * 2); g.fill();
    g.fillRect(46, 14, 7, 60);
    g.beginPath(); g.moveTo(46, 12); g.bezierCurveTo(62, 18, 84, 26, 78, 52); g.bezierCurveTo(76, 36, 62, 32, 46, 30); g.fill();
  });
  // 风线：三道往左扫的弧线，最长的一道在头上打个卷，尾巴渐渐淡掉
  tex.gust = canvasTex(320, 128, (g) => {
    g.strokeStyle = white; g.lineCap = 'round'; g.lineJoin = 'round';
    g.lineWidth = 10;
    g.beginPath(); g.moveTo(312, 62); g.bezierCurveTo(230, 54, 150, 66, 76, 58); g.bezierCurveTo(34, 53, 24, 22, 54, 19); g.bezierCurveTo(78, 18, 84, 42, 64, 45); g.stroke();
    g.lineWidth = 7;
    g.beginPath(); g.moveTo(290, 96); g.bezierCurveTo(220, 90, 160, 100, 104, 93); g.stroke();
    g.lineWidth = 6;
    g.beginPath(); g.moveTo(262, 26); g.bezierCurveTo(220, 22, 180, 30, 146, 27); g.stroke();
    const gr = g.createLinearGradient(0, 0, 320, 0);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,.85)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = gr; g.fillRect(0, 0, 320, 128);
  });
  mk('bubble', (g) => { g.lineWidth = 6; g.beginPath(); g.arc(48, 48, 38, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(34, 34, 7, 0, Math.PI * 2); g.fill(); });
  tex.radial = canvasTex(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  });
  return tex;
}

function ballTextures(hex, pattern) {
  const base = new THREE.Color(hex), dark = base.clone().multiplyScalar(0.38), light = base.clone().lerp(new THREE.Color('#ffffff'), 0.55);
  const css = (c) => '#' + c.getHexString(THREE.SRGBColorSpace);
  const W = 512, H = 256;
  const bands = (g, width, color) => {
    if (pattern && pattern !== 'stripe') {
      const n = pattern === 'rib' ? 9 : pattern === 'double' ? 2 : 1;
      for (let i = 1; i <= n; i++) {
        g.fillStyle = color;
        g.fillRect(0, H * i / (n + 1) - width * .28, W, width * .56);
      }
      return;
    }
    g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'butt';
    for (let i = -3; i < 8; i++) {
      g.beginPath(); g.moveTo(i * 128 + 20, -10);
      g.bezierCurveTo(i * 128 + 60, 90, i * 128 + 110, 170, i * 128 + 148, H + 10);
      g.stroke();
    }
  };
  const map = canvasTex(W, H, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, css(base.clone().lerp(new THREE.Color('#fff'), 0.12))); grad.addColorStop(1, css(base.clone().multiplyScalar(0.8)));
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    bands(g, 44, css(dark)); bands(g, 18, css(light)); bands(g, 7, '#ffffff');
  });
  const emissive = canvasTex(W, H, (g) => {
    g.fillStyle = css(base.clone().multiplyScalar(0.16)); g.fillRect(0, 0, W, H);
    bands(g, 44, '#000'); bands(g, 18, css(base.clone().lerp(new THREE.Color('#fff'), 0.3))); bands(g, 7, '#ffffff');
  });
  map.wrapS = emissive.wrapS = THREE.RepeatWrapping;
  return { map, emissive };
}

// ---------------------------------------------------------------- 墙上的字

function isDarkHex(hex) {
  const c = new THREE.Color(hex || '#e4dcd2');
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) < 0.25;
}

function decalMesh(d, font, trash, dark = false) {
  const cta = d.kind === 'cta';
  const title = d.kind === 'title' || d.kind === 'lyric' || cta, sub = d.kind === 'sub';      // 歌词和标题一样用粗体
  const px = 160, pad = 56, lh = px * 1.24;
  const iw = cta ? px * CTA_ICON : 0;      // “记得点赞”“记得关注”前面的小图标
  const lines = d.text.split('\n');
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const f = `${title ? '700 ' : ''}${px}px ${font}`;
  g.font = f;
  const ws = lines.map(l => Math.ceil(g.measureText(l).width)), w = Math.max(...ws);
  c.width = w + iw + pad * 2; c.height = Math.ceil(lh * lines.length + px * 0.16) + pad * 2;
  g.font = f;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  lines.forEach((line, i) => {
    const cy = pad + px * 0.08 + lh * (i + 0.5), x0 = pad + iw + (w - ws[i]) / 2;
    if (cta) ctaIcon(g, d.text, pad + px * 0.5, cy - px * 0.02, px * 0.46);
    if (!sub) {
      // 彩色记号笔在字下面划一道
      g.save();
      g.strokeStyle = d.color || '#ffd43b';
      g.globalAlpha = dark ? 0.46 : 0.62;
      g.lineWidth = px * (title ? 0.34 : 0.38);
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x0 + px * 0.1, cy + px * 0.3);
      g.quadraticCurveTo(x0 + ws[i] / 2, cy + px * 0.22, x0 + ws[i] - px * 0.1, cy + px * 0.34);
      g.stroke();
      g.restore();
    }
    g.strokeStyle = dark ? 'rgba(18,18,28,.92)' : 'rgba(255,255,255,.9)';
    g.lineWidth = px * 0.11;
    g.strokeText(line, x0, cy);
    g.fillStyle = dark ? (sub ? '#b8b2a8' : '#f4efe6') : (sub ? '#6b645d' : '#3a3633');
    g.fillText(line, x0, cy);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const k = d.size / px;
  const geo = new THREE.PlaneGeometry(c.width * k, c.height * k);
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.9, metalness: 0 });
  trash.push(tex, geo, mat);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(d.x, d.y, 0.02);
  m.rotation.z = d.rot || 0;
  // VSM also puts shadow receivers into the depth pass. A foreground
  // caption would otherwise cast its entire transparent canvas rectangle.
  m.receiveShadow = !(d.dy < 0);
  m.renderOrder = 2;
  return m;
}

// 提示前面的小图标：点赞 = 红爱心，关注 = 蓝底白加号，收藏 = 黄星星；都带白描边，像贴纸
function ctaIcon(g, text, cx, cy, r) {
  g.save();
  g.translate(cx, cy);
  g.lineJoin = 'round';
  g.shadowColor = 'rgba(60,40,20,.25)'; g.shadowBlur = r * 0.12; g.shadowOffsetY = r * 0.08;
  const outline = (fill) => { g.strokeStyle = '#fff'; g.lineWidth = r * 0.34; g.stroke(); g.shadowColor = 'transparent'; g.fillStyle = fill; g.fill(); };
  if (/关注|订阅/.test(text)) {
    g.beginPath(); g.arc(0, 0, r * 0.92, 0, Math.PI * 2); outline('#339af0');
    g.strokeStyle = '#fff'; g.lineWidth = r * 0.3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-r * 0.46, 0); g.lineTo(r * 0.46, 0); g.moveTo(0, -r * 0.46); g.lineTo(0, r * 0.46); g.stroke();
  } else if (/藏/.test(text)) {
    g.beginPath();
    for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, q = i % 2 ? r * 0.46 : r; g[i ? 'lineTo' : 'moveTo'](Math.sin(a) * q, -Math.cos(a) * q); }
    g.closePath(); outline('#ffc93c');
  } else {
    const s = r / 46;
    g.beginPath(); g.moveTo(0, 40 * s); g.bezierCurveTo(-56 * s, 2 * s, -35 * s, -42 * s, -12 * s, -37 * s); g.bezierCurveTo(-4 * s, -36 * s, 0, -27 * s, 0, -21 * s);
    g.bezierCurveTo(0, -27 * s, 4 * s, -36 * s, 12 * s, -37 * s); g.bezierCurveTo(35 * s, -42 * s, 56 * s, 2 * s, 0, 40 * s); g.closePath(); outline('#ff4d6d');
  }
  g.restore();
}

function railMesh(rail, trash) {
  const g = new THREE.Group();
  const pts = rail.pts, M = sharedMaterials;
  for (const dz of [-0.2, 0.2]) {
    const curve = new THREE.CatmullRomCurve3(pts.map(q => new THREE.Vector3(q.x + q.nx * 0.26, q.y + q.ny * 0.26, ZB + dz)));
    const geo = new THREE.TubeGeometry(curve, pts.length * 2, 0.03, 8, false);
    trash.push(geo);
    const m = new THREE.Mesh(geo, M.metal);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  const pins = [];
  let next = 0.12;
  for (const q of pts) {
    if (q.s < next) continue;
    next = q.s + 0.5;
    pins.push(q);
  }
  const zTip = ZB + 0.32;
  const pegGeo = new THREE.CylinderGeometry(0.024, 0.024, 1, 8).rotateX(Math.PI / 2);
  const knobGeo = new THREE.SphereGeometry(0.055, 12, 8);
  trash.push(pegGeo, knobGeo);
  const pegs = new THREE.InstancedMesh(pegGeo, M.metal, pins.length);
  const knobs = new THREE.InstancedMesh(knobGeo, M.metal, pins.length + 4);
  const m4 = new THREE.Matrix4();
  pins.forEach((q, i) => {
    const x = q.x + q.nx * 0.315, y = q.y + q.ny * 0.315;
    m4.makeScale(1, 1, zTip).setPosition(x, y, zTip / 2);
    pegs.setMatrixAt(i, m4);
    m4.makeScale(1, 1, 1).setPosition(x, y, zTip);
    knobs.setMatrixAt(i, m4);
  });
  [pts[0], pts[pts.length - 1]].forEach((q, e) => {
    [-0.2, 0.2].forEach((dz, j) => {
      m4.makeScale(0.6, 0.6, 0.6).setPosition(q.x + q.nx * 0.26, q.y + q.ny * 0.26, ZB + dz);
      knobs.setMatrixAt(pins.length + e * 2 + j, m4);
    });
  });
  for (const im of [pegs, knobs]) {
    im.castShadow = im.receiveShadow = true;
    im.frustumCulled = false;
    g.add(im);
  }
  return g;
}

// ---------------------------------------------------------------- 贴纸：整包按需解码（v3.50）

// 贴纸为什么整包：一个主题 16 张 webp 是引擎冷启动里最大的单项（528KB / 16 个请求，线上最后一张要 1.7–2.2s 才收）。
// `scripts/build/pack-stickers.mjs` 把同主题的 16 个 webp 原样首尾拼成 `icons/_pack/<theme>.bin` + 偏移表 json，
// 整包照旧 1 个请求拿下来；v3.50 再把「解码」挪出建台关键路径——
//   一级（建台路径内 await）：只解首帧 T0 会出现在画面里的贴纸（判据与 render 的 cull 同一套）；
//   二级（首帧之后后台解）：其余按 `lv.stickers` 顺序（= 沿镜头路线的行进顺序）分 rAF 批，每批 2 张、批间让出。
// 未解码的贴纸组照建（位置/旋转/缩放/cull 结构不变），`group.visible=false`，纹理到位再赋 map 显示。
// 打包产物缺失或字节对不上、`createImageBitmap` 不可用、单张解码失败时，静默回退逐张 TextureLoader（回退也走两级）。
const STICKER_PACK = 'icons/_pack/';
const stickerPacks = {};        // theme -> Promise<{ ok, meta, buf }>（同一主题只拉一次）

function loadStickerPack(theme) {
  return (stickerPacks[theme] ||= (async () => {
    const [jr, br] = await Promise.all([
      fetch(`${STICKER_PACK}${theme}.json`),
      fetch(`${STICKER_PACK}${theme}.bin`),
    ]);
    if (!jr.ok || !br.ok) return { ok: false };
    const meta = await jr.json();
    const buf = await br.arrayBuffer();
    if (!meta?.files || meta.size !== buf.byteLength) return { ok: false };
    return { ok: true, meta, buf };
  })().catch(() => ({ ok: false })));
}

function stickerTexture(image, fromBitmap = false) {
  const t = new THREE.Texture(image);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (fromBitmap) {
    // ImageBitmap 不吃 UNPACK_FLIP_Y_WEBGL（规范里对 ImageBitmap 忽略该参数），而 Image 走的是翻转上传。
    // 不补这一步，整包出来的贴纸会上下颠倒（A/B 同帧对比实测：吉他/小喇叭全部倒着）。
    // 这里用 UV 纵向镜像补回来：flipY=false + repeat.y=-1/offset.y=1，效果与逐张加载完全一致。
    t.flipY = false;
    t.repeat.set(1, -1);
    t.offset.set(0, 1);
  }
  t.needsUpdate = true;
  return t;
}

// 整包解码一批文件：成功写入 out[f]，返回解不出来的文件清单（交逐张回退）。
async function decodePackFiles(theme, files, out) {
  const pack = await loadStickerPack(theme);
  if (!pack.ok || typeof createImageBitmap !== 'function') return files.slice();
  const missing = [];
  for (const f of files) {
    const r = pack.meta.files[f] || pack.meta.files[f.replace(/^icons\//, '')];   // 包内键是 index.json 的原路径（无 icons/ 前缀）
    if (!r) { missing.push(f); continue; }
    try {
      const blob = new Blob([pack.buf.slice(r[0], r[0] + r[1])], { type: 'image/webp' });
      out[f] = stickerTexture(await createImageBitmap(blob), true);
    } catch { missing.push(f); }
  }
  return missing;
}

// 按主题分组整包解码；返回仍解不出来的文件清单（走逐张回退）。
async function decodeFiles(files, out) {
  const groups = new Map();
  for (const f of files) {
    const theme = (f.match(/^icons\/([^/]+)\//) || [])[1];
    if (!theme) continue;
    if (!groups.has(theme)) groups.set(theme, []);
    groups.get(theme).push(f);
  }
  const missing = [];
  await Promise.all([...groups].map(async ([theme, list]) => {
    missing.push(...await decodePackFiles(theme, list, out));
  }));
  return missing;
}

// 逐张 TextureLoader 回退（无包 / 无 createImageBitmap / 单张解码失败），行为与 v3.48 一致。
async function decodeFallback(files, out, loader) {
  await Promise.all(files.map((f) => loader.loadAsync(f).then((t) => {
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; out[f] = t;
  }).catch(() => console.warn('贴纸加载失败', f))));
}

// ---------------------------------------------------------------- 氛围粒子 / 碰撞粒子的参数

const AMBIENT = {
  rain: { n: 210, tex: 'streak', color: '#5b8fd4', op: 0.8 },
  downpour: { n: 300, tex: 'streak', color: '#4f7fc8', op: 0.85 },
  drip: { n: 22, tex: 'streak', color: '#7fa6dc', op: 0.5 },
  gust: { n: 11, tex: 'gust', color: '#7f93aa', op: 0.8 },
  debris: { n: 14, tex: 'leaf', color: '#86bf4f', op: 0.95, colors: ['#86bf4f', '#d9a441', '#e8853a', '#a3c95a'] },
  petal: { n: 40, tex: 'petal', color: '#ffb3c6', op: 0.95 },
  leaf: { n: 30, tex: 'leaf', color: '#86bf4f', op: 0.95 },
  note: { n: 20, tex: 'note', color: '#8d97ab', op: 0.7 },
  heart: { n: 20, tex: 'heart', color: '#ff8fa3', op: 0.8 },
  spark: { n: 38, tex: 'spark', color: '#ffb92e', op: 0.95 },
  star: { n: 30, tex: 'star', color: '#ffc93c', op: 0.9 },
  snow: { n: 120, tex: 'dot', color: '#ffffff', op: 0.95 },
  bubble: { n: 26, tex: 'bubble', color: '#7fbcf5', op: 0.75 },
};
const BOXH = 16;
// plan 里写的 fx → 拆成哪几层粒子（各层的浓度倍数）。第一层吃 fxColor
const FX_LAYERS = {
  rain: { rain: 1, drip: 1 },                             // 雨：分远近的雨丝 + 墙上的水痕（道具上还会溅水花）
  storm: { downpour: 1, drip: 1.3, gust: 0.8 },           // 暴风雨：又密又斜的雨 + 风线 + 闪电
  wind: { gust: 1, debris: 1 },                           // 刮风：风线 + 被卷着跑的碎叶；贴纸和道具跟着晃
  leaf: { leaf: 1, gust: 0.4 },                           // 落叶本来就是被风吹的：带几道淡淡的风线
};
const FX_WIND = { wind: 1, storm: 1.3, leaf: 0.45, rain: 0.25, snow: 0.15, petal: 0.15 };      // 各种天气让贴纸、道具晃多少
const fxList = (s) => [].concat(s.fx || []).flatMap(f => String(f).split('+')).map(f => f.trim()).filter(f => FX_LAYERS[f] || AMBIENT[f]);

const PFX = {
  note: { n: 3, tex: 'note', life: 0.85, g: 1.0, sp: [0.8, 1.8], up: 1.5, size: 0.27, color: 'prop' },
  spark: { n: 6, tex: 'spark', life: 0.5, g: -5, sp: [2, 4.5], up: 1, size: 0.2, color: '#ffd978' },
  petal: { n: 5, tex: 'petal', life: 0.8, g: -5, sp: [1.5, 3.2], up: 1.4, size: 0.2, color: 'prop' },
  drop: { n: 6, tex: 'drop', life: 0.6, g: -13, sp: [1.5, 3.5], up: 0.8, size: 0.15, color: '#5fa2f0' },
  heart: { n: 4, tex: 'heart', life: 0.85, g: 1.2, sp: [0.8, 1.8], up: 1.5, size: 0.2, color: 'prop' },
  star: { n: 5, tex: 'star', life: 0.6, g: -5, sp: [2, 4], up: 1, size: 0.2, color: '#ffd43b' },
  paper: { n: 4, tex: 'paper', life: 0.7, g: -7, sp: [1.5, 3], up: 2, size: 0.15, color: '#ffffff' },
};
const GLOW_WEIGHT = { flat: 0.42, round: 0.2 };

// ---------------------------------------------------------------- 舞台

export class Stage {
  constructor(canvas, { capture = false, shadowSize = 2048 } = {}) {
    const renderer = this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, preserveDrawingBuffer: capture, powerPreference: 'high-performance',
    });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0xe4dcd2);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.3;
    setEnvMap(scene.environment);
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(FOV, 9 / 16, 1, 120);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xe6e6e6, 0.9);
    scene.add(this.hemi);
    const sun = this.sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    const sc = sun.shadow.camera;
    sc.left = -15; sc.right = 15; sc.top = 15; sc.bottom = -15; sc.near = 5; sc.far = 90;
    sun.shadow.radius = 7;
    sun.shadow.blurSamples = 16;
    sun.shadow.bias = -0.0004;
    scene.add(sun, sun.target);

    this.wallMat = new THREE.MeshStandardMaterial({ color: 0xe4dcd2, roughness: 0.96, metalness: 0, envMapIntensity: 0.2 });
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), this.wallMat);
    this.wall.receiveShadow = true;
    scene.add(this.wall);

    this.tex = shapeTextures();
    this.plane = new THREE.PlaneGeometry(1, 1);
    this.glows = Array.from({ length: 10 }, () => {
      const m = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.tex.radial, transparent: true, depthWrite: false, opacity: 0 }));
      m.visible = false; m.renderOrder = 3;
      scene.add(m);
      return m;
    });
    const ringGeo = new THREE.RingGeometry(0.86, 1, 40);
    this.rings = Array.from({ length: 6 }, () => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0 }));
      m.visible = false; m.renderOrder = 4;
      scene.add(m);
      return m;
    });
    // 多球碰撞余辉（M5 可读性）：最近碰撞点在接触处留一枚球色光斑并淡出；N=1 不启用，旧版逐像素不变
    this.afterglows = Array.from({ length: 24 }, () => {
      const m = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.tex.radial, transparent: true, depthWrite: false, opacity: 0 }));
      m.visible = false; m.renderOrder = 3;
      scene.add(m);
      return m;
    });
    this.splashes = Array.from({ length: 60 }, () => {
      const m = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.tex.drop, color: 0x8fb8ee, transparent: true, depthWrite: false, opacity: 0 }));
      m.visible = false; m.renderOrder = 5;
      scene.add(m);
      return m;
    });
    this.sparks = Array.from({ length: 72 }, () => {
      const m = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.tex.dot, transparent: true, depthWrite: false, opacity: 0 }));
      m.visible = false; m.renderOrder = 5;
      scene.add(m);
      return m;
    });
    // 碰撞动态彩色 3D PointLight 池（plan.hitLight = true 时照亮墙面和周围道具）
    this.hitLights = Array.from({ length: 4 }, () => {
      const pl = new THREE.PointLight(0xffffff, 0, 7.5, 1.7);
      scene.add(pl);
      return pl;
    });

    // 歌词与导演特效层：正交相机，单位是像素，画在 3D 画面之上
    this.hud = new THREE.Scene();
    this.hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);
    this.lineCache = new Map();
    this.W = 1080; this.H = 1920;
    this.directorFx = null;
    this.fxCanvas = null;
    this.fxCtx = null;
    // E-21 预览画质：只调预览渲染开销，不进关卡、不改物理/拍点/导出配置。
    this.quality = { tier: 'full', pixelRatio: 2, shadowSize: 2048, particleScale: 1, reflection: true };
    this.fxTex = null;
    this.fxQuad = null;
    this.tmpProj = new THREE.Vector3();

    this.view = { yaw: 0, pitch: 0, zoom: 1, dx: 0, dy: 0 };
    this.trash = [];
    this.tmpColor = new THREE.Color();
  }

  // 清掉上一关的球：材质/纹理逐球 dispose，几何本关共享、随最后一颗 dispose；避免 setLevel 复用泄漏。
  _disposeBalls() {
    if (!this.balls) return;
    for (const b of this.balls) {
      this.scene.remove(b.group);
      b.mat.dispose();
      b.tex.map.dispose();
      b.tex.emissive.dispose();
    }
    if (this._ballGeo) this._ballGeo.dispose();
    if (this.ballLight) this.scene.remove(this.ballLight);
    this.balls = null;
    this.ballById = null;
    this._ballGeo = null;
  }

  async setLevel(level, base = '', opts = {}) {
    const lv = this.level = level, meta = lv.meta, scene = this.scene;
    const root = this.root = new THREE.Group();
    scene.add(root);
    const font = this.font = meta.font ? `${meta.font},${FONT}` : FONT;
    // 每句歌词什么时候出现、什么时候消失（同一时刻只显示一句）
    const ls = this.lines = (lv.lyrics || []).map(l => ({ ...l }));
    ls.forEach((ln, i) => { ln.show = ln.t0 - clamp(i ? (ln.t0 - ls[i - 1].t1) * 0.5 : 0.4, 0.08, 0.4); });
    ls.forEach((ln, i) => { ln.hide = i + 1 < ls.length ? Math.min(ln.t1 + 1.0, ls[i + 1].show) : ln.t1 + 1.2; });

    // v3.45：字体与贴纸**都不阻塞几何构建**——两者都在这里并行发起，等真正要用（贴字 / 贴贴纸）时再 await。
    // v3.50：贴纸解码再拆两级——一级只解首帧 T0 可见集合（建台路径内 await），二级按镜头行进顺序
    // 在首帧之后分 rAF 批后台解（每批 2 张、批间让出）；`stickersFrameReady` 一级完，`stickersReady` 全解完。
    const fontReady = Promise.all([
      document.fonts.load(`160px ${font}`, lv.decals.map(d => d.text).join('') || '字'),
      document.fonts.load(`700 160px ${font}`, meta.title || '字'),
    ]).catch(() => {});

    const buildStart = performance.now();
    const tGeo0 = buildStart;
    const stickerTex = {};
    const stickerTiming = { awaitedDecodes: 0, deferred: 0, firstFrameMs: null, allMs: null };
    // 首帧可见集合：与 render 的 cull 同一套判据（留 2px 余量，宁可多解 2 张也不能漏——漏了首帧就缺贴纸）
    const [cx0, cy0] = lv.camAt(lv.T0);
    // v3.50.1：aspect 优先取 host.build 传入的 w/h（此时 canvas 还是默认 300×150，用它会算成 2 → spanX=22，
    // 一级解多了、收益被摊薄）；取不到再退 canvas 尺寸，最后兜底竖屏 aspect=1 → spanX=13，与 render cull 同口径。
    const w0 = opts.w || this.renderer.domElement.width, h0 = opts.h || this.renderer.domElement.height;
    const aspect = w0 && h0 ? w0 / h0 : 1;
    const spanX = 9 * Math.max(1, aspect) + 4;
    const visibleAt = (s) => Math.abs(s.x - cx0) < spanX + s.r + 2 && Math.abs(s.y - (cy0 - 0.9)) < 12 + s.r + 2;
    const wantAll = !!opts.stickerAll;                // A/B：强制旧行为（全解后才首帧），用于同帧像素对比
    const framePlacements = lv.stickers.filter(s => wantAll || visibleAt(s));
    const deferredPlacements = lv.stickers.filter(s => wantAll || !visibleAt(s));
    const frameFiles = [...new Set(framePlacements.map(s => s.file))];
    const stickerLoader = new THREE.TextureLoader();

    // 贴纸注册表（v3.50.1 TDZ 修复）：必须在两个 IIFE 之前声明。二级 IIFE 在 `await stickersFrameReady`
    // 续体里就可能跑到 flushStickers()，若此时 setLevel 还卡在 `await fontReady` 没到声明处，
    // 会抛 `Cannot access 'flushStickers' before initialization`，把 stickersReady 变成 rejected、
    // ensureStickers() 直接抛错。组还没建时 pendingCbs 为空，flushStickers() 自然空转，语义不变。
    const texMap = stickerTex;
    const mats = {};
    const pendingCbs = new Map();
    const applyFile = (f) => {
      const mm = mats[f];
      if (!mm || !texMap[f]) return;
      mm[0].map = texMap[f]; mm[1].map = texMap[f];
      mm[0].needsUpdate = true; mm[1].needsUpdate = true;
    };
    const flushStickers = () => {
      for (const [f, cbs] of pendingCbs) {
        if (!texMap[f]) continue;
        applyFile(f);
        cbs.forEach(cb => cb());
        pendingCbs.delete(f);
      }
    };

    // 一级：建台路径内 await 的部分（首帧可见集合）
    const stickersFrameReady = (async () => {
      const missing = await decodeFiles(frameFiles, stickerTex);
      await decodeFallback(missing, stickerTex, stickerLoader);
      stickerTiming.firstFrameMs = Math.round(performance.now() - buildStart);
      stickerTiming.awaitedDecodes = framePlacements.length;
    })();
    // 二级：首帧之后后台解，按 `lv.stickers` 顺序每批 2 张、批间让出到 rAF。
    // best-effort：单批解码异常只 console.warn，stickersReady 绝不允许 reject（后台补图不能把导出拖死）；
    // allMs 无论成败都写上，便于诊断。
    const stickersReady = (async () => {
      let pending = [];
      try {
        await stickersFrameReady;
        pending = deferredPlacements.filter(s => !stickerTex[s.file]);
        const BATCH = 2;
        for (let i = 0; i < pending.length; i += BATCH) {
          try {
            const todo = [...new Set(pending.slice(i, i + BATCH).map(s => s.file).filter(f => !stickerTex[f]))];
            const missing = await decodeFiles(todo, stickerTex);
            await decodeFallback(missing, stickerTex, stickerLoader);
            flushStickers();
          } catch (e) {
            console.warn('[stickers] 二级批次解码失败', e);
          }
          if (i + BATCH < pending.length) await new Promise(r => requestAnimationFrame(r));
        }
        stickerTiming.deferred = pending.length;
      } catch (e) {
        console.warn('[stickers] 二级解码失败', e);
        stickerTiming.deferred = deferredPlacements.length;
      } finally {
        stickerTiming.allMs = Math.round(performance.now() - buildStart);
      }
    })();
    this.stickersFrameReady = stickersFrameReady;
    this.stickersReady = stickersReady;      // 导出/预检要等它（全解完）
    this.stickerTiming = stickerTiming;

    // 多球（M3）：按 lv.balls 建 N 个独立球组（球体 + 独立材质/纹理）；几何在本关所有球之间共享。
    // N=1 时位置/自转/外观/镜头与改动前逐像素一致。视觉半径 = 0.3 × radius，物理半径 R 不变。
    this._disposeBalls();
    const baseBallColor = meta.ball?.color || '#2f7df6';
    const materialDef = meta.ball?.material && typeof meta.ball.material === 'object' ? meta.ball.material : null
    const ballIdentity = meta.ballIdentity && typeof meta.ballIdentity === 'object' ? meta.ballIdentity : { trail: 'auto', label: 'none', colors: {} };
    const ballTrailOverride = ballIdentity.colors && typeof ballIdentity.colors === 'object' ? ballIdentity.colors : {};
    // E-31 修复：trailOf 原先是 setLevel 局部函数，render 里引用会 ReferenceError；收敛到 this._trailOf。
    this._trailOf = (b) => {
      const override = ballTrailOverride[String(b?.id ?? 0)];
      if (typeof override === 'string' && override.trim()) return trailStrengthForColor(override);
      return trailStrength(ballIdentity.trail || 'auto', { ballCount: ballSpecsCount, isLead: !!b?.melody });
    };
    const ballSpecs = lv.balls && lv.balls.length
      ? lv.balls
      : [{ id: 0, radius: 1, melody: false, color: null, posAt: lv.posAt, spinAt: lv.spinAt }];
    const ballSpecsCount = ballSpecs.length;
    const ballGeo = new THREE.SphereGeometry(R, 48, 32);
    this._ballGeo = ballGeo;
    this.balls = ballSpecs.map((b) => {
      const colorHex = ballTrailOverride[String(b?.id ?? 0)] || b.color || baseBallColor;
      const tex = ballTextures(colorHex, b.pattern);
      const group = new THREE.Group();
      const spin = new THREE.Group();
      const mesh = new THREE.Mesh(ballGeo, new THREE.MeshPhysicalMaterial({
        map: tex.map, emissiveMap: tex.emissive, emissive: 0xffffff,
        emissiveIntensity: materialDef?.surface?.emissiveIntensity ?? 0.55,
        roughness: materialDef?.surface?.roughness ?? 0.16,
        metalness: materialDef?.surface?.metalness ?? 0.1,
        transmission: materialDef?.surface?.transmission ?? 0,
        thickness: materialDef?.surface?.thickness ?? 0.3,
        opacity: materialDef?.surface?.opacity ?? 1,
        transparent: (materialDef?.surface?.opacity ?? 1) < 1,
        clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 3,
      }));
      mesh.material.userData = { ...(mesh.material.userData || {}), baseEnvMapIntensity: 3 };
      if (!this.quality.reflection) mesh.material.envMapIntensity = 3 * 0.4;

      mesh.rotation.set(1.1, 0, 0.5);
      mesh.castShadow = true;
      spin.add(mesh);
      group.add(spin);
      group.scale.setScalar(b.radius || 1);
      scene.add(group);
      return {
        spec: b, id: b.id, melody: !!b.melody,
        colorHex, color: new THREE.Color(colorHex), materialKey: materialDef?.key || 'auto',
        group, spin, mesh, mat: mesh.material, tex,
      };
    });
    this.ballById = new Map(this.balls.map((x) => [x.id, x]));
    // 兼容旧引用（单球路径）：0 号球即旧版那一颗
    this.ball = this.balls[0].group;
    this.spin = this.balls[0].spin;
    // 单盏球灯：不随球数加灯（多灯会重编 shader、拉长建台），每帧跟随最近一次碰撞所属的球
    this.ballLight = new THREE.PointLight(new THREE.Color(baseBallColor), 0.5, 2.6, 1.8);
    this.ballLight.position.set(0, 0, ZB - 0.25);
    scene.add(this.ballLight);

    const isDark = this.isDark = meta.themeMode === 'dark' || isDarkHex(lv.secs[0]?.wall || meta.wall);
    this.hitStyle = meta.hitStyle || 'flash';
    this.useHitLight = !!meta.hitLight;
    if (isDark) {
      this.wallMat.roughness = 0.92;
      this.wallMat.envMapIntensity = 0.08;
    }

    // 道具、轨道、小碗
    // 循环片（lv.loop）：结尾落回去的地方照搬一份“开头那一屏”——标题、轨道、挡销、头几个道具和贴纸，
    // 整体挪 (gx, gy)。副本永远是没被砸过的样子，所以最后一帧和第一帧一模一样
    const lp = lv.loop, gx = lp ? lp.dx : 0, gy = lp ? lp.dy : 0, GY = -12;
    this.period = lv.T1 - lv.T0;
    this.cull = [];
    if (lv.pics) await loadPics(lv.pics, [...new Set(lv.hits.map(h => h.prop))]);
    const propOpts = { awaken: this.hitStyle === 'awaken', dark: isDark };
    const addProp = (h) => {
      const instrument = !PROPS[h.prop]?.pic ? instrumentForHit(meta.instrument, h, lv) : null;
      const ownerBall = this.ballById.get(h.ball);
      const instrumentColor = lv.ensemble ? h.color : (lv.ballCount > 1 ? ownerBall?.color : null);
      const opts = instrument ? { ...propOpts, instrument, instrumentColor } : propOpts;
      // 碰撞目标统一用原版（v1）分段色板，不再把合奏挡板染成球色（v3.209 原版风味定稿）
      const p = makeProp(h, lv.secs[h.sec].palette, opts);
      p.theta = p.group.rotation.z;
      p.cull = { obj: p.group, x: h.x, y: h.y, r: 1.2, on: false };
      this.cull.push(p.cull);
      return p;
    };
    this.props = lv.hits.map(addProp);
    this.ghosts = lp ? lv.hits.filter(h => h.y > GY).map(h => addProp({ ...h, x: h.x + gx, y: h.y + gy, cx: h.cx + gx, cy: h.cy + gy })) : [];
    const addRail = (rail) => {
      const a = rail.pts[0], b = rail.pts[rail.pts.length - 1];
      this.cull.push({ obj: railMesh(rail, this.trash), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: Math.abs(a.x - b.x) / 2 + 1, on: false });
    };
    lv.rails.forEach(addRail);
    if (lp) lv.rails.filter(r => r.pts[0].y > GY).forEach(r => addRail({ ...r, pts: r.pts.map(q => ({ ...q, x: q.x + gx, y: q.y + gy })) }));
    const addGate = (x, y) => {
      const g = new THREE.Group();
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 10).rotateX(Math.PI / 2), sharedMaterials.metal);
      rod.scale.z = ZB + 0.35; rod.position.z = (ZB + 0.35) / 2;
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), sharedMaterials.gold);
      knob.position.z = ZB + 0.35;
      rod.castShadow = knob.castShadow = true;
      g.add(rod, knob);
      g.position.set(x, y, 0);
      root.add(g);
      return g;
    };
    if (lv.gate) {       // 开场拦球的小挡销：到点缩回墙里（副本那根一直伸着，把落回来的球拦住）
      this.gate = addGate(lv.gate.x, lv.gate.y);
      if (lp) addGate(lv.gate.x + gx, lv.gate.y + gy);
    }
    this.cup = null;
    if (lv.cup) {
      this.cup = makeCup(lv.cup, meta.ball?.cup || lv.secs[lv.secs.length - 1].accent || '#ffb347');
      this.cull.push({ obj: this.cup.group, x: lv.cup.x, y: lv.cup.y, r: 1.5, on: false });
    }

    // E-08 创意片头片尾：片头「音乐盒」外壳（装饰，不改球/拍点），片尾收藏杯汇聚光（只叠加视觉）。
    const introOutroMode = normalizeIntroOutroMode(meta.introOutro);
    this.introBox = null;
    if (introOutroMode !== 'off' && lv.gate) {
      this.introBox = makeIntroMusicBox(lv.gate.x, lv.gate.y, meta.secs?.[0]?.accent || '#ffb347');
      this.cull.push({ obj: this.introBox.group, x: lv.gate.x, y: lv.gate.y, r: 1.6, on: false });
    }
    this.outroRing = null;
    if (introOutroMode !== 'off' && lv.cup) {
      this.outroRing = makeOutroConverge(lv.cup, meta.ball?.cup || lv.secs[lv.secs.length - 1].accent || '#ffb347');
      this.cull.push({ obj: this.outroRing.group, x: lv.cup.x, y: lv.cup.y, r: 1.8, on: false });
    }

    // 文字
    const addDecal = (d) => {
      const wallHex = d.t !== undefined ? (lv.secs[lv.secAt(d.t)]?.wall || meta.wall) : (lv.secs[0]?.wall || meta.wall);
      const m = decalMesh(d, font, this.trash, isDark || isDarkHex(wallHex));
      if (d.dy !== undefined) root.add(m);
      else this.cull.push({ obj: m, x: d.x, y: d.y, r: d.hw + 1, on: false });
      return { d, m };
    };
    // v3.58：setLevel 细分（geo / 字体等待 / 贴纸等待）默认就记，不依赖 ?profile=1；
    // profile 逐版明细仍只在开关下写（level.js enableProfile）。
    this.stageTiming = null;
    const tFontW = performance.now();
    await fontReady;                     // 贴字要用字体，几何已经建完，这里才等
    const fontWaitMs = performance.now() - tFontW;
    this.decals = lv.decals.map(addDecal);
    if (lp) lv.decals.filter(d => d.t === undefined && d.y > GY).forEach(d => this.decals.push(addDecal({ ...d, x: d.x + gx, y: d.y + gy })));

    // 贴纸（带一层淡淡的投影，像真的贴在墙上）；一级（首帧可见集合）已解完才建组，二级后台补纹理
    const tStkW = performance.now();
    await stickersFrameReady;
    const stickerWaitMs = performance.now() - tStkW;
    this.stageTiming = {
      geoMs: +(tFontW - tGeo0).toFixed(2),
      fontWaitMs: +fontWaitMs.toFixed(2),
      stickerWaitMs: +stickerWaitMs.toFixed(2),
      buildMs: +(performance.now() - buildStart).toFixed(2),
    };
    this.stickers = [];
    // 待补文件 → 组回调注册表（pendingCbs / mats / applyFile / flushStickers）已在 IIFE 之前声明，见上
    const addSticker = (s, i) => {
      const mm = mats[s.file] || (mats[s.file] = [
        new THREE.MeshStandardMaterial({ map: texMap[s.file] || null, transparent: true, alphaTest: 0.02, depthWrite: false, roughness: 0.55, metalness: 0 }),
        new THREE.MeshBasicMaterial({ map: texMap[s.file] || null, color: 0x2a1c10, transparent: true, opacity: 0.16, depthWrite: false }),
      ]);
      const g = new THREE.Group();
      const w = s.ar >= 1 ? s.r * 2 : s.r * 2 * s.ar, h = s.ar >= 1 ? s.r * 2 / s.ar : s.r * 2;
      const sh = new THREE.Mesh(this.plane, mm[1]);
      sh.scale.set(w, h, 1); sh.position.set(0.035, -0.045, -0.003); sh.renderOrder = 1;
      const m = new THREE.Mesh(this.plane, mm[0]);
      m.scale.set(w, h, 1); m.receiveShadow = true; m.renderOrder = 2;
      g.add(sh, m);
      g.position.set(s.x, s.y, 0.012 + (i % 7) * 0.0006);
      g.rotation.z = s.rot;
      g.visible = !!texMap[s.file];                       // 未解码先隐藏，纹理到位再显（不许后补弹跳）
      this.cull.push({ obj: g, x: s.x, y: s.y, r: s.r + 0.5, on: false });
      this.stickers.push({ s, g });
      if (!texMap[s.file]) {
        const cbs = pendingCbs.get(s.file) || [];
        cbs.push(() => { applyFile(s.file); g.visible = true; });
        pendingCbs.set(s.file, cbs);
      }
    };
    lv.stickers.forEach(addSticker);
    if (lp) lv.stickers.forEach((s, i) => { if (s.y > GY) addSticker({ ...s, x: s.x + gx, y: s.y + gy, hit: -1 }, i); });
    flushStickers();                                     // 一级已解、组才刚建：把现成纹理补上

    // 氛围粒子：plan 里用到哪种就建哪种。一段的 fx 可以写一种、"rain+wind"，或数组 ["leaf", "wind"]
    this.ambient = {};
    this.secFx = lv.secs.map(s => fxList(s).map(f => ({ f, layers: FX_LAYERS[f] || { [f]: 1 } })));
    const need = {};
    lv.secs.forEach((s, k) => this.secFx[k].forEach(({ layers }) => { for (const l in layers) need[l] = Math.max(need[l] || 0, layers[l] * s.fxAmt); }));
    for (const type in need) {
      const cfg = AMBIENT[type], rnd = mulberry32(type.length * 7919 + type.charCodeAt(0) * 31 + 13);
      const itemCount = Math.max(1, Math.round(Math.ceil(cfg.n * clamp(need[type], 1, 1.5)) * this.quality.particleScale));
      const items = Array.from({ length: itemCount }, () => {
        const m = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.tex[cfg.tex], color: cfg.color, transparent: true, depthWrite: false, opacity: 0 }));
        m.visible = false; m.renderOrder = type === 'drip' ? 0.5 : 6;      // 水痕画在贴纸和字的下面
        scene.add(m);
        const it = { m, a: rnd(), b: rnd(), c: rnd(), d: rnd(), e: rnd(), z: 0.3 + rnd() * 2.4 };
        if (cfg.colors) it.col = cfg.colors[Math.floor(rnd() * cfg.colors.length)];
        return it;
      });
      this.ambient[type] = { cfg, items };
    }
    this.wallCols = lv.secs.map(s => new THREE.Color(s.wall || meta.wall));
    // 镜头慢慢晃的三个频率；循环片取整到“整片正好晃整数个来回”，首尾才接得上
    this.sway = [0.23, 0.15, 0.19].map(w => (lp ? Math.max(1, Math.round(w * this.period / (2 * Math.PI))) * 2 * Math.PI / this.period : w));

    // 可选：导演诗意特效（work/director.json）+ 单曲自定义插件（<工程目录>/custom_fx.js）
    let customFn = null;
    if (base && meta.hasCustomFx) {
      try {
        const mod = await import(/* @vite-ignore */ `${new URL(base, location.href).href}custom_fx.js`);
        if (typeof mod.renderCustomFX === 'function') customFn = mod.renderCustomFX;
      } catch {}
    }
    this.directorFx = new DirectorFX(lv.director, customFn);
    if (this.directorFx.enabled) {
      this.fxCanvas = document.createElement('canvas');
      this.fxCanvas.width = this.W;
      this.fxCanvas.height = this.H;
      this.fxCtx = this.fxCanvas.getContext('2d');
      this.fxTex = new THREE.CanvasTexture(this.fxCanvas);
      this.fxTex.colorSpace = THREE.SRGBColorSpace;
      this.fxTex.minFilter = THREE.LinearFilter;
      const fxMat = new THREE.MeshBasicMaterial({ map: this.fxTex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
      this.fxQuad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), fxMat);
      this.fxQuad.renderOrder = 10;
      this.fxQuad.visible = false;
      this.hud.add(this.fxQuad);
      this.syncFxQuad();
    }
  }

  syncFxQuad() {
    if (!this.fxQuad || !this.fxCanvas) return;
    if (this.fxCanvas.width !== this.W || this.fxCanvas.height !== this.H) {
      this.fxCanvas.width = this.W;
      this.fxCanvas.height = this.H;
    }
    this.fxQuad.scale.set(this.W, this.H, 1);
    this.fxQuad.position.set(this.W / 2, this.H / 2, -1);
  }

  setQuality(plan = {}) {
    this.quality = {
      tier: String(plan.tier || 'full'),
      pixelRatio: Number(plan.pixelRatio) > 0 ? Number(plan.pixelRatio) : 2,
      shadowSize: Number(plan.shadowSize) > 0 ? Number(plan.shadowSize) : 2048,
      particleScale: Number(plan.particleScale) > 0 ? Math.min(1, Number(plan.particleScale)) : 1,
      reflection: plan.reflection !== false,
    };
    if (this.sun?.shadow) {
      this.sun.shadow.mapSize.set(this.quality.shadowSize, this.quality.shadowSize);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    const envMul = this.quality.reflection ? 1 : 0.4;
    for (const b of this.balls || []) {
      if (b?.mat) b.mat.envMapIntensity = (b.mat.userData?.baseEnvMapIntensity ?? 3) * envMul;
    }
    return { ...this.quality };
  }

  resize(w, h, dpr = 1) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.W = w; this.H = h;
    this.hudCam.right = w; this.hudCam.top = h;
    this.hudCam.updateProjectionMatrix();
    for (const k of [...this.lineCache.keys()]) this.dropLine(k);
    const viewH = Math.max(6.7 / this.camera.aspect, 9);
    this.boxW = Math.max(11, viewH * this.camera.aspect + 4.5);      // 氛围粒子的盒子比画面宽一圈（横屏时跟着变宽）
    this.dist = viewH / (2 * Math.tan(FOV * Math.PI / 360));
    this.camera.updateProjectionMatrix();
    this.syncFxQuad();
  }

  render(t) {
    const lv = this.level, meta = lv.meta, secs = lv.secs, v = this.view;
    t = clamp(t, lv.T0, lv.T1);
    const fxs = this.fxState(t);
    // 每颗球各自查表取位置与自转（N=1 时即 lv.posAt / lv.spinAt，与旧版一致）
    for (const b of this.balls) {
      if (lv.ensemble) {
        const state = b.spec.sampleAt(t);
        b.group.visible = !!state;
        b.lifeId = state?.lifeId;
        if (state) {
          b.group.position.set(state.x, state.y, state.z);
          b.spin.rotation.z = state.spin;
          const materialDef = lv.meta.ball?.material || null;
          b.mat.emissiveIntensity = (materialDef?.surface?.emissiveIntensity ?? .55) + (materialDef?.surface?.pulse ?? .56) * state.energy;
        }
        continue;
      }
      const p = b.spec.posAt ? b.spec.posAt(t) : [0, 0];
      b.group.position.set(p[0], p[1], ZB);
      b.spin.rotation.z = b.spec.spinAt ? b.spec.spinAt(t) : 0;
    }

    // 墙色、光线跟着段落走
    const wc = this.tmpColor.copy(this.wallCols[0]);
    let light = secs[0].light;
    for (let k = 1; k < secs.length; k++) {
      const f = smooth(secs[k].t0 - 0.4, secs[k].t0 + 1.1, t);
      if (f <= 0) break;
      wc.lerp(this.wallCols[k], f);
      light += (secs[k].light - light) * f;
    }
    const lp = lv.loop;
    if (lp) {      // 循环片：落回开头的那一段里，墙色和光线变回第一段的样子
      const f = smooth(lp.tLeave + 0.05, lp.tLand, t);
      if (f > 0) { wc.lerp(this.wallCols[0], f); light += (secs[0].light - light) * f; }
    }
    if (fxs.bolt > 0.003) wc.lerp(WHITE, 0.3 * Math.min(1, fxs.bolt));      // 闪电：整面墙亮一下
    this.wallMat.color.copy(wc);
    this.scene.background.copy(wc);
    // E-07 音乐驱动环境：只对环境光与星点做有界叠加，不改墙色 / 弹道 / 命中。
    const ambientMode = meta.musicAmbient || 'auto';
    const energy = Array.isArray(lv.ensemble?.tracks) ? 0.5 : 0.35;
    const band = fxs.bolt > 0.02 ? 0.6 : 0.2;
    const ambientBoost = ambientMode === 'off' ? 0 : Math.min(0.22, ambientMode === 'soft' ? 0.1 : (energy * 0.6 + band * 0.4) * 0.22);
    const ambientLight = ambientMode === 'off' ? 1 : Math.max(0.9, Math.min(1.12, 1 + ambientBoost * 0.12));
    this.sun.intensity = 1.9 * light * ambientLight * (1 + 1.5 * fxs.bolt);
    this.hemi.intensity = 0.9 * (0.6 + 0.4 * light) * ambientLight * (1 + 0.9 * fxs.bolt);

    // 镜头：跟着平滑后的球走，慢慢左右晃；重拍轻轻推一下
    const frame = lv.ensemble ? lv.framingAt(t) : null;
    const [cx, cy] = frame ? [frame.x, frame.y] : lv.camAt(t);
    const co = meta.camera || {};
    const director = lv.director?.camera || {};
    const dirAnchors = Array.isArray(lv.director?.anchors) ? lv.director.anchors : [];
    let dirAnchor = null;
    for (const a of dirAnchors) {
      if (typeof a?.t === 'number' && a.t <= t && (!dirAnchor || a.t > dirAnchor.t)) dirAnchor = a;
    }
    const dirAge = dirAnchor ? t - dirAnchor.t : 99;
    const dirFade = dirAge >= 0 && dirAge <= .45 ? 1 - dirAge / .45 : 0;
    const directorPitch = dirAnchor ? dirAnchor.pitch * dirFade : 0;
    const directorPunch = dirAnchor ? dirAnchor.punch * dirFade : 0;
    const yaw = (co.yaw ?? 0.17) * Math.sin(this.sway[0] * t + 0.4) + v.yaw;
    // 总俯仰封顶：墙面是斜视平面，俯仰过大/短时跳变会让墙面贴纸与间距被透视压矮再弹回（v3.199）。
    const pitch = clamp((co.pitch ?? 0.47) + (co.pitchSway ?? 0.08) * Math.sin(this.sway[1] * t + 1.3) + v.pitch + directorPitch, 0.28, 0.62);
    const roll = (co.roll ?? 0.05) * Math.sin(this.sway[2] * t + 2.2);
    // 冲击归属：取最近一次碰撞所属的那颗球；旋律球（melody=true）冲击强度 ×2，其余 ×1
    let punch = 0;
    let ownerBall = this.balls[0] || null;
    const hi = lv.hitBefore(t);
    if (hi >= 0) {
      const h = lv.hits[hi], age = t - h.t;
      ownerBall = this.ballById.get(h.ball) || this.balls[0] || null;
      if (lv.ensemble) punch = frame.punchScale * co.punch * lv.groupAt(t).acc * Math.exp(-age / .11);
      else if (h.acc > 0.45) {
        const mul = ownerBall && ownerBall.melody ? 2 : 1;
        punch = (co.punch ?? 0.014) * h.acc * mul * Math.exp(-age / 0.11) + directorPunch;
      }
    }
    // 多球视距适度拉远：dist = base × (1 + 0.10 × (ballCount − 1))；N=1 系数为 1，与旧版一致
    const bc = lv.ballCount || this.balls.length;
    const distFactor = frame ? frame.distance : 1 + 0.10 * (bc - 1);
    const tx = cx + v.dx, ty = cy - 0.9 + v.dy, tz = 0.5, dist = this.dist / v.zoom * (1 - punch) * distFactor;
    this.lastCam = { pitch, yaw, roll, dist, punch };
    const cam = this.camera;
    cam.position.set(tx + dist * Math.sin(yaw) * Math.cos(pitch), ty + dist * Math.sin(pitch), tz + dist * Math.cos(yaw) * Math.cos(pitch));
    cam.up.set(Math.sin(roll), Math.cos(roll), 0);
    cam.lookAt(tx, ty, tz);

    this.wall.position.set(tx, ty, 0);
    this.sun.position.set(tx, ty, 0).addScaledVector(LIGHT_DIR, 45);
    this.sun.target.position.set(tx, ty, 0);
    this.sun.target.updateMatrixWorld();

    // 单盏球灯：N=1 即旧版固定在球上；多球跟随最近碰撞归属球，换球后 0.16s 内从上一颗平滑过渡（不再瞬移跳变）
    if (lv.ensemble) {
      // Emissive surfaces and simultaneous local glows provide the lighting.
      this.ballLight.intensity = 0;
    } else if (this.ballLight) {
      const ob = ownerBall || this.balls[0];
      if (ob) {
        const bl = this.ballLight;
        const prev = hi > 0 ? this.ballById.get(lv.hits[hi - 1].ball) : null;
        if (this.balls.length > 1 && prev && prev !== ob) {
          const k = 1 - Math.exp(-Math.max(0, t - lv.hits[hi].t) / 0.16);
          bl.position.set(
            ob.group.position.x * k + prev.group.position.x * (1 - k),
            ob.group.position.y * k + prev.group.position.y * (1 - k),
            ZB - 0.25,
          );
          bl.color.setRGB(
            ob.color.r * k + prev.color.r * (1 - k),
            ob.color.g * k + prev.color.g * (1 - k),
            ob.color.b * k + prev.color.b * (1 - k),
          );
        } else {
          bl.position.set(ob.group.position.x, ob.group.position.y, ZB - 0.25);
          bl.color.copy(ob.color);
        }
      }
    }

    const spanX = 9 * Math.max(1, cam.aspect) + 4;
    for (const c of this.cull) {
      // Cull outside the camera margin, independently of event time.
      const on = Math.abs(c.x - tx) < spanX + c.r && Math.abs(c.y - ty) < 12 + c.r;
      if (on !== c.on) { c.on = on; if (on) this.root.add(c.obj); else this.root.remove(c.obj); }
    }

    // 刮风下雨时道具跟着风轻轻晃（没风的时候正好回到原位）
    const sway = fxs.wind * (0.6 + 0.4 * Math.sin(0.8 * t));
    for (const list of [this.props, this.ghosts]) {
      for (const p of list) if (p.cull.on && !p.hit.fixed) p.group.rotation.z = p.theta + (sway ? sway * 0.045 * Math.sin(t * (3.2 + 2 * p.hit.r2) + p.hit.r1 * 40) : 0);
    }

    // E-05 机关连锁：最近一小段时间内的真实命中密度带动相邻机关；密集段自动降低连锁强度。
    const chainMode = meta.chain || 'auto';
    let chainEnv = 0;
    if (chainMode !== 'off') {
      let recent = 0;
      for (let i = Math.max(0, hi - 4); i <= hi; i++) {
        const age = t - lv.hits[i].t;
        if (age >= 0 && age < 0.5) recent += Math.exp(-age / 0.16);
      }
      const dense = recent >= 3.2;
      const links = chainMode === 'soft' ? 1 : (dense ? 0 : (recent >= 1.8 ? 1 : 2));
      chainEnv = Math.min(1, recent / 2.4) * (links === 0 ? 0.35 : 1) * (links === 2 ? 1 : 0.6);
    }

    // 道具反应
    const active = [];
    const iA = Math.max(0, lv.hitBefore(t - 1.7) + 1), iB = hi;
    if (this.hitStyle === 'awaken') {
      // 永久觉醒模式：画面内所有道具按纯函数 (t - h.t, t) 更新；副本 ghosts 恒为 -1（未击休眠态，保证无缝循环）
      for (const p of this.props) {
        if (!p.cull.on) continue;
        const age = t - p.hit.t;
        p.update(age, t);
        if (age >= 0 && age < 1.1) active.push({ p, age });
      }
      for (const p of this.ghosts) {
        if (p.cull.on) p.update(-1, t - this.period);
      }
    } else {
      for (const p of this.props) {
        if (p.live && (p.hit.id < iA || p.hit.id > iB)) { p.update(100, t); p.live = false; }
      }
      for (let i = iA; i <= iB; i++) {
        const p = this.props[i], age = t - p.hit.t;
        p.update(age, t);
        p.live = true;
        if (age < 1.1) active.push({ p, age });
      }
      // 太阳这类会一直慢慢转的道具：在画面附近的都跟着 t 转（副本按“下一圈的时间”转，和第一帧对得上）
      for (const p of this.props) if (p.cull.on && !p.live && p.hit.prop === 'sun') p.update(100, t);
      for (const p of this.ghosts) if (p.cull.on && p.hit.prop === 'sun') p.update(100, t - this.period);
    }
    if (lv.ensemble) {
      for (let i = active.length - 1; i >= 0; i--) {
        const h = active[i].p.hit;
        if (this.ballById.get(h.ball).lifeId !== h.lifeId) active.splice(i, 1);
      }
    }
    // E-05：把连锁强度叠加到机关材质发光上（只放大发光，不改几何 / 弹道 / 命中时刻）。
    if (chainEnv > 0.001) {
      for (const list of [this.props, this.ghosts]) {
        for (const p of list) {
          if (!p.cull?.on) continue
          p.group?.traverse?.((obj) => {
            const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : []
            for (const mat of mats) if (mat?.userData?.instrumentFx && Number.isFinite(mat.emissiveIntensity)) {
              mat.emissiveIntensity = mat.emissiveIntensity * (1 + 0.8 * chainEnv) + 0.25 * chainEnv
            }
          })
        }
      }
    }

    active.sort((m, n) => m.age - n.age);
    // 动态彩色 3D PointLight 照墙（plan.hitLight = true 时激活）
    for (let i = 0; i < this.hitLights.length; i++) {
      const pl = this.hitLights[i];
      const e = this.useHitLight ? active[i] : null;
      if (e && e.age < 0.75) {
        const pulse = Math.exp(-e.age * 6.2);
        const h = e.p.hit;
        pl.color.copy(e.p.color);
        pl.position.set(h.cx, h.cy, ZB + 0.55);
        pl.intensity = pulse * (this.isDark ? 6.5 : 3.2) * (0.75 + 0.45 * h.acc);
      } else {
        pl.intensity = 0;
      }
    }
    this.glows.forEach((g, i) => {
      const e = active[i];
      const k = e ? GLOW_WEIGHT[PROPS[e.p.hit.prop].kind] * (0.6 + 0.6 * e.p.hit.acc) * (e.age < 0.15 ? 1 : Math.exp(-(e.age - 0.15) / 0.3)) : 0;
      g.visible = k > 0.01;
      if (!g.visible) return;
      const h = e.p.hit;
      g.position.set(h.cx + 0.25, h.cy - 0.4, 0.03 + i * 0.001);
      g.scale.setScalar(3.4 + e.age * 1.5);
      g.material.color.copy(e.p.color);
      g.material.opacity = k;
    });
    this.rings.forEach((g, i) => {
      const e = active[i];
      g.visible = !!e && e.age < 0.4;
      if (!g.visible) return;
      const h = e.p.hit, u = e.age / 0.4;
      g.position.set(h.x - h.nx * R, h.y - h.ny * R, ZB + 0.3);
      g.scale.setScalar((0.18 + 0.75 * (1 - (1 - u) * (1 - u))) * (0.8 + 0.5 * h.acc));
      g.material.color.copy(e.p.color).lerp(new THREE.Color(0xffffff), 0.35);
      g.material.opacity = 0.75 * (1 - u);
    });

    // 碰撞粒子
    let si = 0;
    for (const e of active) {
      const h = e.p.hit, cfg = PFX[PROPS[h.prop].fx] || PFX.spark;
      if (e.age > cfg.life) continue;
      const n = cfg.n + (h.acc > 0.55 ? 2 : 0), rnd = mulberry32(h.id * 131 + 7);
      const base = Math.atan2(h.ny, h.nx), u = e.age / cfg.life;
      for (let j = 0; j < n && si < this.sparks.length; j++) {
        const m = this.sparks[si++];
        const r1 = rnd(), r2 = rnd(), r3 = rnd(), r4 = rnd();
        let ox = h.x - h.nx * R, oy = h.y - h.ny * R, vx, vy;
        if (h.prop === 'cloud') {            // 云被砸到就掉几滴雨
          ox = h.cx + (r1 - 0.5) * 1.3 * h.cr; oy = h.cy - h.cr * 0.55; vx = 0; vy = -0.6 - 2 * r2;
        } else {
          const ang = base + (r1 - 0.5) * 2.4, sp = cfg.sp[0] + (cfg.sp[1] - cfg.sp[0]) * r2;
          vx = Math.cos(ang) * sp; vy = Math.sin(ang) * sp + cfg.up;
        }
        m.visible = true;
        m.material.map = this.tex[cfg.tex];
        if (cfg.color === 'prop') m.material.color.copy(e.p.color); else m.material.color.set(cfg.color);
        m.position.set(ox + vx * e.age, oy + vy * e.age + 0.5 * cfg.g * e.age * e.age, ZB + 0.1 + r3 * 0.4);
        const size = cfg.size * (0.7 + 0.6 * r4) * (cfg.tex === 'spark' ? 1 - u * 0.6 : 1);
        m.scale.set(size, size, 1);
        m.rotation.z = cfg.tex === 'drop' ? 0 : (r3 - 0.5) * 2 + (r4 - 0.5) * 9 * e.age;
        m.material.opacity = (1 - u * u) * 0.95;
      }
    }
    for (; si < this.sparks.length; si++) this.sparks[si].visible = false;

    // 多球碰撞余辉：最近 0.9s 内的碰撞点在接触处留一枚球色光斑并淡出（N=1 不显示，保持旧版逐像素一致）
    let gi = 0;
    if (this.balls.length > 1) {
      for (let i = hi; i >= 0 && gi < this.afterglows.length; i--) {
        const h = lv.hits[i], age = t - h.t;
        if (age < 0) continue;
        if (age > 0.9) break;
        if (lv.ensemble && this.ballById.get(h.ball).lifeId !== h.lifeId) continue;
        const m = this.afterglows[gi++];
        const ub = age / 0.9;
        const bb = this.ballById.get(h.ball) || this.balls[0];
        m.visible = true;
        m.position.set(h.x - h.nx * R, h.y - h.ny * R, ZB + 0.27);
        m.scale.setScalar((1.0 + 1.5 * (1 - (1 - ub) * (1 - ub))) * (0.8 + 0.45 * h.acc));
        m.material.color.copy(bb.color).lerp(WHITE, 0.25);
        const bbTrail = this._trailOf(this.ballById.get(h.ball) || {});
        m.material.opacity = 0.62 * (1 - ub * ub) * (0.65 + 0.5 * h.acc) * (0.35 + 0.65 * bbTrail);
      }
    }
    for (; gi < this.afterglows.length; gi++) this.afterglows[gi].visible = false;

    // Keep the larger wall decorations clear of active lettering.
    let captionWidth = 0;
    if (lv.ensemble) for (const { d, m } of this.decals) {
      if (d.dy === undefined) continue;
      m.visible = t >= d.t && t < d.tEnd;
      if (!m.visible) continue;
      const fade = Math.min(.13, (d.tEnd - d.t) * .25);
      const k = (d.kind === 'title' && d.t === lv.T0 ? 1 : smooth(d.t, d.t + fade, t)) * (1 - smooth(d.tEnd - fade, d.tEnd, t));
      m.position.set(cx, cy + d.dy, d.dy < 0 ? ZB + .12 : .02);
      m.scale.setScalar(.94 + .06 * k);
      m.material.opacity = k;
      if (d.dy < 0) captionWidth = Math.max(captionWidth, (d.hw + .15) * k);
    }
    // 贴纸被附近的碰撞震一下
    for (const { s, g } of this.stickers) {
      let rot = s.rot, sc = 1;
      if (s.hit >= 0) {
        const age = t - lv.hits[s.hit].t;
        if (age > 0 && age < 1.5) { rot += wob(age, 0.16 * (s.tw > 0.5 ? 1 : -1), 17, 4.5); sc += 0.13 * Math.exp(-age * 6); }
      }
      if (sway) rot += sway * 0.1 * Math.sin(t * (4.5 + 3 * s.tw) + s.tw * 50);      // 贴纸被风吹得一掀一掀
      if (captionWidth) {
        const dx = Math.max(0, Math.abs(s.x - cx) - captionWidth);
        const dy = Math.max(0, Math.abs(s.y - cy + 2.9) - .9);
        sc *= smooth(.06, s.r * 1.6 + .25, Math.hypot(dx, dy));
      }
      g.rotation.z = rot;
      g.scale.setScalar(sc);
    }
    // 歌词关键词：唱到的时候弹出来
    for (const { d, m } of this.decals) {
      if (d.dy !== undefined) continue;
      if (d.t === undefined) { m.visible = true; continue; }
      const age = t - d.t;
      m.visible = age > 0;
      if (age > 0) m.scale.setScalar((age > 1.2 ? 1 : 1 - Math.exp(-age * 9) * Math.cos(age * 15)) * (d.kind === 'cta' ? 1 + 0.05 * Math.sin(age * 7) * smooth(0.6, 1.4, age) : 1));      // 提示一直轻轻地一鼓一鼓
    }
    if (this.cup) {
      this.cup.update(t - lv.cup.tLand);
    }
    // E-08 片头片尾演出：片头音乐盒随开场挡销淡入淡出；片尾收藏杯汇聚光在落杯后扩散。
    if (this.introBox) this.introBox.update(t - lv.gate.t);
    if (this.outroRing) this.outroRing.update(t - lv.cup.tLand);
    if (this.gate) this.gate.position.z = -(ZB + 0.5) * smooth(lv.gate.t - 0.14, lv.gate.t - 0.02, t);

    // 氛围粒子：位置都是 t 的纯函数，装在一个跟着镜头走的盒子里循环。风一律往左吹（和雨丝的斜向一致）
    const bw = this.boxW;
    for (const type in this.ambient) {
      const { cfg, items } = this.ambient[type];
      const amt = fxs.amt[type] || 0, col = fxs.col[type];
      const on = amt > 0.01;
      const count = Math.round(cfg.n * Math.min(1.5, amt));
      items.forEach((it, i) => {
        const m = it.m;
        m.visible = on && i < Math.max(count, 1);
        if (!m.visible) return;
        const { a, b, c, d, e } = it;
        let x, y, w, h, z = it.z, rot = 0, op = cfg.op * Math.min(1, amt * 1.5);
        if (type === 'rain' || type === 'downpour') {
          // 雨：离镜头近的雨丝又大又快、远的又细又淡；斜度跟着阵风一阵一阵变（暴雨斜得多）
          const q = (it.z - 0.3) / 2.4, hv = type === 'downpour';
          const sp = (hv ? 13 + 5 * c : 10 + 4 * c) * (0.85 + 0.4 * q);
          const vx = hv ? -(5.5 + 2.5 * Math.sin(0.8 * t)) : -(2.4 + 1.2 * Math.sin(0.8 * t));
          x = a * bw + (hv ? -(5.5 * t - 3.125 * Math.cos(0.8 * t)) : -(2.4 * t - 1.5 * Math.cos(0.8 * t))); y = b * BOXH - sp * t;
          w = (0.035 + 0.03 * d) * (0.7 + 0.7 * q); h = (0.45 + 0.45 * d) * (0.7 + 0.8 * q) * (hv ? 1.25 : 1); rot = -Math.atan2(-vx, sp);
          op *= (0.45 + 0.55 * e) * (0.6 + 0.4 * q);
        } else if (type === 'drip') {      // 顺着墙面往下淌的水痕
          x = a * bw; y = b * BOXH - (0.3 + 0.5 * c) * t; w = 0.05 + 0.03 * d; h = 0.3 + 0.35 * d; z = 0.016 + (i % 9) * 0.0004;
          op *= 0.5 + 0.5 * e;
        } else if (type === 'gust') {      // 风线：一道一道横着扫过去，时隐时现
          x = a * bw - (9 + 5 * c) * t; y = b * BOXH + 0.5 * Math.sin(1.3 * t + e * 6);
          w = 2.6 + 1.6 * d; h = w * 0.4;
          op *= Math.pow(Math.max(0, Math.sin(t * (0.9 + 0.8 * c) + e * 6)), 1.5);
        } else if (type === 'debris') {    // 被风卷着跑的碎叶
          x = a * bw - (7 + 5 * c) * (0.6 * t - 0.25 * Math.cos(0.8 * t)) / 0.6; y = b * BOXH - 0.5 * t + 0.7 * Math.sin(t * 2.3 + e * 6);
          w = h = 0.2 + 0.14 * d; rot = t * (4 + 5 * d) + e * 6;
        } else if (type === 'leaf') {
          x = a * bw - (3.2 + 2 * c) * t; y = b * BOXH - 0.7 * t + 0.4 * Math.sin(t * 2 + e * 6);
          w = h = 0.2 + 0.14 * d; rot = t * (2 + 3 * d) + e * 6;
        } else if (type === 'spark' || type === 'star') {
          x = a * bw; y = b * BOXH; w = h = 0.12 + 0.2 * d; rot = t * 0.5 + e * 6;
          const twinkle = ambientMode === 'off' ? 1 : Math.max(0.55, Math.min(1.35, 1 + ambientBoost * 1.6));
          op *= Math.pow(Math.max(0, Math.sin(t * (1.6 + 2 * c) + e * 6)), 2) * twinkle;
        } else if (type === 'note' || type === 'heart' || type === 'bubble') {
          x = a * bw + 0.35 * Math.sin(t * (0.7 + d) + e * 6); y = b * BOXH + (0.45 + 0.4 * c) * t;
          w = h = 0.2 + 0.12 * d; rot = 0.3 * Math.sin(t + e * 6);
        } else {   // petal / snow：慢慢飘落，顺风往左偏
          x = a * bw + 0.5 * Math.sin(t * (0.8 + d) + e * 6) - 0.3 * t; y = b * BOXH - (0.9 + 0.8 * c) * t;
          w = h = (type === 'snow' ? 0.07 + 0.09 * d * (0.6 + 0.6 * (it.z - 0.3) / 2.4) : 0.16 + 0.1 * d); rot = t * (1 + 2 * d) + e * 6;
        }
        m.position.set(tx - bw / 2 + mod(x - (tx - bw / 2), bw), ty - BOXH / 2 + mod(y - (ty - BOXH / 2), BOXH), z);
        m.scale.set(w, h, 1);
        m.rotation.z = rot;
        m.material.opacity = op;
        m.material.color.set(col || it.col || cfg.color);
      });
    }

    // 下雨时道具上溅起的小水花：每个在画面里的道具隔一阵被雨点砸一下
    let wi = 0;
    if (fxs.wet > 0.02) {
      for (const p of this.props) {
        if (!p.cull.on || !p.group.visible || wi >= this.splashes.length - 3) continue;
        const hh = p.hit, P = 0.45 + 0.6 * hh.r2, ph = t / P + hh.r1 * 7, n = Math.floor(ph), age = (ph - n) * P;
        if (age > 0.34) continue;
        const rnd = mulberry32(hh.id * 977 + n * 131 + 5);
        if (rnd() > fxs.wet * 0.75) continue;
        const round = PROPS[hh.prop].kind === 'round', ox = hh.cx + (rnd() - 0.5) * 1.4 * hh.cr, oy = hh.cy + (round ? hh.cr * 0.8 : 0.1), u = age / 0.34;
        for (let j = 0; j < 3; j++) {
          const m = this.splashes[wi++], vx = (rnd() - 0.5) * 2.6, vy = 1.6 + 1.6 * rnd(), sz = 0.09 + 0.06 * rnd();
          m.visible = true;
          m.position.set(ox + vx * age, oy + vy * age - 7 * age * age, ZB + 0.25);
          m.scale.set(sz, sz, 1);
          m.material.opacity = (1 - u * u) * 0.85 * Math.min(1, fxs.wet);
        }
      }
    }
    for (; wi < this.splashes.length; wi++) this.splashes[wi].visible = false;

    // 开头淡入、结尾淡出
    const fade = meta.loop ? 1 : Math.min(meta.fadeIn === 0 ? 1 : smooth(0, meta.fadeIn, t - lv.T0), 1 - smooth(lv.T1 - (meta.fadeOut || 0.001), lv.T1, t));
    this.renderer.toneMappingExposure = this.noFade ? 1 : fade;
    this.renderer.render(this.scene, cam);

    // 导演诗意特效层 + 逐句歌词 HUD 层
    const loopEnv = lp ? smooth(lv.T0, lv.T0 + 1.0, t) * (1 - smooth(lp.tLeave, lp.tRest, t)) : 1;
    let drawHud = false;
    if (this.fxQuad && this.directorFx) {
      if (this.directorFx.hasActive(t, loopEnv)) {
        const projectToScreen = (wx, wy, wz = ZB) => {
          this.tmpProj.set(wx, wy, wz).project(cam);
          return [(this.tmpProj.x * 0.5 + 0.5) * this.W, (-this.tmpProj.y * 0.5 + 0.5) * this.H];
        };
        this.directorFx.draw(this.fxCtx, this.W, this.H, t, loopEnv, lv, [cx, cy], projectToScreen);
        this.fxTex.needsUpdate = true;
        this.fxQuad.visible = true;
        drawHud = true;
      } else {
        this.fxQuad.visible = false;
      }
    }
    let hasLyric = false;
    if (this.lines.length && !this.noLyrics) {
      hasLyric = this.updateLyrics(t, this.noFade ? 1 : fade);
    }
    if (drawHud || hasLyric) {
      const r = this.renderer;
      r.autoClear = false;
      r.clearDepth();
      r.render(this.hud, this.hudCam);
      r.autoClear = true;
    }
  }

  // 这一刻的天气：每层氛围粒子的浓度和颜色、风力（贴纸道具晃多少）、雨势（溅水花）、闪电亮度。
  // 循环片的第一帧和最后一帧浓度都是 0（开头 1 秒里渐渐出来，落回开头的那一段里收掉），首尾才一模一样
  fxState(t) {
    const lv = this.level, secs = lv.secs, lp = lv.loop;
    const st = { amt: {}, col: {}, wind: 0, wet: 0, bolt: 0 };
    const loopEnv = lp ? smooth(lv.T0, lv.T0 + 1.0, t) * (1 - smooth(lp.tLeave, lp.tRest, t)) : 1;
    if (loopEnv <= 0) return st;
    let storm = 0;
    for (const s of secs) {
      const list = this.secFx[s.k];
      if (!list.length) continue;
      const t1 = s.k + 1 < secs.length ? secs[s.k + 1].t0 : lv.T1 + 9;
      if (t < s.t0 - 0.2 || t > t1 + 1.0) continue;
      const env = smooth(s.t0 - 0.2, s.t0 + 1.0, t) * (1 - smooth(t1 - 0.2, t1 + 1.0, t)) * loopEnv * s.fxAmt;
      for (const { f, layers } of list) {
        let first = true;
        for (const l in layers) {
          const a = env * layers[l];
          if (a > (st.amt[l] || 0)) { st.amt[l] = a; st.col[l] = first ? s.fxColor : null; }
          first = false;
        }
        st.wind = Math.max(st.wind, env * (FX_WIND[f] || 0));
        if (f === 'rain' || f === 'storm') st.wet = Math.max(st.wet, env * (f === 'storm' ? 1.4 : 1));
        if (f === 'storm') storm = Math.max(storm, Math.min(1, env));
      }
    }
    st.wind = Math.min(st.wind, 1.6);
    if (storm > 0.01) {      // 闪电：每 4.7 秒里随机挑一个时刻，亮一下再补一下
      const P = 4.7, n = Math.floor(t / P), dt = t - (n * P + 0.4 + 3.2 * mulberry32(n * 7919 + 3)());
      if (dt >= 0) st.bolt = storm * (Math.exp(-dt / 0.07) + (dt > 0.18 ? 0.7 * Math.exp(-(dt - 0.18) / 0.12) : 0));
    }
    return st;
  }

  // ---------------------------------------------------------------- 逐句歌词

  // 一句歌词 = 每个字一个小面片（共用一张贴图：上面是没唱到的样子，换一张是唱到之后的样子）
  buildLine(i) {
    const ln = this.lines[i], lv = this.level, W = this.W, H = this.H;
    const px = 128, pad = 34, cellH = Math.ceil(px * 1.5), gapW = px * 0.42;
    const font = `700 ${px}px ${this.font}`;
    const mc = this.measure || (this.measure = document.createElement('canvas').getContext('2d'));
    mc.font = font;
    const us = ln.units.map(u => ({ ...u, w: mc.measureText(u.c).width }));
    const rowW = (a, b) => us.slice(a, b).reduce((n, u, k) => n + u.w + (u.gap && a + k < b - 1 ? gapW : 0), 0);
    const base = W * 0.08 / px;
    let rows = [[0, us.length]];
    const total = rowW(0, us.length);
    if (total * base > W * 0.92 && us.length > 3) {
      // 一行放不下：靠中间有空格（歌词里的自然停顿）就在那里断成两行；没有的话能缩到七成以上就缩小放一行，
      // 实在太长才从中间硬断（不然会把一个词劈成两半）
      let gapCut = -1, gd = 1e9, mid = Math.ceil(us.length / 2), md = 1e9, acc = 0;
      us.forEach((u, j) => {
        acc += u.w;
        if (j < us.length - 1) {
          const d = Math.abs(acc - total / 2);
          if (u.gap && d < gd) { gd = d; gapCut = j + 1; }
          if (d < md) { md = d; mid = j + 1; }
        }
        acc += u.gap ? gapW : 0;
      });
      if (gapCut > 0 && gd < total * 0.26) rows = [[0, gapCut], [gapCut, us.length]];
      else if (W * 0.92 / total < base * 0.7) rows = [[0, gapCut > 0 && gd < total * 0.36 ? gapCut : mid], [gapCut > 0 && gd < total * 0.36 ? gapCut : mid, us.length]];
    }
    const k = Math.min(base, W * 0.92 / Math.max(...rows.map(r => rowW(r[0], r[1]))));
    const cells = [];
    let x = 0, y = 0, aw = 0;
    for (const u of us) {
      const cw = Math.ceil(u.w) + pad * 2;
      if (x + cw > 3900) { x = 0; y += cellH; }
      cells.push({ x, y, cw });
      x += cw; aw = Math.max(aw, x);
    }
    const ah = y + cellH;
    const lc = lv.meta.lyricColor || '#ffd84a';     // 唱到的字的颜色；plan.lyricColor 写 "accent" 就跟着每段的 accent 走
    const accent = lc === 'accent' ? (lv.secs[lv.secAt((ln.t0 + ln.t1) / 2)].accent || '#ffd84a') : lc;
    const paint = (fill) => {
      const c = document.createElement('canvas');
      c.width = aw; c.height = ah;
      const g = c.getContext('2d');
      g.font = font; g.textBaseline = 'middle'; g.lineJoin = 'round';
      us.forEach((u, j) => {
        const cx = cells[j].x + pad, cy = cells[j].y + cellH / 2;
        g.shadowColor = 'rgba(30,20,10,.35)'; g.shadowBlur = 8; g.shadowOffsetY = 6;
        g.strokeStyle = '#3a312b'; g.lineWidth = px * 0.2;
        g.strokeText(u.c, cx, cy);
        g.shadowColor = 'transparent';
        g.fillStyle = fill;
        g.fillText(u.c, cx, cy);
      });
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    };
    const mk = (map) => new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    const mats = [mk(paint('#ffffff')), mk(paint(accent))];
    const group = new THREE.Group();
    const rowH = px * 1.34 * k, yc = H * (1 - (lv.meta.lyricY ?? 0.8));
    const chars = [];
    rows.forEach(([a, b], r) => {
      let cx = (W - rowW(a, b) * k) / 2;
      const cy = yc + (rows.length - 1) * rowH / 2 - r * rowH;
      for (let j = a; j < b; j++) {
        const u = us[j], c = cells[j];
        const geo = new THREE.PlaneGeometry(c.cw, cellH);
        const u0 = c.x / aw, u1 = (c.x + c.cw) / aw, v1 = 1 - c.y / ah, v0 = 1 - (c.y + cellH) / ah;
        geo.setAttribute('uv', new THREE.Float32BufferAttribute([u0, v1, u1, v1, u0, v0, u1, v0], 2));
        const m = new THREE.Mesh(geo, mats[0]);
        m.renderOrder = 20 + j;
        const x = cx + u.w * k / 2;
        m.position.set(x, cy, 0);
        group.add(m);
        chars.push({ m, t: u.t, x, y: cy });
        cx += (u.w + (u.gap ? gapW : 0)) * k;
      }
    });
    this.hud.add(group);
    const line = { group, chars, mats, k };
    this.lineCache.set(i, line);
    return line;
  }

  dropLine(i) {
    const l = this.lineCache.get(i);
    if (!l) return;
    this.hud.remove(l.group);
    l.chars.forEach(c => c.m.geometry.dispose());
    l.mats.forEach(m => { m.map.dispose(); m.dispose(); });
    this.lineCache.delete(i);
  }

  updateLyrics(t, fade) {
    const ls = this.lines;
    let lo = -1, hi = ls.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ls[m].show <= t) lo = m; else hi = m - 1; }
    const cur = lo >= 0 && t < ls[lo].hide ? lo : -1;
    for (const k of [...this.lineCache.keys()]) if (k !== cur) this.dropLine(k);
    if (cur < 0) return false;
    const ln = ls[cur], line = this.lineCache.get(cur) || this.buildLine(cur);
    const a = smooth(ln.show, ln.show + 0.16, t) * (1 - smooth(ln.hide - 0.14, ln.hide, t)) * fade;
    const slide = (1 - smooth(ln.show, ln.show + 0.22, t)) * -0.012 * this.H;
    line.mats[0].opacity = line.mats[1].opacity = a;
    for (const c of line.chars) {
      const age = t - c.t, sung = age >= 0;
      c.m.material = line.mats[sung ? 1 : 0];
      const pop = sung ? 0.32 * Math.exp(-age * 9) : 0;       // 唱到这个字：变色 + 跳一下
      c.m.scale.setScalar(line.k * (1 + pop));
      c.m.position.y = c.y + slide + pop * 0.035 * this.H * 0.5;
    }
    return true;
  }

  // 宿主 dispose 入口：回收球资源与 GL 上下文（host.html 卸载时调用）
  dispose() {
    this._disposeBalls();
    try { this.renderer.dispose(); } catch { /* 忽略 */ }
  }
}
