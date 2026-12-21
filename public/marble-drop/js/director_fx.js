// 导演级诗意特效层（确定性纯函数，支持多进程并行跳帧与首尾无缝循环）+ 单曲 custom_fx.js 插件钩子。
// 支持的内置原语：
//   customAnimations: flock_flyby (crow|dove|dragonfly), rose_bloom_scatter, piano_wave,
//                     moonlight_spotlight, vinyl_crackle, candle_flicker, lightning_flash
//   lyricBursts:      petal_bloom, wind_swirl, star_flare, golden_fountain, heart_pop, rain_splash, snow_burst
// 仅在配置了 work/director.json（或 plan.director）或存在 custom_fx.js 时启用，默认零开销。

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (v, m) => ((v % m) + m) % m;

function seededRand(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function hexToRgb(hex) {
  const clean = String(hex || '#ffffff').replace('#', '');
  const s = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  return [
    parseInt(s.slice(0, 2), 16) || 255,
    parseInt(s.slice(2, 4), 16) || 255,
    parseInt(s.slice(4, 6), 16) || 255,
  ];
}

function rgbStr(rgb, alpha = 1) {
  return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${alpha})`;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export class DirectorFX {
  constructor(director, customFn = null) {
    const d = director || {};
    this.anims = Array.isArray(d.custom_animations || d.customAnimations)
      ? (d.custom_animations || d.customAnimations)
      : [];
    this.bursts = Array.isArray(d.lyric_bursts || d.lyricBursts)
      ? (d.lyric_bursts || d.lyricBursts)
      : [];
    this.customFn = typeof customFn === 'function' ? customFn : null;
  }

  get enabled() {
    return this.anims.length > 0 || this.bursts.length > 0 || !!this.customFn;
  }

  hasActive(t, loopEnv = 1) {
    if (!this.enabled || loopEnv <= 0.005) return false;
    if (this.customFn) return true;
    for (const a of this.anims) {
      const dur = Math.max(0.2, a.duration || 4.0);
      if (t >= a.start && t <= a.start + dur) return true;
    }
    for (const b of this.bursts) {
      if (t >= b.time && t <= b.time + 1.35) return true;
    }
    return false;
  }

  draw(ctx, W, H, t, loopEnv, level, camPos, projectToScreen) {
    ctx.clearRect(0, 0, W, H);
    if (loopEnv <= 0.005) return false;
    const scale = W / 1080;

    // 1. 诗意自定义动画原语
    for (let ai = 0; ai < this.anims.length; ai++) {
      const a = this.anims[ai];
      const dur = Math.max(0.2, a.duration || 4.0);
      const tau = t - a.start;
      if (tau < 0 || tau > dur) continue;
      const u = tau / dur;
      const env = Math.sin(Math.min(1, u * 4) * Math.PI * 0.5)
        * Math.sin(Math.min(1, (1 - u) * 4) * Math.PI * 0.5) * loopEnv;
      const col = a.color || '#F7C948';
      const col2 = a.secondary_color || a.secondaryColor || '#FFFFFF';
      const count = a.count || 7;
      const sc = (a.scale || 1.0) * scale;

      if (a.type === 'flock_flyby') {
        const shape = a.shape || 'crow';
        const dir = a.direction === 'left' ? -1 : 1;
        for (let k = 0; k < count; k++) {
          const sd = ai * 193 + k * 29;
          const delay = (k / Math.max(1, count)) * 0.28;
          const ku = clamp((u - delay) / Math.max(0.25, 1 - delay), 0, 1);
          if (ku <= 0 || ku >= 1) continue;
          const kEnv = Math.sin(ku * Math.PI) * loopEnv;
          const x = dir > 0 ? lerp(-160 * scale, W + 160 * scale, ku) : lerp(W + 160 * scale, -160 * scale, ku);
          const yBase = (0.18 + seededRand(sd) * 0.62) * H;
          const y = yBase + Math.sin(ku * Math.PI * 3 + k) * 48 * scale - ku * 70 * scale;
          const sz = (18 + seededRand(sd + 1) * 14) * sc;
          const flap = Math.sin(t * (shape === 'dragonfly' ? 28 : 11) + k * 1.9);

          ctx.save();
          ctx.translate(x, y);
          ctx.scale(dir, 1);
          ctx.globalAlpha = kEnv * 0.78;
          if (shape === 'dragonfly') {
            ctx.strokeStyle = col;
            ctx.lineWidth = 3.5 * scale;
            ctx.beginPath();
            ctx.moveTo(-sz * 1.1, 0);
            ctx.lineTo(sz * 0.5, 0);
            ctx.stroke();
            ctx.fillStyle = col2;
            ctx.globalAlpha = kEnv * 0.52;
            for (const wy of [-1, 1]) {
              ctx.beginPath();
              ctx.ellipse(0, wy * sz * (0.45 + 0.25 * flap), sz * 0.75, sz * 0.24, wy * 0.35, 0, Math.PI * 2);
              ctx.fill();
            }
          } else {
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(sz * 0.7, 0);
            ctx.quadraticCurveTo(sz * 0.1, -sz * (0.75 * flap + 0.35), -sz * 0.85, -sz * (0.9 * flap + 0.1));
            ctx.quadraticCurveTo(-sz * 0.2, -sz * 0.05, -sz * 0.65, sz * 0.25);
            ctx.quadraticCurveTo(0, sz * 0.15, sz * 0.7, 0);
            ctx.fill();
          }
          ctx.restore();
        }
      } else if (a.type === 'rose_bloom_scatter') {
        const nP = Math.max(12, count);
        for (let k = 0; k < nP; k++) {
          const sd = ai * 157 + k * 23;
          const x = lerp(seededRand(sd) * W - 120 * scale, seededRand(sd) * W + 240 * scale, u) + Math.sin(t * 2.2 + k) * 34 * scale;
          const y = lerp(-80 * scale + seededRand(sd + 1) * H * 0.7, H + 120 * scale, u);
          const sz = (12 + seededRand(sd + 2) * 10) * sc;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(t * 1.8 + k);
          ctx.scale(1, 0.55 + 0.45 * Math.cos(t * 3.2 + k));
          ctx.globalAlpha = env * 0.82;
          ctx.fillStyle = k % 3 === 0 ? col2 : col;
          ctx.beginPath();
          ctx.moveTo(0, -sz);
          ctx.bezierCurveTo(sz, -sz * 0.6, sz * 0.9, sz * 0.7, 0, sz);
          ctx.bezierCurveTo(-sz * 0.9, sz * 0.7, -sz, -sz * 0.6, 0, -sz);
          ctx.fill();
          ctx.restore();
        }
      } else if (a.type === 'piano_wave') {
        const keyCount = Math.max(8, count);
        ctx.save();
        for (let k = 0; k < keyCount; k++) {
          const ku = (u * 1.4 + k / keyCount) % 1;
          const kEnv = Math.sin(ku * Math.PI) * env;
          const isBlack = (k % 7 === 1 || k % 7 === 3 || k % 7 === 5);
          const x = (k % 2 === 0 ? 78 * scale : W - 130 * scale) + Math.sin(t * 2 + k) * 18 * scale;
          const y = lerp(H * 0.85, H * 0.12, ku);
          ctx.globalAlpha = kEnv * (isBlack ? 0.44 : 0.58);
          ctx.fillStyle = isBlack ? '#2A2530' : col;
          roundRect(ctx, x, y, (isBlack ? 38 : 54) * scale, (isBlack ? 18 : 24) * scale, 5 * scale);
          ctx.fill();
          ctx.strokeStyle = col2;
          ctx.lineWidth = 1.5 * scale;
          ctx.stroke();
        }
        ctx.restore();
      } else if (a.type === 'moonlight_spotlight') {
        ctx.save();
        const beamGrad = ctx.createLinearGradient(W * 0.85, 0, W * 0.15, H * 0.95);
        const rgbM = hexToRgb(col);
        beamGrad.addColorStop(0, rgbStr(rgbM, 0.34 * env));
        beamGrad.addColorStop(0.5, rgbStr(rgbM, 0.14 * env));
        beamGrad.addColorStop(1, rgbStr(rgbM, 0));
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(W * 0.52, 0);
        ctx.lineTo(W, 0);
        ctx.lineTo(W * 0.68, H);
        ctx.lineTo(W * 0.05, H);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (a.type === 'vinyl_crackle') {
        ctx.save();
        ctx.globalAlpha = env * 0.32;
        ctx.strokeStyle = col;
        ctx.lineWidth = 2 * scale;
        for (let r = 0; r < 5; r++) {
          const rad = (110 + r * 70 + ((t * 40) % 70)) * scale;
          ctx.beginPath();
          ctx.arc(W * 0.5, H * 0.35, rad, 0, Math.PI * 2);
          ctx.stroke();
        }
        for (let k = 0; k < 24; k++) {
          const sd = Math.floor(t * 24) * 37 + k * 13;
          ctx.fillStyle = col;
          ctx.globalAlpha = env * (0.18 + 0.25 * seededRand(sd));
          ctx.fillRect(seededRand(sd + 1) * W, seededRand(sd + 2) * H, 2.5 * scale, 2.5 * scale);
        }
        ctx.restore();
      } else if (a.type === 'candle_flicker') {
        for (let k = 0; k < Math.max(8, count); k++) {
          const sd = ai * 113 + k * 17;
          const x = (k % 2 === 0 ? 0.08 + seededRand(sd) * 0.2 : 0.72 + seededRand(sd) * 0.2) * W;
          const y = wrap(seededRand(sd + 1) * H - t * 38 * scale, H);
          const fl = 0.72 + 0.28 * Math.sin(t * 14 + k * 2.3);
          const rad = (24 + seededRand(sd + 2) * 26) * fl * sc;
          const g = ctx.createRadialGradient(x, y, 2 * scale, x, y, rad);
          const rgbC = hexToRgb(col);
          g.addColorStop(0, rgbStr(rgbC, 0.55 * env * fl));
          g.addColorStop(1, rgbStr(rgbC, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (a.type === 'lightning_flash') {
        const flash = Math.exp(-tau * 10) * 0.42 * loopEnv;
        if (flash > 0.01) {
          ctx.fillStyle = `rgba(240, 246, 255, ${flash})`;
          ctx.fillRect(0, 0, W, H);
        }
      }
    }

    // 2. 逐字锁定意象爆发特效（lyricBursts）
    for (let bi = 0; bi < this.bursts.length; bi++) {
      const b = this.bursts[bi];
      const dt = t - b.time;
      if (dt < 0 || dt > 1.35) continue;
      const u = dt / 1.35;
      const alpha = (1 - u * u) * loopEnv;
      const [bx, by] = level.posAt(b.time);
      const pt = projectToScreen(bx, by);
      const sx = pt ? pt[0] : W * 0.5;
      const sy = pt ? pt[1] : H * 0.45;
      const kind = b.burst_type || b.type || 'star_flare';
      const n = 14;
      for (let k = 0; k < n; k++) {
        const sd = bi * 97 + k * 19;
        const ang = (k / n) * Math.PI * 2 + seededRand(sd) * 0.4;
        const dist = (45 + seededRand(sd + 1) * 190) * Math.pow(u, 0.72) * scale;
        const px = sx + Math.cos(ang) * dist;
        const py = sy + Math.sin(ang) * dist + (kind === 'rain_splash' || kind === 'golden_fountain' ? 120 * u * u * scale : -30 * u * scale);
        const sz = (8 + seededRand(sd + 2) * 10) * (1 - u * 0.45) * scale;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(dt * 3 + k);
        ctx.globalAlpha = alpha * 0.9;
        if (kind === 'petal_bloom') {
          ctx.fillStyle = k % 2 ? '#FF9EB5' : '#FFD1DF';
          ctx.beginPath(); ctx.ellipse(0, 0, sz, sz * 0.58, 0, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 'heart_pop') {
          ctx.fillStyle = k % 2 ? '#FF6B8A' : '#FFA6BC';
          ctx.font = `${Math.round(sz * 2.2)}px sans-serif`;
          ctx.fillText('♥', -sz, sz * 0.7);
        } else if (kind === 'rain_splash') {
          ctx.fillStyle = '#6FB4FF';
          ctx.beginPath(); ctx.arc(0, 0, sz * 0.65, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 'snow_burst') {
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath(); ctx.arc(0, 0, sz * 0.6, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillStyle = kind === 'wind_swirl' ? '#7CD4C8' : (k % 2 ? '#FFD43B' : '#FFF4B8');
          ctx.beginPath();
          ctx.moveTo(0, -sz); ctx.quadraticCurveTo(0, 0, sz, 0);
          ctx.quadraticCurveTo(0, 0, 0, sz); ctx.quadraticCurveTo(0, 0, -sz, 0);
          ctx.quadraticCurveTo(0, 0, 0, -sz); ctx.fill();
        }
        ctx.restore();
      }
    }

    // 3. 单曲自定义插件钩子（<工程目录>/custom_fx.js 导出 renderCustomFX）
    if (this.customFn) {
      ctx.save();
      ctx.globalAlpha = loopEnv;
      try {
        this.customFn(ctx, level, t, camPos, projectToScreen, { width: W, height: H, loopEnv });
      } catch (e) {
        console.warn('[custom_fx]', e);
      }
      ctx.restore();
    }
    return true;
  }
}
