import type { Frame, Renderer } from './gl'
import { Geometry, model, MODEL_VS, type Extra, type Vec3 } from './mesh'

/** What a surface is made of; the shader below knows how each one looks */
const METAL = 0
const SOLAR = 1
const TRUSS = 2
const RADIATOR = 3
const FOIL = 4
const LAMP = 5

const CRAFT_VS = `
  ${MODEL_VS}
  varying vec3 v_at;
  void main() {
    v_normal = turned(a_normal);
    v_extra = a_extra;
    v_free = a_place.w;
    v_at = a_position;
    project(turned(a_position));
  }
`
const CRAFT_FS = `
  varying vec3 v_normal, v_at;
  varying vec4 v_extra;
  varying float v_free;
  uniform float u_time;
  uniform sampler2D u_noise;

  float line(float x, float width) { return smoothstep(width, 0.0, abs(fract(x + 0.5) - 0.5)); }

  void main() {
    vec3 n = normalize(v_normal);
    float kind = v_extra.z;
    vec2 at = v_extra.xy;
    vec3 sun = normalize(vec3(-0.72, 0.42, 0.55));
    vec3 h = normalize(sun + vec3(0.0, 0.0, 1.0));
    vec3 skin = vec3(0.62, 0.64, 0.68);
    float gloss = 0.35, tight = 24.0;

    if (kind < 0.5) {
      // Module skin: panels, seams and handrails
      float panel = hash12(floor(vec2(at.x * 14.0, at.y * 8.0)) + 3.0);
      skin *= 0.72 + 0.34 * panel;
      skin *= 1.0 - 0.45 * max(line(at.x * 14.0, 0.09), line(at.y * 8.0, 0.09));
    } else if (kind < 1.5) {
      // Solar cells: dark blue glass on one side, amber backing on the other
      float cell = hash12(floor(vec2(at.x * 2.0, at.y * 7.0)));
      vec3 glass = mix(vec3(0.030, 0.062, 0.210), vec3(0.050, 0.115, 0.330), cell);
      vec3 backing = vec3(0.42, 0.24, 0.09) * (0.8 + 0.3 * cell);
      skin = mix(backing, glass, step(0.0, n.z));
      float grid = max(line(at.x * 2.0, 0.08), line(at.y * 7.0, 0.10));
      skin = mix(skin, vec3(0.36, 0.38, 0.42), grid * 0.4);
      n = normalize(n + vec3(cell - 0.5, fract(cell * 7.0) - 0.5, 0.0) * 0.12);
      // A band of sunlight slides over the glass as it turns
      skin += vec3(0.10, 0.16, 0.28) * smoothstep(0.3, 0.0, abs(fract(at.y * 0.8 + n.x * 1.5 + n.y) - 0.5));
      gloss = 1.5; tight = 30.0;
    } else if (kind < 2.5) {
      skin = vec3(0.40, 0.41, 0.43);
    } else if (kind < 3.5) {
      skin = vec3(0.80, 0.81, 0.83) * (1.0 - 0.30 * line(at.y * 9.0, 0.12));
    } else if (kind < 4.5) {
      // Crinkled gold foil
      vec2 c = texture2D(u_noise, v_at.xy * 1.3 + v_at.z).rg - 0.5;
      n = normalize(n + vec3(c, 0.0) * 2.2);
      skin = vec3(0.72, 0.42, 0.12);
      gloss = 1.6; tight = 14.0;
    } else {
      float beat = fract(u_time * 0.55 + at.x);
      float on = exp(-beat * 9.0) + 0.05;
      vec3 lamp = at.y < 0.33 ? vec3(1.0, 0.08, 0.05) : at.y < 0.66 ? vec3(0.08, 1.0, 0.30) : vec3(1.0);
      gl_FragColor = vec4(filmic(lamp * on * 3.0), 1.0);
      return;
    }

    float lit = max(0.0, dot(n, sun));
    vec3 c = skin * (vec3(1.05, 1.0, 0.95) * lit + vec3(0.014, 0.020, 0.036));
    // Blue light from the planet below
    c += skin * vec3(0.05, 0.11, 0.21) * max(0.0, -n.y) * 0.6;
    c += vec3(1.0, 0.97, 0.92) * gloss * pow(max(0.0, dot(n, h)), tight) * step(0.0, lit);
    gl_FragColor = vec4(filmic(c * 0.95), 1.0);
  }
`

const of =
  (kind: number) =>
  (u: number, v: number): Extra => [u, v, kind, 0]

/** A capped cylinder with rounded shoulders between two points on one axis */
function module_(
  g: Geometry,
  axis: 0 | 1 | 2,
  center: Vec3,
  long: number,
  radius: number,
  kind = METAL,
) {
  const a = (axis + 1) % 3
  const b = (axis + 2) % 3
  g.surface(
    20,
    18,
    (u, v) => {
      const angle = u * Math.PI * 2
      const shoulder = 0.12
      const end = Math.min(v, 1 - v)
      const r = end < shoulder ? Math.sin(((end / shoulder) * Math.PI) / 2) : 1
      const along =
        v < shoulder
          ? -0.5 + 0.055 * (v / shoulder)
          : v > 1 - shoulder
            ? 0.5 - 0.055 * ((1 - v) / shoulder)
            : -0.445 + (0.89 * (v - shoulder)) / (1 - 2 * shoulder)
      const p: Vec3 = [...center]
      p[axis] += along * long
      p[a] += Math.cos(angle) * radius * r
      p[b] += Math.sin(angle) * radius * r
      return p
    },
    (u, v) => [v * long * 2.2, u, kind, 0],
  )
}

/** A square lattice girder along x */
function girder(
  g: Geometry,
  from: number,
  to: number,
  y: number,
  z: number,
  size: number,
  bays: number,
) {
  const bar = (a: Vec3, b: Vec3, r: number) =>
    g.tube(
      1,
      5,
      (t) => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ],
      () => r,
      () => [0, 0, TRUSS, 0],
    )
  const corner = (x: number, k: number): Vec3 => [
    x,
    y + ((k & 1) - 0.5) * size,
    z + ((k >> 1) - 0.5) * size,
  ]
  for (let k = 0; k < 4; k++) bar(corner(from, k), corner(to, k), 0.0045)
  for (let i = 0; i <= bays; i++) {
    const x = from + ((to - from) * i) / bays
    for (const [p, q] of [
      [0, 1],
      [1, 3],
      [3, 2],
      [2, 0],
    ]) {
      bar(corner(x, p), corner(x, q), 0.003)
      if (i < bays)
        bar(
          corner(x, p),
          corner(from + ((to - from) * (i + 1)) / bays, q),
          0.0025,
        )
    }
  }
}

function stationGeometry() {
  const g = new Geometry()
  girder(g, -1, 1, 0, 0, 0.06, 30)
  // Eight wings, each two long blankets of cells on a mast
  for (const x of [-0.93, -0.68, 0.68, 0.93]) {
    for (const side of [-1, 1]) {
      for (const half of [-1, 1])
        g.box(
          [x + half * 0.047, side * 0.36, 0],
          [0.078, 0.56, 0.004],
          of(SOLAR),
        )
      g.tube(
        1,
        6,
        (t) => [x, side * (0.03 + 0.62 * t), 0],
        () => 0.006,
        () => [0, 0, TRUSS, 0],
      )
      g.box([x, side * 0.645, 0], [0.18, 0.012, 0.012], of(TRUSS))
      g.box([x, side * 0.075, 0], [0.18, 0.012, 0.012], of(TRUSS))
    }
    module_(g, 0, [x, 0, 0], 0.09, 0.04)
  }
  // Radiators hang edge-on beside the middle
  for (const x of [-0.36, 0.36]) {
    for (const k of [-1, 0, 1])
      g.box([x + k * 0.062, -0.2, 0.05], [0.052, 0.3, 0.004], of(RADIATOR))
    g.box([x, -0.045, 0.045], [0.18, 0.014, 0.014], of(TRUSS))
  }
  // Living quarters, crossing the girder
  module_(g, 2, [0, -0.09, 0.02], 0.36, 0.062)
  module_(g, 2, [0, -0.09, -0.32], 0.3, 0.055)
  module_(g, 2, [0, -0.09, 0.32], 0.24, 0.058)
  module_(g, 0, [-0.17, -0.09, 0.3], 0.25, 0.055)
  module_(g, 0, [0.17, -0.09, 0.3], 0.27, 0.055)
  module_(g, 0, [0.13, -0.09, 0.0], 0.2, 0.05)
  module_(g, 1, [0, -0.22, -0.2], 0.2, 0.045)
  module_(g, 1, [0, -0.2, 0.12], 0.18, 0.05)
  // A docked capsule with its own little wings
  module_(g, 1, [0, -0.37, -0.2], 0.12, 0.036, FOIL)
  for (const side of [-1, 1])
    g.box([side * 0.11, -0.37, -0.2], [0.13, 0.05, 0.003], of(SOLAR))
  // Dish and robot arm
  dish(g, [0.1, 0.1, 0.03], 0.05, METAL)
  g.tube(
    16,
    6,
    (t) => [0.05 + 0.3 * t, 0.05 + 0.17 * Math.sin(t * Math.PI), 0.08],
    () => 0.007,
    () => [0, 0, RADIATOR, 0],
  )
  const lamp = (p: Vec3, color: number, phase: number) =>
    g.surface(6, 6, ball(p, 0.013), () => [phase, color, LAMP, 0], true)
  lamp([-1.01, 0, 0.04], 0.1, 0)
  lamp([1.01, 0, 0.04], 0.5, 0)
  lamp([0, 0.045, 0.06], 0.9, 0.5)
  return g
}

const ball =
  (c: Vec3, r: number) =>
  (u: number, v: number): Vec3 => [
    c[0] + Math.cos(u * Math.PI * 2) * Math.sin(v * Math.PI) * r,
    c[1] + Math.cos(v * Math.PI) * r,
    c[2] + Math.sin(u * Math.PI * 2) * Math.sin(v * Math.PI) * r,
  ]

function dish(g: Geometry, at: Vec3, radius: number, kind: number) {
  for (const flip of [true, false]) {
    g.surface(
      22,
      8,
      (u, v) => {
        const a = u * Math.PI * 2
        return [
          at[0] + Math.cos(a) * v * radius,
          at[1] + Math.sin(a) * v * radius,
          at[2] + v * v * radius * 0.42 + (flip ? 0 : -0.003),
        ]
      },
      (u, v) => [v * 0.3, u, kind, 0],
      flip,
    )
  }
  g.tube(
    1,
    5,
    (t) => [at[0], at[1], at[2] + t * radius * 0.75],
    () => radius * 0.05,
    () => [0, 0, TRUSS, 0],
  )
}

function satelliteGeometry() {
  const g = new Geometry()
  g.box([0, 0, 0], [0.3, 0.42, 0.3], of(FOIL))
  g.box([0, 0.24, 0], [0.24, 0.06, 0.24], of(METAL))
  g.box([0, -0.24, 0], [0.26, 0.05, 0.26], of(RADIATOR))
  for (const side of [-1, 1]) {
    g.tube(
      1,
      6,
      (t) => [side * (0.14 + 0.2 * t), 0, 0],
      () => 0.014,
      () => [0, 0, TRUSS, 0],
    )
    for (const k of [0, 1])
      g.box([side * (0.54 + k * 0.34), 0, 0], [0.32, 0.36, 0.012], (u, v) => [
        v * 1.2,
        u * 0.4,
        SOLAR,
        0,
      ])
  }
  dish(g, [0, -0.02, 0.18], 0.19, RADIATOR)
  g.tube(
    1,
    5,
    (t) => [0.07, 0.26 + 0.34 * t, 0],
    () => 0.008,
    () => [0, 0, TRUSS, 0],
  )
  g.surface(6, 6, ball([0.07, 0.61, 0], 0.03), () => [0, 0.1, LAMP, 0], true)
  return g
}

const rows = (k: number) => 0.62 + 0.3 * (Math.sin(k * 12.9898 + 4) * 0.5 + 0.5)

/** Satellites that pass by from time to time, and a space station if asked */
export function spacecraft(r: Renderer, withStation: boolean) {
  const program = r.program(CRAFT_FS, CRAFT_VS)
  const satellite = model(r, program, satelliteGeometry())
  const station = withStation ? model(r, program, stationGeometry()) : null

  return (f: Frame) => {
    const { gl } = r
    const { time: s, width: w, height: h, scale } = f
    const uniforms = { u_resolution: [w, h], u_time: s }
    const textures = { u_noise: r.noise() }
    const small = w / scale < 700
    gl.clear(gl.DEPTH_BUFFER_BIT)

    // One satellite at a time, with a pause before the next
    const period = 95
    const clock = s + 62
    const trip = Math.floor(clock / period)
    const k = (clock % period) / 70
    if (k < 1) {
      const dir = trip % 2 ? -1 : 1
      const size = 21 * scale
      satellite.draw(
        [
          {
            x: w * 0.5 + dir * (k - 0.5) * (w + size * 4),
            y: h * (rows(trip) + 0.05 * (k - 0.5)),
            size,
            phase: 0,
            yaw: 0.5 + 0.35 * Math.sin(s * 0.05),
            pitch: 0.35 + s * 0.02,
            roll: 0.4,
            free: 0,
          },
        ],
        uniforms,
        textures,
      )
    }

    if (station) {
      gl.clear(gl.DEPTH_BUFFER_BIT)
      const size = (small ? 62 : 104) * scale
      const speed = 9 * scale
      const route = w + size * 2.6
      const lap = Math.floor((s * speed + size * 2.7) / route)
      const x = ((s * speed + size * 2.7) % route) - size * 1.3
      station.draw(
        [
          {
            x,
            y:
              h * (0.79 - 0.12 * ((lap * 0.618) % 1)) +
              Math.sin(s * 0.05) * 5 * scale,
            size,
            phase: 0,
            yaw: 0.42 + 0.12 * Math.sin(s * 0.04),
            pitch: -0.2 + 0.04 * Math.sin(s * 0.03),
            roll: -0.62 + 0.1 * Math.sin(s * 0.05),
            free: 0,
          },
        ],
        uniforms,
        textures,
      )
    }
  }
}
