import type { Renderer, Scene, Target } from './gl'
import { earthView } from './earth'
import { spacecraft } from './spacecraft'
import { seeded, starColor, starField, type Star } from './points'

/** Lunar seas of the near side: latitude, longitude, radius in degrees */
const MARIA = [
  [33, -16, 18], // Imbrium
  [28, 17, 10.5], // Serenitatis
  [9, 31, 12.5], // Tranquillitatis
  [17, 59, 7], // Crisium
  [-7, 51, 10], // Fecunditatis
  [-15, 35, 5.5], // Nectaris
  [57, -28, 5], // Frigoris
  [59, -8, 5],
  [57, 12, 5],
  [54, 28, 4],
  [20, -58, 15], // Procellarum
  [3, -48, 13],
  [40, -56, 8],
  [7, -28, 9], // Insularum
  [-10, -24, 7.5], // Cognitum
  [-21, -16, 10], // Nubium
  [-24, -39, 6.5], // Humorum
  [13, 4, 4.5], // Vaporum
] as const

/** Bright young craters with rays: latitude, longitude, radius, ray length */
const RAYED = [
  [-43, -11, 1.6, 1.15], // Tycho
  [10, -20, 1.7, 0.34], // Copernicus
  [8, -38, 0.7, 0.24], // Kepler
  [24, -47, 0.8, 0.16], // Aristarchus
  [-9, 61, 1.0, 0.24], // Langrenus
  [16, 47, 0.6, 0.2], // Proclus
] as const

const vec = (v: number[]) => `vec3(${v.map((n) => n.toFixed(5)).join(', ')})`
function onSphere(lat: number, lon: number) {
  const a = (lat * Math.PI) / 180
  const b = (lon * Math.PI) / 180
  return vec([
    Math.cos(a) * Math.sin(b),
    Math.sin(a),
    Math.cos(a) * Math.cos(b),
  ])
}
const angle = (deg: number) => ((deg * Math.PI) / 180).toFixed(5)

/**
 * The near side is painted once, in two steps. The first works out how high
 * the ground is (rg, as one 16-bit number) and how dark the rock is (b); the
 * second turns that into slopes. The lighting is applied live, so the
 * terminator can creep across and every crater throws its own shadow.
 */
const GROUND_FS = `
  uniform float u_size;
  uniform sampler2D u_noise;

  float cloud(vec2 p) { return texture2D(u_noise, p).r - 0.5; }

  // Craters scattered in a grid; big ones have flat floors
  float craters(vec2 p, float density, float seed, float often) {
    vec2 i = floor(p), f = fract(p);
    float h = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 rnd = hash22(i + o + seed);
      float pick = hash12(i + o + seed + 40.0);
      if (pick > density) continue;
      float size = mix(0.12, 0.44, pow(fract(pick * 57.3), 3.5));
      float r = length(o + 0.15 + rnd * 0.7 - f) / size;
      if (r > 2.0) continue;
      // Large craters slumped into terraces and pushed up a peak in the middle
      float large = smoothstep(0.20, 0.34, size);
      float bowl = smoothstep(1.0, mix(0.10, 0.50, large), r);
      bowl += large * 0.10 * sin(r * 26.0) * smoothstep(0.5, 0.65, r) * smoothstep(1.0, 0.9, r);
      // The wall drops over a pixel and a half, so its edge is never jagged
      float wall = 3.0 / u_size * often / size;
      float rim = exp(-pow((r - 1.02) / 0.15, 2.0)) + 0.35 * exp(-max(0.0, r - 1.0) * 3.5) * smoothstep(1.0 - wall, 1.0 + wall, r);
      float peak = large * exp(-r * r * 55.0) * 0.55;
      h += size * (0.34 * rim - 0.62 * bowl + 0.62 * peak) * mix(0.40, 1.0, fract(pick * 131.7));
    }
    return h;
  }

  float mare(vec3 n, vec2 m) {
    float edge = cloud(m * 0.42) * 1.5 + cloud(m * 1.5 + 0.3) * 0.75 + cloud(m * 6.0) * 0.40;
    float s = 0.0, d;
    ${MARIA.map(
      ([lat, lon, r]) =>
        `d = (${angle(r)} - acos(clamp(dot(n, ${onSphere(lat, lon)}), -1.0, 1.0))) * 7.0; s += exp(d * 1.6);`,
    ).join('\n    ')}
    return smoothstep(-0.24, 0.34, log(s) / 1.6 + edge - 0.16);
  }

  // Equal-area map of the hemisphere, so craters keep their size to the limb
  vec2 chart(vec3 n) { return n.xy * sqrt(2.0 / (1.0 + n.z)); }

  float height(vec3 n, float sea) {
    vec2 m = chart(n);
    vec2 j = m + vec2(cloud(m * 2.0), cloud(m * 2.0 + 0.5)) * 0.03;
    float land = 1.0 - sea;
    float h = 0.0;
    h += craters(j * 3.3 + 7.0, 0.26 * land, 11.0, 3.3) / 3.3 * 0.7;
    h += craters(j * 6.5 + 3.0, 0.50 * land + 0.05, 29.0, 6.5) / 6.5;
    h += craters(j * 13.0, 0.55 * land + 0.08, 53.0, 13.0) / 13.0;
    h += craters(j * 27.0, 0.55 * land + 0.10, 97.0, 27.0) / 27.0;
    h += craters(j * 55.0, 0.50 * land + 0.14, 151.0, 55.0) / 55.0;
    h += craters(m * 104.0, 0.45 * land + 0.16, 211.0, 104.0) / 104.0;
    // Rough highlands, and low wrinkles where the lava cooled
    h += (texture2D(u_noise, m * 3.1).b - 0.4) * 0.022 * land;
    h += (texture2D(u_noise, m * 11.0 + 0.4).b - 0.4) * 0.006 * (0.2 + land);
    h += smoothstep(0.62, 0.92, texture2D(u_noise, m * 1.1 + 0.6).a) * 0.006 * sea;
    h += cloud(m * 1.4) * 0.035 * land + cloud(m * 5.0 + 0.2) * 0.012 * (0.25 + land);
    h -= sea * 0.012;
    return h;
  }

  vec3 lift(vec2 p) { return vec3(p, sqrt(max(0.0, 1.0 - dot(p, p)))); }

  void main() {
    vec2 p = (gl_FragCoord.xy / u_size * 2.0 - 1.0) * 1.02;
    float r = length(p);
    if (r > 0.9985) p *= 0.9985 / r;
    vec3 n = lift(p);
    vec2 m = chart(n);
    float sea = mare(n, m);

    float h = height(n, sea);

    float albedo = mix(0.74, 0.37, sea);
    albedo *= 0.93 + 0.22 * texture2D(u_noise, m * 9.0).g;
    albedo *= 1.0 + cloud(m * 0.7 + 0.4) * 0.55 + cloud(m * 3.0) * 0.45;
    albedo += clamp(h * 1.6, -0.05, 0.06);

    vec3 c, side, up; float dist, a, streak, reach;
    ${RAYED.map(
      ([lat, lon, r, reach], i) => `
    c = ${onSphere(lat, lon)};
    dist = acos(clamp(dot(n, c), -1.0, 1.0));
    side = normalize(vec3(c.z, 0.0, -c.x)); up = cross(c, side);
    a = atan(dot(n, up), dot(n, side));
    a += cloud(m * 2.0 + 0.7) * 0.9;
    streak = textureAt(u_noise, vec2(a * ${(0.95493 / 2).toFixed(5)}, 0.13 * ${i}.0 + dist * 0.12), 0.0).g * 0.6
      + textureAt(u_noise, vec2(a * 0.95493, 0.31 * ${i}.0 + dist * 0.5), 0.0).r * 0.4;
    streak = smoothstep(0.46, 0.72, streak + 0.30 * cloud(m * 6.0));
    reach = exp(-dist / ${(reach * 0.42).toFixed(3)});
    albedo += streak * reach * ${reach > 1 ? '0.50' : '0.20'} * smoothstep(${angle(r)}, ${angle(r * 2.5)}, dist);
    albedo += 0.26 * exp(-pow(dist / ${angle(r * 2.4)}, 2.0)) * (0.75 + cloud(m * 14.0));
    dist /= ${angle(r)};
    h += ${angle(r)} * (0.26 * exp(-pow((dist - 1.04) / 0.17, 2.0)) - 0.42 * smoothstep(1.0, 0.45, dist) + 0.20 * exp(-dist * dist * 40.0));`,
    ).join('')}

    float level = clamp((h + 0.20) / 0.40, 0.0, 1.0) * 255.0;
    gl_FragColor = vec4(floor(level) / 255.0, fract(level), clamp(albedo, 0.0, 1.0), 1.0);
  }
`

/** Normal in rg, brightness in b, height in a */
const SLOPE_FS = `
  uniform float u_size;
  uniform sampler2D u_ground;
  float high(vec2 o) {
    vec2 c = texture2D(u_ground, (gl_FragCoord.xy + o) / u_size).rg;
    return (c.r * 255.0 + c.g) / 255.0 * 0.40 - 0.20;
  }
  void main() {
    vec2 p = (gl_FragCoord.xy / u_size * 2.0 - 1.0) * 1.02;
    float r = length(p);
    if (r > 0.9985) p *= 0.9985 / r;
    vec3 n = vec3(p, sqrt(max(0.0, 1.0 - dot(p, p))));
    vec2 slope = vec2(high(vec2(1, 0)) - high(vec2(-1, 0)), high(vec2(0, 1)) - high(vec2(0, -1))) * u_size / 4.08;
    // Slopes were measured on the flat picture; lay them back on the sphere
    slope *= smoothstep(1.0, 0.93, r);
    vec3 bump = normalize(n - vec3(slope - n.xy * dot(slope, n.xy), -n.z * dot(slope, n.xy)) * 0.46);
    gl_FragColor = vec4(bump.xy * 0.5 + 0.5, texture2D(u_ground, gl_FragCoord.xy / u_size).b, high(vec2(0)) / 0.40 + 0.5);
  }
`

/**
 * The Moon in its night sky. `turn` rolls the disc, and `near` adds the dust
 * and rubble that the painted surface is too coarse to hold.
 */
export const MOONLIT = `
  uniform vec2 u_resolution, u_center;
  uniform float u_radius, u_time;
  uniform vec3 u_light;
  uniform sampler2D u_surface, u_noise;

  vec3 moonlit(vec2 at, mat2 turn, float near) {
    vec2 p = (at - u_center) / u_radius;
    float r = length(p);
    vec2 s = at / u_resolution.y;

    // Night sky: nearly black, with a cold drift of dust
    vec2 drift = vec2(u_time * 0.0009, -u_time * 0.0004);
    float haze = texture2D(u_noise, s * 0.30 + drift).r;
    haze = texture2D(u_noise, s * 0.22 + haze * 0.18 - drift).g * haze;
    vec3 col = vec3(0.0016, 0.0022, 0.0048);
    col += vec3(0.012, 0.021, 0.050) * smoothstep(0.16, 0.52, haze);

    // Moonlight scattered around the disc, stronger on the lit side
    float out_ = max(0.0, r - 1.0);
    float side = 0.72 + 0.28 * dot(p / max(r, 0.001), normalize(u_light.xy));
    col += vec3(0.50, 0.64, 1.0) * (0.040 * exp(-out_ * 3.4) + 0.016 * exp(-out_ * 0.95)) * side;
    col += vec3(0.85, 0.92, 1.0) * 0.10 * exp(-out_ * 22.0) * smoothstep(0.55, 1.0, side);

    float aa = 1.4 / u_radius;
    float disc = smoothstep(1.0 + aa, 1.0 - aa, r);
    if (disc > 0.0) {
      vec2 q = turn * p * min(1.0, 0.998 / max(r, 0.001));
      vec3 light = vec3(turn * u_light.xy, u_light.z);
      vec3 n = vec3(q, sqrt(max(0.0, 1.0 - dot(q, q))));
      vec4 surface = texture2D(u_surface, q / 1.02 * 0.5 + 0.5);
      vec3 b = vec3(surface.rg * 2.0 - 1.0, 0.0);
      b.z = sqrt(max(0.0, 1.0 - dot(b.xy, b.xy)));

      // Moon dust scatters light back evenly (Lommel-Seeliger), so the disc
      // stays bright right up to the edge
      float smooth_ = dot(n, light);
      float lit = max(0.0, dot(b, light)) * smoothstep(-0.05, 0.10, smooth_);
      // Near the terminator, look towards the sun for higher ground in the way
      if (smooth_ > -0.05 && smooth_ < 0.42) {
        vec3 along = light - n * smooth_;
        float climb = max(0.02, smooth_) / max(0.05, length(along));
        vec2 dir = normalize(along).xy;
        float blocked = 0.0, step_ = 0.010;
        for (int i = 1; i <= 7; i++) {
          vec2 at = q + dir * step_;
          float higher = (texture2D(u_surface, at / 1.02 * 0.5 + 0.5).a - surface.a) * 0.40 * 0.55;
          blocked = max(blocked, (higher - step_ * climb) / step_);
          step_ *= 1.42;
        }
        // Not past the edge of the disc, where the map ends
        lit *= 1.0 - 0.94 * smoothstep(0.0, 0.32, blocked) * smoothstep(0.42, 0.26, smooth_) * smoothstep(0.985, 0.93, r);
      }
      if (near > 0.0) {
        float fine = 0.0, step2 = 0.0035;
        fine += (texture2D(u_noise, q * 4.7).b - texture2D(u_noise, q * 4.7 + light.xy * step2 * 4.7).b) * 4.2;
        fine += (texture2D(u_noise, q * 13.0).b - texture2D(u_noise, q * 13.0 + light.xy * step2 * 6.0).b) * 3.4;
        float grain = texture2D(u_noise, q * 41.0).r - 0.5;
        lit *= mix(1.0, clamp(1.0 + fine + grain * 0.45, 0.2, 1.9), near);
      }
      float shade = lit / (lit + max(0.12, n.z) * 0.72) * 1.75;
      vec3 tone = mix(vec3(0.90, 0.94, 1.04), vec3(1.05, 1.0, 0.93), smoothstep(0.25, 0.85, surface.b));
      vec3 ground = tone * surface.b * surface.b * shade * 0.98;
      // Earthshine on the night side
      ground += vec3(0.30, 0.44, 0.75) * surface.b * (0.010 + 0.016 * n.z);
      col = mix(col, ground, disc);
    }
    return filmic(col);
  }
`

const SCENE_FS = `
  ${MOONLIT}
  void main() {
    gl_FragColor = vec4(dither(moonlit(gl_FragCoord.xy, mat2(1.0), 0.0)), 1.0);
  }
`

/** Sunlight from the left: how far round it is, and how high */
export const PHASE = -0.86
const LIFT = 0.2
export const moonLight = (phase = PHASE, lift = LIFT) => [
  Math.sin(phase) * Math.cos(lift),
  Math.sin(lift),
  Math.cos(phase) * Math.cos(lift),
]

/** Paints the near side of the Moon, for `moonlit` to light */
export function moonPainter(r: Renderer) {
  const paintGround = r.program(GROUND_FS)
  const paintSlope = r.program(SLOPE_FS)
  return (size: number) => {
    const surface = r.target(size, size)
    const ground = r.target(size, size)
    r.fill(paintGround, { u_size: size }, { u_noise: r.noise() }, ground)
    r.fill(paintSlope, { u_size: size }, { u_ground: ground.texture }, surface)
    r.release(ground)
    r.mipmap(surface)
    return surface
  }
}

function makeStars(): Star[] {
  const random = seeded(1969)
  const stars: Star[] = []
  for (let i = 0; i < 1000; i++) {
    const m = Math.pow(random(), 6)
    stars.push({
      x: random() * 1.06 - 0.03,
      y: random() * 1.06 - 0.03,
      size: 0.42 + m * 0.9,
      brightness: 0.13 + random() * 0.28 + m * 0.55,
      color: starColor(random, 0.7),
      depth: 0.1 + m * 0.4,
    })
  }
  for (const [x, y, size] of [
    [0.09, 0.66, 1.3],
    [0.2, 0.24, 1.0],
    [0.93, 0.16, 1.1],
  ]) {
    stars.push({
      x,
      y,
      size,
      spikes: 0.7,
      brightness: 0.85,
      color: [0.86, 0.92, 1],
      depth: 0.5,
    })
  }
  return stars
}

export const moonStars = (r: Renderer) => starField(r, makeStars(), 0.22)

/** Sits in the free margin beside the page's column, or up top on a phone */
export function moonPlacement(width: number, height: number, scale: number) {
  const margin = (width - 750 * scale) / 2
  if (margin > 170 * scale) {
    const radius = Math.min(margin * 0.485, height * 0.33)
    return { radius, x: width - margin / 2, y: height * 0.62 }
  }
  const radius = Math.min(width * 0.36, height * 0.24)
  return { radius, x: width * 0.7, y: height * 0.74 }
}

export function moonScene(r: Renderer): Scene {
  const paint = moonPainter(r)
  const scene = r.program(SCENE_FS)
  const drawStars = moonStars(r)
  const earth = earthView(r)
  const craft = spacecraft(r, true)
  let surface: Target | null = null
  let place = { radius: 1, x: 0, y: 0 }

  function prepare(width: number, height: number, scale: number) {
    earth.prepare(width, height)
    place = moonPlacement(width, height, scale)
    const size = place.radius > 330 ? 2048 : 1024
    if (surface?.width === size) return
    r.release(surface)
    surface = paint(size)
  }

  return {
    prepare,
    resize(width, height, scale) {
      prepare(width, height, scale)
      earth.resize(width, height)
    },
    draw(f) {
      if (!surface) return
      const px = (f.pointer[0] / f.width - 0.5) * f.pointerOn
      const py = (f.pointer[1] / f.height - 0.5) * f.pointerOn
      // The terminator creeps, and leans with the pointer
      const light = moonLight(
        PHASE + Math.sin(f.time * 0.02) * 0.1 + px * 0.35,
        LIFT + py * 0.25,
      )
      const x = place.x - px * place.radius * 0.1
      const y = place.y - py * place.radius * 0.1

      r.fill(
        scene,
        {
          u_resolution: [f.width, f.height],
          u_center: [x, y],
          u_radius: place.radius,
          u_light: light,
          u_time: f.time,
        },
        { u_surface: surface.texture, u_noise: r.noise() },
      )
      drawStars(f, [x, y, place.radius])
      earth.draw(f, [x, y])
      craft(f)
    },
  }
}
