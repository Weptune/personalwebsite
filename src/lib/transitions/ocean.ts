import type { Renderer } from '@/lib/backgrounds/gl'
import type { Instance } from '@/lib/backgrounds/mesh'
import { seeded } from '@/lib/backgrounds/points'
import { jellyModel } from '@/lib/backgrounds/seaLife'
import { outOfFocus, picture, smooth, type Act, type Shot } from './act'

/**
 * The page sinks into deep water, and a bloom of jellyfish rises through it
 * towards the light.
 */
const DEEP = `
  uniform float u_sink;

  vec4 act(vec2 p) {
    vec2 at = p / u_size;
    float wide = u_size.x / u_size.y;
    vec2 q = vec2((at.x - 0.5) * wide, at.y);
    float down = 1.0 - at.y;

    vec3 water = mix(vec3(0.030, 0.190, 0.235), vec3(0.004, 0.036, 0.060), smoothstep(-0.05, 0.85, down));
    water = mix(water, vec3(0.001, 0.010, 0.022), smoothstep(0.55, 1.15, down));
    // Daylight from above, a little left of the middle
    vec2 from = q - vec2(-0.10 * wide, 1.35);
    float far = length(from);
    water += vec3(0.10, 0.34, 0.36) * exp(-far * far * 1.7) * 1.05;
    float fan = atan(from.x, -from.y);
    float shafts = noise(vec2(fan * 0.75 + 0.1, 0.20 + u_time * 0.020)).r * 0.6 + noise(vec2(fan * 1.9, 0.63 - u_time * 0.026)).g * 0.4;
    water += vec3(0.12, 0.40, 0.42) * smoothstep(0.44, 0.76, shafts) * exp(-down * 2.3) * 0.62;

    // Specks drifting in the water, three distances
    vec3 light = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      float k = float(i);
      float size = 58.0 + 46.0 * k;
      vec2 g = p + vec2(9.0 * u_time * (k + 1.0), -(26.0 + 34.0 * k) * u_sink);
      vec2 cell = floor(g / size);
      vec2 luck = hash22(cell + k * 17.0);
      float d = length(g - (cell + 0.15 + 0.7 * luck) * size);
      float r = 0.6 + 0.8 * k * luck.x;
      light += vec3(0.50, 0.90, 0.92) * smoothstep(r + 0.9, r - 0.5, d) * (0.10 + 0.20 * luck.y) * step(0.35, luck.x) * (0.35 + 0.65 * at.y);
    }

    // Darkness closes from below and lifts from above
    float close_ = smoothstep(0.0, 1.0, u_veil * 1.5 - 0.5 * at.y);
    float open_ = smoothstep(0.0, 1.0, u_lift * 1.35 - 0.35 * at.y);
    float cover = close_ * (1.0 - open_);
    return over(water, cover, light * cover);
  }
`

interface Jelly {
  x: number
  y: number
  size: number
  rise: number
  phase: number
  rate: number
  late: number
}

/** Placed by hand: a loose diagonal, the largest just off the middle */
const BLOOM: Jelly[] = [
  { x: 0.575, y: 0.38, size: 118, rise: 0.2, phase: 0.4, rate: 2.5, late: 0.0 },
  { x: 0.31, y: 0.5, size: 74, rise: 0.17, phase: 2.2, rate: 2.9, late: 0.08 },
  { x: 0.795, y: 0.6, size: 62, rise: 0.15, phase: 4.1, rate: 3.0, late: 0.12 },
  { x: 0.44, y: 0.74, size: 40, rise: 0.12, phase: 1.1, rate: 3.3, late: 0.16 },
  { x: 0.155, y: 0.27, size: 52, rise: 0.15, phase: 5.2, rate: 3.1, late: 0.2 },
  { x: 0.9, y: 0.26, size: 44, rise: 0.14, phase: 3.0, rate: 3.2, late: 0.2 },
  { x: 0.68, y: 0.84, size: 30, rise: 0.1, phase: 0.9, rate: 3.5, late: 0.22 },
]

export function oceanAct(r: Renderer): Act {
  const deep = picture(r, DEEP)
  const jelly = jellyModel(r)
  const farther = outOfFocus(r, 0.75, 1.6)
  const nearer = outOfFocus(r, 0.2, 16)
  const random = seeded(23)
  const crowd: Jelly[] = Array.from({ length: 16 }, () => {
    const near = random()
    return {
      x: 0.02 + 0.96 * random(),
      y: 0.12 + 0.86 * random(),
      size: 9 + 15 * near,
      rise: 0.05 + 0.04 * near,
      phase: random() * 20,
      rate: 3.2 + random(),
      late: 0.1 + random() * 0.25,
    }
  })
  const close: Jelly[] = [
    { x: -0.02, y: 0.3, size: 230, rise: 0.3, phase: 1.7, rate: 1.9, late: 0 },
    { x: 1.03, y: 0.02, size: 330, rise: 0.36, phase: 0.2, rate: 1.8, late: 0 },
  ]

  const place = (s: Shot, all: Jelly[], dim: number) => {
    const small = Math.min(1, s.width / s.scale / 1100 + 0.18)
    const instances: Instance[] = all.map((j) => {
      const beat = s.time * j.rate + j.phase
      const kick = Math.pow(
        0.5 + 0.5 * Math.sin(beat + 0.6 * Math.sin(beat)),
        1.6,
      )
      const size = j.size * s.scale * small
      return {
        x: j.x * s.width + Math.sin(s.time * 0.8 + j.phase) * 5 * s.scale,
        y:
          (j.y - 0.14 + j.rise * (s.time - j.late)) * s.height +
          kick * size * 0.1,
        size,
        phase: j.phase,
        yaw: s.time * 0.25 + j.phase,
        pitch: Math.sin(j.phase * 1.3) * 0.2,
        roll: 0.32,
        free: j.rate,
      }
    })
    jelly.draw(
      instances,
      { u_resolution: [s.width, s.height], u_time: s.time, u_dim: dim },
      { u_noise: r.noise() },
    )
  }

  return {
    draw(s) {
      const { gl } = r
      const shown =
        smooth(0.18, 0.75, s.time) * (1 - smooth(1.25, 1.72, s.time))
      deep(s, { u_sink: s.time })
      // They only add light, and leave the page's cover as it is
      gl.colorMask(true, true, true, false)
      farther(s, 1, (small) => place(small, crowd, 1 - 0.6 * shown))
      place(s, BLOOM, 1 - shown * 1.25)
      nearer(s, 1, (small) => place(small, close, 1 - 0.5 * shown))
      gl.colorMask(true, true, true, true)
    },
  }
}
