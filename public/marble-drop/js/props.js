// 道具库：每个道具 = 一个 three.js 小模型 + 被球砸到之后的反应动画 update(age, t)。
// 局部坐标：原点是碰撞瞬间的球心，局部 +y 是挡板法线（flat 类整体转过去；round 类只跟着歪一点）。
import * as THREE from 'three';
import { R, ZB, PROPS } from './level.js';
import { createInstrument } from './instruments.js';

const ENV = { map: null };
export const setEnvMap = (tex) => { ENV.map = tex; };

const geos = {};
const geo = (key, make) => geos[key] || (geos[key] = make());
const box = () => geo('box', () => new THREE.BoxGeometry(1, 1, 1));
const sphere = () => geo('sphere', () => new THREE.SphereGeometry(1, 24, 16));

const std = (o) => new THREE.MeshStandardMaterial(o);
const M = {
  metal: std({ color: 0xd4d7db, metalness: 1, roughness: 0.22 }),
  dark: std({ color: 0x24262a, metalness: 0.5, roughness: 0.4 }),
  gold: std({ color: 0xd9a441, metalness: 1, roughness: 0.3 }),
  black: std({ color: 0x1a1b1e, roughness: 0.35 }),
  white: std({ color: 0xffffff, roughness: 0.6 }),
  paper: std({ color: 0xfaf6ea, roughness: 0.85 }),
  cream: std({ color: 0xf3e9d2, roughness: 0.7 }),
  wood: std({ color: 0xb98a5a, roughness: 0.7 }),
  green: std({ color: 0x5fb04a, roughness: 0.6 }),
  barBase: std({ color: 0xb9bcc2, metalness: 0.6, roughness: 0.4 }),
  brown: std({ color: 0x8a5a2b, roughness: 0.6 }),
};
export const sharedMaterials = M;

// 被砸到会发亮的材质（每个道具自己一份）
const glowMat = (color, o = {}) => std({ color, roughness: 0.42, metalness: 0.05, emissive: color, emissiveIntensity: 0, ...o });

function mesh(g, m, parent, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.scale.set(sx, sy, sz);
  o.castShadow = true;
  o.receiveShadow = true;
  parent.add(o);
  return o;
}

// 从墙里伸出来的支杆：到局部 z = zEnd，杆头一个小圆球
function peg(parent, x, y, zEnd, knob = true, zWall = -ZB) {
  const g = geo('peg', () => new THREE.CylinderGeometry(0.032, 0.032, 1, 10).rotateX(Math.PI / 2));
  const len = zEnd - zWall;
  mesh(g, M.metal, parent, x, y, zWall + len / 2, 1, 1, len);
  if (knob) mesh(geo('knob', () => new THREE.SphereGeometry(0.07, 14, 10)), M.metal, parent, x, y, zEnd);
}

const kick = (age, amp) => amp * Math.exp(-age * 13) * Math.cos(age * 30);      // 一砸就弹：从最大值开始衰减振荡
const wob = (age, amp, f = 20, d = 6) => amp * Math.exp(-age * d) * Math.sin(age * f); // 从 0 开始的晃动
const hold = (age, t0, tau) => (age < t0 ? 1 : Math.exp(-(age - t0) / tau));

function frame(parent, mat, hw, hd, y, th = 0.035) {
  const g = new THREE.Group();
  g.position.y = y;
  parent.add(g);
  for (const s of [-1, 1]) {
    const a = mesh(box(), mat, g, 0, 0, s * hd, hw * 2 + th, th, th);
    const b = mesh(box(), mat, g, s * hw, 0, 0, th, th, hd * 2 + th);
    a.castShadow = b.castShadow = false;
  }
  return g;
}

// ------------------------------------------------------------------ 板类（flat）

function flatBody(h, group) {
  const hw = PROPS[h.prop].rad * h.s;
  const body = new THREE.Group();
  body.position.set(h.off * hw, -R, 0);
  group.add(body);
  return { hw, body };
}

// Flush wall sockets, metal pins and an enamel shelf extending to the
// contact plane. Neither the pins nor the striking surface move on impact.
function wallShelf(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const enamel = glowMat(color, { roughness: .35 });
  let face;
  for (const side of [-1, 1]) {
    const x = side * hw * .64;
    disc(M.barBase, body, x, -.135, -ZB, .105, .08);
    peg(body, x, -.135, -.08, false, -ZB - .04);
  }
  mesh(box(), M.cream, body, 0, -.055, -.16, hw * 2, .11, .4);
  mesh(box(), enamel, body, 0, -.144, -.132, hw * 1.95, .115, .37);
  if (h.motif === 'star') {
    const sh = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5, r = i % 2 ? .21 : .45;
      sh[i ? 'lineTo' : 'moveTo'](Math.sin(a) * r, Math.cos(a) * r);
    }
    sh.closePath();
    face = glowMat(0xffce37, { roughness: .36 });
    mesh(extruded('star-badge', sh, .12), face, body, 0, -.252, .056, Math.min(.54, hw / .52), .48, .34);
  } else {
    for (const side of [-1, 1]) disc(M.gold, body, side * hw * .64, -.136, .058, .037, .025);
  }
  return age => {
    enamel.emissiveIntensity = age < 0 ? 0 : .76 * hold(age, .08, .22);
    if (face) face.emissiveIntensity = enamel.emissiveIntensity;
  };
}

function bar(h, group, color) {
  if (h.fixed) return wallShelf(h, group, color);
  const { hw, body } = flatBody(h, group);
  const mat = glowMat(color, { roughness: 0.32, metalness: 0.1 });
  const rim = std({ color, roughness: 0.4, emissive: 0xffffff, emissiveIntensity: 0 });
  mesh(box(), mat, body, 0, -0.07, 0, hw * 2, 0.14, 0.85);
  frame(body, rim, hw * 0.72, 0.3, 0.003, 0.03);
  mesh(box(), M.barBase, body, 0, -0.2, 0, hw * 1.7, 0.12, 0.62);
  peg(group, h.off * hw, -R - 0.3, 0.48);
  return (age) => {
    const I = hold(age, 0.08, 0.22);
    mat.emissiveIntensity = 0.75 * I;
    rim.emissiveIntensity = 1.6 * I;
    body.position.y = -R - kick(age, 0.08);
  };
}

function tile(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const glass = std({ color: 0x353a42, roughness: 0.1, metalness: 0.35, transparent: true, opacity: 0.84, emissive: color, emissiveIntensity: 0 });
  mesh(box(), glass, body, 0, -0.035, 0, hw * 2, 0.07, 1.0);
  mesh(box(), M.metal, body, 0, -0.085, 0, hw * 2 + 0.06, 0.03, 1.06);
  peg(group, h.off * hw + hw * 0.55, -R - 0.2, 0.62);
  return (age) => {
    const I = hold(age, 0.2, 0.3);
    glass.emissiveIntensity = 1.35 * I;
    glass.opacity = 0.84 + 0.16 * I;
    body.position.y = -R - kick(age, 0.09);
  };
}

function book(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const th = 0.2;
  const cover = glowMat(color, { roughness: 0.55 });
  const flip = h.r2 < 0.5 ? -1 : 1;
  mesh(box(), cover, body, 0, -0.015, 0, hw * 2, 0.03, 0.9);
  mesh(box(), cover, body, 0, -th + 0.015, 0, hw * 2, 0.03, 0.9);
  mesh(box(), cover, body, -flip * (hw - 0.015), -th / 2, 0, 0.03, th, 0.9);          // 书脊
  mesh(box(), M.paper, body, flip * 0.02, -th / 2, 0, hw * 2 - 0.08, th - 0.06, 0.84); // 书页
  const label = mesh(box(), M.paper, body, flip * hw * 0.1, 0.002, 0.14, hw * 0.9, 0.006, 0.26);
  label.castShadow = false;
  const band = mesh(box(), M.gold, body, -flip * hw * 0.55, 0.002, 0, 0.06, 0.006, 0.9);
  band.castShadow = false;
  peg(group, h.off * hw, -R - th / 2, -0.45, false);
  return (age) => {
    cover.emissiveIntensity = 0.5 * hold(age, 0.06, 0.2);
    body.position.y = -R - kick(age, 0.09);
    body.rotation.z = wob(age, 0.07 * flip, 22, 7);
  };
}

function drum(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const hgt = 0.3;
  const shell = glowMat(color, { roughness: 0.35, metalness: 0.2 });
  const skin = std({ color: 0xf7f1e3, roughness: 0.7, emissive: 0xffffff, emissiveIntensity: 0 });
  const cyl = geo('cyl', () => new THREE.CylinderGeometry(1, 1, 1, 36));
  mesh(cyl, shell, body, 0, -hgt / 2, 0, hw, hgt - 0.04, hw);
  const top = mesh(cyl, skin, body, 0, -0.012, 0, hw * 0.96, 0.024, hw * 0.96);
  const ring = geo('drumRing', () => new THREE.TorusGeometry(1, 0.035, 8, 40).rotateX(Math.PI / 2));
  mesh(ring, M.metal, body, 0, -0.01, 0, hw, 1, hw);
  mesh(ring, M.metal, body, 0, -hgt + 0.02, 0, hw, 1, hw);
  peg(group, h.off * hw, -R - hgt / 2, -hw, false);
  return (age) => {
    const I = hold(age, 0.05, 0.2);
    shell.emissiveIntensity = 0.5 * I;
    skin.emissiveIntensity = 0.35 * I;
    top.position.y = -0.012 - kick(age, 0.03);
    body.position.y = -R - kick(age, 0.05);
  };
}

// ------------------------------------------------------------------ 圆类（round）

// 圆类道具：球心在局部 (0, -R - rad*s)，物体本身只跟着法线歪 30%，保持“正着放”
function roundBody(h, group, theta, lean = 0.3) {
  const rad = PROPS[h.prop].rad, s = h.s;
  const body = new THREE.Group();
  body.position.set(0, -R - rad * s, 0);
  body.rotation.z = -theta * (1 - lean);
  body.scale.setScalar(s);
  group.add(body);
  return { body, s, rad, baseRot: -theta * (1 - lean) };
}

function flower(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.25);
  const petalMat = glowMat(color, { roughness: 0.5 });
  const spin = new THREE.Group();
  body.add(spin);
  const N = 6;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2;
    const p = new THREE.Group();
    p.rotation.z = a;
    spin.add(p);
    const m = mesh(sphere(), petalMat, p, 0, 0.27, 0.02, 0.17, 0.235, 0.06);
    m.rotation.x = -0.28;
  }
  mesh(sphere(), M.brown, spin, 0, 0, 0.07, 0.15, 0.15, 0.09);
  const stemG = geo('stem', () => new THREE.CylinderGeometry(0.028, 0.028, 1, 8));
  mesh(stemG, M.green, body, 0, -0.5, -0.06, 1, 0.42, 1);
  const leaf = mesh(sphere(), M.green, body, 0.12, -0.56, -0.05, 0.13, 0.055, 0.03);
  leaf.rotation.z = 0.6;
  peg(body, 0, 0, -0.04, false, -ZB / s);
  const rot0 = h.r1 * 6;
  return (age) => {
    petalMat.emissiveIntensity = 0.4 * hold(age, 0.04, 0.2);
    spin.rotation.z = rot0 + 1.1 * (1 - Math.exp(-age / 0.22));
    const q = kick(age, 0.16);
    body.scale.set(s * (1 + q), s * (1 + q), s);
    body.rotation.z = baseRot + wob(age, 0.16, 17, 5);
  };
}

function cloud(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.2);
  const mat = std({ color, roughness: 0.75, emissive: 0xffffff, emissiveIntensity: 0 });
  const puffs = [[0, 0.12, 0.37], [-0.27, 0.0, 0.26], [0.27, 0.0, 0.26], [-0.12, -0.17, 0.27], [0.15, -0.17, 0.27], [0, -0.05, 0.3]];
  puffs.forEach(([x, y, r], i) => mesh(sphere(), mat, body, x, y, i === 5 ? 0.12 : 0, r, r, r * 0.82));
  peg(body, 0, -0.05, -0.2, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.28 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.2);
    body.scale.set(s * (1 + q * 0.5), s * (1 - q), s);
    body.rotation.z = baseRot + wob(age, 0.08, 15, 5);
  };
}

function umbrella(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.35);
  const mat = glowMat(color, { roughness: 0.45, side: THREE.DoubleSide, flatShading: true });
  const dome = geo('umbDome', () => new THREE.SphereGeometry(0.5, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2));
  const canopy = mesh(dome, mat, body, 0, 0, 0);
  mesh(sphere(), M.metal, body, 0, 0.5, 0, 0.035, 0.035, 0.035);
  const shaft = geo('umbShaft', () => new THREE.CylinderGeometry(0.02, 0.02, 1, 8));
  mesh(shaft, M.metal, body, 0, 0.06, 0, 1, 0.86, 1);
  const hook = geo('umbHook', () => new THREE.TorusGeometry(0.075, 0.026, 8, 16, Math.PI));
  const hk = mesh(hook, M.wood, body, 0.075, -0.37, 0);
  hk.rotation.z = Math.PI;
  peg(body, 0, 0.2, -0.3, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.45 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.22);
    canopy.scale.set(1 + q * 0.6, 1 - q, 1 + q * 0.6);
    body.position.y = -R - 0.5 * s - kick(age, 0.05);
    body.rotation.z = baseRot + wob(age, 0.12, 16, 5);
  };
}

function sun(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.15);
  const core = std({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.25 });
  const rayMat = std({ color: 0xff9f1c, roughness: 0.45, emissive: 0xff9f1c, emissiveIntensity: 0.15 });
  mesh(sphere(), core, body, 0, 0, 0, 0.31, 0.31, 0.2);
  const rays = new THREE.Group();
  body.add(rays);
  const cone = geo('ray', () => new THREE.ConeGeometry(0.075, 0.2, 4));
  const N = 10;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2;
    const m = mesh(cone, rayMat, rays, Math.sin(a) * 0.4, Math.cos(a) * 0.4, 0, 1, 1, 0.6);
    m.rotation.z = -a;
  }
  for (const e of [-1, 1]) mesh(sphere(), M.black, body, e * 0.1, 0.05, 0.19, 0.032, 0.042, 0.02).castShadow = false;
  const smile = geo('smile', () => new THREE.TorusGeometry(0.07, 0.014, 6, 14, Math.PI));
  const sm = mesh(smile, M.black, body, 0, -0.04, 0.19);
  sm.rotation.z = Math.PI;
  sm.castShadow = false;
  peg(body, 0, 0, -0.15, false, -ZB / s);
  const rot0 = h.r1 * 6;
  return (age, t) => {
    const I = hold(age, 0.05, 0.25);
    core.emissiveIntensity = 0.25 + 0.6 * I;
    rayMat.emissiveIntensity = 0.15 + 0.9 * I;
    rays.rotation.z = rot0 + t * 0.5 + 0.9 * (1 - Math.exp(-age / 0.25));
    rays.scale.setScalar(1 + 0.22 * I);
    const q = kick(age, 0.12);
    body.scale.set(s * (1 + q), s * (1 + q), s);
    body.rotation.z = baseRot + wob(age, 0.1, 16, 5);
  };
}

function extruded(key, shape, depth = 0.14) {
  return geo(key, () => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.045, bevelSegments: 4, curveSegments: 20 });
    g.translate(0, 0, -depth / 2);
    return g;
  });
}

function heart(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.3);
  const mat = glowMat(color, { roughness: 0.28, metalness: 0.05 });
  const sh = new THREE.Shape();
  sh.moveTo(0, -0.4);
  sh.bezierCurveTo(-0.52, -0.05, -0.47, 0.38, -0.2, 0.38);
  sh.bezierCurveTo(-0.07, 0.38, 0, 0.29, 0, 0.21);
  sh.bezierCurveTo(0, 0.29, 0.07, 0.38, 0.2, 0.38);
  sh.bezierCurveTo(0.47, 0.38, 0.52, -0.05, 0, -0.4);
  const m = mesh(extruded('heart', sh), mat, body, 0, 0.02, 0);
  peg(body, 0, 0, -0.1, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.45 * hold(age, 0.05, 0.22);
    const q = kick(age, 0.2) + 0.1 * Math.exp(-((age - 0.22) ** 2) / 0.003);
    m.scale.setScalar(1 + q);
    body.rotation.z = baseRot + wob(age, 0.12, 16, 5);
  };
}

function star(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.3);
  const mat = glowMat(color, { roughness: 0.3, metalness: 0.1 });
  const sh = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2, r = i % 2 ? 0.2 : 0.45;
    if (i === 0) sh.moveTo(Math.sin(a) * r, Math.cos(a) * r); else sh.lineTo(Math.sin(a) * r, Math.cos(a) * r);
  }
  sh.closePath();
  const m = mesh(extruded('star', sh, 0.12), mat, body);
  peg(body, 0, 0, -0.1, false, -ZB / s);
  const rot0 = (h.r1 - 0.5) * 0.6;
  return (age) => {
    mat.emissiveIntensity = 0.7 * hold(age, 0.05, 0.22);
    m.rotation.z = rot0 + 1.26 * (1 - Math.exp(-age / 0.2));
    m.scale.setScalar(1 + kick(age, 0.18));
    body.rotation.z = baseRot;
  };
}

function bell(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.6);
  const mat = glowMat(color, { roughness: 0.22, metalness: 0.15, side: THREE.DoubleSide });
  const g = geo('bell', () => {
    const pts = [[0.09, -0.52], [0.1, -0.4], [0.12, -0.28], [0.17, -0.17], [0.25, -0.09], [0.34, -0.035], [0.42, 0]]
      .map(p => new THREE.Vector2(p[0], p[1]));
    return new THREE.LatheGeometry(new THREE.SplineCurve(pts).getPoints(18), 32).rotateX(Math.PI / 2);
  });
  const inner = new THREE.Group();
  body.add(inner);
  mesh(g, mat, inner);
  mesh(geo('bellRim', () => new THREE.TorusGeometry(0.42, 0.03, 10, 36)), mat, inner);
  mesh(geo('bellCap', () => new THREE.SphereGeometry(0.1, 14, 10)), mat, inner, 0, 0, -0.52);
  mesh(geo('bellRing', () => new THREE.TorusGeometry(0.19, 0.022, 8, 28)), M.dark, inner, 0, 0, -0.13).castShadow = false;
  mesh(geo('bellKnob', () => new THREE.SphereGeometry(0.085, 14, 10)), M.gold, inner, 0, 0, -0.17).castShadow = false;
  const ry = (h.r2 < 0.5 ? -1 : 1) * (0.35 + 0.25 * h.r1);
  inner.rotation.y = ry;
  inner.scale.setScalar(1.05);
  peg(body, -0.5 * Math.sin(ry), 0, -0.5 * Math.cos(ry), false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.55 * hold(age, 0.05, 0.2);
    inner.scale.setScalar(1.05 * (1 + kick(age, 0.16)));
    body.rotation.z = baseRot + wob(age, 0.14, 24, 6);
  };
}

function mushroom(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.35);
  const mat = glowMat(color, { roughness: 0.4 });
  const dome = geo('mushDome', () => new THREE.SphereGeometry(0.5, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2));
  const cap = new THREE.Group();
  body.add(cap);
  mesh(dome, mat, cap);
  mesh(geo('mushUnder', () => new THREE.CircleGeometry(0.5, 28).rotateX(Math.PI / 2)), M.cream, cap, 0, 0.001, 0).castShadow = false;
  const dots = [[0, 0.47, 0.12, 0.1], [-0.28, 0.33, 0.2, 0.075], [0.3, 0.3, 0.2, 0.08], [-0.12, 0.25, 0.38, 0.07], [0.16, 0.36, 0.3, 0.06]];
  for (const [x, y, z, r] of dots) mesh(sphere(), M.white, cap, x, y, z, r, r * 0.5, r).castShadow = false;
  const stem = geo('mushStem', () => new THREE.CylinderGeometry(0.15, 0.19, 0.42, 16));
  mesh(stem, M.cream, body, 0, -0.21, 0);
  peg(body, 0, -0.2, -0.15, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.4 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.24);
    cap.scale.set(1 + q * 0.6, 1 - q, 1 + q * 0.6);
    body.rotation.z = baseRot + wob(age, 0.1, 16, 5);
  };
}

// ------------------------------------------------------------------ 通用版新增的道具（板类 8 个 + 圆类 16 个）
// 都只用基本几何体拼，颜色跟 plan 的 palette 走；update(age, t) 只依赖 age 和 t（见 SKILL.md“坑”）

const cylG = () => geo('cyl', () => new THREE.CylinderGeometry(1, 1, 1, 36));
// 朝着镜头的圆片（圆柱的轴转到 z 上）
function disc(mat, parent, x, y, z, r, th) {
  const m = mesh(cylG(), mat, parent, x, y, z, r, th, r);
  m.rotation.x = Math.PI / 2;
  return m;
}
const dot = (parent, x, y, z, r, mat = M.black) => { const m = mesh(sphere(), mat, parent, x, y, z, r, r, r * 0.6); m.castShadow = false; return m; };
const PINK = std({ color: 0xff9eb5, roughness: 0.6 });
const ORANGE = std({ color: 0xff9f1c, roughness: 0.5 });
const YELLOW = std({ color: 0xffd43b, roughness: 0.5 });
const RED = std({ color: 0xe03131, roughness: 0.45 });

// 钢琴键：三个白键 + 两个黑键，被砸到的时候整排往下一沉
function piano(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const white = std({ color: 0xfbfaf5, roughness: 0.3, emissive: color, emissiveIntensity: 0 });
  const keys = new THREE.Group();
  body.add(keys);
  const n = 3, kw = hw * 2 / n;
  for (let i = 0; i < n; i++) mesh(box(), white, keys, -hw + kw * (i + 0.5), -0.06, 0, kw - 0.035, 0.12, 0.9);
  for (let i = 1; i < n; i++) mesh(box(), M.black, keys, -hw + kw * i, -0.035, -0.26, kw * 0.46, 0.11, 0.36);
  mesh(box(), glowMat(color, { roughness: 0.4 }), body, 0, -0.17, 0, hw * 2 + 0.05, 0.1, 0.96);
  peg(group, h.off * hw, -R - 0.2, 0.5);
  return (age) => {
    white.emissiveIntensity = 0.6 * hold(age, 0.06, 0.22);
    keys.position.y = -Math.abs(kick(age, 0.06));
    body.position.y = -R - kick(age, 0.03);
  };
}

// 磁带：平放着，上面是标签和两个会转的带轴
function cassette(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const mat = glowMat(color, { roughness: 0.4 });
  mesh(box(), mat, body, 0, -0.08, 0, hw * 2, 0.16, 0.82);
  mesh(box(), M.paper, body, 0, 0.003, -0.1, hw * 1.72, 0.006, 0.4).castShadow = false;
  mesh(box(), M.dark, body, 0, 0.003, 0.27, hw * 1.2, 0.006, 0.16).castShadow = false;
  const reels = [-1, 1].map((e) => {
    const g = new THREE.Group();
    g.position.set(e * hw * 0.42, 0.008, -0.1);
    body.add(g);
    mesh(cylG(), M.dark, g, 0, 0, 0, 0.115, 0.012, 0.115).castShadow = false;
    for (let k = 0; k < 3; k++) { const b = mesh(box(), M.white, g, 0, 0.008, 0, 0.19, 0.006, 0.03); b.rotation.y = k * Math.PI / 3; b.castShadow = false; }
    return g;
  });
  peg(group, h.off * hw, -R - 0.08, -0.41, false);
  const rot0 = h.r1 * 6;
  return (age) => {
    mat.emissiveIntensity = 0.45 * hold(age, 0.06, 0.2);
    const a = rot0 + 4 * (1 - Math.exp(-age / 0.35));
    reels[0].rotation.y = a; reels[1].rotation.y = a;
    body.position.y = -R - kick(age, 0.07);
    body.rotation.z = wob(age, 0.05, 22, 7);
  };
}

// 镲片：一片金色的薄圆盘，被砸到会晃
function cymbal(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const mat = std({ color, roughness: 0.3, metalness: 0.55, emissive: color, emissiveIntensity: 0.08 });
  const plate = new THREE.Group();
  body.add(plate);
  mesh(cylG(), mat, plate, 0, -0.012, 0, hw, 0.024, 0.46);
  mesh(sphere(), mat, plate, 0, -0.012, 0, hw * 0.3, 0.035, 0.14);
  mesh(geo('cymRing', () => new THREE.TorusGeometry(1, 0.012, 6, 40).rotateX(Math.PI / 2)), M.dark, plate, 0, 0.001, 0, hw * 0.68, 1, 0.31).castShadow = false;
  const stem = geo('stem', () => new THREE.CylinderGeometry(0.028, 0.028, 1, 8));
  mesh(stem, M.metal, body, 0, -0.16, 0, 1, 0.26, 1);
  peg(group, h.off * hw, -R - 0.28, 0.02, false);
  return (age) => {
    mat.emissiveIntensity = 0.08 + 0.5 * hold(age, 0.05, 0.3);
    plate.rotation.z = wob(age, 0.2, 26, 3.2);
    plate.rotation.x = wob(age, 0.1, 19, 3.2);
  };
}

// 甜甜圈：平放的面包圈 + 一层糖霜 + 几粒彩色糖针
function donut(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const r2 = 0.15, r1 = hw - r2;
  const icing = glowMat(color, { roughness: 0.3 });
  const ring = new THREE.Group();
  ring.position.y = -r2;
  body.add(ring);
  const tor = geo('donut', () => new THREE.TorusGeometry(1, 0.5, 14, 36).rotateX(Math.PI / 2));
  // 圆环的管径跟着整体缩放走，所以按 r1 缩放、再把厚度压回 r2
  mesh(tor, std({ color: 0xd9a066, roughness: 0.7 }), ring, 0, 0, 0, r1, r2 / 0.5, r1 * 0.86);
  mesh(tor, icing, ring, 0, 0.035, 0, r1, r2 / 0.5 * 0.82, r1 * 0.86).scale.multiplyScalar(1);
  const cols = [0xffffff, 0xffd43b, 0x74c0fc, 0x8ce99a, 0xff6b6b];
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * Math.PI * 2 + h.r1 * 3;
    const sp = mesh(box(), std({ color: cols[i % 5], roughness: 0.5 }), ring, Math.cos(a) * r1, r2 * 0.88, Math.sin(a) * r1 * 0.86, 0.08, 0.022, 0.026);
    sp.rotation.y = a * 2.3;
    sp.castShadow = false;
  }
  peg(group, h.off * hw, -R - r2, -r1 * 0.86, false);
  return (age) => {
    icing.emissiveIntensity = 0.4 * hold(age, 0.05, 0.2);
    const q = kick(age, 0.22);
    ring.scale.set(1 + q * 0.4, 1 - q, 1 + q * 0.4);
    body.position.y = -R - kick(age, 0.04);
  };
}

// 马卡龙：两片圆饼夹着奶油
function macaron(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const mat = glowMat(color, { roughness: 0.55 });
  const top = mesh(sphere(), mat, body, 0, -0.1, 0, hw, 0.1, 0.44);
  mesh(cylG(), M.cream, body, 0, -0.165, 0, hw * 0.93, 0.07, 0.41);
  mesh(sphere(), mat, body, 0, -0.23, 0, hw, 0.1, 0.44);
  mesh(cylG(), mat, body, 0, -0.118, 0, hw * 0.985, 0.03, 0.435);
  mesh(cylG(), mat, body, 0, -0.212, 0, hw * 0.985, 0.03, 0.435);
  peg(group, h.off * hw, -R - 0.17, -0.42, false);
  return (age) => {
    mat.emissiveIntensity = 0.4 * hold(age, 0.05, 0.2);
    const q = kick(age, 0.3);
    top.position.y = -0.1 - Math.abs(q) * 0.12;
    body.scale.set(1 + q * 0.12, 1, 1 + q * 0.12);
    body.position.y = -R - kick(age, 0.05);
  };
}

// 荷叶：一片带叶脉的圆叶子，后面一个小花苞
function lotus(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const mat = glowMat(color, { roughness: 0.6 });
  const leaf = new THREE.Group();
  body.add(leaf);
  mesh(cylG(), mat, leaf, 0, -0.02, 0, hw, 0.04, 0.46);
  const vein = std({ color: new THREE.Color(color).multiplyScalar(0.72), roughness: 0.7 });
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI + 0.26;
    const v = mesh(box(), vein, leaf, 0, 0.002, 0, hw * 1.8 * (0.55 + 0.45 * Math.abs(Math.cos(a))), 0.004, 0.02);
    v.rotation.y = a;
    v.castShadow = false;
  }
  const bud = mesh(geo('bud', () => new THREE.SphereGeometry(1, 14, 10)), PINK, leaf, -hw * 0.5 * (h.r2 < 0.5 ? -1 : 1), 0.1, -0.24, 0.08, 0.13, 0.08);
  mesh(geo('stem', () => new THREE.CylinderGeometry(0.028, 0.028, 1, 8)), M.green, body, 0, -0.14, 0, 1, 0.22, 1);
  peg(group, h.off * hw, -R - 0.24, 0.02, false);
  return (age) => {
    mat.emissiveIntensity = 0.3 * hold(age, 0.05, 0.2);
    leaf.rotation.z = wob(age, 0.13, 15, 4);
    leaf.position.y = -kick(age, 0.06);
    bud.scale.y = 0.13 * (1 + kick(age, 0.3));
  };
}

// 键帽：一颗机械键盘的键，砸下去会亮
function keycap(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const cap = glowMat(color, { roughness: 0.35 });
  const top = new THREE.Group();
  body.add(top);
  mesh(box(), cap, top, 0, -0.05, 0, hw * 1.78, 0.1, 0.72);
  mesh(box(), cap, top, 0, -0.13, 0, hw * 2, 0.1, 0.86);
  mesh(box(), M.white, top, 0, 0.002, 0.12, hw * 0.7, 0.005, 0.1).castShadow = false;
  mesh(box(), M.dark, body, 0, -0.25, 0, hw * 2.08, 0.1, 0.94);
  peg(group, h.off * hw, -R - 0.25, -0.47, false);
  return (age) => {
    cap.emissiveIntensity = 0.9 * hold(age, 0.1, 0.25);
    top.position.y = -0.045 * hold(age, 0.07, 0.06) - Math.abs(kick(age, 0.02));
  };
}

// 铃鼓：木头鼓圈 + 鼓面 + 一圈会抖的小铁片
function tamb(h, group, color) {
  const { hw, body } = flatBody(h, group);
  const hoop = glowMat(color, { roughness: 0.5 });
  const skin = std({ color: 0xf7f1e3, roughness: 0.7, emissive: 0xffffff, emissiveIntensity: 0 });
  mesh(cylG(), hoop, body, 0, -0.085, 0, hw, 0.17, hw * 0.9);
  mesh(cylG(), skin, body, 0, -0.004, 0, hw * 0.93, 0.012, hw * 0.83);
  const jing = [];
  for (let i = 0; i < 7; i++) {
    const a = (i + 0.5) / 7 * Math.PI;      // 只做朝着镜头的半圈
    const g = new THREE.Group();
    g.position.set(Math.cos(a) * hw * 1.02, -0.085, Math.sin(a) * hw * 0.92);
    g.rotation.y = -a + Math.PI / 2;
    body.add(g);
    for (const e of [-1, 1]) { const d = disc(M.gold, g, 0, e * 0.02, 0, 0.055, 0.012); d.castShadow = false; }
    jing.push(g);
  }
  peg(group, h.off * hw, -R - 0.085, -hw * 0.9, false);
  return (age) => {
    hoop.emissiveIntensity = 0.4 * hold(age, 0.05, 0.2);
    skin.emissiveIntensity = 0.3 * hold(age, 0.05, 0.2);
    jing.forEach((g, i) => { g.rotation.z = wob(age, 0.9, 38 + i * 3, 5); });
    body.position.y = -R - kick(age, 0.05);
  };
}

// 音符：一颗（或一对）八分音符
function note(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.25);
  const mat = glowMat(color, { roughness: 0.3, metalness: 0.05 });
  const g = new THREE.Group();
  body.add(g);
  const head = (x, y) => { const m = mesh(sphere(), mat, g, x, y, 0, 0.165, 0.12, 0.1); m.rotation.z = 0.45; };
  if (h.r2 < 0.5) {
    head(-0.1, -0.27);
    mesh(box(), mat, g, 0.04, 0.05, 0, 0.05, 0.66, 0.06);
    const f = mesh(box(), mat, g, 0.15, 0.27, 0, 0.26, 0.1, 0.06);
    f.rotation.z = -0.75;
  } else {
    head(-0.27, -0.29); head(0.16, -0.21);
    mesh(box(), mat, g, -0.135, 0.02, 0, 0.05, 0.62, 0.06);
    mesh(box(), mat, g, 0.295, 0.1, 0, 0.05, 0.62, 0.06);
    const beam = mesh(box(), mat, g, 0.08, 0.36, 0, 0.5, 0.11, 0.06);
    beam.rotation.z = 0.185;
  }
  peg(body, 0, 0, -0.06, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.6 * hold(age, 0.05, 0.22);
    g.scale.setScalar(1 + kick(age, 0.16));
    body.rotation.z = baseRot + wob(age, 0.2, 15, 4.5);
  };
}

// 黑胶唱片：正对着镜头，被砸到转起来
function vinyl(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.1);
  const black = std({ color: 0x17181b, roughness: 0.28, metalness: 0.3 });
  const label = glowMat(color, { roughness: 0.5 });
  const sp = new THREE.Group();
  body.add(sp);
  disc(black, sp, 0, 0, 0, 0.47, 0.05);
  const groove = geo('groove', () => new THREE.TorusGeometry(1, 0.012, 6, 48));
  for (const r of [0.26, 0.33, 0.4]) mesh(groove, M.dark, sp, 0, 0, 0.027, r, r, 0.6).castShadow = false;
  disc(label, sp, 0, 0, 0.004, 0.17, 0.05).castShadow = false;
  mesh(box(), M.white, sp, 0.085, 0, 0.031, 0.07, 0.022, 0.004).castShadow = false;
  dot(sp, 0, 0, 0.03, 0.025, M.metal);
  peg(body, 0, 0, -0.03, false, -ZB / s);
  const rot0 = h.r1 * 6;
  return (age) => {
    label.emissiveIntensity = 0.5 * hold(age, 0.05, 0.25);
    sp.rotation.z = rot0 - 5 * (1 - Math.exp(-age / 0.5));
    sp.scale.setScalar(1 + kick(age, 0.1));
    body.rotation.z = baseRot;
  };
}

// 月亮：一弯月牙
function moon(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.15);
  const mat = std({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.18 });
  const sh = new THREE.Shape();
  sh.absarc(0, 0, 0.46, 0.994, Math.PI * 2 - 0.994, false);
  sh.absarc(0.2, 0, 0.385, Math.PI * 2 - 1.432, 1.432, true);
  const m = mesh(extruded('moon', sh, 0.1), mat, body, 0.05, 0, 0);
  const tilt = -0.45 + (h.r1 - 0.5) * 0.3;
  m.rotation.z = tilt;
  peg(body, -0.25, 0, -0.08, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.18 + 0.6 * hold(age, 0.05, 0.3);
    m.scale.setScalar(1 + kick(age, 0.14));
    m.rotation.z = tilt + wob(age, 0.3, 13, 4);
    body.rotation.z = baseRot;
  };
}

// 小动物的脸：眼睛、腮红，被砸到眨一下眼
function face(parent, z, eyeX = 0.13, eyeY = 0.04, blush = true) {
  const eyes = [-1, 1].map(e => dot(parent, e * eyeX, eyeY, z, 0.04));
  if (blush) for (const e of [-1, 1]) { const b = mesh(sphere(), PINK, parent, e * (eyeX + 0.09), eyeY - 0.09, z - 0.03, 0.055, 0.035, 0.02); b.castShadow = false; }
  return (age) => { const k = age < 0.22 ? 0.25 : 1; eyes.forEach((m) => { m.scale.y = 0.04 * k; }); };
}

function cat(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.2);
  const mat = glowMat(color, { roughness: 0.6 });
  mesh(sphere(), mat, body, 0, -0.05, 0, 0.42, 0.37, 0.3);
  const ear = geo('catEar', () => new THREE.ConeGeometry(0.15, 0.24, 4));
  const ears = [-1, 1].map((e) => {
    const m = mesh(ear, mat, body, e * 0.25, 0.3, 0, 1, 1, 0.5);
    m.rotation.z = -e * 0.3;
    const inn = mesh(ear, PINK, m, 0, -0.03, 0.06, 0.55, 0.6, 0.5);
    inn.castShadow = false;
    return m;
  });
  const blink = face(body, 0.28, 0.14, 0.0);
  dot(body, 0, -0.08, 0.3, 0.028, PINK);
  for (const e of [-1, 1]) for (const k of [-1, 1]) {
    const w = mesh(box(), M.white, body, e * 0.3, -0.1 + k * 0.035, 0.24, 0.17, 0.012, 0.012);
    w.rotation.z = e * k * 0.14;
    w.castShadow = false;
  }
  peg(body, 0, 0, -0.2, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.3 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.2);
    body.scale.set(s * (1 + q * 0.5), s * (1 - q), s);
    ears.forEach((m, i) => { m.rotation.z = -(i ? 1 : -1) * 0.3 + wob(age, 0.35, 24, 6); });
    blink(age);
    body.rotation.z = baseRot + wob(age, 0.1, 15, 5);
  };
}

function bear(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.2);
  const mat = glowMat(color, { roughness: 0.7 });
  mesh(sphere(), mat, body, 0, -0.04, 0, 0.42, 0.38, 0.3);
  const ears = [-1, 1].map((e) => {
    const m = mesh(sphere(), mat, body, e * 0.3, 0.29, -0.02, 0.14, 0.14, 0.09);
    mesh(sphere(), M.cream, m, 0, 0, 0.5, 0.55, 0.55, 0.6).castShadow = false;
    return m;
  });
  mesh(sphere(), M.cream, body, 0, -0.13, 0.22, 0.17, 0.13, 0.1).castShadow = false;
  dot(body, 0, -0.09, 0.32, 0.04);
  const blink = face(body, 0.27, 0.15, 0.03);
  peg(body, 0, 0, -0.2, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.3 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.2);
    body.scale.set(s * (1 + q * 0.5), s * (1 - q), s);
    ears.forEach((m) => { m.scale.setScalar(0.14 * (1 + kick(age, 0.3))); m.scale.z = 0.09; });
    blink(age);
    body.rotation.z = baseRot + wob(age, 0.1, 15, 5);
  };
}

function bunny(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.2);
  const mat = glowMat(color, { roughness: 0.7 });
  mesh(sphere(), mat, body, 0, -0.13, 0, 0.38, 0.33, 0.28);
  const ears = [-1, 1].map((e) => {
    const g = new THREE.Group();
    g.position.set(e * 0.14, 0.1, -0.02);
    g.rotation.z = -e * 0.16;
    body.add(g);
    mesh(sphere(), mat, g, 0, 0.19, 0, 0.085, 0.22, 0.06);
    mesh(sphere(), PINK, g, 0, 0.19, 0.035, 0.045, 0.16, 0.035).castShadow = false;
    return g;
  });
  const blink = face(body, 0.26, 0.13, -0.1);
  dot(body, 0, -0.17, 0.28, 0.026, PINK);
  peg(body, 0, -0.1, -0.2, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.3 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.2);
    body.scale.set(s * (1 + q * 0.5), s * (1 - q), s);
    ears.forEach((g, i) => { g.rotation.z = -(i ? 1 : -1) * 0.16 + wob(age, 0.4, 20, 5) * (i ? 1 : -1); });
    blink(age);
    body.rotation.z = baseRot + wob(age, 0.1, 15, 5);
  };
}

function duck(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.2);
  const mat = glowMat(color, { roughness: 0.55 });
  const g = new THREE.Group();
  g.scale.x = h.r2 < 0.5 ? -1 : 1;
  body.add(g);
  mesh(sphere(), mat, g, -0.05, -0.14, 0, 0.38, 0.3, 0.3);
  const head = new THREE.Group();
  head.position.set(0.17, 0.2, 0.02);
  g.add(head);
  mesh(sphere(), mat, head, 0, 0, 0, 0.22, 0.22, 0.21);
  const beak = mesh(sphere(), ORANGE, head, 0.21, -0.03, 0.02, 0.11, 0.05, 0.09);
  dot(head, 0.1, 0.06, 0.18, 0.035);
  const wing = mesh(sphere(), mat, g, -0.1, -0.12, 0.25, 0.17, 0.12, 0.08);
  wing.rotation.z = -0.3;
  const tail = mesh(sphere(), mat, g, -0.4, 0.0, 0, 0.1, 0.07, 0.12);
  tail.rotation.z = -0.7;
  peg(body, 0, -0.1, -0.22, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.3 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.2);
    body.scale.set(s * (1 + q * 0.5), s * (1 - q), s);
    head.rotation.z = wob(age, 0.25, 18, 5);
    beak.scale.y = 0.05 * (1 + 1.6 * hold(age, 0.1, 0.1));
    wing.rotation.z = -0.3 - 0.9 * Math.abs(wob(age, 1, 30, 6));
    body.rotation.z = baseRot + wob(age, 0.1, 15, 5);
  };
}

function balloon(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.3);
  const mat = glowMat(color, { roughness: 0.15, metalness: 0.05 });
  const b = new THREE.Group();
  b.position.y = 0.06;
  body.add(b);
  mesh(sphere(), mat, b, 0, 0, 0, 0.38, 0.43, 0.36);
  const knot = mesh(geo('knot', () => new THREE.ConeGeometry(0.06, 0.08, 10)), mat, b, 0, -0.45, 0);
  const hl = mesh(sphere(), M.white, b, -0.15, 0.2, 0.28, 0.06, 0.1, 0.03);
  hl.rotation.z = 0.5;
  hl.castShadow = false;
  const str = mesh(box(), M.white, body, 0, -0.56, 0, 0.014, 0.26, 0.014);
  str.castShadow = false;
  peg(body, 0, 0.06, -0.3, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.3 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.26);
    b.scale.set(1 + q * 0.5, 1 - q, 1 + q * 0.5);
    body.rotation.z = baseRot + wob(age, 0.2, 11, 3.5);
  };
}

function lollipop(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.3);
  const mat = glowMat(color, { roughness: 0.25 });
  const sp = new THREE.Group();
  sp.position.y = 0.08;
  body.add(sp);
  disc(mat, sp, 0, 0, 0, 0.39, 0.1);
  const sw = geo('swirl', () => new THREE.TorusGeometry(1, 0.11, 6, 40, Math.PI * 1.5));
  [0.11, 0.21, 0.31].forEach((r, i) => { const m = mesh(sw, M.white, sp, 0, 0, 0.052, r, r, 0.18); m.rotation.z = i * 2.1; m.castShadow = false; });
  mesh(geo('stem', () => new THREE.CylinderGeometry(0.028, 0.028, 1, 8)), M.white, body, 0, -0.46, -0.01, 1, 0.34, 1);
  peg(body, 0, 0.08, -0.06, false, -ZB / s);
  const rot0 = h.r1 * 6;
  return (age) => {
    mat.emissiveIntensity = 0.45 * hold(age, 0.05, 0.22);
    sp.rotation.z = rot0 + 2.6 * (1 - Math.exp(-age / 0.3));
    sp.scale.setScalar(1 + kick(age, 0.14));
    body.rotation.z = baseRot + wob(age, 0.12, 15, 5);
  };
}

function strawberry(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.3);
  const mat = glowMat(color, { roughness: 0.35 });
  const prof = [[0, -0.44], [0.1, -0.38], [0.24, -0.16], [0.33, 0.06], [0.33, 0.2], [0.24, 0.31], [0.1, 0.35], [0, 0.35]];
  const g = geo('strawberry', () => new THREE.LatheGeometry(new THREE.SplineCurve(prof.map(p => new THREE.Vector2(p[0], p[1]))).getPoints(20), 28));
  const b = new THREE.Group();
  body.add(b);
  mesh(g, mat, b, 0, 0, 0, 1, 1, 0.85);
  for (const [x, y] of [[-0.14, 0.14], [0.12, 0.17], [0, 0.02], [-0.19, -0.04], [0.2, -0.02], [-0.08, -0.17], [0.1, -0.2], [0, -0.3]]) {
    const rr = 0.33 * Math.cos(Math.max(-1.2, Math.min(1.2, (y - 0.1) * 2.2)));
    dot(b, x, y, Math.sqrt(Math.max(0.0004, rr * rr - x * x)) * 0.85 + 0.005, 0.022, YELLOW);
  }
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2;
    const lf = mesh(sphere(), M.green, b, Math.cos(a) * 0.14, 0.35, Math.sin(a) * 0.12, 0.13, 0.03, 0.07);
    lf.rotation.y = -a;
    lf.rotation.z = -0.25;
  }
  mesh(geo('stem', () => new THREE.CylinderGeometry(0.028, 0.028, 1, 8)), M.green, b, 0, 0.41, 0, 1, 0.1, 1);
  peg(body, 0, 0, -0.26, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.35 * hold(age, 0.04, 0.2);
    const q = kick(age, 0.22);
    b.scale.set(1 + q * 0.5, 1 - q, 1 + q * 0.5);
    body.rotation.z = baseRot + wob(age, 0.12, 16, 5);
  };
}

// 灯笼：一直亮着，被砸到更亮
function lantern(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.15);
  const mat = std({ color, roughness: 0.45, emissive: color, emissiveIntensity: 0.3 });
  const b = new THREE.Group();
  b.position.y = 0.05;
  body.add(b);
  mesh(sphere(), mat, b, 0, 0, 0, 0.38, 0.31, 0.38);
  const rib = geo('rib', () => new THREE.TorusGeometry(1, 0.035, 6, 32));
  for (let i = 0; i < 4; i++) { const m = mesh(rib, M.gold, b, 0, 0, 0, 0.385, 0.315, 0.385); m.rotation.y = i * Math.PI / 4; m.castShadow = false; }
  for (const e of [-1, 1]) mesh(cylG(), M.gold, b, 0, e * 0.31, 0, 0.15, 0.07, 0.15);
  const tas = new THREE.Group();
  tas.position.y = -0.3;
  body.add(tas);
  mesh(box(), RED, tas, 0, -0.1, 0, 0.02, 0.14, 0.02);
  mesh(sphere(), M.gold, tas, 0, -0.03, 0, 0.035, 0.035, 0.035);
  mesh(box(), RED, tas, 0, -0.24, 0, 0.06, 0.16, 0.06);
  mesh(box(), M.gold, body, 0, 0.44, 0, 0.02, 0.1, 0.02);
  peg(body, 0, 0.48, -0.02, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.3 + 0.7 * hold(age, 0.06, 0.3);
    b.scale.setScalar(1 + kick(age, 0.1));
    tas.rotation.z = wob(age, 0.6, 12, 3);
    body.rotation.z = baseRot + wob(age, 0.16, 11, 3.5);
  };
}

// 土星：星球 + 一圈斜着的光环
function planet(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.1);
  const mat = glowMat(color, { roughness: 0.5 });
  const g = new THREE.Group();
  g.rotation.z = -0.35 + (h.r1 - 0.5) * 0.4;
  body.add(g);
  mesh(sphere(), mat, g, 0, 0, 0, 0.29, 0.29, 0.29);
  const band = geo('band', () => new THREE.TorusGeometry(1, 0.02, 6, 40).rotateX(Math.PI / 2));
  const dark = std({ color: new THREE.Color(color).multiplyScalar(0.75), roughness: 0.6 });
  for (const y of [-0.1, 0.07]) { const r = Math.sqrt(0.29 * 0.29 - y * y) + 0.004; mesh(band, dark, g, 0, y, 0, r, 1.6, r).castShadow = false; }
  const ring = mesh(geo('pring', () => new THREE.TorusGeometry(1, 0.075, 4, 56).rotateX(Math.PI / 2)), std({ color: 0xffe8a3, roughness: 0.5, emissive: 0xffe8a3, emissiveIntensity: 0.1 }), g, 0, 0, 0, 0.44, 0.22, 0.44);
  ring.rotation.x = 0.42;
  peg(body, 0, 0, -0.26, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.4 * hold(age, 0.05, 0.25);
    ring.rotation.x = 0.42 + wob(age, 0.5, 14, 4);
    g.scale.setScalar(1 + kick(age, 0.14));
    body.rotation.z = baseRot;
  };
}

// 雪花：六个带小枝的臂，被砸到转 60°（转完和原来一个样）
function snowflake(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.1);
  const mat = std({ color, roughness: 0.25, metalness: 0.1, emissive: 0x9fd4ff, emissiveIntensity: 0.12 });
  const sp = new THREE.Group();
  body.add(sp);
  for (let i = 0; i < 6; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = i * Math.PI / 3;
    sp.add(arm);
    mesh(box(), mat, arm, 0, 0.23, 0, 0.055, 0.46, 0.07);
    for (const e of [-1, 1]) for (const [y, len] of [[0.2, 0.15], [0.33, 0.11]]) {
      const b = mesh(box(), mat, arm, e * len * 0.4, y + len * 0.3, 0, 0.045, len, 0.07);
      b.rotation.z = -e * 0.95;
    }
  }
  mesh(sphere(), mat, sp, 0, 0, 0, 0.09, 0.09, 0.06);
  peg(body, 0, 0, -0.04, false, -ZB / s);
  const rot0 = (h.r1 - 0.5) * 0.5;
  return (age) => {
    mat.emissiveIntensity = 0.12 + 0.8 * hold(age, 0.05, 0.25);
    sp.rotation.z = rot0 + Math.PI / 3 * (1 - Math.exp(-age / 0.22));
    sp.scale.setScalar(1 + kick(age, 0.16));
    body.rotation.z = baseRot;
  };
}

// 叶子：一片带叶脉的叶子，被砸到扑扇一下
function leaf(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.3);
  const mat = glowMat(color, { roughness: 0.55 });
  const sh = new THREE.Shape();
  sh.moveTo(0, -0.44);
  sh.bezierCurveTo(-0.4, -0.2, -0.3, 0.25, 0, 0.46);
  sh.bezierCurveTo(0.3, 0.25, 0.4, -0.2, 0, -0.44);
  const g = new THREE.Group();
  const tilt = (h.r2 < 0.5 ? -1 : 1) * (0.35 + 0.3 * h.r1);
  g.rotation.z = tilt;
  body.add(g);
  mesh(geo('leafG', () => {
    const e = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 3, curveSegments: 18 });
    e.translate(0, 0, -0.02);
    return e;
  }), mat, g);
  const vein = std({ color: new THREE.Color(color).multiplyScalar(0.7), roughness: 0.7 });
  mesh(box(), vein, g, 0, -0.03, 0.047, 0.022, 0.84, 0.006).castShadow = false;
  for (const e of [-1, 1]) for (const y of [-0.2, -0.02, 0.16]) {
    const v = mesh(box(), vein, g, e * 0.085, y + 0.06, 0.047, 0.016, 0.2, 0.006);
    v.rotation.z = -e * 0.85;
    v.castShadow = false;
  }
  peg(body, 0, 0, -0.03, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.35 * hold(age, 0.04, 0.2);
    g.rotation.y = wob(age, 0.7, 16, 4);
    g.rotation.z = tilt + wob(age, 0.25, 12, 4);
    body.rotation.z = baseRot;
  };
}

function fish(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.25);
  const mat = glowMat(color, { roughness: 0.3, metalness: 0.1 });
  const g = new THREE.Group();
  g.scale.x = h.r2 < 0.5 ? -1 : 1;
  body.add(g);
  mesh(sphere(), mat, g, 0.06, 0, 0, 0.36, 0.25, 0.17);
  const tail = new THREE.Group();
  tail.position.set(-0.26, 0, 0);
  g.add(tail);
  for (const e of [-1, 1]) { const f = mesh(sphere(), mat, tail, -0.13, e * 0.1, 0, 0.16, 0.07, 0.04); f.rotation.z = -e * 0.6; }
  const fin = mesh(sphere(), mat, g, 0.02, 0.24, 0, 0.14, 0.07, 0.035);
  fin.rotation.z = 0.35;
  dot(g, 0.25, 0.05, 0.13, 0.055, M.white);
  dot(g, 0.265, 0.05, 0.16, 0.03);
  const belly = mesh(sphere(), M.white, g, 0.08, -0.1, 0.03, 0.26, 0.13, 0.15);
  belly.castShadow = false;
  peg(body, 0, 0, -0.14, false, -ZB / s);
  return (age) => {
    mat.emissiveIntensity = 0.35 * hold(age, 0.04, 0.2);
    tail.rotation.y = wob(age, 1.0, 22, 4);
    const q = kick(age, 0.16);
    body.scale.set(s * (1 + q * 0.5), s * (1 - q), s);
    body.rotation.z = baseRot + wob(age, 0.14, 14, 4.5);
  };
}

// 麦克风：金属网头 + 一圈会亮的环 + 手柄，斜着放
function mic(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.2);
  const ring = glowMat(color, { roughness: 0.3 });
  const g = new THREE.Group();
  const tilt = (h.r2 < 0.5 ? -1 : 1) * 0.55;
  g.rotation.z = tilt;
  body.add(g);
  const net = std({ color: 0xc9ced6, metalness: 0.9, roughness: 0.35 });
  const head = mesh(sphere(), net, g, 0, 0.23, 0, 0.23, 0.23, 0.23);
  const line = geo('micLine', () => new THREE.TorusGeometry(1, 0.035, 6, 28));
  for (let i = 0; i < 3; i++) { const m = mesh(line, M.dark, g, 0, 0.23, 0, 0.232, 0.232, 0.232); m.rotation.y = i * Math.PI / 3; m.castShadow = false; }
  const eq = mesh(line, M.dark, g, 0, 0.23, 0, 0.232, 0.232, 0.232);
  eq.rotation.x = Math.PI / 2;
  eq.castShadow = false;
  mesh(cylG(), ring, g, 0, 0.03, 0, 0.14, 0.07, 0.14);
  mesh(geo('micBody', () => new THREE.CylinderGeometry(0.11, 0.075, 1, 20)), M.dark, g, 0, -0.24, 0, 1, 0.48, 1);
  peg(body, 0, 0, -0.1, false, -ZB / s);
  return (age) => {
    ring.emissiveIntensity = 0.9 * hold(age, 0.08, 0.3);
    head.scale.setScalar(0.23 * (1 + kick(age, 0.14)));
    g.rotation.z = tilt + wob(age, 0.2, 15, 4.5);
    body.rotation.z = baseRot;
  };
}

// ------------------------------------------------------------------ 图片立牌（assets/props 里的透明图）
// 一张图 = 一块厚厚的模切立牌：正面是图，后面叠几层白色剪影当厚度；影子按图的轮廓投。贴图要先用 loadPics 读进来

const PIC = {};
export async function loadPics(pics, names) {
  const loader = new THREE.TextureLoader();
  await Promise.all(names.filter(n => !PIC[n] && pics[n]).map(async (n) => {
    const tex = await loader.loadAsync(pics[n].file).catch(() => null);
    if (!tex) { console.warn('立牌图片加载失败', pics[n].file); return; }
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const im = tex.image, cv = document.createElement('canvas');
    cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d');
    g.drawImage(im, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, cv.width, cv.height);
    const sil = new THREE.CanvasTexture(cv);
    sil.colorSpace = THREE.SRGBColorSpace;
    PIC[n] = {
      ar: im.width / im.height,
      front: std({ map: tex, alphaTest: 0.5, alphaToCoverage: true, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0 }),
      edge: std({ map: sil, alphaTest: 0.5, color: 0xf2ede4, roughness: 0.7 }),
    };
  }));
}

function pic(h, group, color, theta) {
  const { body, s, baseRot } = roundBody(h, group, theta, 0.12);
  const info = PIC[h.prop];
  const card = new THREE.Group();
  body.add(card);
  let front = null;
  if (info) {
    const D = PROPS[h.prop].rad * 2.06, w = info.ar >= 1 ? D : D * info.ar, hh = info.ar >= 1 ? D / info.ar : D;
    const plane = geo('picPlane', () => new THREE.PlaneGeometry(1, 1));
    front = info.front.clone();      // 每块立牌自己一份（各亮各的）
    mesh(plane, front, card, 0, 0, 0.05, w, hh, 1);
    for (let k = 1; k <= 5; k++) mesh(plane, info.edge, card, 0, 0, 0.05 - k * 0.02, w, hh, 1);
  } else mesh(sphere(), M.white, card, 0, 0, 0, 0.45, 0.45, 0.1);
  peg(body, 0, 0, -0.06, false, -ZB / s);
  const dir = h.r2 < 0.5 ? -1 : 1;
  return (age) => {
    if (front) front.emissiveIntensity = 0.3 * hold(age, 0.05, 0.22);
    const q = kick(age, 0.2);
    card.scale.set(1 + q * 0.5, 1 - q, 1);
    card.rotation.z = wob(age, 0.22 * dir, 15, 4.5);
    body.rotation.z = baseRot;
  };
}

const BUILD = {
  bar, tile, book, drum, flower, cloud, umbrella, sun, heart, star, bell, mushroom,
  piano, cassette, cymbal, donut, macaron, lotus, keycap, tamb,
  note, vinyl, moon, cat, bear, bunny, duck, balloon, lollipop, strawberry, lantern, planet, snowflake, leaf, fish, mic,
};
const DEFAULT_PALETTE = {
  bar: ['#74c0fc', '#ffd43b', '#ff8fab', '#8ce99a', '#b197fc', '#ffa94d'],
  tile: ['#6ff0dc', '#ff8fd8', '#b49bff', '#ffe066', '#ff9a7a', '#8dff7a', '#7ac8ff'],
  book: ['#4dabf7', '#ff8787', '#69db7c', '#ffa94d', '#9775fa', '#f783ac'],
  drum: ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c'],
  flower: ['#ffd43b', '#ff8fab', '#ffffff', '#b197fc'],
  cloud: ['#ffffff', '#f1f6fb'],
  umbrella: ['#339af0', '#ff6b6b', '#ffd43b', '#51cf66'],
  sun: ['#ffc93c'],
  heart: ['#ff6b81', '#ff8fa3'],
  star: ['#ffd43b', '#ffe066'],
  bell: ['#62d94a', '#ff3d9e', '#35c4f0', '#9a4cf2', '#ff7417'],
  mushroom: ['#ff6b6b', '#ffa94d', '#f783ac'],
  piano: ['#4dabf7', '#ff8787', '#ffd43b', '#b197fc'],
  cassette: ['#ff8787', '#4dabf7', '#ffd43b', '#69db7c', '#b197fc'],
  cymbal: ['#f2c94c', '#e9b93a'],
  donut: ['#ff8fab', '#b197fc', '#8a5a2b', '#74c0fc', '#ffd43b'],
  macaron: ['#ffb3c6', '#a5e8d0', '#ffe066', '#c9b6ff', '#ffc078'],
  lotus: ['#69c46d', '#51b36a', '#8fd17a'],
  keycap: ['#4dabf7', '#ff6b6b', '#ffd43b', '#69db7c', '#b197fc', '#f1f3f5'],
  tamb: ['#c98b4f', '#e8590c', '#4dabf7', '#e64980'],
  note: ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#b197fc', '#ff8fab'],
  vinyl: ['#ff6b6b', '#ffd43b', '#4dabf7', '#69db7c', '#f783ac'],
  moon: ['#ffd95a', '#ffe58f'],
  cat: ['#ffa94d', '#f1f3f5', '#868e96', '#ffd8a8', '#343a40'],
  bear: ['#b07a4a', '#d9a066', '#8a5a2b', '#f1e0c5'],
  bunny: ['#ffffff', '#ffe3ec', '#e9ecef', '#ffe8cc'],
  duck: ['#ffd43b', '#ffe066'],
  balloon: ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#b197fc', '#ff8fab'],
  lollipop: ['#ff6b81', '#4dabf7', '#69db7c', '#b197fc', '#ffa94d'],
  strawberry: ['#f03e3e', '#ff6b6b', '#ff8fab'],
  lantern: ['#e03131', '#f03e3e', '#ff922b'],
  planet: ['#ffa94d', '#74c0fc', '#b197fc', '#ff8787', '#63e6be'],
  snowflake: ['#ffffff', '#d0ebff', '#a5d8ff'],
  leaf: ['#69c46d', '#94d82d', '#fcc419', '#ff922b', '#e8590c'],
  fish: ['#ff922b', '#4dabf7', '#ff6b6b', '#ffd43b', '#f783ac'],
  mic: ['#ff6b6b', '#4dabf7', '#ffd43b', '#b197fc'],
};

const SHARED_MATS = new Set(Object.values(M));
const CLOUD_SUNNY = new THREE.Color('#ffe05c');
const REST_TINT_LIGHT = new THREE.Color('#f0ece6');

const AWAKEN_SCALE = {
  flower: [0.80, 1.12],
  cloud: [0.88, 1.10],
  mushroom: [0.86, 1.10],
  star: [0.85, 1.12],
  sun: [0.86, 1.11],
  moon: [0.86, 1.10],
  heart: [0.88, 1.09],
  lantern: [0.88, 1.10],
  planet: [0.88, 1.09],
  snowflake: [0.86, 1.10],
  default: [0.92, 1.05],
};

// 同一段落里可以混用几种道具；调色板里的颜色按道具各取各的（太阳永远是暖色之类的交给 plan 决定）
export function makeProp(h, palette, opts = {}) {
  const group = new THREE.Group();
  const theta = Math.atan2(-h.nx, h.ny);
  group.position.set(h.x, h.y, ZB);
  group.rotation.z = theta;
  const pal = PROPS[h.prop].pic ? ['#ffffff'] : (palette && palette.length ? palette : DEFAULT_PALETTE[h.prop]);
  const color = new THREE.Color(pal[Math.floor(h.r1 * pal.length) % pal.length]);
  const baseUpdate = (BUILD[h.prop] || pic)(h, group, color, theta);
  const propRad = PROPS[h.prop].rad * h.s;
  const instrument = opts.instrument ? createInstrument(opts.instrument, h, opts.instrumentColor || color, {
    kind: PROPS[h.prop].kind,
    rad: propRad,
    scale: Math.max(0.48, Math.min(0.9, propRad * 1.02)),
    x: PROPS[h.prop].kind === 'flat' ? (h.off || 0) * propRad : 0,
    y: PROPS[h.prop].kind === 'flat' ? -R - 0.04 : -R - propRad,
    z: 0.34,
  }) : null;
  if (instrument) group.add(instrument.group);
  if (instrument) {
    group.traverse((obj) => {
      if (obj.isMesh && !instrument.group.getObjectById(obj.id)) obj.visible = false;
    });
  }
  const rawUpdate = (age, t = 0) => {
    baseUpdate(age, t);
    if (instrument) instrument.update(age, t);
  };
  const awaken = !!opts.awaken;
  const dark = !!opts.dark;

  if (!awaken) {
    baseUpdate(100, 0);
    if (instrument) instrument.update(-1, 0);
    return {
      group, hit: h, color, instrument,
      update: (age, t = 0) => {
        baseUpdate(age, t);
        if (instrument) instrument.update(age, t);
      },
      dirty: false, live: false, awaken: false,
    };
  }

  // 永久觉醒模式：收集本道具独有的材质（跳过金属杆等共享材质），记录未碰休眠态与撞后永久点亮态
  const morphs = [];
  const seen = new Set();
  group.traverse((obj) => {
    const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : [];
    for (const mat of mats) {
      if (!mat || seen.has(mat) || SHARED_MATS.has(mat) || mat.userData?.instrumentFx || !mat.isMeshStandardMaterial) continue;
      seen.add(mat);
      const hitColor = h.prop === 'cloud' ? CLOUD_SUNNY.clone() : mat.color.clone();
      const restColor = h.prop === 'cloud'
        ? new THREE.Color('#f3f7fc')
        : (dark ? hitColor.clone().multiplyScalar(0.56) : hitColor.clone().lerp(REST_TINT_LIGHT, 0.45));
      if (mat.emissive && mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0) {
        mat.emissive.copy(hitColor);
      } else if (h.prop === 'cloud' && mat.emissive) {
        mat.emissive.copy(CLOUD_SUNNY);
      }
      morphs.push({ mat, restColor, hitColor, baseEmissive: mat.emissiveIntensity || 0 });
    }
  });
  const [sRest, sAwake] = h.fixed ? [1, 1] : AWAKEN_SCALE[h.prop] || AWAKEN_SCALE.default;
  const awakeGlow = dark ? 0.34 : 0.22;
  const displayColor = h.prop === 'cloud' ? CLOUD_SUNNY.clone() : color;

  const update = (age, t = 0) => {
    if (age < 0) {
      rawUpdate(100, t);
      if (instrument) instrument.update(-1, t);
      group.scale.setScalar(sRest);
      for (const m of morphs) {
        m.mat.color.copy(m.restColor);
        m.mat.emissiveIntensity = m.baseEmissive;
      }
      return;
    }
    rawUpdate(age, t);
    const u = Math.max(0, Math.min(1, age / 0.18));
    const ease = u * u * (3 - 2 * u);
    group.scale.setScalar(sRest + (sAwake - sRest) * ease);
    for (const m of morphs) {
      m.mat.color.copy(m.restColor).lerp(m.hitColor, ease);
      const floor = m.baseEmissive + ease * awakeGlow;
      if (m.mat.emissiveIntensity < floor) m.mat.emissiveIntensity = floor;
    }
  };
  update(-1, 0);
  return { group, hit: h, color: displayColor, update, dirty: false, live: false, awaken: true };
}

// 收尾的小碗
export function makeCup(cup, color = '#ffb347') {
  const g = new THREE.Group();
  g.position.set(cup.x, cup.y, ZB);
  const mat = std({ color, roughness: 0.4, side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0 });
  const pts = [[0.0, 0.0], [0.46, 0.0], [0.6, 0.12], [0.7, 0.42], [0.74, 0.62], [0.8, 0.64], [0.76, 0.4], [0.64, 0.02], [0.48, -0.12], [0, -0.12]]
    .map(p => new THREE.Vector2(p[0], p[1]));
  mesh(new THREE.LatheGeometry(pts, 40), mat, g);
  mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.12, 24), M.metal, g, 0, -0.18, 0);
  peg(g, 0, -0.18, -0.3, false);
  return {
    group: g,
    update: (age) => {
      mat.emissiveIntensity = age < 0 ? 0 : 0.5 * hold(age, 0.1, 0.5);
      g.position.y = cup.y - (age < 0 ? 0 : kick(age, 0.07));
    },
  };
}
