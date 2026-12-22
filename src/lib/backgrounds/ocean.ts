import type { Renderer, Scene, Target } from './gl'
import { model, type Instance } from './mesh'
import { seeded } from './points'
import {
  branchingCoral,
  brainCoral,
  CORAL_FS,
  CORAL_VS,
  seaLife,
  tubeSponge,
} from './seaLife'

/** Share of the screen's height that the painted reef covers */
const REEF_HIGH = 0.46

/** Height of a reef layer; the shader below repeats the same sum */
const reefTop = (x: number, k: number, middle: number) =>
  0.15 -
  k * 0.058 +
  Math.pow(Math.min(1.4, Math.abs(middle)), 2) * (0.03 + 0.06 * k) +
  0.026 * Math.sin(x * (3.1 - k * 0.4) + k * 2.3 + 0.6) +
  0.014 * Math.sin(x * 7.3 + k * 4.1) +
  0.007 * Math.sin(x * 16.7 + k)

/** One layer of reef rock, carved with several sizes of bumps */
const REEF_FS = `
  uniform vec2 u_resolution;
  uniform float u_layer, u_aspect;
  uniform sampler2D u_noise;

  float bumps(vec2 p) {
    return texture2D(u_noise, p * 0.55).b * 0.9 + texture2D(u_noise, p * 1.7 + 0.31).b * 0.42
         + texture2D(u_noise, p * 4.6 + 0.77).g * 0.16 + texture2D(u_noise, p * 9.0).b * 0.10;
  }
  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    float k = u_layer, x = (uv.x - 0.5) * u_aspect, y = uv.y * ${REEF_HIGH.toFixed(2)};
    float middle = min(1.4, abs(uv.x - 0.5) * 2.0);
    float top = 0.150 - k * 0.058 + middle * middle * (0.03 + 0.06 * k)
      + 0.026 * sin(x * (3.1 - k * 0.4) + k * 2.3 + 0.6) + 0.014 * sin(x * 7.3 + k * 4.1) + 0.007 * sin(x * 16.7 + k);
    vec2 p = vec2(x, y * 1.5) * (2.4 - 0.62 * k) + k * 0.37;
    float h = bumps(p);
    top += (h - 0.75) * 0.030;
    float below = top - y;
    float e = 0.004;
    vec2 slope = vec2(bumps(p + vec2(e, 0.0)) - h, bumps(p + vec2(0.0, e)) - h) / e;
    // The crest rolls away from us
    vec3 n = normalize(vec3(-slope.x * 0.14, -slope.y * 0.14 + 1.1 * exp(-max(0.0, below) * 34.0) + 0.12, 0.75));
    float up = max(0.0, n.y);
    float growth = texture2D(u_noise, p * 0.8 + 0.5).r;
    vec3 stone = mix(vec3(0.13, 0.16, 0.15), vec3(0.22, 0.12, 0.17), smoothstep(0.45, 0.62, growth));
    stone = mix(stone, vec3(0.10, 0.17, 0.08), smoothstep(0.55, 0.40, growth) * 0.7);
    float hollow = smoothstep(0.45, 1.05, h);
    vec3 c = stone * hollow * (vec3(0.40, 0.98, 0.95) * up * up * 0.75 + vec3(0.02, 0.09, 0.12)) * (0.12 + exp(-max(0.0, below) * (11.0 + 3.0 * k)));
    vec3 haze = vec3(0.004, 0.030, 0.060);
    c = mix(c, haze, 0.62 - 0.28 * k);
    float soft = 0.0014;
    gl_FragColor = vec4(filmic(c), smoothstep(-soft, soft, below));
  }
`

const CAUSTIC = `
  // Bright moving lines where ripples focus the light (after joltz0r)
  float caustic(vec2 p, float t) {
    p = mod(p * 6.2831853, 6.2831853) - 250.0;
    vec2 i = p;
    float c = 1.0;
    for (int n = 0; n < 5; n++) {
      float k = t * (1.0 - 3.5 / float(n + 1));
      i = p + vec2(cos(k - i.x) + sin(k + i.y), sin(k - i.y) + cos(k + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + k) * 200.0), p.y / (cos(i.y + k) * 200.0)));
    }
    c = 1.17 - pow(c / 5.0, 1.4);
    return clamp(pow(abs(c), 8.0), 0.0, 1.0);
  }
`

/** Size of the water picture compared to the canvas: it is soft, moving light */
const SOFT = 0.75

/**
 * Looking up from the reef: the rippling underside of the surface, shafts of
 * sunlight swinging through the water, and the drop-off fading into blue.
 */
const WATER_FS = `
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform sampler2D u_noise;

  vec4 N(vec2 p) { return texture2D(u_noise, p); }

  ${CAUSTIC}
  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    float aspect = u_resolution.x / u_resolution.y;
    float x = (uv.x - 0.5) * aspect;
    float y = uv.y;
    float t = u_time;
    float sunX = -0.26 * aspect;

    // Light fades with depth, red first, then green
    float depth = 1.0 - y;
    vec3 col = vec3(0.16, 0.62, 0.66) * exp(-depth * vec3(5.6, 3.35, 2.55)) * 0.52;
    float toSun = length(vec2((x - sunX) * 0.72, 1.12 - y));
    col += vec3(0.25, 0.80, 0.78) * exp(-toSun * 4.6) * 0.75;
    col += vec3(0.0010, 0.0055, 0.0125);

    // Underside of the surface, in perspective
    float rise = y - 0.60;
    if (rise > 0.0) {
      float far = 0.17 / rise;
      vec2 p = vec2((x - sunX * 0.4) * far * 1.5, far * 1.35);
      vec2 bend = vec2(N(p * 0.11 + t * 0.003).r, N(p * 0.11 - t * 0.003).g) - 0.5;
      float ripple = caustic(p * 1.5 + bend * 0.5, t * 0.45);
      float swell = N(p * 0.16 + vec2(t * 0.004, -t * 0.006)).r;
      float fade = smoothstep(0.0, 0.34, rise);
      float window = exp(-pow((x - sunX) * 1.25, 2.0)) * fade;
      vec3 light = mix(vec3(0.12, 0.52, 0.56), vec3(0.80, 1.0, 0.90), window);
      col += light * ripple * fade * fade * (0.14 + 0.75 * window) * smoothstep(0.22, 0.66, swell);
      col += light * (swell - 0.42) * fade * 0.16;
    }

    // Shafts of light fanning out from the sun above the water
    vec2 fromSun = vec2(x - sunX, y - 1.42);
    float a = fromSun.x / -fromSun.y;
    float ray = N(vec2(a * 0.42 + t * 0.0022, t * 0.0042)).r * N(vec2(a * 0.95 - t * 0.0031, 0.5 + t * 0.003)).g;
    float fineRay = N(vec2(a * 2.1 + t * 0.004, 0.2 - t * 0.004)).r;
    ray = smoothstep(0.17, 0.50, ray) * (0.55 + 0.9 * fineRay);
    float reach = exp(-length(fromSun - vec2(0.0, 0.42)) * 2.5) * smoothstep(-0.05, 0.5, y);
    col += vec3(0.22, 0.72, 0.70) * ray * reach * 0.62;

    gl_FragColor = vec4(dither(filmic(col)), 1.0);
  }
`

/** The water, with the painted reef in front: far to near */
const PRESENT_FS = `
  uniform vec2 u_resolution, u_pointer;
  uniform float u_time, u_pointerOn;
  uniform sampler2D u_water, u_reef0, u_reef1, u_reef2;
  #define REEF_HIGH ${REEF_HIGH.toFixed(2)}

  ${CAUSTIC}
  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    float x = (uv.x - 0.5) * u_resolution.x / u_resolution.y, y = uv.y, t = u_time;
    vec3 col = texture2D(u_water, uv).rgb;
    // It slides a little with the pointer, nearer parts more
    if (y < REEF_HIGH) {
      float slide = (u_pointer.x / u_resolution.x - 0.5) * u_pointerOn;
      float glint = caustic(vec2(x * 1.9, y * 3.6), t * 0.45);
      for (int k = 0; k < 3; k++) {
        float near = float(k);
        vec2 at = vec2(0.5 + (uv.x - 0.5) * 0.98 - slide * (0.004 + near * 0.006), y / REEF_HIGH);
        vec4 reef = k == 0 ? texture2D(u_reef0, at) : k == 1 ? texture2D(u_reef1, at) : texture2D(u_reef2, at);
        reef.rgb *= 0.82 + glint * (1.25 - 0.2 * near);
        col = mix(col, reef.rgb, reef.a);
      }
    }

    gl_FragColor = vec4(dither(col), 1.0);
  }
`

/** Marine snow and bubbles, animated entirely on the graphics card */
const DRIFT_VS = `
  attribute vec4 a_seed;
  uniform vec2 u_resolution, u_pointer;
  uniform float u_time, u_scale, u_pointerOn;
  varying float v_alpha;
  varying float v_bubble;
  void main() {
    float near = a_seed.z;
    v_bubble = step(0.90, a_seed.w);
    float speed = mix(-0.0035 - 0.006 * near, 0.022 + 0.03 * near, v_bubble);
    float y = fract(a_seed.y + u_time * speed);
    float x = fract(a_seed.x + u_time * 0.0012 * (near - 0.3));
    x += sin(u_time * mix(0.25, 1.6, v_bubble) + a_seed.w * 90.0) * mix(0.006, 0.0025, v_bubble);
    vec2 p = vec2(x, y) * 1.04 - 0.02;
    p += (0.5 - u_pointer / u_resolution) * u_pointerOn * 0.03 * near;
    float size = mix(mix(1.1, 5.5, near * near * near), 1.6 + 2.6 * near, v_bubble);
    v_alpha = mix(0.34, 0.07, near * near) * (0.25 + 0.95 * y);
    v_alpha = mix(v_alpha, 0.34 * smoothstep(0.0, 0.2, y) * smoothstep(0.95, 0.75, y), v_bubble);
    gl_PointSize = max(1.5, size * u_scale * 2.0);
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }
`
const DRIFT_FS = `
  varying float v_alpha;
  varying float v_bubble;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float mote = smoothstep(1.0, 0.1, r);
    float bubble = smoothstep(0.62, 0.88, r) * smoothstep(1.0, 0.9, r) * 0.7
                 + smoothstep(0.34, 0.0, length(p + vec2(0.32, 0.36)));
    gl_FragColor = vec4(vec3(0.62, 0.92, 0.90) * mix(mote, bubble, v_bubble) * v_alpha, 1.0);
  }
`

export function oceanScene(r: Renderer): Scene {
  const { gl } = r
  const water = r.program(WATER_FS)
  const present = r.program(PRESENT_FS)
  let sea: Target | null = null
  const drift = r.program(DRIFT_FS, DRIFT_VS)
  const rock = r.program(REEF_FS)
  const coral = r.program(CORAL_FS, CORAL_VS)
  const corals = [
    {
      model: model(r, coral, branchingCoral(3, 1)),
      skin: [0.34, 0.13, 0.1],
      tip: [0.85, 0.5, 0.36],
      size: 1,
    },
    {
      model: model(r, coral, branchingCoral(12, 0.14)),
      skin: [0.24, 0.07, 0.24],
      tip: [0.62, 0.28, 0.56],
      size: 1.25,
    },
    {
      model: model(r, coral, tubeSponge(4)),
      skin: [0.4, 0.2, 0.09],
      tip: [0.72, 0.44, 0.2],
      size: 0.95,
    },
    {
      model: model(r, coral, brainCoral()),
      skin: [0.34, 0.27, 0.13],
      tip: [0.66, 0.52, 0.27],
      size: 0.8,
    },
  ]
  const animals = seaLife(r)
  let reefs: Target[] = []

  /** Rock and corals stand still, so they are painted once per window size */
  function paintReef(width: number, height: number) {
    reefs.forEach((reef) => r.release(reef))
    const noise = r.noise()
    // Twice the size, which smooths the edges when it is drawn smaller
    const most = Math.min(4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
    const w = Math.min(most, width * 2)
    const h = Math.min(most, Math.ceil(height * REEF_HIGH * 2))
    const aspect = width / height
    reefs = [0, 1, 2].map((layer) => {
      const reef = r.target(w, h, false, true)
      r.fill(
        rock,
        { u_resolution: [w, h], u_layer: layer, u_aspect: aspect },
        { u_noise: noise },
        reef,
      )
      const place = seeded(40 + layer * 9)
      const groups: Instance[][] = corals.map(() => [])
      const step = 0.075 + 0.03 * layer
      for (
        let x = -aspect / 2;
        x < aspect / 2 + step;
        x += step * (0.55 + place() * 0.8)
      ) {
        const kind = Math.floor(place() * corals.length)
        const middle = (x / aspect) * 2
        const tall =
          (0.055 + 0.05 * layer) *
          (0.35 + 0.95 * Math.pow(place(), 1.6)) *
          (0.55 + 0.45 * Math.min(1, Math.abs(middle) * 1.3)) *
          corals[kind].size
        groups[kind].push({
          x: (x / aspect + 0.5) * w,
          y:
            ((reefTop(x, layer, middle) - 0.012 - 0.03 * place()) / REEF_HIGH) *
            h,
          size: (tall / REEF_HIGH) * h,
          phase: 0,
          yaw: kind === 1 ? (place() - 0.5) * 1.2 : place() * 6.28,
          pitch: (place() - 0.5) * 0.3,
          roll: 0.12,
          free: 0.62 - 0.28 * layer,
        })
      }
      r.into(reef, () =>
        corals.forEach((c, i) =>
          c.model.draw(
            groups[i],
            { u_resolution: [w, h], u_time: 0, u_skin: c.skin, u_tip: c.tip },
            { u_noise: noise },
          ),
        ),
      )
      return reef
    })
  }

  const count = 260
  const random = seeded(77)
  const seeds = r.buffer(Float32Array.from({ length: count * 4 }, random))

  return {
    resize(width, height) {
      r.release(sea)
      sea = r.target(Math.ceil(width * SOFT), Math.ceil(height * SOFT))
      paintReef(width, height)
    },
    draw(f) {
      if (!sea) return
      const uniforms = {
        u_resolution: [f.width, f.height],
        u_pointer: f.pointer,
        u_pointerOn: f.pointerOn,
        u_time: f.time,
      }
      r.fill(
        water,
        { u_resolution: [sea.width, sea.height], u_time: f.time },
        { u_noise: r.noise() },
        sea,
      )
      r.fill(present, uniforms, {
        u_water: sea.texture,
        u_reef0: reefs[0].texture,
        u_reef1: reefs[1].texture,
        u_reef2: reefs[2].texture,
      })
      animals(f)

      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      drift.use()
      drift.set({ ...uniforms, u_scale: f.scale })
      gl.bindBuffer(gl.ARRAY_BUFFER, seeds)
      const at = drift.attrib('a_seed')
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.POINTS, 0, count)
      gl.disableVertexAttribArray(at)
      gl.disable(gl.BLEND)
    },
  }
}
