// 装饰粒子：落叶 / 气泡 / 光斑，按时间推进，循环回收。
const rand = (a, b) => a + Math.random() * (b - a)

export class ParticleSystem {
  constructor(kind, count, speed, w, h) {
    this.kind = kind
    this.speed = speed || 1
    this.w = w
    this.h = h
    this.items = []
    for (let i = 0; i < count; i++) this.items.push(this.spawn(true))
  }

  spawn(anywhere) {
    // 落叶偏右上起始，与目标成片的右上角落叶簇一致。
    const right = this.kind === 'leaf'
    return {
      x: right ? rand(this.w * 0.55, this.w) : rand(0, this.w),
      y: anywhere ? rand(0, this.h) : -30,
      size: rand(10, 30),
      vy: rand(0.35, 0.9) * this.speed,
      sway: rand(0.4, 1.2),
      phase: rand(0, Math.PI * 2),
      rot: rand(0, Math.PI * 2),
      vr: rand(-0.02, 0.02),
      alpha: rand(0.25, 0.6),
    }
  }

  update(dt, t) {
    for (const p of this.items) {
      p.y += p.vy * dt
      p.x += Math.sin(t / 900 + p.phase) * p.sway
      p.rot += p.vr * dt
      if (p.y > this.h + 30) Object.assign(p, this.spawn(false))
    }
  }

  draw(ctx) {
    for (const p of this.items) {
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(p.rot)
      ctx.globalAlpha = p.alpha
      if (this.kind === 'bubble') {
        const rim = ctx.createLinearGradient(-p.size / 2, -p.size / 2, p.size / 2, p.size / 2)
        rim.addColorStop(0, 'rgba(247,198,221,0.7)')
        rim.addColorStop(0.5, 'rgba(198,220,247,0.7)')
        rim.addColorStop(1, 'rgba(217,198,247,0.7)')
        ctx.strokeStyle = rim
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2)
        ctx.stroke()
      } else if (this.kind === 'glow') {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size)
        g.addColorStop(0, 'rgba(255,240,200,0.8)')
        g.addColorStop(1, 'rgba(255,240,200,0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(0, 0, p.size, 0, Math.PI * 2)
        ctx.fill()
      } else {
        // 落叶：橙色小叶
        ctx.fillStyle = '#d98a3d'
        ctx.beginPath()
        ctx.ellipse(0, 0, p.size / 2, p.size / 4, 0, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }
  }
}
