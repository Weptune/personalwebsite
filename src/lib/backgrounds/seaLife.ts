import type { Frame, Renderer } from './gl'
import {
  add,
  Geometry,
  model,
  MODEL_VS,
  normalize,
  type Instance,
  type Vec3,
} from './mesh'
import { seeded } from './points'

/** Light under water: from above, tinted, and lost with distance */
const SEA_LIGHT = `
  varying vec3 v_normal;
  varying vec4 v_extra;
  varying float v_free;
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform sampler2D u_noise;

  vec3 water() {
    float y = gl_FragCoord.y / u_resolution.y;
    return vec3(0.16, 0.62, 0.66) * exp(-(1.0 - y) * vec3(5.6, 3.35, 2.55)) * 0.52 + vec3(0.001, 0.0055, 0.0125);
  }
  float dapple(vec2 p) {
    float a = texture2D(u_noise, p + vec2(u_time * 0.013, 0.0)).r;
    float b = texture2D(u_noise, p * 1.1 + vec2(0.4, u_time * 0.012)).g;
    float line = 1.0 - min(1.0, abs(a - b) * 7.0);
    return line * line;
  }
  vec3 lit(vec3 skin, vec3 n, float shine, float spots) {
    float y = gl_FragCoord.y / u_resolution.y;
    float light = mix(0.35, 1.15, y);
    float up = n.y * 0.5 + 0.5;
    vec3 sun = vec3(0.42, 0.95, 0.92) * light;
    vec3 c = skin * (sun * up * up * (0.8 + 1.5 * spots * smoothstep(0.1, 0.8, n.y)) + vec3(0.03, 0.13, 0.19) * light);
    vec3 h = normalize(vec3(-0.25, 0.85, 0.75));
    c += sun * shine * pow(max(0.0, dot(n, h)), 26.0);
    c += water() * pow(1.0 - abs(n.z), 3.0) * 0.9;
    return c;
  }
`

// ---------------------------------------------------------------- manta ray

const MANTA_VS = `
  ${MODEL_VS}
  void main() {
    vec3 p = a_position, n = a_normal;
    float s = a_extra.x, reach = abs(s);
    float beat = u_time * 1.15 + a_place.w;
    // The stroke starts at the body and travels out to the wing tips
    float bend = pow(reach, 1.7) * 0.44;
    p.y += bend * sin(beat - reach * 1.3) + 0.02 * sin(beat + 2.6);
    float slope = sign(s) * (0.75 * pow(reach, 0.7) * sin(beat - reach * 1.3) - 1.3 * bend * cos(beat - reach * 1.3));
    n = normalize(vec3(n.x, n.y, n.z - n.y * slope));
    p.z *= 1.0 - 0.10 * reach * abs(sin(beat - reach));
    p.x -= 0.10 * reach * reach * cos(beat - reach);
    // The tail follows a little behind
    float tail = step(1.5, a_extra.w) * step(a_extra.w, 2.5) * a_extra.y;
    p.y += tail * tail * 0.14 * sin(beat - 1.2 - tail * 2.0);
    p.z += tail * tail * 0.10 * sin(u_time * 0.5 + a_place.w);
    v_normal = turned(n);
    v_extra = a_extra;
    v_free = a_turn.w;
    project(turned(p));
  }
`
const MANTA_FS = `
  ${SEA_LIGHT}
  void main() {
    vec3 n = normalize(v_normal);
    float s = v_extra.x, chord = v_extra.y, top = v_extra.z, reach = abs(s);
    vec2 skinAt = vec2(s * 0.7, chord * 0.5);
    float mottle = texture2D(u_noise, skinAt).r;
    float grain = texture2D(u_noise, skinAt * 5.0).g;
    vec3 back = vec3(0.030, 0.060, 0.082) * (0.55 + 0.9 * mottle + 0.35 * grain);
    // Pale shoulder patches, pale trailing edge
    float shoulder = smoothstep(0.10, 0.02, abs(chord - 0.24 - 0.25 * reach + (mottle - 0.5) * 0.12)) * smoothstep(0.10, 0.20, reach) * smoothstep(0.52, 0.34, reach);
    back = mix(back, vec3(0.34, 0.42, 0.44), shoulder * 0.75);
    vec3 belly = vec3(0.50, 0.58, 0.60) * (0.75 + 0.4 * mottle);
    belly = mix(belly, vec3(0.06, 0.09, 0.11), smoothstep(0.62, 0.95, reach + (mottle - 0.5) * 0.3) * 0.85);
    // Gill slits and belly spots
    float gills = smoothstep(0.35, 0.0, abs(fract(chord * 16.0) - 0.5)) * step(0.22, chord) * step(chord, 0.52) * smoothstep(0.045, 0.02, abs(reach - 0.115));
    belly *= 1.0 - 0.75 * gills;
    belly *= 1.0 - 0.7 * smoothstep(0.66, 0.74, grain) * step(0.5, chord) * smoothstep(0.35, 0.1, reach);
    vec3 skin = mix(belly, back, step(0.0, top));
    if (v_extra.w > 0.5) skin = vec3(0.035, 0.065, 0.085);
    float spots = dapple(skinAt * 1.6 + 0.2);
    vec3 c = lit(skin, n, 0.10, spots);
    gl_FragColor = vec4(filmic(mix(c, water(), v_free)), 1.0);
  }
`

function mantaGeometry() {
  const g = new Geometry()
  const lead = (s: number) => 0.44 - 0.08 * s - 0.68 * Math.pow(s, 2.15)
  const trail = (s: number) => -0.42 + 0.62 * s - 0.52 * s * s
  for (const side of [1, -1]) {
    const wing = (u: number, v: number): Vec3 => {
      const span = (u * 2 - 1) * 0.999
      const s = Math.abs(span)
      const x = lead(s) + (trail(s) - lead(s)) * v
      const foil = Math.pow(
        Math.max(0, Math.sin(Math.PI * Math.pow(v, 0.72))),
        0.8,
      )
      const thick = 0.125 * Math.exp(-s * s * 11) + 0.035 * Math.pow(1 - s, 0.8)
      return [x, side * foil * thick * (side > 0 ? 1 : 0.62), span]
    }
    g.surface(72, 22, wing, (u, v) => [u * 2 - 1, v, side, 0], side > 0)
    // Head fins, unrolled to steer water into the mouth
    g.tube(
      14,
      10,
      (t) => [
        0.4 + 0.22 * Math.sin(t * 1.9),
        -0.02 - 0.09 * t * t,
        side * (0.135 - 0.05 * t * t),
      ],
      (t) => 0.034 * Math.pow(1 - t * 0.92, 0.6),
      (t) => [0, t, 1, 1],
    )
  }
  g.tube(
    28,
    7,
    (t) => [-0.4 - 0.95 * t, 0.012, 0],
    (t) => 0.02 * (1 - t) + 0.0025,
    (t) => [0, t, 1, 2],
  )
  return g
}

// --------------------------------------------------------------------- fish

const FISH_VS = `
  ${MODEL_VS}
  void main() {
    vec3 p = a_position;
    // The body's wave grows towards the tail
    float back = clamp(0.55 - p.x, 0.0, 2.0);
    float beat = u_time * 8.5 + a_place.w;
    p.z += 0.085 * back * back * sin(beat - back * 2.4);
    vec3 n = normalize(a_normal + vec3(0.17 * back * sin(beat - back * 2.4), 0.0, 0.0));
    v_normal = turned(n);
    v_extra = a_extra;
    v_free = a_turn.w;
    project(turned(p));
  }
`
const FISH_FS = `
  ${SEA_LIGHT}
  void main() {
    vec3 n = normalize(v_normal);
    if (n.z < 0.0) n = -n;
    float along = v_extra.x, high = v_extra.y;
    vec3 back = vec3(0.025, 0.085, 0.115);
    vec3 flank = vec3(0.50, 0.62, 0.64);
    vec3 skin = mix(flank, back, smoothstep(-0.05, 0.45, high));
    float scales = 0.86 + 0.14 * sin(along * 95.0) * sin(high * 32.0 + along * 40.0);
    skin *= scales;
    skin = mix(skin, vec3(0.62, 0.55, 0.22), smoothstep(0.09, 0.02, abs(high - 0.12)) * 0.45);
    float eye = length(vec2((along - 0.86) * 1.5, (high - 0.18) * 0.32));
    skin = mix(skin, vec3(0.9), smoothstep(0.075, 0.06, eye));
    skin = mix(skin, vec3(0.0), smoothstep(0.05, 0.035, eye));
    if (v_extra.w > 0.5) skin = vec3(0.10, 0.19, 0.21) * (0.7 + 0.5 * sin(v_extra.y * 40.0));
    vec3 c = lit(skin, n, 0.75 * (1.0 - v_extra.w), 0.0);
    gl_FragColor = vec4(filmic(mix(c, water(), v_free)), 1.0);
  }
`

function fishGeometry() {
  const g = new Geometry()
  const height = (t: number) =>
    0.27 *
      Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.85) *
      (1 - 0.25 * t) +
    0.028 * Math.min(1, t * 8)
  g.surface(
    14,
    20,
    (u, v) => {
      const a = u * Math.PI * 2
      const h = height(v)
      return [1 - 1.72 * v, Math.sin(a) * h, Math.cos(a) * h * 0.5]
    },
    (u, v) => [1 - v, Math.sin(u * Math.PI * 2), 0, 0],
    true,
  )
  const fin = (points: [number, number][]) => {
    const first = g.count
    points.forEach(([x, y], i) =>
      g.vertex([x, y, 0], [0, 0.25, 0.97], [0, i / points.length, 0, 1]),
    )
    for (let i = 1; i < points.length - 1; i++)
      g.indices.push(first, first + i, first + i + 1)
  }
  fin([
    [-0.66, 0],
    [-0.82, 0.12],
    [-1.18, 0.34],
    [-1.02, 0.1],
    [-0.96, 0],
  ])
  fin([
    [-0.66, 0],
    [-0.82, -0.12],
    [-1.18, -0.34],
    [-1.02, -0.1],
    [-0.96, 0],
  ])
  fin([
    [0.3, 0.22],
    [0.12, 0.42],
    [-0.02, 0.34],
    [-0.2, 0.2],
  ])
  fin([
    [-0.12, -0.18],
    [-0.26, -0.33],
    [-0.44, -0.12],
  ])
  fin([
    [0.42, -0.08],
    [0.2, -0.24],
    [0.14, -0.14],
  ])
  return g
}

// ---------------------------------------------------------------- jellyfish

const JELLY_VS = `
  ${MODEL_VS}
  varying float v_squeeze;
  void main() {
    float beat = u_time * a_turn.w + a_place.w;
    float squeeze = pow(0.5 + 0.5 * sin(beat + 0.6 * sin(beat)), 1.6);
    vec3 p = a_position, n = a_normal;
    float part = a_extra.x, t = a_extra.y;
    if (part < 0.5) {
      // Bell: the rim closes first, then springs open
      float rim = t * t;
      float r = 1.0 - 0.30 * squeeze * rim + 0.05 * sin(beat - 1.0) * rim;
      p.xz *= r;
      p.y = p.y * (1.0 + 0.16 * squeeze) - 0.10 * squeeze * rim;
    } else {
      float loose = t * t;
      float lag = beat - t * 4.5;
      p.x += loose * 0.20 * sin(lag + a_extra.z) + 0.16 * loose * sin(u_time * 0.31 + a_place.w + t);
      p.z += loose * 0.20 * cos(lag * 0.9 + a_extra.z * 1.7);
      p.xz *= 1.0 - 0.24 * squeeze * exp(-t * 3.0);
      p.y *= 1.0 + 0.10 * squeeze * t;
    }
    v_squeeze = squeeze;
    v_normal = turned(n);
    v_extra = a_extra;
    v_free = 0.0;
    project(turned(p));
  }
`
const JELLY_FS = `
  ${SEA_LIGHT}
  uniform float u_dim;
  varying float v_squeeze;
  void main() {
    vec3 n = normalize(v_normal);
    float part = v_extra.x, t = v_extra.y, a = v_extra.z;
    float y = gl_FragCoord.y / u_resolution.y;
    float fade = smoothstep(1.0, 0.72, y);
    float edge = pow(1.0 - abs(n.z), 2.2);
    vec3 tint = vec3(0.20, 0.72, 0.80);
    vec3 c;
    if (part < 0.5) {
      // Clear jelly: brightest where we look along the skin
      c = tint * (0.030 + 0.40 * edge);
      float ribs = pow(0.5 + 0.5 * cos(a * 16.0), 22.0);
      float veins = pow(0.5 + 0.5 * cos(a * 64.0 + 3.0 * sin(t * 9.0 + a * 8.0)), 9.0);
      c += tint * (0.10 * ribs * smoothstep(0.05, 0.3, t) + 0.045 * veins * smoothstep(0.35, 0.85, t));
      c += vec3(0.62, 0.95, 0.95) * 0.17 * smoothstep(0.93, 1.0, t);
      float freckles = texture2D(u_noise, vec2(a * 0.6366, t * 1.3)).b;
      c += tint * 0.09 * smoothstep(0.62, 0.80, freckles) * (1.0 - t * 0.5);
      c += vec3(0.7, 1.0, 0.95) * 0.30 * pow(max(0.0, dot(n, normalize(vec3(-0.4, 0.8, 0.45)))), 30.0);
      // A warm heart glowing through
      c += vec3(0.75, 0.40, 0.52) * 0.13 * exp(-t * t * 7.0);
    } else if (part < 1.5) {
      float frill = texture2D(u_noise, vec2(t * 1.6 + a, v_extra.w * 0.12)).a;
      c = mix(vec3(0.62, 0.46, 0.58), tint, smoothstep(0.0, 0.6, t)) * (0.05 + 0.13 * frill + 0.10 * edge + 0.10 * pow(abs(v_extra.w), 6.0));
      c *= smoothstep(1.0, 0.35, t);
    } else {
      float beads = 0.55 + 0.45 * sin(t * 150.0 + a * 9.0);
      c = tint * (0.10 + 0.13 * beads) * smoothstep(1.0, 0.1, t);
    }
    gl_FragColor = vec4(c * (0.85 + 0.35 * v_squeeze) * fade * (1.0 - u_dim), 1.0);
  }
`

function jellyGeometry() {
  const g = new Geometry()
  const random = seeded(8)
  g.surface(
    96,
    22,
    (u, v) => {
      const a = u * Math.PI * 2
      const curl = v * 1.72
      const lobes = 0.035 * Math.cos(a * 16) * Math.max(0, v * 6 - 5)
      const r =
        Math.sin(Math.min(curl, 1.62)) * (1 - 0.05 * Math.max(0, v - 0.9) * 10)
      return [Math.cos(a) * r, Math.cos(curl) * 0.82 - lobes, Math.sin(a) * r]
    },
    (u, v) => [0, v, u * Math.PI * 2, 0],
    true,
  )
  // Four frilled arms
  for (let k = 0; k < 4; k++) {
    const turn = (k / 4) * Math.PI * 2 + 0.5
    g.surface(
      10,
      64,
      (u, v) => {
        const w = u * 2 - 1
        const twist = turn + v * 2.6
        const frill = 0.075 * Math.sin(v * 44 + k * 2) * w * w * (1 - v * 0.5)
        const wide = 0.15 * (1 - v * 0.75) * w
        return [
          Math.cos(turn) * 0.16 * (1 - v * 0.4) +
            Math.cos(twist) * wide -
            Math.sin(twist) * frill,
          0.12 - v * (2.0 + 0.3 * (k % 2)),
          Math.sin(turn) * 0.16 * (1 - v * 0.4) +
            Math.sin(twist) * wide +
            Math.cos(twist) * frill,
        ]
      },
      (u, v) => [1, v, k * 1.3, u * 2 - 1],
    )
  }
  // Fine tentacles all around the rim
  for (let k = 0; k < 40; k++) {
    const a = ((k + random() * 0.6) / 40) * Math.PI * 2
    const long = 1.5 + random() * 1.7
    g.surface(
      1,
      26,
      (u, v) => [
        Math.cos(a) * 0.96 * (1 - v * 0.2) + (u - 0.5) * 0.017 * (1.2 - v),
        -0.1 - v * long,
        Math.sin(a) * 0.96 * (1 - v * 0.2),
      ],
      (_, v) => [2, v, a, 0],
    )
  }
  return g
}

/** Glass-clear and glowing: it only adds light, less of it as `u_dim` nears 1 */
export const jellyModel = (r: Renderer) =>
  model(r, r.program(JELLY_FS, JELLY_VS), jellyGeometry(), 'glow')

// --------------------------------------------------------------------- kelp

const KELP_VS = `
  ${MODEL_VS}
  void main() {
    vec3 p = a_position;
    float up = a_extra.x;
    float sway = sin(u_time * 0.55 + a_place.w + up * 2.2) * 0.10 + sin(u_time * 0.23 + a_place.w * 2.0 + up) * 0.09;
    p.x += sway * up * up;
    // Blades flutter around the stalk
    p.y += a_extra.y * 0.030 * sin(u_time * 1.3 + up * 9.0 + a_extra.y * 3.0 + a_place.w);
    p.z += a_extra.y * 0.040 * sin(u_time * 1.1 + up * 7.0);
    v_normal = turned(a_normal);
    v_extra = a_extra;
    v_free = a_turn.w;
    project(turned(p));
  }
`
const KELP_FS = `
  ${SEA_LIGHT}
  void main() {
    vec3 n = normalize(v_normal);
    if (n.z < 0.0) n = -n;
    float across = v_extra.z;
    float rib = 0.75 + 0.25 * sin(v_extra.y * 38.0 + abs(across) * 9.0);
    vec3 leaf = mix(vec3(0.030, 0.068, 0.030), vec3(0.13, 0.16, 0.040), v_extra.x) * rib;
    vec3 c = lit(leaf, n, 0.05, dapple(gl_FragCoord.xy / u_resolution.y * 0.9));
    // Light shining through the blades
    c += vec3(0.05, 0.22, 0.10) * (0.10 + 0.9 * v_extra.x * v_extra.x) * v_extra.y * 0.28;
    gl_FragColor = vec4(filmic(mix(c, water(), v_free)), 1.0);
  }
`

function kelpGeometry() {
  const g = new Geometry()
  const random = seeded(31)
  const stalk = (t: number): Vec3 => [
    0.03 * Math.sin(t * 7),
    t,
    0.02 * Math.cos(t * 5),
  ]
  g.tube(
    30,
    6,
    stalk,
    (t) => 0.0065 * (1 - t * 0.7),
    (t) => [t, 0, 0, 0],
  )
  const blades = 34
  for (let k = 0; k < blades; k++) {
    const t = 0.05 + (k / blades) * 0.95
    const side = k % 2 ? 1 : -1
    const spin = (random() - 0.5) * 1.7
    const long = (0.15 + random() * 0.09) * (1 - 0.45 * t)
    const from = stalk(t)
    g.surface(
      4,
      10,
      (u, v) => {
        const w =
          (u - 0.5) * 0.042 * Math.sin(Math.PI * Math.pow(v * 0.94 + 0.03, 0.6))
        const reach = long * v
        return [
          from[0] + side * reach * Math.cos(spin),
          from[1] +
            reach * (0.62 - 0.75 * v) +
            w +
            0.006 * Math.sin(v * 19 + k) * (u - 0.5) * 2,
          from[2] + reach * Math.sin(spin) + 0.012 * Math.sin(v * 15 + u * 3),
        ]
      },
      (u, v) => [t, v, u * 2 - 1, 0],
    )
  }
  return g
}

// -------------------------------------------------------------------- coral

/** Corals are still, so they are drawn into the painted reef (see ocean.ts) */
export const CORAL_VS = `
  ${MODEL_VS}
  varying float v_low;
  void main() {
    v_normal = turned(a_normal);
    v_extra = a_extra;
    v_free = a_turn.w;
    vec3 p = turned(a_position);
    v_low = a_position.y;
    project(p);
  }
`
export const CORAL_FS = `
  varying vec3 v_normal;
  varying vec4 v_extra;
  varying float v_free, v_low;
  uniform vec3 u_skin, u_tip;
  uniform sampler2D u_noise;
  void main() {
    vec3 n = normalize(v_normal);
    if (n.z < 0.0) n = -n;
    float polyps = texture2D(u_noise, v_extra.yz).b;
    n = normalize(n + (polyps - 0.45) * vec3(0.5, 0.3, 0.0));
    float up = n.y * 0.5 + 0.5;
    vec3 skin = mix(u_skin, u_tip, smoothstep(0.55, 1.0, v_extra.x)) * (0.55 + 0.9 * polyps);
    float shade = smoothstep(-0.1, 0.55, v_low);
    vec3 c = skin * (vec3(0.30, 0.74, 0.74) * up * up + vec3(0.02, 0.09, 0.13)) * (0.25 + 0.75 * shade);
    c += vec3(0.02, 0.10, 0.13) * pow(1.0 - n.z, 3.0);
    gl_FragColor = vec4(filmic(mix(c, vec3(0.004, 0.030, 0.060), v_free)), 1.0);
  }
`

export function branchingCoral(seed: number, flat: number) {
  const g = new Geometry()
  const random = seeded(seed)
  const grow = (
    from: Vec3,
    dir: Vec3,
    long: number,
    thick: number,
    level: number,
  ) => {
    const bend = normalize(
      add(dir, [(random() - 0.5) * 0.6, 0.28, (random() - 0.5) * 0.6 * flat]),
    )
    const to = add(from, add(add([0, 0, 0], dir, 0.45), bend, 0.55), long)
    const mid = add(from, dir, long * 0.5)
    const path = (t: number): Vec3 => {
      const a = (1 - t) * (1 - t)
      const b = 2 * t * (1 - t)
      return [0, 1, 2].map(
        (i) => from[i] * a + mid[i] * b + to[i] * t * t,
      ) as Vec3
    }
    const last = level === 0
    const height = (t: number) => (last ? 0.5 + 0.5 * t : 0.4 * (1 - level / 6))
    g.tube(
      last ? 5 : 4,
      7,
      path,
      (t) => thick * (last ? Math.sqrt(1.001 - t * t) * 0.8 : 1 - 0.22 * t),
      (t) => [height(t), t * long * 4 + from[0], from[2] * 3 + level * 0.2, 0],
    )
    if (last) return
    const shoots = random() < 0.45 ? 3 : 2
    for (let i = 0; i < shoots; i++) {
      const turn = ((i + random() * 0.5) / shoots) * Math.PI * 2
      const wide = 0.45 + random() * 0.35
      grow(
        path(0.97),
        normalize(
          add(bend, [
            Math.cos(turn) * wide,
            0.12,
            Math.sin(turn) * wide * flat,
          ]),
        ),
        long * (0.72 + random() * 0.2),
        thick * 0.74,
        level - 1,
      )
    }
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + random()
    grow(
      [Math.cos(a) * 0.05, -0.05, Math.sin(a) * 0.05],
      normalize([Math.cos(a) * 0.55, 1, Math.sin(a) * 0.55 * flat]),
      0.24,
      0.045 * (0.6 + 0.4 * flat),
      4,
    )
  }
  return g
}

export function tubeSponge(seed: number) {
  const g = new Geometry()
  const random = seeded(seed)
  for (let i = 0; i < 8; i++) {
    const a = random() * Math.PI * 2
    const d = 0.08 + random() * 0.2
    const high = 0.4 + random() * 0.55
    const lean = 0.25 * random()
    const wide = 0.055 + random() * 0.03
    const path = (t: number): Vec3 => {
      // Up the outside, over the lip, and down the inside
      const s = t < 0.8 ? t / 0.8 : 1 - (t - 0.8) * 1.6
      return [
        Math.cos(a) * (d + lean * s * s),
        s * high,
        Math.sin(a) * (d + lean * s * s),
      ]
    }
    g.tube(
      24,
      14,
      path,
      (t) =>
        t < 0.8
          ? wide * (0.75 + 0.35 * t + 0.05 * Math.sin(t * 40))
          : wide * 0.72,
      (t) => [t < 0.8 ? t : 0, t * 2, i * 0.13, 0],
    )
  }
  return g
}

export function brainCoral() {
  const g = new Geometry()
  g.surface(
    72,
    40,
    (u, v) => {
      const a = u * Math.PI * 2
      const b = v * 1.75
      const x = Math.cos(a) * Math.sin(b)
      const z = Math.sin(a) * Math.sin(b)
      const y = Math.cos(b)
      const fold = Math.sin(x * 17 + 3 * Math.sin(z * 8 + y * 5)) * Math.sin(b)
      const r = 0.42 * (1 + 0.035 * Math.tanh(fold * 2))
      return [x * r * 1.25, y * r, z * r]
    },
    (u, v) => [0.8 - v, u * 2, v * 1.2, 0],
    true,
  )
  return g
}

// ------------------------------------------------------------- choreography

interface Swimmer {
  along: number
  across: number
  deep: number
  size: number
  phase: number
}

const SHOALS = [
  { count: 70, offset: 47, height: 0.66, spread: 0.62, size: 7, haze: 0.62 },
  { count: 120, offset: 0, height: 0.47, spread: 1, size: 13, haze: 0.16 },
]

const JELLIES = [
  { x: 0.1, y: 0.42, size: 46, phase: 0, rate: 0.9 },
  { x: 0.91, y: 0.66, size: 60, phase: 2.1, rate: 0.75 },
  { x: 0.83, y: 0.26, size: 24, phase: 4.0, rate: 1.1 },
  { x: 0.2, y: 0.78, size: 18, phase: 5.2, rate: 1.2 },
]

const KELP = [
  [0.012, 0.62, 0.0, 0.1],
  [0.045, 0.5, 1.7, 0.0],
  [0.075, 0.36, 3.9, 0.2],
  [0.105, 0.24, 5.0, 0.3],
  [0.985, 0.56, 2.4, 0.05],
  [0.955, 0.42, 0.9, 0.0],
  [0.925, 0.3, 4.4, 0.25],
]

export function seaLife(r: Renderer) {
  const manta = model(r, r.program(MANTA_FS, MANTA_VS), mantaGeometry())
  const fish = model(r, r.program(FISH_FS, FISH_VS), fishGeometry())
  const jelly = jellyModel(r)
  const kelp = model(r, r.program(KELP_FS, KELP_VS), kelpGeometry())
  const random = seeded(5)
  const middle = () => (random() + random() + random()) / 1.5 - 1
  const shoals = SHOALS.map((shoal) => ({
    ...shoal,
    fish: Array.from(
      { length: shoal.count },
      (): Swimmer => ({
        along: middle(),
        across: middle(),
        deep: middle(),
        size: 0.75 + random() * 0.5,
        phase: random() * Math.PI * 2,
      }),
    ),
  }))

  return (f: Frame) => {
    const { gl } = r
    const { time: s, width: w, height: h, scale } = f
    const small = w / scale < 700
    const uniforms = { u_resolution: [w, h], u_time: s }
    const textures = { u_noise: r.noise() }
    gl.clear(gl.DEPTH_BUFFER_BIT)

    const swim = (shoal: (typeof shoals)[number]) => {
      const reach =
        Math.min(w, 1300 * scale) * (small ? 0.16 : 0.1) * shoal.spread
      const route = (at: number) => {
        const a = at * 0.052 + shoal.offset
        return [
          w * (0.5 + 0.56 * Math.sin(a)),
          h *
            (shoal.height -
              0.14 * Math.sin(a * 1.73 + 1) -
              0.05 * Math.sin(a * 3.1)),
        ]
      }
      const instances: Instance[] = []
      const step = small ? 2 : 1
      for (let i = 0; i < shoal.fish.length; i += step) {
        const one = shoal.fish[i]
        const at = s + one.along * 1.6
        const [x, y] = route(at)
        const [nx, ny] = route(at + 0.25)
        const dx = nx - x
        const dy = ny - y
        const heading = Math.atan2(dy, dx)
        const u = (one.along + 0.12 * Math.sin(s * 0.23 + one.phase)) * reach
        const v =
          (one.across + 0.1 * Math.sin(s * 0.31 + one.phase * 2)) * reach * 0.42
        const left = dx < 0
        // Turning: swing through the camera's direction instead of flipping
        const facing = Math.cos(at * 0.052 + shoal.offset)
        const yaw =
          Math.PI / 2 -
          Math.asin(Math.max(-1, Math.min(1, facing * 1.9))) +
          Math.sin(s * 0.7 + one.phase) * 0.16
        instances.push({
          x: x + Math.cos(heading) * u - Math.sin(heading) * v,
          y: y + Math.sin(heading) * u + Math.cos(heading) * v,
          size:
            shoal.size *
            one.size *
            scale *
            (1 + 0.22 * one.deep) *
            (small ? 0.85 : 1),
          phase: one.phase,
          yaw,
          pitch:
            Math.max(
              -0.7,
              Math.min(
                0.7,
                Math.atan2(dy, Math.abs(dx) + 0.3 * Math.abs(dy) + 1e-3),
              ),
            ) * (left ? -1 : 1),
          roll: Math.sin(s * 0.9 + one.along * 4 + one.across * 2) * 0.3,
          free: Math.min(0.85, Math.max(0, shoal.haze - one.deep * 0.2)),
        })
      }
      fish.draw(instances, uniforms, textures)
    }

    swim(shoals[0])

    // The manta crosses, stays away a while, then comes back the other way
    const period = 70
    const clock = s + 14
    const trip = Math.floor(clock / period)
    const k = (clock % period) / 50
    if (k < 1) {
      const dir = trip % 2 ? -1 : 1
      const span = Math.min(150 * scale, w * 0.24)
      const wave = Math.sin(k * 5)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      manta.draw(
        [
          {
            x: w * 0.5 + dir * (k - 0.5) * (w + span * 3.4),
            y: h * (0.62 + 0.08 * Math.sin(trip * 2.4 + 1)) + wave * h * 0.05,
            size: span,
            phase: trip,
            yaw: dir > 0 ? -0.42 : Math.PI + 0.42,
            pitch: dir * 0.1 * Math.cos(k * 5),
            roll: dir * (0.62 + 0.14 * Math.sin(s * 0.21)),
            free: 0.1,
          },
        ],
        uniforms,
        textures,
      )
    }

    gl.clear(gl.DEPTH_BUFFER_BIT)
    swim(shoals[1])

    jelly.draw(
      (small ? JELLIES.slice(0, 2) : JELLIES).map((j) => {
        const loop = 1.5
        const beat = s * j.rate + j.phase
        const kick = Math.pow(
          0.5 + 0.5 * Math.sin(beat + 0.6 * Math.sin(beat)),
          1.6,
        )
        const y = ((j.y + 0.2 + s * 0.0035 * j.rate) % loop) - 0.2
        const size = j.size * scale * (small ? 0.62 : 1)
        return {
          x: j.x * w + Math.sin(s * 0.11 + j.phase) * w * 0.018,
          y: y * h + kick * size * 0.16,
          size,
          phase: j.phase,
          yaw: s * 0.06 + j.phase,
          pitch: Math.sin(s * 0.17 + j.phase) * 0.2,
          roll: 0.3,
          free: j.rate,
        }
      }),
      uniforms,
      textures,
    )

    gl.clear(gl.DEPTH_BUFFER_BIT)
    kelp.draw(
      KELP.filter((_, i) => !small || i % 2 === 0).map(
        ([x, high, phase, haze]) => ({
          x: x * w,
          y: -0.03 * h,
          size: high * h * (small ? 0.6 : 1),
          phase,
          yaw: phase,
          pitch: 0,
          roll: 0,
          free: haze,
        }),
      ),
      uniforms,
      textures,
    )
  }
}
