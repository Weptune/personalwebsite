import type { Renderer, Scene, Target } from './gl'
import { seeded, starColor, starField, type Star } from './points'

/**
 * The Milky Way over deep space. The gas, dust and galaxies hold still, so
 * they are painted once in full detail and only composited each frame.
 */
const PAINT_FS = `
  uniform vec2 u_resolution;
  uniform sampler2D u_noise;
  uniform float u_pixel;

  float cloud(vec2 p) { return texture2D(u_noise, p).r; }

  // A tilted spiral, Andromeda style: warm bulge, blue arms, dust between them
  vec3 galaxy(vec2 p, float radius, float angle, float tilt) {
    float c = cos(angle), s = sin(angle);
    p = mat2(c, -s, s, c) * p / radius;
    p.y /= tilt;
    float r = length(p);
    if (r > 1.8) return vec3(0.0);
    float swirl = atan(p.y, p.x) - log(r + 0.05) * 3.1;
    vec2 grain = vec2(cos(swirl), sin(swirl)) * 0.12;
    float clumps = texture2D(u_noise, grain + r * 0.35).r;
    float arms = 0.5 + 0.5 * cos(swirl * 2.0 + (clumps - 0.5) * 3.5);
    float disk = exp(-r * 3.1) * smoothstep(1.8, 0.7, r);
    float dust = smoothstep(0.55, 0.95, 0.5 + 0.5 * cos(swirl * 2.0 + 2.1 + (clumps - 0.5) * 5.0)) * smoothstep(0.08, 0.3, r);
    vec3 col = mix(vec3(0.95, 0.72, 0.55), vec3(0.42, 0.55, 1.0), smoothstep(0.05, 0.6, r)) * disk * (0.35 + 1.1 * arms * arms);
    col += vec3(1.0, 0.45, 0.6) * disk * pow(arms, 6.0) * smoothstep(0.55, 0.75, clumps) * 0.9;
    col *= 1.0 - 0.72 * dust;
    float bulge = length(p * vec2(1.0, tilt * 1.5));
    col += vec3(1.0, 0.8, 0.58) * (exp(-bulge * 11.0) * 1.1 + exp(-bulge * 38.0) * 1.6);
    return col;
  }

  void main() {
    vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
    float portrait = step(u_resolution.x, u_resolution.y);

    // Coordinates along and across the Milky Way
    float tilt = mix(0.52, 1.12, portrait);
    vec2 dir = vec2(cos(tilt), sin(tilt));
    vec2 q = vec2(dot(p, dir), dot(p, vec2(-dir.y, dir.x)));
    vec2 warp = vec2(cloud(q * 0.22 + 0.13), cloud(q * 0.22 + 0.57)) - 0.5;
    q.y += warp.x * 0.16 + 0.03;

    vec2 w = q + warp * 0.55;
    float fine = cloud(w * 0.75 + 0.3);
    float finer = texture2D(u_noise, w * 1.9 + warp).g;
    float bulge = exp(-pow((q.x - 0.62) / 0.42, 2.0));
    float width = 0.13 + 0.10 * bulge;
    float band = exp(-pow(q.y / width, 2.0));
    float wide = exp(-pow(q.y / (width * 2.6), 2.0));

    // Starlight of the band, warmer towards the core
    vec3 light = mix(vec3(0.30, 0.33, 0.62), vec3(1.0, 0.60, 0.42), bulge * 0.85 * band);
    float wisps = texture2D(u_noise, w * vec2(1.3, 2.6) + 0.4).a;
    float clumpy = 0.25 + 1.1 * fine * fine + 0.75 * wisps * finer;
    vec3 col = light * band * (0.030 + 0.115 * bulge) * clumpy;
    col += vec3(0.15, 0.10, 0.34) * wide * (0.03 + 0.17 * fine * fine);

    // Violet and teal gas drifting off the band
    float gas = smoothstep(0.42, 0.86, cloud(w * 0.42 + 0.71) * 0.7 + finer * 0.35);
    float gas2 = smoothstep(0.46, 0.85, cloud(w * 0.36 + 0.21) * 0.75 + fine * 0.3);
    col += vec3(0.30, 0.09, 0.52) * gas * (0.05 + 0.16 * wide);
    col += vec3(0.04, 0.17, 0.32) * gas2 * (0.05 + 0.10 * wide);

    // Glowing hydrogen
    float knots = smoothstep(0.60, 0.80, cloud(w * 1.15 + 0.05)) * band;
    col += vec3(0.85, 0.16, 0.36) * knots * (0.25 + finer) * 0.16;

    // Dust: absorbs blue first, so its edges turn brown
    float rift = texture2D(u_noise, w * vec2(0.42, 0.85) + vec2(0.4, 0.1)).a;
    float lane = exp(-pow((q.y + 0.018 + warp.y * 0.12) / (width * 0.62), 2.0));
    float thread = texture2D(u_noise, w * vec2(1.1, 2.1) + warp * 0.6 + 0.15).a;
    float dust = smoothstep(0.36, 0.84, rift * 0.62 + finer * 0.36 + thread * 0.16) * lane * 3.4;
    dust += smoothstep(0.50, 0.88, thread * 0.62 + finer * 0.34 + rift * 0.12) * wide * 1.15;
    col *= exp(-dust * vec3(0.75, 1.05, 1.3));

    // Unresolved stars: a fine powder that follows the light
    vec2 cell = floor(gl_FragCoord.xy / max(1.0, u_pixel));
    float powder = pow(hash12(cell), 26.0) * (band * 0.55 + 0.05) * exp(-dust * 0.9);
    col += mix(vec3(0.7, 0.78, 1.0), vec3(1.0, 0.86, 0.72), hash12(cell + 9.0)) * powder * 0.34;

    vec2 half_ = 0.5 * u_resolution / u_resolution.y;
    float size = min(half_.x * 0.34, 0.2);
    col += galaxy(p - vec2(-half_.x * 0.755, -0.20), size, -0.62, 0.36) * 0.42;
    col += galaxy(p - vec2(half_.x * 0.87, -0.33), size * 0.24, 0.9, 0.22) * 0.4;

    col += vec3(0.0012, 0.0010, 0.0030);
    gl_FragColor = vec4(dither(filmic(col * 1.15)), 1.0);
  }
`

const COMPOSE_FS = `
  uniform sampler2D u_painting;
  uniform vec2 u_resolution, u_pointer;
  uniform float u_pointerOn;
  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    // The pointer bends light around it, like a small gravitational lens
    vec2 away = gl_FragCoord.xy - u_pointer;
    float d = max(length(away), 1.0);
    float reach = 0.2 * u_resolution.y;
    float bend = pow(max(0.0, 1.0 - d / reach), 2.0) * smoothstep(0.0, 0.45, d / reach);
    uv -= away / d * bend * 0.022 * u_pointerOn * vec2(u_resolution.y / u_resolution.x, 1.0);
    uv += (u_pointer / u_resolution - 0.5) * 0.008 * u_pointerOn;
    gl_FragColor = vec4(texture2D(u_painting, (uv - 0.5) * 0.985 + 0.5).rgb, 1.0);
  }
`

function makeStars(): Star[] {
  const random = seeded(2407)
  const stars: Star[] = []
  for (let i = 0; i < 2100; i++) {
    // Few bright stars, very many faint ones
    const m = Math.pow(random(), 5)
    stars.push({
      x: random() * 1.06 - 0.03,
      y: random() * 1.06 - 0.03,
      size: 0.42 + m * 0.95,
      brightness: 0.2 + random() * 0.3 + m * 0.6,
      color: starColor(random, 0.55),
      depth: 0.15 + m * 0.5 + random() * 0.2,
    })
  }
  const heroes = [
    [0.115, 0.83, 1.7, 1],
    [0.9, 0.61, 1.9, 0.9],
    [0.225, 0.6, 1.1, 0.7],
    [0.05, 0.17, 1.2, 0.7],
    [0.8, 0.3, 1.2, 0.7],
    [0.965, 0.9, 1.1, 0.6],
    [0.44, 0.94, 1.0, 0.5],
    [0.6, 0.08, 1.2, 0.6],
  ]
  for (const [x, y, size, spikes] of heroes) {
    stars.push({
      x,
      y,
      size,
      spikes,
      brightness: 0.95,
      color: starColor(random, 0.75),
      depth: 0.8,
    })
  }
  return stars
}

export function starsScene(r: Renderer): Scene {
  const paint = r.program(PAINT_FS)
  const compose = r.program(COMPOSE_FS)
  const drawStars = starField(r, makeStars(), 0.3, 1)
  let painting: Target | null = null

  return {
    resize(width, height, scale) {
      r.release(painting)
      painting = r.target(width, height)
      r.fill(
        paint,
        { u_resolution: [width, height], u_pixel: Math.round(scale) },
        { u_noise: r.noise() },
        painting,
      )
    },
    draw(f) {
      if (!painting) return
      r.fill(
        compose,
        {
          u_resolution: [f.width, f.height],
          u_pointer: f.pointer,
          u_pointerOn: f.pointerOn,
        },
        { u_painting: painting.texture },
      )
      drawStars(f)
    },
  }
}
