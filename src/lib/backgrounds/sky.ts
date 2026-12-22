import type { Renderer, Scene, Target } from './gl'
import { mountains, PEAKS_AT, PEAKS_HIGH } from './mountains'
import { petalsAndBirds } from './petals'
import { seeded, starField, type Star } from './points'

/** Above a sea of clouds just after sunset, with the first stars out. */
const SKY_FS = `
  uniform vec2 u_resolution;
  uniform float u_time, u_sunX;
  uniform sampler2D u_noise;

  vec4 N(vec2 p) { return texture2D(u_noise, p); }

  const float HORIZON = 0.40;

  vec3 airglow(float up, float toSun) {
    // Night above, rose and amber along the horizon
    vec3 c = vec3(0.009, 0.012, 0.045);
    c += vec3(0.075, 0.045, 0.185) * exp(-up * 3.6);
    c += vec3(0.30, 0.060, 0.15) * exp(-up * 9.0) * (0.32 + 0.75 * toSun);
    c += vec3(0.80, 0.25, 0.05) * exp(-up * 17.0) * (0.09 + 0.80 * toSun);
    return c;
  }

  // Height of the cloud tops, some way below the camera. level: detail to drop
  float tops(vec2 p, float level) {
    vec2 roll = vec2(u_time * 0.0007, u_time * 0.0016);
    vec2 q = p * 0.055 + roll;
    float mass = textureAt(u_noise, q * 0.8 + 0.2, level - 0.3).r;
    float puffs = textureAt(u_noise, q * 1.9 + (mass - 0.5) * 0.25, level + 0.9).b;
    float fluff = textureAt(u_noise, q * 5.3 - roll * 1.4 + puffs * 0.06, level + 2.4).b;
    return -2.35 + mass * 1.30 + puffs * 0.62 * smoothstep(0.25, 0.65, mass) + puffs * 0.22 + fluff * 0.17;
  }

  // The same, but estimated from fewer lookups while the ray is still far above
  float topsBelow(vec3 p, float level) {
    vec2 roll = vec2(u_time * 0.0007, u_time * 0.0016);
    vec2 q = p.xz * 0.055 + roll;
    float mass = textureAt(u_noise, q * 0.8 + 0.2, level - 0.3).r;
    if (p.y > -1.34 + mass * 1.30) return -1.95 + mass * 1.30;
    float puffs = textureAt(u_noise, q * 1.9 + (mass - 0.5) * 0.25, level + 0.9).b;
    float top = -2.35 + mass * 1.30 + puffs * 0.62 * smoothstep(0.25, 0.65, mass) + puffs * 0.22;
    if (p.y > top + 0.25) return top + 0.08;
    return top + textureAt(u_noise, q * 5.3 - roll * 1.4 + puffs * 0.06, level + 2.4).b * 0.17;
  }

  // How much detail a pixel can hold at a distance
  float levelAt(float t) { return log2(t * 0.055 * 512.0 / (0.95 * u_resolution.y)) + 0.8; }

  vec3 cloudColor(vec3 ray, float t, float sunX, float toSun, vec3 haze) {
    vec3 p = ray * t;
    float level = levelAt(t);
    float top = tops(p.xz, level);
    vec2 toLight = normalize(vec2(sunX * 1.2 - ray.x * 0.5, 0.7));
    float reach = 0.10 + t * 0.012;
    float facing = (top - tops(p.xz + toLight * reach, level)) / reach;
    float broad = (top - tops(p.xz + toLight * reach * 5.0, level + 1.0)) / (reach * 5.0);
    float open = clamp(0.40 + facing * 0.34 + broad * 0.75, 0.0, 1.0);
    // Cauliflower detail, too small for the walk above to need
    if (t < 14.0) {
      vec2 q = p.xz * 0.055 + vec2(u_time * 0.0007, u_time * 0.0016);
      vec2 step_ = toLight * 0.0035;
      float tuft = textureAt(u_noise, q * 9.0, level + 2.6).b - textureAt(u_noise, (q + step_) * 9.0, level + 2.6).b;
      float curl = textureAt(u_noise, q * 21.0 + 0.3, level + 3.8).b - textureAt(u_noise, (q + step_ * 0.5) * 21.0 + 0.3, level + 3.8).b;
      open = clamp(open + (tuft * 1.5 + curl * 0.8) * smoothstep(14.0, 5.0, t), 0.0, 1.0);
    }
    float crest = smoothstep(-1.75, -0.75, top);
    vec3 c = mix(vec3(0.010, 0.009, 0.036), vec3(0.070, 0.044, 0.140), crest * (0.35 + 0.65 * open));
    float glow = 0.14 + 0.86 * toSun;
    c += vec3(0.60, 0.15, 0.20) * open * open * (0.12 + 0.88 * crest) * glow * 0.62;
    c += vec3(0.95, 0.40, 0.13) * pow(open, 4.0) * crest * toSun * 0.55;
    // Distance blends the clouds into the glow on the horizon
    float mist = 1.0 - exp(-max(0.0, t - 3.0) * 0.055);
    return mix(c, haze, mist * mist * 0.35 + mist * 0.60);
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    float aspect = u_resolution.x / u_resolution.y;
    float x = (uv.x - 0.5) * aspect;
    float y = uv.y - HORIZON;
    float sunX = u_sunX * aspect;

    float up = max(0.0, y);
    float toSun = exp(-pow((x - sunX) * 0.95, 2.0));
    vec3 col = airglow(up, toSun);
    float sun = length(vec2(x - sunX, (y - 0.012) * 1.25));
    col += vec3(1.0, 0.50, 0.20) * exp(-sun * 9.0) * 0.38;
    col += vec3(1.0, 0.78, 0.48) * exp(-sun * 34.0) * 1.5;

    // High, thin cloud lit from below, stretched by the wind
    if (y > 0.02) {
      float far = 0.30 / (y + 0.10);
      vec2 p = vec2(x * far, far) * vec2(0.42, 0.95) + vec2(u_time * 0.0010, 0.0);
      vec2 bend = vec2(N(p * 0.4).g, N(p * 0.4 + 0.5).r) - 0.5;
      float veil = N(p * vec2(0.6, 1.5) + bend * 0.40).r * 0.62 + N(p * vec2(1.5, 3.8) + bend * 0.8).g * 0.42;
      float shade = N(p * vec2(0.6, 1.5) + bend * 0.40 + vec2(0.0, 0.035)).r;
      float body = smoothstep(0.50, 0.80, veil) * smoothstep(0.02, 0.16, y) * smoothstep(0.66, 0.22, y);
      float under = clamp(0.5 + (veil - shade) * 2.4, 0.0, 1.0);
      vec3 lit = mix(vec3(0.10, 0.045, 0.15), vec3(0.78, 0.23, 0.26), under * (0.35 + 0.65 * toSun));
      lit = mix(lit, vec3(0.11, 0.06, 0.20), smoothstep(0.10, 0.52, y));
      col = mix(col, lit, body * 0.62);
    }

    // The sea of clouds: walk each line of sight until it meets a cloud top
    if (y < -0.001) {
      vec3 ray = vec3(x, y, 0.95);
      // No cloud reaches higher than 0.45 below the camera, so start there
      float t = max(1.6, 0.45 / -y), before = t, miss = 1.0, missAt = 0.0;
      bool hit = false;
      for (int i = 0; i < 30; i++) {
        vec3 p = ray * t;
        float gap = p.y - topsBelow(p, levelAt(t));
        if (gap < 0.0) { hit = true; break; }
        if (gap / t < miss) { miss = gap / t; missAt = t; }
        before = t;
        t *= 1.018 + min(0.13, gap * 0.16);
      }
      vec3 haze = airglow(0.010, toSun) * vec3(0.62, 0.60, 0.72);
      vec3 above = col;
      if (hit) {
        float lo = before, hi = t;
        for (int i = 0; i < 5; i++) {
          float mid = 0.5 * (lo + hi);
          vec3 p = ray * mid;
          if (p.y < tops(p.xz, levelAt(mid))) hi = mid; else lo = mid;
        }
        t = hi;
      }
      // A ray that runs out of steps was grazing a crest, so shade it as one
      col = cloudColor(ray, t, sunX, toSun, haze);
      // Crests that this line of sight just skims over get a soft, vapoury edge
      float edge = 3.5 / u_resolution.y;
      if (miss < edge && missAt < t * 0.93) {
        float veil = 1.0 - miss / edge;
        col = mix(col, cloudColor(ray, missAt, sunX, toSun, haze), veil * veil);
      }
      col = mix(col, above, smoothstep(-0.040, -0.001, y));
    }

    // Keep the bottom of the page calm behind text
    col *= mix(0.62, 1.0, smoothstep(0.0, 0.30, uv.y));
    gl_FragColor = vec4(dither(filmic(col)), 1.0);
  }
`

/** Shows the painted sky and, in front of its horizon, the mountains */
const PRESENT_FS = `
  uniform sampler2D u_painting, u_peaks, u_noise;
  uniform vec2 u_resolution, u_pointer;
  uniform float u_pointerOn, u_time;
  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    vec2 lean = (u_pointer / u_resolution - 0.5) * u_pointerOn;
    vec2 at = (uv + lean * vec2(0.014, 0.010) - 0.5) * 0.985 + 0.5;
    vec3 col = texture2D(u_painting, at).rgb;
    vec2 peak = vec2((uv.x + lean.x * 0.020 - 0.5) * 0.98 + 0.5, (uv.y + lean.y * 0.012 - ${PEAKS_AT.toFixed(3)}) / ${PEAKS_HIGH.toFixed(3)});
    if (peak.y > 0.0 && peak.y < 1.0) {
      vec4 rock = texture2D(u_peaks, peak);
      // Cloud laps at the foot of the range
      vec2 p = vec2(uv.x * u_resolution.x / u_resolution.y, uv.y);
      float puff = texture2D(u_noise, p * vec2(1.3, 2.4) + vec2(u_time * 0.0016, 0.0)).b * 0.7
                 + texture2D(u_noise, p * vec2(3.9, 6.0) + vec2(u_time * 0.0028, 0.3)).b * 0.3;
      col = mix(col, rock.rgb, rock.a * smoothstep(0.0, 0.10, peak.y - 0.06 - puff * 0.24));
    }
    gl_FragColor = vec4(dither(col), 1.0);
  }
`

/**
 * The clouds are costly to draw but drift slowly, so each picture is painted
 * in strips over a few frames while the previous one stays on show.
 */
const STRIPS = 6
/** Size of the painted sky compared to the canvas */
const SOFT = 0.7

function makeStars(): Star[] {
  const random = seeded(345)
  const stars: Star[] = []
  for (let i = 0; i < 420; i++) {
    const y = 0.56 + 0.46 * Math.sqrt(random())
    const m = Math.pow(random(), 5)
    const night = Math.min(1, (y - 0.54) / 0.34)
    stars.push({
      x: random() * 1.04 - 0.02,
      y,
      size: 0.42 + m * 0.75,
      brightness: (0.12 + random() * 0.24 + m * 0.6) * night * night,
      color: [0.95, 0.92, 1],
      depth: 0.1,
    })
  }
  // The evening star
  stars.push({
    x: 0.075,
    y: 0.71,
    size: 1.5,
    brightness: 0.95,
    spikes: 0.5,
    color: [1, 0.95, 0.9],
    depth: 0.1,
  })
  return stars
}

export function skyScene(r: Renderer): Scene {
  const paint = r.program(SKY_FS)
  const present = r.program(PRESENT_FS)
  const range = mountains(r)
  const petals = petalsAndBirds(r)
  const drawStars = starField(r, makeStars(), 0.35)
  let shown: Target | null = null
  let next: Target | null = null
  let strip = -1
  let paintedTime = 0

  function paintRows(target: Target, rows: readonly [number, number] | null) {
    r.fill(
      paint,
      {
        u_resolution: [target.width, target.height],
        u_time: paintedTime,
        u_sunX: target.width > target.height ? -0.36 : -0.2,
      },
      { u_noise: r.noise() },
      target,
      rows,
    )
  }

  return {
    resize(width, height) {
      r.release(shown)
      r.release(next)
      const w = Math.ceil(width * SOFT)
      const h = Math.ceil(height * SOFT)
      shown = r.target(w, h)
      next = r.target(w, h)
      strip = -1
      range.resize(width, height)
    },
    draw(f) {
      if (!shown || !next) return
      if (strip < 0) {
        paintedTime = f.time
        paintRows(shown, null)
        strip = 0
      } else {
        if (strip === 0) paintedTime = f.time
        // The clouds fill the lower part, so those strips are thinner
        const edges = [0, 0.09, 0.18, 0.27, 0.36, 0.44, 1].map((e) =>
          Math.round(e * shown!.height),
        )
        paintRows(next, [edges[strip], edges[strip + 1] - edges[strip]])
        strip = (strip + 1) % STRIPS
        if (strip === 0) [shown, next] = [next, shown]
      }
      r.fill(
        present,
        {
          u_resolution: [f.width, f.height],
          u_pointer: f.pointer,
          u_pointerOn: f.pointerOn,
          u_time: f.time,
        },
        {
          u_painting: shown.texture,
          u_peaks: range.texture(),
          u_noise: r.noise(),
        },
      )
      drawStars(f)
      petals(f)
    },
  }
}
