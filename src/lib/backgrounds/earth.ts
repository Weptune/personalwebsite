import type { Frame, Renderer, Target } from './gl'
import { seeded } from './points'
import { add, cross, normalize, type Vec3 } from './mesh'

/**
 * The night side of the Earth, seen from a space station by moonlight: cities
 * and the roads between them, clouds, storms, the thin glowing line of the
 * air, and curtains of aurora. It is a real sphere seen in real perspective,
 * drifting by underneath.
 */

/** Height of the camera over the ground; the Earth's radius is 1 */
const HEIGHT = 0.066
const EYE: Vec3 = [0, 1 + HEIGHT, 0]
/** Focal length, in half screen heights */
const ZOOM = 1.7
/** How far the ground moves in a second */
const SPEED = 0.0011
/** Size of the repeating map, along the ground */
const MAP = 0.68

const GROUND = `
  uniform sampler2D u_noise;
  float ground(vec2 p) {
    float h = textureAt(u_noise, p * 1.0 + 0.1, 0.0).r * 0.62 + textureAt(u_noise, p * 2.0 + 0.4, 0.0).g * 0.26;
    return h + textureAt(u_noise, p * 7.0, 0.0).r * 0.12;
  }
`

/** The register of towns: three sheets of them, from few and large to many */
const TOWNS_FS = `
  ${GROUND}
  void main() {
    vec2 cell = floor(gl_FragCoord.xy);
    vec3 sheet = cell.y < 16.0 ? vec3(9.0, 3.0, 0.0) : cell.y < 48.0 ? vec3(22.0, 31.0, 16.0) : vec3(64.0, 87.0, 48.0);
    cell.y -= sheet.z;
    vec2 place = 0.15 + 0.7 * hash22(cell + sheet.y);
    float h = ground((cell + place) / sheet.x);
    // People live by the sea, and few of them in the high middle of the land
    float livable = smoothstep(0.495, 0.505, h) * mix(1.0, 0.35, smoothstep(0.53, 0.68, h));
    gl_FragColor = vec4(place, livable * pow(hash12(cell + sheet.y + 7.0), 1.8), 1.0);
  }
`

/**
 * The map, painted once and repeated. r: lights of cities and roads. g: how
 * far a place is above the sea.
 */
const MAP_FS = `
  ${GROUND}
  uniform float u_size;
  uniform sampler2D u_towns;

  // Where the towns of a sheet lie, looked up in the register: place and size
  vec3 city(vec2 cell, float period, float row) {
    cell = mod(cell, period);
    vec4 c = textureAt(u_towns, (cell + vec2(0.5, row + 0.5)) / 128.0, 0.0);
    return vec3((cell + c.xy) / period, c.z);
  }
  vec2 away(vec2 a, vec2 b) { return fract(a - b + 0.5) - 0.5; }

  // Towns of one size, and the roads from each to its neighbours
  float towns(vec2 uv, float period, float row, float reach, float road) {
    vec2 home = floor(uv * period);
    float light = 0.0, seed = row * 0.137;
    float street = textureAt(u_noise, uv * 23.0 + seed, 0.0).a * 0.6 + textureAt(u_noise, uv * 47.0, 0.0).a * 0.4;
    float block = textureAt(u_noise, uv * 61.0 + 0.3, 0.0).b;
    vec2 bend = (textureAt(u_noise, uv * 9.0, 0.0).rg - 0.5) * 0.5 / period;
    vec2 wander = ((textureAt(u_noise, uv * 3.0 + seed, 0.0).rg - 0.5) * 0.7 + (textureAt(u_noise, uv * 11.0 + seed, 0.0).rg - 0.5) * 0.25) / period;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 cell = home + vec2(float(x), float(y));
      vec3 c = city(cell, period, row);
      if (c.z < 0.02) continue;
      vec2 to = away(uv, c.xy);
      float r = length(to + bend) * period / (reach * (0.25 + 0.75 * c.z));
      light += c.z * (exp(-r * r * 14.0) * (0.45 + 0.7 * block) + exp(-r * 2.7) * 0.80 * smoothstep(0.46, 0.90, street));
      if (road > 0.0) for (int k = 0; k < 2; k++) {
        vec3 d = city(cell + (k == 0 ? vec2(1.0, 0.0) : vec2(0.0, 1.0)), period, row);
        if (d.z < 0.05) continue;
        vec2 leg = away(d.xy, c.xy), from = to + wander;
        float along = clamp(dot(from, leg) / dot(leg, leg), 0.0, 1.0);
        float off = length(from - leg * along) * u_size;
        light += road * min(c.z, d.z) * exp(-off * off * 0.8) * (0.25 + 1.1 * block);
      }
    }
    return light;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / u_size;
    float h = ground(uv);
    float light = 0.0;
    if (h > 0.492) {
      light = towns(uv, 9.0, 0.0, 0.50, 0.8) + towns(uv, 22.0, 16.0, 0.50, 0.55) * 0.95 + towns(uv, 64.0, 48.0, 0.50, 0.0);
      light *= smoothstep(0.492, 0.50, h);
    }
    gl_FragColor = vec4(clamp(light * 0.85, 0.0, 1.0), clamp((h - 0.5) * 2.5 + 0.5, 0.0, 1.0), 0.0, 1.0);
  }
`

/** Size of the soft picture compared to the canvas: clouds and aurora */
const SOFT = 0.5
/** How much of the screen's height the Earth and its aurora can reach */
const TOP = 0.56

const VIEW = `
  uniform vec2 u_resolution;
  uniform vec3 u_right, u_up, u_ahead;
  uniform float u_time, u_calm;
  const vec3 EYE = vec3(0.0, ${EYE[1].toFixed(5)}, 0.0);
  const float ZOOM = ${ZOOM.toFixed(3)};
  // A pixel at the distance of the horizon, times the number of rows
  const float PIXEL = ${((Math.sqrt(EYE[1] ** 2 - 1) * 2) / ZOOM).toFixed(5)};

  // The page's column stays dark enough to read on
  float calm(vec2 pixel) {
    float x = abs(pixel.x - 0.5 * u_resolution.x) / u_resolution.y;
    return mix(1.0, u_calm, smoothstep(0.56, 0.26, x));
  }
`

const EARTH = `
  ${VIEW}
  uniform sampler2D u_noise, u_map;
  vec4 N(vec2 p) { return texture2D(u_noise, p); }

  vec3 look(vec2 pixel) {
    vec2 at = (pixel * 2.0 - u_resolution) / u_resolution.y;
    return normalize(at.x * u_right + at.y * u_up + ZOOM * u_ahead);
  }
  // The point of the ground that a line of sight hits first
  vec3 hit(vec3 ray, float b) {
    return normalize(EYE + ray * (-b - sqrt(max(0.0, b * b - dot(EYE, EYE) + 1.0))));
  }
  // Across the way the station flies, and along it
  vec2 place(vec3 n) {
    return vec2(asin(clamp(n.x, -1.0, 1.0)), atan(n.z, n.y) + u_time * ${SPEED.toFixed(5)});
  }
  vec2 onMap(vec2 q) {
    return mat2(0.829, 0.559, -0.559, 0.829) * q / ${MAP.toFixed(3)} + vec2(0.6, 0.5);
  }
`

/**
 * What is soft: sea, land and clouds, without the lights. The alpha channel
 * holds how much of the ground the clouds hide.
 */
const SOFT_FS = `
  ${EARTH}
  uniform vec3 u_moon;
  uniform vec2 u_aurora;

  float clouds(vec2 p, vec2 drift) {
    vec2 bend = N(p * 0.42 + drift * 0.3).rg - 0.5;
    vec2 q = p + bend * 0.62;
    float broad = N(q * 0.62 + drift * 0.4).g;
    float lumps = N(q * 2.1 + bend * 0.5 + drift).r;
    vec2 curl = N(q * 1.3 + 0.7).gr - 0.5;
    float fine = N(q * 6.1 + curl * 0.8 - drift).b * 0.6 + N(q * 15.0 + curl * 1.6 - drift * 2.0).b * 0.4;
    return broad * 0.52 + lumps * 0.30 + fine * 0.19;
  }

  void main() {
    gl_FragColor = vec4(0.0);
    vec3 ray = look(gl_FragCoord.xy);
    float b = dot(EYE, ray);
    // A little past the edge as well, since this picture is a coarse one
    if (sqrt(max(0.0, dot(EYE, EYE) - b * b)) - 1.0 > 4.0 * PIXEL / u_resolution.y) return;
    vec3 n = hit(ray, b);
    vec2 q = place(n), uv = onMap(q);
    float graze = max(0.03, dot(n, -ray));
    // Coasts blur where they are too far away to draw
    float blur = mix(0.085, 0.014, smoothstep(0.06, 0.36, graze));
    float land = smoothstep(0.5 - blur, 0.5 + blur, texture2D(u_map, uv).g);
    float moon = max(0.0, dot(n, u_moon));

    // Sea and land by moonlight, and the Moon's path on the water
    vec3 ground = mix(vec3(0.0035, 0.0080, 0.0190), vec3(0.0075, 0.0105, 0.0140) * (0.5 + N(uv * 11.0).r), land);
    vec2 waves = (N(uv * 19.0 + u_time * 0.002).rg - 0.5) * 0.035;
    vec3 half_ = normalize(u_moon - ray);
    float gleam = pow(max(0.0, dot(normalize(n + vec3(waves.x, 0.0, waves.y)), half_)), 260.0);
    float broad = pow(max(0.0, dot(n, half_)), 34.0);
    ground += (1.0 - land) * (vec3(0.50, 0.62, 0.85) * gleam * 0.55 + vec3(0.030, 0.050, 0.095) * broad);

    // Clouds, lit from the side the Moon is on, and from below by the cities
    float halo = texture2D(u_map, uv, 4.0).r;
    vec2 drift = vec2(u_time * 0.0004, u_time * 0.0002);
    vec2 p = q * 1.75 + 0.35;
    float c = clouds(p, drift);
    vec2 toMoon = normalize(u_moon.xz - n.xz * moon) * 0.016;
    float shade = clamp(0.5 + (c - clouds(p + toMoon, drift)) * 7.5, 0.0, 1.35);
    float thick = smoothstep(0.485, 0.620, c);
    vec3 white = vec3(0.190, 0.240, 0.345) * (0.08 + shade * shade) * (0.35 + 0.95 * moon);
    white += vec3(1.0, 0.55, 0.22) * halo * 0.34;

    // Storms flicker inside the thickest clouds
    vec2 cell = floor(q * 9.0);
    float beat = u_time * 1.4 + hash12(cell) * 9.0;
    float when = fract(beat);
    beat = floor(beat);
    float strike = step(0.90, hash12(cell + beat * 0.37)) * step(0.55, hash12(cell + 3.0));
    strike *= exp(-when * 7.0) * (0.55 + 0.45 * sin(when * 60.0));
    vec2 inside = fract(q * 9.0) - 0.3 - 0.4 * hash22(cell + beat);
    white += vec3(0.62, 0.72, 1.0) * strike * exp(-dot(inside, inside) * 26.0) * 1.3 * smoothstep(0.52, 0.66, c);

    vec3 scene = mix(ground, white, thick * 0.95) + vec3(1.0, 0.52, 0.20) * halo * 0.045;
    // The aurora shines down on what is below it
    vec2 under = (vec2(q.x, atan(n.z, n.y)) - vec2(u_aurora.x, 0.265)) / vec2(u_aurora.y, 0.050);
    scene += vec3(0.035, 0.200, 0.085) * exp(-dot(under, under)) * (0.16 + 0.55 * thick);
    // More and more air lies in between towards the edge
    float air = exp(-graze * 7.5);
    scene = scene * mix(1.0, 0.45, air) + vec3(0.020, 0.048, 0.115) * air * (0.55 + 0.9 * pow(max(0.0, dot(ray, u_moon)), 3.0));
    gl_FragColor = vec4(sqrt(min(scene, 1.0)), thick);
  }
`

/** What is crisp: the lights of the cities and the thin air over the edge */
const EARTH_FS = `
  ${EARTH}
  uniform vec3 u_moon;
  uniform sampler2D u_soft, u_curtains;

  void main() {
    vec3 ray = look(gl_FragCoord.xy);
    float b = dot(EYE, ray);
    float over = sqrt(max(0.0, dot(EYE, EYE) - b * b)) - 1.0;  // over the ground
    float pixel = PIXEL / u_resolution.y;
    float cover = smoothstep(pixel, -pixel, over);
    vec4 soft = texture2D(u_soft, gl_FragCoord.xy / u_resolution);
    vec3 curtains = texture2D(u_curtains, gl_FragCoord.xy / u_resolution).rgb;

    // Air above the edge: blue by moonlight, then the green line of the airglow
    float up = max(0.0, over);
    float shine = 0.55 + 0.9 * pow(max(0.0, dot(ray, u_moon)), 3.0);
    vec3 air = vec3(0.060, 0.140, 0.330) * exp(-up / 0.0017) * 1.10 * shine;
    air += vec3(0.014, 0.038, 0.105) * exp(-up / 0.0062) * shine;
    air += vec3(0.070, 0.105, 0.040) * exp(-pow((over - 0.0148) / 0.0015, 2.0)) * 0.34;
    air += vec3(0.030, 0.012, 0.014) * exp(-pow((over - 0.0230) / 0.0080, 2.0)) * 0.30;

    vec3 light = curtains * curtains + mix(air, soft.rgb * soft.rgb, cover);
    if (cover > 0.0) {
      vec3 n = hit(ray, b);
      vec2 uv = onMap(place(n));
      // Gold streets with a whiter heart
      float lit = texture2D(u_map, uv).r;
      float grain = N(uv * 27.0).b * 0.55 + N(uv * 58.0 + 0.3).b * 0.45;
      float lamps = lit * (0.40 + 2.2 * grain * grain);
      vec3 city = vec3(1.0, 0.54, 0.18) * lamps * 1.25 + vec3(1.0, 0.84, 0.58) * lamps * lamps * 1.7;
      float haze = mix(1.0, 0.45, exp(-max(0.03, dot(n, -ray)) * 7.5));
      light += city * haze * (1.0 - 0.86 * soft.a) * cover;
    }
    light = filmic(light * calm(gl_FragCoord.xy));
    // Hides the stars behind the Earth, and lets them fade in the air above it
    float alpha = max(cover, clamp(max(light.g, light.b), 0.0, 1.0));
    gl_FragColor = vec4(min(dither(light), alpha), alpha);
  }
`

/**
 * Curtains of aurora, as folded sheets of light standing in the air. Where a
 * fold is seen from the side there is more light in a row, so it is brighter.
 */
const AURORA_VS = `
  ${VIEW}
  attribute vec4 a_sheet;  // place along it, height, which sheet, its own luck
  uniform vec2 u_aurora;
  varying vec4 v_at;
  varying float v_light;

  vec3 stand(float s, float high) {
    float t = u_time, k = a_sheet.z, luck = a_sheet.w;
    float x = u_aurora.x + (s - 0.5) * 2.0 * u_aurora.y;
    float z = 0.215 + 0.045 * k + 0.05 * (s - 0.5);
    float f = x * 15.0;
    // Slow large folds with quicker small ones on them
    z += 0.036 * sin(f * 0.62 + t * 0.050 + k * 2.1) + 0.020 * sin(f * 1.7 - t * 0.090 + k * 4.0);
    x += 0.022 * sin(f * 1.31 - t * 0.070 + k * 1.3) + 0.0085 * sin(f * 3.9 + t * 0.160 + k * 5.0);
    z += 0.0040 * sin(f * 7.3 + t * 0.31 + k * 3.0);
    x += luck * 0.0022;
    z += luck * 0.0030;
    float r = 1.0 + 0.0150 + high;
    return r * vec3(sin(x), cos(x) * cos(z), cos(x) * sin(z));
  }
  vec2 seen(vec3 p) {
    vec3 v = p - EYE;
    return ZOOM * vec2(dot(v, u_right), dot(v, u_up)) / dot(v, u_ahead);
  }
  void main() {
    float s = a_sheet.x, k = a_sheet.z;
    float tall = 0.066 + 0.020 * sin(s * 11.0 + u_time * 0.06 + k * 2.0);
    vec2 at = seen(stand(s, a_sheet.y * tall));
    // The closer its columns stand on the screen, the brighter
    vec2 next = seen(stand(s + 0.004, a_sheet.y * tall));
    float spread = abs(next.x - at.x) / (0.008 * u_aurora.y * 5.2);
    v_light = 1.02 / (spread + 0.70) * smoothstep(0.0, 0.55, spread) * smoothstep(0.0, 0.16, s) * smoothstep(1.0, 0.80, s);
    v_at = vec4(s, a_sheet.y, k, a_sheet.w);
    gl_Position = vec4(at * vec2(u_resolution.y / u_resolution.x, 1.0), 0.0, 1.0);
  }
`
const AURORA_FS = `
  ${VIEW}
  uniform sampler2D u_noise;
  varying vec4 v_at;
  varying float v_light;
  void main() {
    float s = v_at.x, y = v_at.y, k = v_at.z;
    // Rays: fine upright strokes that wander along the sheet
    float rays = texture2D(u_noise, vec2(s * 3.1 + u_time * 0.0040 + k * 0.3, k * 0.37 + u_time * 0.0060)).r;
    float fine = texture2D(u_noise, vec2(s * 8.0 - u_time * 0.0070, k * 0.21 + u_time * 0.0090 + y * 0.015)).g;
    float stroke = smoothstep(0.30, 0.72, rays * 0.55 + fine * 0.45);
    float patches = smoothstep(0.30, 0.62, texture2D(u_noise, vec2(s * 0.8 - u_time * 0.0030, k * 0.4 + 0.1)).g);
    float reach = 0.35 + 0.65 * stroke;
    float body = smoothstep(0.0, 0.045, y) * exp(-y * 3.1 / reach) * smoothstep(1.0, 0.72, y);
    vec3 c = mix(vec3(0.20, 0.86, 0.50), vec3(0.20, 0.60, 0.64), smoothstep(0.08, 0.38, y));
    c = mix(c, vec3(0.52, 0.18, 0.62), smoothstep(0.26, 0.80, y));
    c += vec3(0.25, 0.25, 0.10) * smoothstep(0.12, 0.02, y);
    float light = v_light * body * patches * (0.30 + 0.95 * stroke) * 0.25;
    gl_FragColor = vec4(c * light * 1.5, 1.0);
  }
`

const SHEETS = 3
const LAYERS = 3
const COLUMNS = 200
const ROWS = 3

function auroraSheets() {
  const random = seeded(77)
  const points: number[] = []
  for (let k = 0; k < SHEETS; k++) {
    for (let layer = 0; layer < LAYERS; layer++) {
      const luck = (layer - (LAYERS - 1) / 2 + random() * 0.4) / 1.1
      for (let row = 0; row < ROWS; row++) {
        const low = Math.pow(row / ROWS, 1.6)
        const high = Math.pow((row + 1) / ROWS, 1.6)
        for (let i = 0; i <= COLUMNS; i++) {
          const s = i / COLUMNS
          // Strips are joined by triangles without any area
          if (i === 0) points.push(s, low, k, luck)
          points.push(s, low, k, luck, s, high, k, luck)
          if (i === COLUMNS) points.push(s, high, k, luck)
        }
      }
    }
  }
  return new Float32Array(points)
}

const turn = (a: Vec3, b: Vec3, angle: number): Vec3 =>
  add(add([0, 0, 0], a, Math.cos(angle)), b, Math.sin(angle))

/** Which way the camera looks: just over the horizon, with the Earth tilted */
function camera(yaw: number, pitch: number) {
  const roll = 0.188
  const tilt = 0.052 + pitch
  const level = turn([0, 0, 1], [1, 0, 0], yaw)
  const ahead = turn(level, [0, -1, 0], tilt)
  const side = normalize(cross([0, 1, 0], ahead))
  const top = cross(ahead, side)
  return {
    u_ahead: ahead,
    u_right: turn(side, top, roll),
    u_up: turn(top, side, -roll),
  }
}

export function earthView(r: Renderer) {
  const { gl } = r
  const register = r.program(TOWNS_FS)
  const paint = r.program(MAP_FS)
  const softly = r.program(SOFT_FS)
  const earth = r.program(EARTH_FS)
  const aurora = r.program(AURORA_FS, AURORA_VS)
  const sheets = auroraSheets()
  const buffer = r.buffer(sheets)
  let map: Target | null = null
  let soft: Target | null = null
  let curtains: Target | null = null

  function prepare(size: number) {
    if (map?.width === size) return
    r.release(map)
    map = r.target(size, size, true)
    const towns = r.target(128, 128)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    const u_noise = r.noise()
    r.fill(register, {}, { u_noise }, towns)
    r.fill(paint, { u_size: size }, { u_noise, u_towns: towns.texture }, map)
    r.release(towns)
    r.mipmap(map)
    // Keeps lights crisp towards the horizon, where the map is seen edge on
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
    if (sharp) {
      gl.bindTexture(gl.TEXTURE_2D, map.texture)
      gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)
    }
  }

  return {
    prepare(width: number, height: number) {
      prepare(Math.max(width, height) > 1400 ? 2048 : 1024)
    },
    resize(width: number, height: number) {
      this.prepare(width, height)
      r.release(soft)
      r.release(curtains)
      soft = r.target(Math.ceil(width * SOFT), Math.ceil(height * SOFT))
      curtains = r.target(soft.width, soft.height)
    },
    /** `moon` is where the Moon is on the canvas, since it lights the scene */
    draw(f: Frame, moon: readonly [number, number]) {
      if (!map || !soft || !curtains) return
      const wide = f.width > f.height
      const px = (f.pointer[0] / f.width - 0.5) * f.pointerOn
      const py = (f.pointer[1] / f.height - 0.5) * f.pointerOn
      const view = camera(px * 0.012, -py * 0.008)
      const x = (moon[0] * 2 - f.width) / f.height
      const y = (moon[1] * 2 - f.height) / f.height
      const uniforms = {
        ...view,
        u_resolution: [soft.width, soft.height],
        u_time: f.time,
        u_calm: wide ? 0.34 : 0.62,
        // Where the aurora stands, and how far it reaches to both sides
        u_aurora: wide ? [-0.17, 0.27] : [-0.03, 0.2],
        u_moon: normalize(
          add(
            add(add([0, 0, 0], view.u_right, x), view.u_up, y),
            view.u_ahead,
            ZOOM,
          ),
        ),
      }
      const u_noise = r.noise()
      const u_map = map.texture
      const rows = (height: number) => [0, Math.ceil(height * TOP)] as const
      r.fill(softly, uniforms, { u_noise, u_map }, soft, rows(soft.height))

      gl.bindFramebuffer(gl.FRAMEBUFFER, curtains.framebuffer)
      gl.viewport(0, 0, curtains.width, curtains.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR)
      aurora.use()
      aurora.set(uniforms)
      r.bindTextures(aurora, { u_noise })
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      const at = aurora.attrib('a_sheet')
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, sheets.length / 4)
      gl.disableVertexAttribArray(at)

      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      r.fill(
        earth,
        { ...uniforms, u_resolution: [f.width, f.height] },
        {
          u_noise,
          u_map,
          u_soft: soft.texture,
          u_curtains: curtains.texture,
        },
        null,
        rows(f.height),
      )
      gl.disable(gl.BLEND)
    },
  }
}
