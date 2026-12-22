/** Animals for the ocean background: a shoal, a manta ray and jellyfish. */

type Ctx = CanvasRenderingContext2D

interface ShoalFish {
  /** Place within the shoal, roughly -1 to 1 */
  along: number
  across: number
  size: number
  phase: number
}

interface Shoal {
  fish: ShoalFish[]
  offset: number
  height: number
  spread: number
  size: number
  alpha: number
}

interface Jelly {
  x: number
  y: number
  size: number
  phase: number
  rate: number
  hue: number
}

export interface SeaLife {
  shoals: Shoal[]
  jellies: Jelly[]
  mantaOffset: number
}

function bell() {
  // Sum of uniforms: most fish sit near the middle of the shoal
  return (Math.random() + Math.random() + Math.random()) / 1.5 - 1
}

export function createSeaLife(width: number): SeaLife {
  const small = width < 700
  const shoal = (count: number, rest: Omit<Shoal, 'fish'>): Shoal => ({
    ...rest,
    fish: Array.from({ length: count }, () => ({
      along: bell(),
      across: bell(),
      size: 0.75 + Math.random() * 0.5,
      phase: Math.random() * Math.PI * 2,
    })),
  })
  return {
    shoals: [
      shoal(small ? 36 : 90, {
        offset: 0,
        height: 0.5,
        spread: 1,
        size: 11,
        alpha: 0.85,
      }),
      shoal(small ? 24 : 60, {
        offset: 47,
        height: 0.32,
        spread: 0.6,
        size: 5.5,
        alpha: 0.45,
      }),
    ],
    jellies: [
      { x: 0.1, y: 0.72, size: 40, phase: 0, rate: 0.9, hue: 178 },
      { x: 0.91, y: 0.5, size: 54, phase: 2.1, rate: 0.75, hue: 190 },
      { x: 0.84, y: 0.86, size: 22, phase: 4.0, rate: 1.1, hue: 200 },
      { x: 0.19, y: 0.4, size: 17, phase: 5.2, rate: 1.2, hue: 184 },
    ],
    mantaOffset: Math.random() * 40,
  }
}

/** Where a shoal is heading at a moment in time, looping slowly around the page */
function route(s: number, shoal: Shoal, w: number, h: number) {
  const a = s * 0.052 + shoal.offset
  return {
    x: w * (0.5 + 0.56 * Math.sin(a)),
    y:
      h *
      (shoal.height + 0.15 * Math.sin(a * 1.73 + 1) + 0.05 * Math.sin(a * 3.1)),
  }
}

function drawShoal(ctx: Ctx, shoal: Shoal, s: number, w: number, h: number) {
  const reach = Math.min(w, 1300) * 0.1 * shoal.spread
  // The far side of the shoal is paler: three passes, one path each
  for (let layer = 0; layer < 3; layer++) {
    ctx.beginPath()
    const flashes: [number, number, number, number][] = []
    for (let i = layer; i < shoal.fish.length; i += 3) {
      const f = shoal.fish[i]
      const at = s + f.along * 1.6
      const p = route(at, shoal, w, h)
      const q = route(at + 0.25, shoal, w, h)
      const heading =
        Math.atan2(q.y - p.y, q.x - p.x) + Math.sin(s * 0.7 + f.phase) * 0.12
      const cos = Math.cos(heading)
      const sin = Math.sin(heading)
      const u = (f.along + 0.12 * Math.sin(s * 0.23 + f.phase)) * reach
      const v =
        (f.across + 0.1 * Math.sin(s * 0.31 + f.phase * 2)) * reach * 0.42
      const x = p.x + cos * u - sin * v
      const y = p.y + sin * u + cos * v
      const len = shoal.size * f.size
      const wag = Math.sin(s * 9 + f.phase) * len * 0.16

      const pt = (px: number, py: number): [number, number] => [
        x + cos * px - sin * py,
        y + sin * px + cos * py,
      ]
      ctx.moveTo(...pt(len, 0))
      ctx.quadraticCurveTo(
        ...pt(len * 0.25, -len * 0.34),
        ...pt(-len * 0.6, wag * 0.5),
      )
      ctx.lineTo(...pt(-len * 1.05, wag - len * 0.26))
      ctx.lineTo(...pt(-len * 0.88, wag))
      ctx.lineTo(...pt(-len * 1.05, wag + len * 0.26))
      ctx.lineTo(...pt(-len * 0.6, wag * 0.5))
      ctx.quadraticCurveTo(...pt(len * 0.25, len * 0.34), ...pt(len, 0))

      // Now and then a flank catches the sun
      const flash = Math.sin(s * 1.1 + f.along * 5 + f.across * 3)
      if (flash > 0.8)
        flashes.push([
          ...pt(len * 0.55, -len * 0.05),
          ...pt(-len * 0.4, wag * 0.3),
        ])
    }
    ctx.fillStyle = [
      'rgba(28, 98, 118, 1)',
      'rgba(16, 66, 86, 1)',
      'rgba(7, 38, 54, 1)',
    ][layer]
    ctx.globalAlpha = shoal.alpha * (0.6 + layer * 0.2)
    ctx.fill()

    ctx.beginPath()
    for (const [ax, ay, bx, by] of flashes) {
      ctx.moveTo(ax, ay)
      ctx.lineTo(bx, by)
    }
    ctx.strokeStyle = 'rgba(190, 240, 238, 1)'
    ctx.lineWidth = shoal.size * 0.11
    ctx.lineCap = 'round'
    ctx.globalAlpha = shoal.alpha * 0.4
    ctx.stroke()
  }
}

function drawManta(ctx: Ctx, s: number, w: number, h: number) {
  // Crosses the page, stays away a while, then comes back the other way
  const period = 75
  const trip = Math.floor(s / period)
  const k = (s % period) / 52
  if (k > 1) return
  const dir = trip % 2 ? -1 : 1
  const span = Math.min(120, w * 0.2)
  const x = w * 0.5 + dir * (k - 0.5) * (w + span * 5)
  const y =
    h * (0.34 + 0.16 * Math.sin(trip * 2.4)) + Math.sin(k * 5) * h * 0.06
  const slope = (Math.cos(k * 5) * 5 * h * 0.06) / (w + span * 5)

  const beat = Math.sin(s * 1.25)
  const lag = Math.sin(s * 1.25 - 0.9)

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(dir, 1)
  ctx.rotate(slope)
  ctx.globalAlpha = 0.8

  // Seen a little from below: the far wing is foreshortened
  const wing = (
    side: number,
    reach: number,
    shade: string | CanvasGradient,
  ) => {
    const tipX = -span * 0.16
    const tipY = side * span * reach * (0.85 - 0.15 * beat) - span * 0.2 * lag
    ctx.beginPath()
    ctx.moveTo(span * 0.42, side * span * 0.05)
    ctx.bezierCurveTo(
      span * 0.26,
      side * span * 0.24 - beat * span * 0.05,
      span * 0.06,
      tipY * 0.85,
      tipX,
      tipY,
    )
    ctx.bezierCurveTo(
      -span * 0.08,
      tipY * 0.55,
      -span * 0.22,
      side * span * 0.15,
      -span * 0.42,
      0,
    )
    ctx.lineTo(span * 0.42, 0)
    ctx.closePath()
    ctx.fillStyle = shade
    ctx.fill()
  }
  const top = ctx.createLinearGradient(span * 0.4, 0, -span * 0.4, 0)
  top.addColorStop(0, 'rgb(20, 74, 92)')
  top.addColorStop(1, 'rgb(6, 32, 46)')
  wing(-1, 0.62, 'rgb(14, 62, 80)')
  wing(1, 0.8, top)

  // Body, head fins and tail
  ctx.beginPath()
  ctx.ellipse(0, 0, span * 0.42, span * 0.105, 0, 0, Math.PI * 2)
  ctx.fillStyle = top
  ctx.fill()
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgb(18, 66, 84)'
  ctx.lineWidth = span * 0.03
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(span * 0.38, side * span * 0.06)
    ctx.quadraticCurveTo(
      span * 0.44,
      side * span * 0.075,
      span * 0.485,
      side * span * 0.055,
    )
    ctx.stroke()
  }
  ctx.lineWidth = span * 0.012
  ctx.beginPath()
  ctx.moveTo(-span * 0.38, 0)
  ctx.quadraticCurveTo(
    -span * 0.7,
    lag * span * 0.05,
    -span * 1.05,
    -beat * span * 0.07,
  )
  ctx.stroke()
  ctx.restore()
}

function drawJelly(ctx: Ctx, j: Jelly, s: number, w: number, h: number) {
  const beat = s * j.rate + j.phase
  // Quick squeeze, slow release
  const squeeze = Math.pow(
    0.5 + 0.5 * Math.sin(beat + 0.6 * Math.sin(beat)),
    1.6,
  )
  const rise = 1.24
  const y =
    ((((j.y - s * 0.0035 * j.rate) % rise) + rise) % rise) * h -
    h * 0.1 -
    squeeze * j.size * 0.16
  const x = j.x * w + Math.sin(s * 0.11 + j.phase) * w * 0.018
  const fade = Math.min(1, Math.max(0, (y / h - 0.06) * 5))
  if (fade <= 0) return
  const wide = j.size * (1 - 0.2 * squeeze)
  const tall = j.size * (0.78 + 0.2 * squeeze)
  const tint = (l: number, a: number) =>
    `hsla(${j.hue}, 75%, ${l}%, ${a * fade})`

  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(Math.sin(s * 0.17 + j.phase) * 0.16)
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'

  // Trailing threads, each with a wave running down it
  const strand = (x0: number, length: number, sway: number, phase: number) => {
    ctx.moveTo(x0, 0)
    const steps = 9
    for (let i = 1; i <= steps; i++) {
      const u = i / steps
      ctx.lineTo(
        x0 * (1 - 0.35 * u) + Math.sin(beat * 0.9 - u * 4.2 + phase) * sway * u,
        length * u * (1 + 0.1 * squeeze),
      )
    }
  }
  ctx.beginPath()
  for (let i = 0; i < 9; i++)
    strand(
      (i / 8 - 0.5) * 1.8 * wide,
      j.size * (2.2 + 0.9 * Math.sin(i * 2.3)),
      j.size * 0.16,
      i * 0.5,
    )
  ctx.strokeStyle = tint(70, 0.16)
  ctx.lineWidth = Math.max(0.6, j.size * 0.016)
  ctx.stroke()
  ctx.beginPath()
  for (let i = 0; i < 4; i++)
    strand(
      (i / 3 - 0.5) * 0.5 * wide,
      j.size * (1.5 + 0.25 * (i % 2)),
      j.size * 0.2,
      i * 1.1,
    )
  ctx.strokeStyle = tint(72, 0.13)
  ctx.lineWidth = j.size * 0.1
  ctx.stroke()

  const dome = () => {
    ctx.beginPath()
    ctx.moveTo(-wide, 0)
    ctx.bezierCurveTo(
      -wide * 1.04,
      -tall * 0.75,
      -wide * 0.55,
      -tall * 1.1,
      0,
      -tall * 1.1,
    )
    ctx.bezierCurveTo(
      wide * 0.55,
      -tall * 1.1,
      wide * 1.04,
      -tall * 0.75,
      wide,
      0,
    )
    for (let i = 0; i < 8; i++) {
      const from = wide - (i * wide) / 4
      ctx.quadraticCurveTo(from - wide / 8, tall * 0.13, from - wide / 4, 0)
    }
  }
  dome()
  const glow = ctx.createRadialGradient(
    0,
    -tall * 0.35,
    0,
    0,
    -tall * 0.35,
    wide * 1.15,
  )
  glow.addColorStop(0, tint(62, 0.3))
  glow.addColorStop(0.6, tint(55, 0.12))
  glow.addColorStop(1, tint(78, 0.34))
  ctx.fillStyle = glow
  ctx.fill()

  // Ribs
  ctx.beginPath()
  for (let i = -3; i <= 3; i++) {
    ctx.moveTo(i * wide * 0.07, -tall * 1.04)
    ctx.quadraticCurveTo(
      i * wide * 0.32,
      -tall * 0.75,
      i * wide * 0.29,
      -tall * 0.06,
    )
  }
  ctx.strokeStyle = tint(80, 0.1)
  ctx.lineWidth = Math.max(0.5, j.size * 0.02)
  ctx.stroke()

  // Light gathers in the middle of the bell
  const heart = ctx.createRadialGradient(
    0,
    -tall * 0.5,
    0,
    0,
    -tall * 0.5,
    wide * 0.55,
  )
  heart.addColorStop(0, tint(82, 0.3))
  heart.addColorStop(1, tint(70, 0))
  ctx.fillStyle = heart
  ctx.beginPath()
  ctx.ellipse(0, -tall * 0.5, wide * 0.55, tall * 0.36, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export function drawSeaLife(
  ctx: Ctx,
  life: SeaLife,
  seconds: number,
  w: number,
  h: number,
) {
  ctx.save()
  drawShoal(ctx, life.shoals[1], seconds, w, h)
  drawManta(ctx, seconds + life.mantaOffset, w, h)
  drawShoal(ctx, life.shoals[0], seconds, w, h)
  ctx.restore()
  // Fewer on narrow screens, where they would sit behind the text
  for (const j of w < 700 ? life.jellies.slice(0, 2) : life.jellies)
    drawJelly(ctx, w < 700 ? { ...j, size: j.size * 0.6 } : j, seconds, w, h)
}
