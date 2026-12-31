// E-08 创意片头片尾（引擎裁剪版）：片头「音乐盒」外壳 + 片尾收藏杯汇聚光。
// 只叠加视觉演出，不改最后真实命中、弹道、碰撞数量或物理；循环片首尾由 loop 处理。
import * as THREE from 'three';
import { ZB } from './level.js';
import { sharedMaterials } from './props.js';

export function normalizeIntroOutroMode(mode) {
  const value = String(mode ?? '').trim()
  return { off: 'off', soft: 'soft', on: 'on' }[value] || 'off'
}

const std = (o) => new THREE.MeshStandardMaterial(o)

// 片头音乐盒：一个带圆角盖的小盒子罩住开场挡销，盖子带一个金色旋钮；纯装饰。
export function makeIntroMusicBox(x, y, color = '#ffb347') {
  const g = new THREE.Group()
  g.position.set(x, y, ZB - 0.1)
  const boxMat = std({ color: '#f7f1e6', roughness: 0.55, metalness: 0.05 })
  const lidMat = std({ color, roughness: 0.35, metalness: 0.35 })
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 0.42), boxMat)
  body.position.z = 0.2
  const lid = new THREE.Mesh(new THREE.BoxGeometry(1.62, 1.62, 0.12), lidMat)
  lid.position.z = 0.48
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), sharedMaterials.gold)
  knob.position.set(0, 0, 0.62)
  g.add(body, lid, knob)
  g.traverse((o) => { if (o.isMesh) o.castShadow = true })
  return {
    group: g,
    update: (age) => {
      // 片头演出：盒子随开场挡销淡入淡出（age<0 隐藏，>=0 显现），盖子轻轻呼吸
      const show = age >= 0
      g.visible = show
      if (!show) return
      const breathe = 1 + 0.02 * Math.sin(Math.max(0, age) * 3.2)
      lid.position.z = 0.48 + (breathe - 1)
      knob.position.z = 0.62 + (breathe - 1)
    },
  }
}

// 片尾收藏杯汇聚光：球落入杯后一圈柔和光环扩散，不掩盖终帧关键演出。
export function makeOutroConverge(cup, color = '#ffb347') {
  const g = new THREE.Group()
  g.position.set(cup.x, cup.y, ZB)
  const ringMat = std({ color, emissive: color, emissiveIntensity: 0, transparent: true, opacity: 0.6, roughness: 0.4, side: THREE.DoubleSide })
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.05, 12, 40), ringMat)
  ring.rotation.x = Math.PI / 2
  g.add(ring)
  return {
    group: g,
    update: (age) => {
      // age<0 隐藏；球落杯（age>=0）后扩散一圈，0.9s 内淡出，不抢终帧
      const show = age >= 0
      g.visible = show
      if (!show) return
      const u = Math.min(1, age / 0.9)
      const scale = 0.6 + 1.6 * u
      ring.scale.set(scale, scale, 1)
      ringMat.emissiveIntensity = 0.8 * (1 - u)
      ringMat.opacity = 0.6 * (1 - u)
    },
  }
}
