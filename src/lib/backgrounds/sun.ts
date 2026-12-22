import type { Renderer, Scene, Target } from './gl'
import { moonPainter } from './moon'

/**
 * The Sun filling the bottom of the page, close enough to see it boil: cells
 * of rising gas like in the sharpest solar photographs, sunspots that turn
 * into view, a burning horizon and the wide, soft corona of an eclipse.
 */

/** Size of the corona's picture compared to the canvas; it has no sharp parts */
const SOFT = 0.4

/** Granules across the baked tile, which repeats without a seam */
const GRANULES = 34

/**
 * Rising gas, baked once. r and g: two independent sheets of cells, bright in
 * the middle and dark where the gas sinks again. b: finer cells. a: the bright
 * specks that sit between them.
 */
const CELLS_FS = `
  uniform float u_size;
  uniform sampler2D u_noise;

  // Distance to the nearest gap between cells, and the cell's own luck
  vec2 cells(vec2 p, float period, float seed) {
    vec2 i = floor(p), f = fract(p), nearest = vec2(0.0), way = vec2(0.0);
    float best = 9.0, gap = 9.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 r = o + 0.08 + 0.84 * hash22(mod(i + o, period) + seed) - f;
      float d = dot(r, r);
      if (d < best) { best = d; way = r; nearest = o; }
    }
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      vec2 o = nearest + vec2(float(x), float(y));
      vec2 r = o + 0.08 + 0.84 * hash22(mod(i + o, period) + seed) - f;
      vec2 between = r - way;
      if (dot(between, between) > 0.0001) gap = min(gap, dot(0.5 * (way + r), normalize(between)));
    }
    return vec2(gap, hash12(mod(i + nearest, period) + seed + 9.0));
  }

  float sheet(vec2 uv, float period, float seed) {
    // Crooked walls: no two cells of real gas share a straight one
    vec2 bend = texture2D(u_noise, uv * 4.0 + seed * 0.013).rg - 0.5;
    bend += (texture2D(u_noise, uv * 13.0 + seed * 0.031).rg - 0.5) * 0.6;
    vec2 c = cells(uv * period + bend * 1.7, period, seed);
    // Puffy: they rise steeply from the gaps and are nearly flat on top
    float body = smoothstep(-0.10, 0.34, c.x);
    float rough = texture2D(u_noise, uv * 17.0 + seed * 0.07).r - 0.5;
    return clamp(0.16 + body * (0.46 + 0.32 * c.y) + rough * (0.16 + 0.34 * body), 0.0, 1.0);
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / u_size;
    float one = sheet(uv, ${GRANULES}.0, 3.0);
    float two = sheet(uv, ${GRANULES}.0, 71.0);
    float fine = sheet(uv, ${GRANULES * 3}.0, 137.0);
    vec2 bend = texture2D(u_noise, uv * 4.0 + 0.039).rg - 0.5;
    float specks = smoothstep(0.06, 0.0, cells(uv * ${GRANULES}.0 + bend * 1.7, ${GRANULES}.0, 3.0).x)
      * smoothstep(0.50, 0.72, texture2D(u_noise, uv * 11.0).g);
    gl_FragColor = vec4(one, two, fine, specks);
  }
`

const SHARED = `
  uniform vec2 u_resolution, u_center;
  uniform float u_radius, u_time;
  uniform sampler2D u_noise;

  vec4 N(vec2 p) { return texture2D(u_noise, p); }

  // Black, ember red, orange, gold, white: how hot plasma looks
  vec3 heat(float t) {
    t = max(0.0, t);
    return vec3(1.15, 0.20, 0.018) * t + vec3(0.55, 0.50, 0.07) * t * t + vec3(0.15, 0.30, 0.26) * t * t * t;
  }
`

const CORONA_FS = `
  ${SHARED}
  uniform float u_calm;

  void main() {
    vec2 d = gl_FragCoord.xy - u_center;
    float unit = u_resolution.y;
    float up = max(0.0, (length(d) - u_radius) / unit);  // height over the edge
    float a = atan(d.x, d.y) * u_radius / unit;          // place along it
    float t = u_time;

    vec3 col = vec3(0.0052, 0.0020, 0.0028);

    // Streamers: wide where they leave the Sun, drawn out to a point
    float s = a + (N(vec2(a * 0.42 + 0.2, up * 0.22 - t * 0.0011)).g - 0.5) * 0.30 * up;
    float wide = N(vec2(s * 0.40 + 0.13, 0.27 + t * 0.0009)).r * 0.6 + N(vec2(s * 1.0, 0.61 - t * 0.0012)).g * 0.4;
    float petal = smoothstep(0.34 + up * 0.20, 0.70 + up * 0.12, wide);
    float ray = N(vec2(s * 2.6 + 0.4, 0.2 + up * 0.035 - t * 0.0016)).r * 0.6 + N(vec2(s * 7.0, 0.7 + up * 0.05 - t * 0.0026)).g * 0.4;
    float rays = smoothstep(0.28, 0.76, ray);
    // Gas drifting outwards, thin as breath
    vec2 puff = vec2(s * 1.1 + 0.3, up * 0.9 - t * 0.0065);
    float mist = N(puff + (N(puff * 0.7 + 0.5).rg - 0.5) * 0.3).r;
    float body = petal * (0.62 + 0.55 * rays) * (0.40 + 1.15 * mist);

    col += vec3(1.00, 0.46, 0.12) * exp(-up * 34.0) * 0.46;
    col += vec3(1.00, 0.33, 0.060) * exp(-up * 10.0) * (0.060 + 0.27 * body);
    col += vec3(0.95, 0.20, 0.040) * exp(-up * 4.2) * (0.012 + 0.150 * body);
    col += vec3(0.55, 0.075, 0.050) * exp(-up * 1.7) * (0.004 + 0.080 * body);

    gl_FragColor = vec4(sqrt(clamp(col, 0.0, 1.0)), 1.0);
  }
`

const SUN_FS = `
  ${SHARED}
  uniform vec2 u_pointer;
  uniform vec3 u_planet;
  uniform float u_pointerOn, u_calm;
  uniform sampler2D u_cells, u_corona, u_ground;

  /** Place along the edge, distance in from it, size */
  float spotted(vec2 q, vec3 spot, out vec2 to) {
    to = (q - spot.xy) / spot.z;
    float r = length(to), turn = atan(to.y, to.x) + spot.x * 40.0;
    // Lopsided, the way they really are
    return r * (1.0 + 0.16 * sin(turn * 2.0) + 0.10 * sin(turn * 3.0 + 1.7) + 0.05 * sin(turn * 7.0 + 0.6));
  }

  // Boiling: two sheets of cells take turns, each stretching while it shows
  float boil(vec2 p, vec2 push, float beat) {
    float one = fract(beat), two = fract(beat + 0.5);
    float first = texture2D(u_cells, p + push * (one - 0.5) + floor(beat) * 0.37).r;
    float second = texture2D(u_cells, p + push * (two - 0.5) + floor(beat + 0.5) * 0.61 + 0.2).g;
    return mix(second, first, smoothstep(0.0, 1.0, 1.0 - abs(2.0 * one - 1.0)));
  }

  void main() {
    vec2 d = gl_FragCoord.xy - u_center;
    float dist = length(d);
    float unit = u_resolution.y;
    float h = (dist - u_radius) / unit;            // height over the edge
    float a = atan(d.x, d.y) * u_radius / unit;    // place along it
    float t = u_time;
    vec3 corona = texture2D(u_corona, gl_FragCoord.xy / u_resolution).rgb;
    corona *= corona;
    vec3 col = corona;
    float cover = smoothstep(1.0, -1.5, h * unit);

    // A small scorched planet, close in: only its underside sees the Sun
    vec2 to_ = (gl_FragCoord.xy - u_planet.xy) / u_planet.z;
    float far = length(to_);
    if (far < 1.1) {
      vec2 on = vec2(to_.x * 0.31 - to_.y * 0.95, to_.x * 0.95 + to_.y * 0.31) * min(1.0, 0.998 / max(far, 0.001));
      vec4 map = texture2D(u_ground, on / 1.02 * 0.5 + 0.5);
      vec2 tilt = map.rg * 2.0 - 1.0;
      vec3 n = vec3(tilt.x * 0.31 + tilt.y * 0.95, tilt.y * 0.31 - tilt.x * 0.95, 0.0);
      n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
      vec3 light = normalize(vec3(u_center.x - u_planet.x, -u_radius * 1.1, -u_radius * 0.32));
      float lit = max(0.0, dot(n, light) + 0.04);
      vec3 rock = vec3(1.0, 0.40, 0.11) * (0.30 + 0.70 * map.b) * lit * (0.9 + 0.8 * lit);
      col = mix(col, rock + corona * 0.25, smoothstep(1.0 + 1.2 / u_planet.z, 1.0 - 1.2 / u_planet.z, far));
    }

    // A burning haze lies on the edge, thicker in some places than in others,
    // and boils up in great clouds to the left and the right
    float up = max(0.0, h), flame = 0.0;
    if (h > -0.05 && up < 0.28) {
      float slow = N(vec2(a * 0.55 + 0.1, 0.33 + t * 0.0010)).r;
      float burst = 0.5 + 0.25 * (sin(t * 0.05 + a * 1.3) + 1.0);
      float reach = 0.014 + 0.070 * smoothstep(0.40, 0.70, slow)
        + 0.150 * burst * exp(-pow((abs(a) - 0.70 + up * 0.25) / 0.13, 2.0));
      float high = up / reach;
      if (high < 1.2) {
        vec2 roll = vec2(a * 1.5, up * 1.9 - t * 0.010);
        vec2 warp = N(roll * 0.9 + 0.3).rg - 0.5;
        float smoke = N(roll + warp * 0.38).r * 0.6 + N(roll * 2.3 + warp * 0.7 + vec2(0.0, -t * 0.008)).g * 0.4;
        flame = smoothstep(0.0, 0.44, smoke - 0.30 - 0.40 * high) * exp(-high * 0.9)
          * smoothstep(-0.05, 0.0, h) * mix(1.0, 0.35, cover);
      }
    }

    if (cover > 0.0) {
      // Unroll the sphere, so that everything flattens out towards the edge
      float s = acos(clamp(dist / u_radius, 0.0, 1.0)) * u_radius / unit;
      vec2 q = vec2(a + t * 0.0012, s);
      vec2 flow = vec2(N(q * 0.8 + vec2(t * 0.0016, 0.0)).r, N(q * 0.8 - vec2(0.0, t * 0.0016)).g) - 0.5;
      vec2 w = q + flow * 0.22;
      vec4 big = N(w * 0.55 + 0.2);
      vec4 mid = N(w * 1.7 + (big.rg - 0.5) * 0.30 - vec2(0.0, t * 0.0016));
      vec4 small = N(w * 4.6 + (mid.rg - 0.5) * 0.22 + vec2(t * 0.0030, -t * 0.0022));

      vec2 p = q * 2.5 + flow * 0.16 + (mid.gr - 0.5) * 0.05;
      float beat = t * 0.055 + big.b * 1.4;
      float cell = boil(p, flow * 0.05, beat);
      // The same cells a step nearer: what faces the viewer catches more light
      float relief = cell - boil(p + vec2(0.0, 0.0040), flow * 0.05, beat);
      // Too fine to tell apart right at the edge
      float clear = smoothstep(0.0, 0.12, s);
      cell = mix(0.55, cell, clear);
      relief *= clear;
      float specks = texture2D(u_cells, p + 0.013).a * clear;

      // Great slow currents: white-hot regions, glowing web, cooler lanes
      float turbulent = big.r * 0.30 + mid.g * 0.36 + small.r * 0.34;
      float active = smoothstep(0.50, 0.66, turbulent);
      float cool = smoothstep(0.47, 0.34, turbulent);
      float web = mid.a * 0.45 + small.a * 0.55;
      web = smoothstep(0.30, 0.95, web);
      float glow = 0.30 + 0.34 * web * web + 0.40 * active - 0.20 * cool;
      glow *= 0.48 + 0.72 * cell + 0.34 * relief + 0.20 * small.b;
      glow += active * active * (0.30 * web + 0.35 * specks);

      vec2 to;
      for (int i = 0; i < 3; i++) {
        vec3 spot = i == 0 ? vec3(-0.62, 0.40, 0.090) : i == 1 ? vec3(-0.47, 0.50, 0.040) : vec3(0.72, 0.50, 0.070);
        float r_ = spotted(vec2(a, s), spot, to);
        if (r_ > 2.4) continue;
        // A dark heart, a softer ring around it, and hot shores
        float uneven = (small.r - 0.5) * 0.5 + (cell - 0.5) * 0.16;
        float ring = smoothstep(1.20, 0.80, r_ + uneven);
        float heart = smoothstep(0.70, 0.40, r_ + uneven * 0.8);
        glow += 0.30 * exp(-pow((r_ - 1.35) / 0.30, 2.0)) * (0.3 + web);
        glow = mix(glow, 0.17 + 0.20 * cell + 0.10 * small.b, ring * 0.9);
        glow = mix(glow, 0.030 + 0.035 * cell, heart);
      }

      // Looking through more gas near the edge makes it brighter
      glow *= 0.80 + 0.55 * exp(-s * 5.0);
      glow += 0.46 * exp(-s * 13.0);

      glow += u_pointerOn * exp(-dot(gl_FragCoord.xy - u_pointer, gl_FragCoord.xy - u_pointer) / (0.016 * unit * unit)) * 0.20 * cell;
      // Fade to dark at the bottom, where the page's text sits
      glow *= mix(0.40, 1.0, smoothstep(-0.24, -0.03, h));
      col = mix(corona, heat(glow), cover);
    }

    col += heat(flame * 0.95);

    // Calmer behind the page's column, so its text stays easy to read
    float column = smoothstep(0.52, 0.30, abs(d.x) / unit) * smoothstep(0.17, 0.02, h);
    col *= mix(vec3(1.0), u_calm * vec3(1.2, 0.78, 0.8), column);

    gl_FragColor = vec4(dither(filmic(col)), 1.0);
  }
`

/** The planet hangs in the free margin, or up in the corner on a phone */
function planetPlace(width: number, height: number, scale: number) {
  const margin = (width - 750 * scale) / 2
  if (margin > 170 * scale)
    return [
      width - margin * 0.46,
      height * 0.7,
      Math.min(margin * 0.15, 78 * scale),
    ]
  return [width * 0.8, height * 0.76, 30 * scale]
}

/** Matches the geometry the 2D ember layer uses */
export function sunGeometry(width: number, height: number, scale: number) {
  const rise = Math.min(height * 0.25, 200 * scale)
  const radius = Math.max(
    (width * width) / (8 * rise) + rise / 2,
    height * 0.55,
  )
  return { radius, x: width / 2, y: rise - radius }
}

export function sunScene(r: Renderer): Scene {
  const { gl } = r
  const bake = r.program(CELLS_FS)
  const corona = r.program(CORONA_FS)
  const program = r.program(SUN_FS)
  const paintPlanet = moonPainter(r)
  let cells: Target | null = null
  let planet: Target | null = null
  let soft: Target | null = null

  function prepare() {
    if (cells) return
    cells = r.target(1024, 1024, true)
    r.fill(bake, { u_size: 1024 }, { u_noise: r.noise() }, cells)
    r.mipmap(cells)
    planet = paintPlanet(512)
    // Keeps the cells crisp where they are seen at a low angle
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
    if (sharp) {
      gl.bindTexture(gl.TEXTURE_2D, cells.texture)
      gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    }
  }

  return {
    prepare,
    resize(width, height) {
      prepare()
      r.release(soft)
      soft = r.target(Math.ceil(width * SOFT), Math.ceil(height * SOFT))
    },
    draw(f) {
      if (!soft || !cells || !planet) return
      const uniforms = (width: number, height: number) => {
        const k = width / f.width
        const sun = sunGeometry(width, height, f.scale * k)
        return {
          u_resolution: [width, height],
          u_center: [sun.x, sun.y],
          u_radius: sun.radius,
          u_calm: f.width > f.height ? 0.2 : 0.4,
          u_time: f.time,
        }
      }
      r.fill(
        corona,
        uniforms(soft.width, soft.height),
        { u_noise: r.noise() },
        soft,
      )
      r.fill(
        program,
        {
          ...uniforms(f.width, f.height),
          u_pointer: f.pointer,
          u_pointerOn: f.pointerOn,
          u_planet: planetPlace(f.width, f.height, f.scale),
        },
        {
          u_noise: r.noise(),
          u_cells: cells.texture,
          u_corona: soft.texture,
          u_ground: planet.texture,
        },
      )
    },
  }
}
