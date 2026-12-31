// E-02 乐器机关：真实命中后才开始的纯函数动画。只挂外观，不改关卡、弹道或碰撞判定。
import * as THREE from 'three';

export const INSTRUMENT_KEYS = ['piano', 'xylophone', 'chime', 'drum', 'gear', 'crystal', 'flower', 'bulb'];
const ROLE_KEYS = ['lead', 'backing', 'harmony', 'drums'];

const geos = {};
const geo = (key, make) => geos[key] || (geos[key] = make());
const box = () => geo('box', () => new THREE.BoxGeometry(1, 1, 1));
const sphere = () => geo('sphere', () => new THREE.SphereGeometry(1, 18, 12));
const cylinder = () => geo('cyl', () => new THREE.CylinderGeometry(1, 1, 1, 20));
const octa = () => geo('octa', () => new THREE.OctahedronGeometry(1, 1));
const torus = () => geo('torus', () => new THREE.TorusGeometry(1, 0.08, 8, 32));

const std = (opts) => {
  const mat = new THREE.MeshStandardMaterial(opts);
  mat.userData.instrumentFx = true;
  return mat;
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const hold = (age, t0, tau) => (age < t0 ? 1 : Math.exp(-(age - t0) / tau));
const wob = (age, amp, f = 18, d = 5) => amp * Math.exp(-age * d) * Math.sin(age * f);
const kick = (age, amp, f = 24, d = 10) => amp * Math.exp(-age * d) * Math.cos(age * f);

function mesh(parent, g, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
  const o = new THREE.Mesh(g, mat);
  o.position.set(x, y, z);
  o.scale.set(sx, sy, sz);
  parent.add(o);
  return o;
}

function shade(color, k, opts = {}) {
  const c = new THREE.Color(color);
  if (k >= 1) c.lerp(new THREE.Color('#ffffff'), Math.min(1, (k - 1) * 0.8));
  else c.multiplyScalar(k);
  return std({ color: c, roughness: 0.42, metalness: 0.32, ...opts });
}

function glow(color, opts = {}) {
  return std({ color, roughness: 0.3, metalness: 0.16, emissive: color, emissiveIntensity: 0, ...opts });
}

function baseMount(root, color) {
  const dark = shade(color, 0.2, { roughness: 0.5, metalness: 0.5 });
  const rim = shade(color, 0.6, { roughness: 0.3, metalness: 0.75 });
  mesh(root, box(), dark, 0, 0, -0.02, 1.06, 0.76, 0.1);
  mesh(root, box(), rim, 0, 0.38, -0.015, 1.08, 0.055, 0.11);
  return { dark, rim };
}

function makePiano(root, color, h) {
  const { dark } = baseMount(root, color);
  const keys = new THREE.Group();
  root.add(keys);
  const white = glow(0xfaf7ee, { roughness: 0.28, metalness: 0.02 });
  const black = std({ color: 0x17191d, roughness: 0.32, metalness: 0.25 });
  const rows = 3;
  const kw = 0.92 / rows;
  const active = Math.floor((Number.isFinite(h?.r1) ? h.r1 : 0.5) * rows) % rows;
  const keyMeshes = [];
  for (let i = 0; i < rows; i++) {
    const key = mesh(keys, box(), white, -0.46 + kw * (i + 0.5), 0.02, 0.08, kw - 0.035, 0.26, 0.3);
    keyMeshes.push(key);
    if (i < rows - 1) mesh(keys, box(), black, -0.46 + kw * (i + 1), 0.16, 0.13, kw * 0.46, 0.16, 0.34);
  }
  mesh(root, box(), shade(color, 0.42), 0, -0.26, 0.08, 0.96, 0.1, 0.3);
  mesh(root, box(), dark, 0, 0.26, 0.04, 0.96, 0.12, 0.18);
  return (age) => {
    const on = age >= 0;
    const press = on ? Math.abs(kick(age, 1, 22, 11)) : 0;
    const I = on ? hold(age, 0.05, 0.24) : 0;
    white.emissiveIntensity = 0.64 * I;
    keyMeshes.forEach((key, i) => {
      const emphasis = i === active ? 1 : 0.58;
      key.position.y = 0.02 - 0.075 * press * emphasis;
      key.scale.y = 0.26 + 0.026 * press * emphasis;
    });
    keys.rotation.x = on ? wob(age, 0.055, 19, 8) : 0;
    root.position.y = 0;
  };
}

function makeXylophone(root, color, h) {
  const { dark, rim } = baseMount(root, color);
  const bars = new THREE.Group();
  root.add(bars);
  const wood = glow(0xc89258, { roughness: 0.56, metalness: 0.04 });
  const glint = std({ color: 0xffe5b8, roughness: 0.2, metalness: 0.1, emissive: 0xffd18a, emissiveIntensity: 0 });
  const count = 4;
  const barGroups = [];
  for (let i = 0; i < count; i++) {
    const g = new THREE.Group();
    g.position.set(0, -0.27 + i * 0.175, 0.08);
    bars.add(g);
    const len = 0.9 - i * 0.105;
    mesh(g, box(), wood, 0, 0, 0, len, 0.125, 0.18);
    mesh(g, box(), glint, 0, 0.066, 0.0, len * 0.78, 0.012, 0.08);
    barGroups.push({ g, len, phase: i * 0.7 + (h?.r1 || 0) * 2 });
  }
  for (const side of [-1, 1]) mesh(root, cylinder(), dark, side * 0.34, 0, -0.075, 0.045, 0.95, 0.045).rotation.z = Math.PI / 2;
  mesh(root, box(), rim, 0, -0.36, 0.03, 0.94, 0.045, 0.2);
  return (age) => {
    const on = age >= 0;
    const I = on ? hold(age, 0.04, 0.3) : 0;
    wood.emissiveIntensity = 0.55 * I;
    glint.emissiveIntensity = 1.55 * I;
    barGroups.forEach(({ g, phase }, i) => {
      const local = on ? Math.max(0, age - i * 0.018) : -1;
      const amp = i === Math.floor((h?.r2 || 0.5) * count) ? 1 : 0.68;
      g.position.y = -0.27 + i * 0.175 + (local >= 0 ? kick(local, 0.045 * amp, 28, 13) : 0);
      g.rotation.z = local >= 0 ? wob(local, 0.09 * amp, 36, 12) : 0;
      g.rotation.x = local >= 0 ? wob(local, 0.05 * amp, 25 + phase, 10) : 0;
    });
  };
}

function makeChime(root, color, h) {
  const { rim } = baseMount(root, color);
  const bar = mesh(root, box(), rim, 0, 0.31, 0.08, 0.95, 0.065, 0.16);
  const metal = glow(0xd9c188, { roughness: 0.22, metalness: 0.85 });
  const tubeGeo = cylinder();
  const tubes = [];
  for (let i = 0; i < 4; i++) {
    const x = -0.33 + i * 0.22;
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.27, 0.1);
    root.add(pivot);
    mesh(pivot, tubeGeo, metal, 0, -0.24 - i * 0.02, 0, 0.042, 0.46 + i * 0.035, 0.042);
    mesh(pivot, sphere(), metal, 0, -0.49 - i * 0.02, 0, 0.075, 0.075, 0.075);
    tubes.push({ pivot, x, seed: (h?.r1 || 0) * 5 + i });
  }
  const clapper = mesh(root, sphere(), shade(color, 0.6), 0, 0.07, 0.14, 0.1, 0.1, 0.1);
  mesh(root, cylinder(), metal, 0, 0.21, 0.14, 0.012, 0.24, 0.012);
  return (age) => {
    const on = age >= 0;
    const I = on ? hold(age, 0.04, 0.28) : 0;
    metal.emissiveIntensity = 0.5 * I;
    bar.scale.y = 0.065 * (on ? 1 + kick(age, 0.18) : 1);
    tubes.forEach(({ pivot, x, seed }, i) => {
      pivot.rotation.z = on ? wob(age, 0.3 + i * 0.03, 13 + i * 1.8, 2.8) : 0;
      pivot.rotation.x = on ? wob(age, 0.2, 9 + seed, 2.4) : 0;
      pivot.position.x = x + (on ? wob(age, 0.025, 12, 3) : 0);
    });
    clapper.position.x = on ? wob(age, 0.085, 18, 4) : 0;
  };
}

function makeDrum(root, color, h) {
  const { dark } = baseMount(root, color);
  const shell = glow(color, { roughness: 0.32, metalness: 0.38 });
  const skin = std({ color: 0xf8f1df, roughness: 0.62, emissive: color, emissiveIntensity: 0 });
  const ripple = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
  });
  mesh(root, cylinder(), shell, 0, -0.08, 0.05, 0.46, 0.34, 0.36).rotation.x = Math.PI / 2;
  const head = mesh(root, cylinder(), skin, 0, -0.08, 0.255, 0.435, 0.03, 0.34);
  head.rotation.x = Math.PI / 2;
  const ringGeo = torus();
  mesh(root, ringGeo, dark, 0, -0.08, 0.26, 0.45, 0.34, 1);
  const wave = mesh(root, ringGeo, ripple, 0, -0.08, 0.3, 0.25, 0.2, 1);
  wave.visible = false;
  return (age) => {
    const on = age >= 0;
    const press = on ? Math.abs(kick(age, 1, 20, 10)) : 0;
    const I = on ? hold(age, 0.04, 0.22) : 0;
    shell.emissiveIntensity = 0.55 * I;
    skin.emissiveIntensity = 0.48 * I;
    head.scale.set(0.435 * (1 + press * 0.1), 0.03 * (1 - press * 0.55), 0.34 * (1 + press * 0.1));
    const u = on ? clamp01(age / 0.52) : 1;
    wave.visible = on && age < 0.52;
    wave.scale.set(0.24 + u * 0.5, 0.18 + u * 0.38, 1);
    ripple.opacity = 0.74 * (1 - u) * (1 - u);
    root.position.z = 0;
  };
}

function gearShape(root, mat, x, y, r, teeth, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  root.add(g);
  mesh(g, cylinder(), mat, 0, 0, 0, r, 0.1, r).rotation.x = Math.PI / 2;
  const toothLen = r * 0.27;
  for (let i = 0; i < teeth; i++) {
    const a = i / teeth * Math.PI * 2;
    const tooth = mesh(g, box(), mat, Math.sin(a) * r * 0.93, Math.cos(a) * r * 0.93, 0, r * 0.38, toothLen, 0.11);
    tooth.rotation.z = -a;
  }
  mesh(g, sphere(), shade(0xffffff, 0.85), 0, 0, 0.07, r * 0.26, r * 0.26, 0.07);
  return g;
}

function makeGear(root, color, h) {
  const { dark } = baseMount(root, color);
  const brass = glow(0xd9a441, { metalness: 0.88, roughness: 0.28 });
  const steel = glow(color, { metalness: 0.72, roughness: 0.3 });
  const big = gearShape(root, brass, -0.18, 0.02, 0.27, 8, 0.09);
  const small = gearShape(root, steel, 0.25, 0.06, 0.18, 6, 0.12);
  const rod = mesh(root, box(), dark, 0.34, -0.22, 0.1, 0.08, 0.25, 0.1);
  const lamp = mesh(root, sphere(), glow(color), 0.34, -0.36, 0.14, 0.09, 0.09, 0.09);
  const piston = mesh(root, box(), steel, -0.41, -0.2, 0.12, 0.12, 0.24, 0.12);
  return (age) => {
    const on = age >= 0;
    const spin = on ? wob(age, 1.45, 6.5, 2.3) : 0;
    const I = on ? hold(age, 0.05, 0.26) : 0;
    brass.emissiveIntensity = 0.35 * I;
    steel.emissiveIntensity = 0.62 * I;
    big.rotation.z = spin;
    small.rotation.z = -spin * 1.42;
    piston.position.y = -0.2 - (on ? wob(age, 0.12, 11, 3) : 0);
    rod.rotation.z = on ? wob(age, 0.18, 9, 2.8) : 0;
    lamp.material.emissiveIntensity = on ? hold(age, 0.1, 0.3) * 1.4 : 0;
    lamp.scale.setScalar(on ? 1 + hold(age, 0.05, 0.2) * 0.22 : 1);
  };
}

function makeCrystal(root, color, h) {
  const { dark } = baseMount(root, color);
  const shell = glow(color, { transparent: true, opacity: 0.72, roughness: 0.08, metalness: 0.18, emissiveIntensity: 0.12 });
  const core = glow(0xffffff, { roughness: 0.2, metalness: 0.15, emissiveIntensity: 0.2 });
  const energy = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const shards = [];
  for (const [x, scale, rot] of [[0, 0.42, 0], [-0.32, 0.25, 0.35], [0.33, 0.24, -0.4], [0.02, 0.2, 0.7]]) {
    const shard = mesh(root, octa(), shell, x, 0, 0.12, scale * 0.58, scale, scale * 0.58);
    shard.rotation.z = rot;
    shards.push(shard);
  }
  const inner = mesh(root, octa(), core, 0, 0, 0.15, 0.19, 0.35, 0.19);
  const ring = mesh(root, torus(), energy, 0, 0, 0.2, 0.3, 0.3, 1);
  ring.visible = false;
  return (age) => {
    const on = age >= 0;
    const I = on ? hold(age, 0.05, 0.34) : 0;
    shell.emissiveIntensity = 0.14 + 1.15 * I;
    core.emissiveIntensity = 0.2 + 1.65 * I;
    const q = on ? kick(age, 0.16, 21, 9) : 0;
    inner.scale.set(0.19 * (1 + q), 0.35 * (1 + q), 0.19 * (1 + q));
    shards.forEach((shard, i) => {
      const baseRot = [0, 0.3, -0.26, 0.44][i];
      shard.rotation.z = baseRot + (on ? wob(age, 0.22 + i * 0.04, 16 + i * 2, 5) : 0);
    });
    const u = on ? clamp01(age / 0.58) : 1;
    ring.visible = on && age < 0.58;
    ring.scale.set(0.24 + u * 0.68, 0.24 + u * 0.68, 1);
    energy.opacity = 0.68 * (1 - u) * (1 - u);
    dark.metalness = 0.5;
  };
}

function makeFlower(root, color, h) {
  baseMount(root, color);
  const petalMat = glow(color, { roughness: 0.4, metalness: 0.04, side: THREE.DoubleSide });
  const center = glow(0xffd166, { roughness: 0.5 });
  const petals = [];
  const spin = new THREE.Group();
  spin.position.z = 0.1;
  root.add(spin);
  const N = 6;
  for (let i = 0; i < N; i++) {
    const pivot = new THREE.Group();
    pivot.rotation.z = i / N * Math.PI * 2;
    spin.add(pivot);
    const petal = mesh(pivot, sphere(), petalMat, 0, 0.22, 0, 0.16, 0.27, 0.06);
    petals.push({ pivot, petal, angle: i / N * Math.PI * 2 });
  }
  mesh(root, sphere(), center, 0, 0, 0.16, 0.15, 0.15, 0.1);
  const falling = [];
  const fallMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide });
  for (let i = 0; i < 3; i++) {
    const p = mesh(root, sphere(), fallMat, 0, 0, 0.24, 0.075, 0.13, 0.028);
    p.visible = false;
    falling.push({ p, x: [-0.26, 0.24, -0.04][i], delay: i * 0.07, drift: (i - 1) * 0.18 });
  }
  return (age) => {
    const on = age >= 0;
    const I = on ? hold(age, 0.04, 0.28) : 0;
    petalMat.emissiveIntensity = 0.48 * I;
    center.emissiveIntensity = 0.35 + 0.75 * I;
    const open = on ? clamp01(age / 0.22) * (1 + wob(age, 0.18, 14, 4)) : 0;
    petals.forEach(({ pivot, angle }, i) => {
      pivot.rotation.z = angle + (on ? wob(age, 0.06, 12 + i, 5) : 0);
      pivot.scale.set(0.82 + open * 0.32, 0.84 + open * 0.26, 1);
    });
    spin.rotation.z = on ? (h?.r1 || 0) * 0.25 + 0.4 * (1 - Math.exp(-age / 0.35)) : (h?.r1 || 0) * 0.25;
    fallMat.opacity = on ? Math.max(0, 0.78 * (1 - age / 0.9)) : 0;
    falling.forEach(({ p, x, delay, drift }) => {
      const t = on ? age - delay : -1;
      const visible = t >= 0 && t < 0.9;
      p.visible = visible;
      if (!visible) return;
      p.position.set(x + drift * t, 0.18 - 0.34 * t - 0.18 * t * t, 0.24);
      p.rotation.z = drift * 2 + t * 4.2;
    });
  };
}

function makeBulb(root, color, h) {
  const { dark, rim } = baseMount(root, color);
  const socket = shade(0x50545d, 0.45, { metalness: 0.75, roughness: 0.34 });
  mesh(root, cylinder(), socket, 0, -0.29, 0.08, 0.16, 0.15, 0.16);
  const glass = glow(color, { transparent: true, opacity: 0.72, roughness: 0.08, metalness: 0.05 });
  const core = glow(0xfff2c4, { roughness: 0.25, metalness: 0.02 });
  const shell = mesh(root, sphere(), glass, 0, 0.08, 0.1, 0.3, 0.35, 0.28);
  const filament = mesh(root, sphere(), core, 0, 0.06, 0.13, 0.1, 0.13, 0.07);
  const haloMat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
  });
  const halo = mesh(root, sphere(), haloMat, 0, 0.08, 0.03, 0.44, 0.5, 0.06);
  halo.visible = false;
  mesh(root, box(), rim, 0, -0.39, 0.04, 0.86, 0.04, 0.18);
  return (age) => {
    const on = age >= 0;
    const I = on ? Math.exp(-age / 0.34) * (1 - clamp01((age - 0.75) / 0.25)) : 0;
    const pulse = on ? clamp01(1 - age / 0.92) : 0;
    glass.emissiveIntensity = 0.12 + 1.75 * I;
    core.emissiveIntensity = 0.08 + 2.2 * I;
    filament.scale.set(0.1 + 0.06 * pulse, 0.13 + 0.06 * pulse, 0.07);
    shell.scale.set(0.3 + 0.025 * pulse, 0.35 + 0.025 * pulse, 0.28);
    halo.visible = on && age < 0.92;
    halo.scale.set(0.4 + 0.2 * (1 - pulse), 0.48 + 0.24 * (1 - pulse), 0.06);
    haloMat.opacity = 0.42 * I;
    dark.metalness = 0.5;
  };
}

const BUILDERS = {
  piano: makePiano,
  xylophone: makeXylophone,
  chime: makeChime,
  drum: makeDrum,
  gear: makeGear,
  crystal: makeCrystal,
  flower: makeFlower,
  bulb: makeBulb,
};

export function instrumentRole(h, lv) {
  const ball = lv?.balls?.[h?.ball] || null;
  if (lv?.ensemble) {
    const id = String(ball?.trackId || '');
    if (ROLE_KEYS.includes(id)) return id;
    return ROLE_KEYS[(ball?.id ?? h?.ball ?? 0) % ROLE_KEYS.length];
  }
  if (lv?.split === 'bands' && ball) {
    if (ball.melody) return 'lead';
    if (ball.band === 0) return 'drums';
    if (ball.band === 1) return 'backing';
    if (ball.band === 3) return 'harmony';
    return 'harmony';
  }
  if ((lv?.ballCount || 1) > 1) return ROLE_KEYS[(ball?.id ?? h?.ball ?? 0) % ROLE_KEYS.length];
  return 'lead';
}

export function instrumentForHit(cfg, h, lv) {
  if (!cfg || cfg.enabled === false || cfg.mode === 'off') return null;
  const key = cfg.map?.[instrumentRole(h, lv)];
  return INSTRUMENT_KEYS.includes(key) ? key : null;
}

export function instrumentSummary(cfg, lv) {
  if (!cfg || cfg.enabled === false || cfg.mode === 'off') {
    return { version: cfg?.version || 1, enabled: false, mode: cfg?.mode || 'off', map: cfg?.map || {}, roles: {}, keys: {}, distinct: 0 };
  }
  const roles = {};
  const keys = {};
  for (const h of lv?.hits || []) {
    const role = instrumentRole(h, lv);
    const key = cfg.map?.[role] || 'off';
    roles[role] = (roles[role] || 0) + 1;
    keys[key] = (keys[key] || 0) + 1;
  }
  return {
    version: cfg.version || 1,
    enabled: true,
    mode: cfg.mode || 'auto',
    map: { ...(cfg.map || {}) },
    roles,
    keys,
    distinct: Object.keys(keys).filter(k => INSTRUMENT_KEYS.includes(k)).length,
  };
}

export function createInstrument(key, h, color, opts = {}) {
  const build = BUILDERS[key];
  if (!build) return null;
  const root = new THREE.Group();
  const baseColor = color?.isColor ? color : new THREE.Color(color || 0x8fd4ff);
  const update = build(root, baseColor, h || {});
  const kind = opts.kind || 'flat';
  const rad = Number.isFinite(opts.rad) ? opts.rad : 0.5;
  const scale = Number.isFinite(opts.scale) ? opts.scale : 0.5;
  root.scale.setScalar(scale);
  root.position.set(
    Number.isFinite(opts.x) ? opts.x : 0,
    Number.isFinite(opts.y) ? opts.y : (kind === 'round' ? -rad * 0.72 : -0.12),
    Number.isFinite(opts.z) ? opts.z : 0.54,
  );
  update(-1, 0);
  return { key, group: root, update, color: baseColor };
}
