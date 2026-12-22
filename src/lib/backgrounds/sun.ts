import type { Renderer, Scene, Target } from './gl'
import { seeded } from './points'

/**
 * The limb of the sun filling the bottom of the page, seen the way solar
 * telescopes see it: churning plasma, a hairy edge of spicules, and loops of
 * plasma following the magnetic field.
 */

/** Position along the limb (0 centre, ±1 screen edges), half width, height */
const REGIONS = [
  [-0.83, 0.115, 0.23],
  [-0.62, 0.06, 0.1],
  [-0.33, 0.045, 0.055],
  [0.14, 0.05, 0.06],
  [0.62, 0.065, 0.11],
  [0.85, 0.12, 0.27],
] as const

/** Size of the plasma picture compared to the canvas */
const PLASMA = 0.7

const PRESENT_FS = `
  uniform sampler2D u_painting;
  uniform vec2 u_resolution;
  void main() {
    gl_FragColor = vec4(dither(texture2D(u_painting, gl_FragCoord.xy / u_resolution).rgb), 1.0);
  }
`

const SUN_FS = `
  uniform vec2 u_resolution, u_center, u_pointer;
  uniform float u_radius, u_time, u_pointerOn, u_calm;
  uniform sampler2D u_noise;

  vec4 N(vec2 p) { return texture2D(u_noise, p); }

  // Black, ember red, orange, gold, white: how hot plasma looks
  vec3 heat(float t) {
    t = max(0.0, t);
    return vec3(1.15, 0.20, 0.018) * t + vec3(0.55, 0.50, 0.07) * t * t + vec3(0.15, 0.30, 0.26) * t * t * t;
  }

  void main() {
    vec2 d = gl_FragCoord.xy - u_center;
    float dist = length(d);
    float unit = u_resolution.y;
    float h = (dist - u_radius) / unit;            // height above the limb
    float a = atan(d.x, d.y) * u_radius / unit;    // distance along it
    float t = u_time;

    float near = u_pointerOn * exp(-dot(gl_FragCoord.xy - u_pointer, gl_FragCoord.xy - u_pointer) / (0.02 * unit * unit));
    vec3 col = vec3(0.0);

    // The fringe of spicules makes the edge uneven
    vec2 lean = vec2(a + h * 0.35 * sin(a * 5.0), h);
    float hair = N(vec2(lean.x * 1.7, lean.y * 0.55 - t * 0.010)).r;
    float hair2 = N(vec2(lean.x * 4.1 + 0.3, lean.y * 0.9 - t * 0.017)).g;
    float fringe = 0.003 + 0.026 * hair * hair2 + 0.010 * smoothstep(0.55, 0.85, hair);

    if (h < 0.006) {
      // Unroll the sphere so that cells flatten out towards the limb
      float s = acos(clamp(dist / u_radius, 0.0, 1.0)) * u_radius / unit;
      vec2 q = vec2(a, s);
      vec2 flow = vec2(N(q * 0.55 + vec2(t * 0.0021, 0.0)).r, N(q * 0.55 - vec2(0.0, t * 0.0024)).g) - 0.5;
      vec2 w = q + flow * 0.10;
      vec4 big = N(w * 0.62 + vec2(t * 0.0012, 0.2));
      vec4 mid = N(w * 2.1 + flow * 0.20 - vec2(0.0, t * 0.0035));
      vec4 fine = N(w * 5.2 + vec2(t * 0.006, -t * 0.004));

      // Short dark and bright fibres, combed along the magnetic field
      vec2 comb = vec2(flow.y, -flow.x) * 0.45 + flow * 0.2;
      float fibre = N(w * 8.3 + comb * 2.0 + vec2(-t * 0.005, t * 0.007)).a;
      float grain = N(w * 11.0 - vec2(t * 0.012, t * 0.009)).b;
      float threads = mid.a * 0.50 + fine.a * 0.30 + fibre * 0.26;
      float cells = mid.b * 0.36 + fine.b * 0.36 + grain * 0.30;
      // Sharpen: hot threads stand out against dark lanes
      threads = smoothstep(0.18, 0.86, threads);
      cells = smoothstep(0.12, 0.80, cells);
      float active = smoothstep(0.53, 0.72, big.r);
      float quiet = smoothstep(0.50, 0.32, big.g);

      float glow = 0.05 + 0.27 * cells * cells + 0.42 * threads * threads;
      glow *= 1.0 - 0.45 * quiet;
      glow += active * (0.16 + 0.85 * threads * threads * threads);
      // Dark filaments: cooler plasma hanging above the surface
      glow *= 1.0 - 0.75 * smoothstep(0.70, 0.90, N(w * vec2(0.55, 0.9) + 0.37).a) * (1.0 - active);
      // Sunspots: a dark heart inside a combed, warm ring
      float spot = N(w * 0.42 + vec2(0.61, 0.13)).g;
      float heart = smoothstep(0.715, 0.765, spot), ring = smoothstep(0.655, 0.715, spot);
      glow *= 1.0 - 0.45 * ring * (0.5 + fibre) - 0.55 * heart;
      // Looking through more plasma near the edge makes it brighter
      float rim = exp(-s * 6.5);
      glow *= 0.72 + 0.75 * rim;
      glow += 0.34 * exp(-s * 19.0) * (0.45 + 1.1 * hair);
      glow += near * 0.14 * threads;
      // Fade to dark at the bottom, where the page's text sits
      glow *= mix(0.42, 1.0, smoothstep(-0.24, -0.02, h));
      col = heat(glow);
    }

    if (h > -0.004) {
      float up = max(0.0, h);
      float edge = smoothstep(fringe, 0.0, up);
      vec3 sky = vec3(0.0055, 0.0022, 0.0014);

      // Corona: tight glow, then streamers that thin out into the dark
      float ray = N(vec2(a * 0.42 + 0.1 * sin(up * 3.0), up * 0.10 - t * 0.0011)).r;
      float ray2 = N(vec2(a * 1.05 + 0.4, up * 0.16 - t * 0.0019)).g;
      float streamers = smoothstep(0.30, 0.80, ray * 0.65 + ray2 * 0.40);
      sky += vec3(1.0, 0.24, 0.03) * exp(-up * 21.0) * (0.20 + 0.35 * hair);
      sky += vec3(0.75, 0.17, 0.03) * exp(-up * 6.0) * (0.035 + 0.17 * streamers);
      sky += vec3(0.42, 0.10, 0.03) * exp(-up * 2.1) * (0.010 + 0.055 * streamers);

      vec3 fringeCol = heat(0.62 + 0.42 * hair2 + 0.25 * hair - up * 9.0);
      sky = mix(sky, fringeCol, edge * edge * 0.95);
      col = mix(col, sky, smoothstep(-0.004, 0.004, h));
    }

    // Calmer behind the page's column, so its text stays easy to read
    float column = smoothstep(0.52, 0.30, abs(d.x) / unit) * smoothstep(0.17, 0.02, h);
    col *= mix(1.0, u_calm, column);

    gl_FragColor = vec4(dither(filmic(col)), 1.0);
  }
`

/** Matches the geometry the 2D ember layer uses */
export function sunGeometry(width: number, height: number, scale: number) {
  const rise = Math.min(height * 0.25, 200 * scale)
  const radius = Math.max(
    (width * width) / (8 * rise) + rise / 2,
    height * 0.55,
  )
  return { radius, x: width / 2, y: rise - radius }
}

/**
 * Every strand of a loop, and every spicule, is its own ribbon of light. The
 * vertex shader bends them, so thousands move for the cost of a few triangles.
 */
const RIBBON_VS = `
  attribute vec2 a_ribbon;  // place along it, side
  attribute vec4 a_shape;   // centre along the limb, half width, height, lean
  attribute vec4 a_life;    // phase, brightness, thickness, 1 for a spicule
  uniform vec2 u_resolution, u_center;
  uniform float u_radius, u_time, u_span, u_calm;
  varying float v_side, v_light, v_heat;

  // Position over the limb: along it and above it, in screen heights
  vec2 path(float k) {
    float phase = a_life.x;
    if (a_life.w > 0.5) {
      float beat = fract(u_time * (0.055 + 0.05 * fract(phase * 7.3)) + phase);
      float tall = a_shape.z * 4.0 * beat * (1.0 - beat);
      float sway = 0.12 * sin(u_time * 0.6 + phase * 40.0);
      return vec2(a_shape.x * u_span + (a_shape.w + sway) * tall * k * k, tall * k - 0.004);
    }
    float a = k * 3.14159265;
    float breathe = 1.0 + 0.035 * sin(u_time * 0.23 + phase * 6.0);
    // Real loops are taller than round, and pinch in at the feet
    float high = pow(sin(a), 0.82) * a_shape.z * breathe;
    float across = -cos(a) * a_shape.y * (0.62 + 0.38 * sin(a));
    float ripple = 0.010 * sin(k * 9.0 + u_time * 0.5 + phase * 30.0) * sin(a);
    return vec2(a_shape.x * u_span + across + a_shape.w * high + ripple * a_shape.y * 6.0, high - 0.006);
  }
  vec2 onScreen(vec2 q) {
    float angle = q.x * u_resolution.y / u_radius;
    return u_center + vec2(sin(angle), cos(angle)) * (u_radius + q.y * u_resolution.y);
  }
  void main() {
    float k = a_ribbon.x;
    vec2 q = path(k), p = onScreen(q);
    vec2 along = onScreen(path(min(1.0, k + 0.01))) - onScreen(path(max(0.0, k - 0.01)));
    vec2 side = normalize(vec2(-along.y, along.x) + 1e-5);
    float wide = a_life.z * u_resolution.y;
    float drawn = max(wide, 1.1);
    float light = a_life.y * wide / drawn;
    if (a_life.w > 0.5) {
      drawn *= 1.0 - 0.75 * k;
      light *= (1.0 - k) * (0.5 + 0.5 * k);
      v_heat = 0.9 - 0.4 * k;
    } else {
      // Blobs of plasma slide from foot to foot; the feet glow hottest
      float phase = a_life.x, dir = sign(sin(phase * 91.0));
      float run = k * 2.4 - dir * u_time * (0.05 + 0.05 * fract(phase * 13.0)) + phase * 17.0;
      float blob = pow(0.5 + 0.5 * sin(run * 6.2831853), 3.0);
      float blob2 = pow(0.5 + 0.5 * sin(run * 15.0 + 2.0), 5.0);
      float foot = exp(-min(k, 1.0 - k) * 11.0);
      light *= (0.22 + 0.75 * blob + 0.45 * blob2 + 0.9 * foot) * (0.7 + 0.3 * sin(u_time * 0.13 + phase * 50.0));
      v_heat = 0.55 + 0.4 * foot + 0.35 * blob2;
    }
    float column = smoothstep(0.52, 0.30, abs(p.x - u_center.x) / u_resolution.y);
    light *= mix(1.0, u_calm, column);
    v_side = a_ribbon.y;
    v_light = light;
    p += side * a_ribbon.y * (drawn * 1.6);
    gl_Position = vec4(p / u_resolution * 2.0 - 1.0, 0.0, 1.0);
  }
`
const RIBBON_FS = `
  varying float v_side, v_light, v_heat;
  void main() {
    float body = exp(-v_side * v_side * 5.0) - 0.0067;
    vec3 c = mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.70, 0.34), v_heat);
    gl_FragColor = vec4(c * v_light * body, 1.0);
  }
`

function ribbons() {
  const random = seeded(1859)
  const wide = () => (random() + random() + random()) / 1.5 - 1
  const strips: { shape: number[]; life: number[]; steps: number }[] = []
  for (const [at, halfWidth, height] of REGIONS) {
    // An arcade: bundles side by side, each made of many nested strands
    const bundles = Math.round(4 + height * 22)
    for (let b = 0; b < bundles; b++) {
      const size = Math.pow(0.32 + 0.68 * random(), 1.15)
      const shift = wide() * halfWidth * 0.55
      const lean = wide() * 0.32
      const strands = 8 + Math.floor(random() * 10)
      const bright = 0.35 + random() * 0.65
      for (let k = 0; k < strands; k++) {
        const nest = 0.86 + 0.28 * random()
        strips.push({
          // The centre is a share of the span; the shift is folded into the lean
          shape: [
            at + shift * 0.55,
            halfWidth * size * nest,
            height * size * nest * (0.92 + random() * 0.16),
            lean + wide() * 0.05,
          ],
          life: [
            random(),
            bright * (0.12 + 0.5 * Math.pow(random(), 2.2)),
            0.0007 + random() * 0.0011,
            0,
          ],
          steps: 44,
        })
      }
    }
  }
  for (let i = 0; i < 2800; i++) {
    strips.push({
      shape: [
        -1.08 + 2.16 * random(),
        0,
        0.012 + 0.04 * Math.pow(random(), 2.4),
        wide() * 0.7,
      ],
      life: [random(), 0.3 + random() * 0.5, 0.0009 + random() * 0.0013, 1],
      steps: 4,
    })
  }
  const FLOATS = 10
  const total = strips.reduce((sum, s) => sum + (s.steps + 1) * 2 + 2, 0)
  const data = new Float32Array(total * FLOATS)
  let used = 0
  for (const { shape, life, steps } of strips) {
    const at = (k: number, side: number) => {
      data[used] = k
      data[used + 1] = side
      data.set(shape, used + 2)
      data.set(life, used + 6)
      used += FLOATS
    }
    // Strips are joined by triangles without any area
    at(0, -1)
    for (let i = 0; i <= steps; i++) {
      at(i / steps, -1)
      at(i / steps, 1)
    }
    at(1, 1)
  }
  return data
}

export function sunScene(r: Renderer): Scene {
  const { gl } = r
  const program = r.program(SUN_FS)
  const ribbon = r.program(RIBBON_FS, RIBBON_VS)
  const present = r.program(PRESENT_FS)
  const data = ribbons()
  const buffer = r.buffer(data)
  let plasma: Target | null = null

  return {
    resize(width, height) {
      r.release(plasma)
      // Soft plasma is drawn a little smaller than the crisp strands on top
      plasma = r.target(Math.ceil(width * PLASMA), Math.ceil(height * PLASMA))
    },
    draw(f) {
      if (!plasma) return
      const uniforms = (width: number, height: number) => {
        const k = width / f.width
        const sun = sunGeometry(width, height, f.scale * k)
        return {
          u_resolution: [width, height],
          u_center: [sun.x, sun.y],
          u_radius: sun.radius,
          u_span:
            (Math.asin(Math.min(1, width / 2 / sun.radius)) * sun.radius) /
            height,
          u_calm: f.width > f.height ? 0.2 : 0.4,
          u_pointer: [f.pointer[0] * k, f.pointer[1] * k],
          u_pointerOn: f.pointerOn,
          u_time: f.time,
        }
      }
      r.fill(
        program,
        uniforms(plasma.width, plasma.height),
        { u_noise: r.noise() },
        plasma,
      )
      r.fill(
        present,
        { u_resolution: [f.width, f.height] },
        { u_painting: plasma.texture },
      )

      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR)
      ribbon.use()
      ribbon.set(uniforms(f.width, f.height))
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      const slots = [
        [ribbon.attrib('a_ribbon'), 2, 0],
        [ribbon.attrib('a_shape'), 4, 2],
        [ribbon.attrib('a_life'), 4, 6],
      ]
      for (const [at, size, offset] of slots) {
        gl.enableVertexAttribArray(at)
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, 40, offset * 4)
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, data.length / 10)
      for (const [at] of slots) gl.disableVertexAttribArray(at)
      gl.disable(gl.BLEND)
    },
  }
}
