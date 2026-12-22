import type { Renderer } from '@/lib/backgrounds/gl'
import type { Instance } from '@/lib/backgrounds/mesh'
import { petalModel } from '@/lib/backgrounds/petals'
import { seeded } from '@/lib/backgrounds/points'
import { outOfFocus, picture, smooth, type Act, type Shot } from './act'

/**
 * Evening mist drifts over the page. As it thins the new sky stands behind it,
 * and one long breath of wind carries cherry blossom across.
 */
const MIST = `
  vec4 act(vec2 p) {
    vec2 at = p / u_size;
    float wide = u_size.x / u_size.y;
    vec2 q = vec2(at.x * wide, at.y);
    float t = u_time;

    // Two sheets of mist, drawn out by the wind
    vec2 flow = vec2(q.x * 0.30 - t * 0.10, q.y * 0.62);
    float soft = noise(flow + 0.11).r;
    float fold = noise(flow * 2.3 + vec2(0.3 - t * 0.05, soft * 0.30)).g;
    float mist = soft * 0.68 + fold * 0.32;

    // The new sky as it looks before the eye has focused: its own colours, soft
    vec2 sun = vec2((wide > 1.0 ? 0.14 : 0.30) * wide, 0.412);
    float near = distance(q, sun);
    float up = at.y - 0.412 + (mist - 0.5) * 0.16;
    vec3 rose = vec3(0.74, 0.47, 0.65);
    vec3 c = up > 0.0
      ? mix(mix(rose, vec3(0.36, 0.20, 0.52), smoothstep(0.0, 0.24, up)), vec3(0.115, 0.095, 0.270), smoothstep(0.12, 0.58, up))
      : mix(rose, vec3(0.205, 0.095, 0.290), smoothstep(0.0, 0.34, -up));
    c = mix(c, vec3(1.0, 0.64, 0.80), 0.50 * exp(-near * 2.6));
    c *= 0.78 + 0.26 * smoothstep(0.30, 0.72, mist);
    c = mix(c, vec3(1.0, 0.95, 0.92), 0.86 * exp(-near * near * 95.0));

    float close_ = smoothstep(0.0, 1.0, u_veil * 1.6 - 0.6 * mix(1.0 - mist, at.x, 0.5));
    // It is gone well before the page returns
    float gone = clamp((t - 0.46) / 0.62, 0.0, 1.0);
    float open_ = smoothstep(0.0, 0.55, gone * 1.55 - (0.30 + 0.70 * smoothstep(0.25, 0.75, mist)));
    float cover = close_ * (1.0 - open_);
    return over(c, cover, vec3(0.0));
  }
`

interface Petal {
  /** Place in the stream: how early, how far from its middle, how near to us */
  late: number
  off: number
  near: number
  size: number
  phase: number
  spin: number
  speed: number
}

export function skyAct(r: Renderer): Act {
  const mist = picture(r, MIST)
  const petal = petalModel(r)
  const nearer = outOfFocus(r, 0.35, 6)
  const random = seeded(64)
  const bell = () => (random() + random() + random()) / 1.5 - 1
  const make = (count: number, from: number, to: number): Petal[] =>
    Array.from({ length: count }, () => {
      const near = random()
      return {
        late: random(),
        off: bell(),
        near,
        size: from + (to - from) * near * near,
        phase: random() * 40,
        spin: 1.2 + random() * 2.4,
        speed: 0.9 + 0.25 * near + 0.15 * random(),
      }
    }).sort((a, b) => a.near - b.near)
  const stream = make(360, 3.4, 17)
  const close = make(7, 34, 58)

  const blow = (s: Shot, all: Petal[], spread: number) => {
    const { time, width, height, scale } = s
    const narrow = width < height
    const instances: Instance[] = []
    for (const p of all) {
      // -0.15 to 1.15: from off the left side to off the right
      const k = -0.2 + (time - 0.12 - p.late * 0.66) * 1.22 * p.speed
      if (k < -0.15 || k > 1.2) continue
      // The breath of wind: up over the middle, then falling away
      const path = 0.36 + 0.3 * Math.sin(k * 3.3 - 0.35) - 0.1 * k
      const loose = 0.35 + 0.9 * k * k
      instances.push({
        x: k * width,
        y:
          (path + p.off * spread * loose) * height +
          Math.sin(time * 3 + p.phase) * 9 * scale,
        size: p.size * scale * (narrow ? 0.8 : 1),
        phase: p.phase,
        yaw: p.phase + time * p.spin,
        pitch: p.phase * 1.7 + time * p.spin * 0.7,
        roll: p.phase * 2.3 + time * p.spin * 0.9,
        free: 0.1 * (1 - p.near),
      })
    }
    r.gl.clear(r.gl.DEPTH_BUFFER_BIT)
    petal.draw(instances, { u_resolution: [width, height], u_time: time })
  }

  return {
    draw(s) {
      mist(s)
      blow(s, stream, 0.3)
      nearer(s, 1 - smooth(1.5, 1.85, s.time), (small) =>
        blow(small, close, 0.5),
      )
    },
  }
}
