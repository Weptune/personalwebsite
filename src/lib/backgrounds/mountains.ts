import type { Renderer, Target } from './gl'
import { Geometry, model, normalize, type Vec3 } from './mesh'
import { seeded } from './points'

/** Where the painted range sits on the page: its foot and height, 0 to 1 */
export const PEAKS_AT = 0.37
export const PEAKS_HIGH = 0.34

const COLUMNS = 300
const ROWS = 150

/** Smooth random hills, together with their slope */
function noise(random: () => number) {
  const size = 256
  const grid = Float32Array.from({ length: size * size }, random)
  const at = (x: number, y: number) => grid[((y & 255) << 8) | (x & 255)]
  return (x: number, y: number): Vec3 => {
    const i = Math.floor(x)
    const j = Math.floor(y)
    const u = x - i
    const v = y - j
    const a = at(i, j)
    const b = at(i + 1, j) - a
    const c = at(i, j + 1) - a
    const d = at(i + 1, j + 1) - a - b - c
    const su = u * u * u * (u * (u * 6 - 15) + 10)
    const sv = v * v * v * (v * (v * 6 - 15) + 10)
    const du = 30 * u * u * (u * (u - 2) + 1)
    const dv = 30 * v * v * (v * (v - 2) + 1)
    return [
      a + b * su + c * sv + d * su * sv,
      du * (b + d * sv),
      dv * (c + d * su),
    ]
  }
}

/**
 * Ridged noise whose fine detail fades on steep ground, which leaves the sharp
 * crests and smooth gullies that water carves into real mountains.
 */
function terrain(seed: number) {
  const n = noise(seeded(seed))
  return (x: number, y: number) => {
    let height = 0
    let amp = 0.5
    let sx = 0
    let sy = 0
    let weight = 1
    for (let o = 0; o < 9; o++) {
      const [value, dx, dy] = n(x + 37.2 * o, y + 11.7 * o)
      const ridge = 1 - Math.abs(value * 2 - 1)
      const sign = value > 0.5 ? -1 : 1
      sx += dx * amp * sign
      sy += dy * amp * sign
      height +=
        (amp * ridge * ridge * weight) / (1 + 0.32 * (sx * sx + sy * sy))
      weight = Math.min(1, ridge * 1.5)
      amp *= 0.52
      const turned = 1.62 * x + 1.18 * y
      y = -1.18 * x + 1.62 * y
      x = turned
    }
    return height
  }
}

const PEAKS_VS = `
  attribute vec3 a_position, a_normal;
  attribute vec4 a_extra;
  uniform float u_zoom;
  varying vec3 v_normal, v_at;
  varying vec4 v_extra;
  void main() {
    v_normal = a_normal;
    v_extra = a_extra;
    v_at = a_position;
    // On a narrow page, show the right end of the range at its true width
    v_at.xy = vec2(1.0 - (1.0 - a_position.x) * u_zoom, a_position.y * mix(1.0, 0.8, step(1.01, u_zoom)));
    gl_Position = vec4(v_at.xy * 2.0 - 1.0, a_position.z * 1.8 - 0.9, 1.0);
  }
`
const PEAKS_FS = `
  varying vec3 v_normal, v_at;
  varying vec4 v_extra;  // height, light reaching it, openness, distance
  uniform sampler2D u_noise;
  uniform float u_aspect;
  void main() {
    vec2 p = vec2(v_at.x * u_aspect, v_at.y * ${PEAKS_HIGH.toFixed(3)});
    float grain = texture2D(u_noise, p * 5.0 + v_at.z).b;
    float strata = texture2D(u_noise, vec2(p.x * 3.0, p.y * 8.0 + v_at.z * 3.0)).a;
    vec3 n = normalize(v_normal + vec3(grain - 0.4, 0.0, strata - 0.4) * 0.55);

    // Snow settles where the ground is flat enough, more of it higher up
    float snow = smoothstep(0.36, 0.54, n.y + v_extra.x * 0.30 + (grain - 0.45) * 0.40);
    vec3 rock = mix(vec3(0.075, 0.060, 0.085), vec3(0.120, 0.090, 0.105), strata * 0.6 + grain * 0.4);
    vec3 skin = mix(rock, vec3(0.66, 0.66, 0.76), snow);

    vec3 sun = normalize(vec3(-0.88, 0.17, 0.26));
    float light = max(0.0, dot(n, sun)) * v_extra.y;
    // The last sunlight only reaches the high ground
    float high = smoothstep(0.10, 0.62, v_extra.x);
    vec3 c = skin * vec3(1.55, 0.56, 0.36) * light * (0.25 + 1.0 * high);
    c += skin * vec3(0.13, 0.12, 0.34) * (0.35 + 0.65 * n.y) * v_extra.z * 0.85;
    c += skin * vec3(0.30, 0.09, 0.14) * max(0.0, -n.x * 0.6 + 0.4) * v_extra.z * 0.40;
    vec3 haze = mix(vec3(0.30, 0.090, 0.120), vec3(0.090, 0.050, 0.120), smoothstep(0.15, 0.95, v_at.x));
    c = mix(c, haze, clamp(v_extra.w * 0.62 + (1.0 - smoothstep(0.0, 0.45, v_at.y)) * 0.55, 0.0, 0.93));
    gl_FragColor = vec4(filmic(c), 1.0);
  }
`

/** Heights of one range, with sunlight and shelter worked out per point */
function rangeGeometry(seed: number, tall: (x: number) => number, far: number) {
  const land = terrain(seed)
  const h = new Float32Array((COLUMNS + 1) * (ROWS + 1))
  const at = (i: number, j: number) =>
    h[
      Math.min(ROWS, Math.max(0, j)) * (COLUMNS + 1) +
        Math.min(COLUMNS, Math.max(0, i))
    ]
  // Model space: x 0 to 1 over the page, z 0 (near) to 1 (far)
  for (let j = 0; j <= ROWS; j++) {
    for (let i = 0; i <= COLUMNS; i++) {
      const x = i / COLUMNS
      const z = j / ROWS
      const crest = Math.exp(-Math.pow((z - 0.55) / 0.34, 2))
      h[j * (COLUMNS + 1) + i] =
        tall(x) *
        crest *
        (0.3 + 1.05 * land(x * 5.2 + seed, z * 2.2 + seed * 0.7))
    }
  }
  const g = new Geometry()
  const dx = 1.6 / COLUMNS
  const dz = 0.7 / ROWS
  for (let j = 0; j <= ROWS; j++) {
    for (let i = 0; i <= COLUMNS; i++) {
      const here = at(i, j)
      const n = normalize([
        -(at(i + 1, j) - at(i - 1, j)) / (2 * dx),
        1,
        (at(i, j + 1) - at(i, j - 1)) / (2 * dz),
      ])
      // Walk towards the low sun on the left; anything higher throws a shadow
      let light = 1
      for (let k = 1; k < 34; k++) {
        const over = at(i - k, j - Math.round(k * 0.3)) - (here + k * dx * 0.17)
        if (over > 0) light = Math.min(light, Math.max(0, 1 - over * 60))
      }
      let around = 0
      for (const [a, b] of [
        [3, 0],
        [-3, 0],
        [0, 3],
        [0, -3],
        [7, 5],
        [-7, 5],
        [7, -5],
        [-7, -5],
      ])
        around += Math.max(0, at(i + a, j + b) - here)
      const open = 1 / (1 + around * 5)
      const z = j / ROWS
      // Far rows sit a little higher on the page, as seen from above
      g.vertex([i / COLUMNS, here + 0.02 + z * 0.1, z * 0.4 + far * 0.5], n, [
        here,
        light,
        open,
        far + z * 0.12,
      ])
    }
  }
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLUMNS; i++) {
      const a = j * (COLUMNS + 1) + i
      const b = a + COLUMNS + 1
      g.indices.push(a, a + 1, b, a + 1, b + 1, b)
    }
  }
  return g
}

const bump = (x: number, at: number, wide: number) =>
  Math.exp(-Math.pow((x - at) / wide, 2))

export function mountains(r: Renderer) {
  const program = r.program(PEAKS_FS, PEAKS_VS)
  const ranges = [
    rangeGeometry(
      9,
      (x) => 0.02 + 0.4 * bump(x, 0.74, 0.17) + 0.22 * bump(x, 1.0, 0.12),
      0.62,
    ),
    rangeGeometry(
      4,
      (x) => 0.01 + 0.7 * bump(x, 0.915, 0.12) + 0.26 * bump(x, 0.77, 0.07),
      0.1,
    ),
  ].map((geometry) => model(r, program, geometry))
  let painted: Target | null = null
  const once = {
    x: 0,
    y: 0,
    size: 1,
    phase: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    free: 0,
  }

  return {
    texture: () => painted!.texture,
    /** The range stands still, so it is painted once for each window size */
    resize(width: number, height: number) {
      r.release(painted)
      const most = Math.min(4096, r.gl.getParameter(r.gl.MAX_RENDERBUFFER_SIZE))
      painted = r.target(
        Math.min(most, width * 2),
        Math.min(most, Math.ceil(height * PEAKS_HIGH * 2)),
        false,
        true,
      )
      const noise_ = r.noise()
      r.into(painted, () => {
        // Clear in the colour of the haze, so smoothed edges don't go dark
        r.gl.clearColor(0.3, 0.2, 0.32, 0)
        r.gl.clear(r.gl.COLOR_BUFFER_BIT)
        r.gl.clearColor(0, 0, 0, 0)
        for (const range of ranges)
          range.draw(
            [once],
            {
              u_aspect: width / height,
              u_zoom: Math.max(1, 0.95 / (width / height)),
            },
            { u_noise: noise_ },
          )
      })
    },
  }
}
