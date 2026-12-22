import cloudsUrl from '@/assets/earth/clouds.webp?url'
import groundUrl from '@/assets/earth/ground.webp?url'
import lightsUrl from '@/assets/earth/lights.webp?url'
import type { Frame, Renderer, Target } from './gl'
import { seeded } from './points'
import { add, cross, normalize, type Vec3 } from './mesh'

/**
 * The night side of the Earth, seen from a space station by moonlight: Europe
 * and the Mediterranean, with the lights of its cities as satellites measured
 * them, its mountains, and the clouds of one real night. Where the pictures
 * come from is in public/static/earth-credits.txt.
 */

const DEGREES = Math.PI / 180
/** Height of the camera over the ground; the Earth's radius is 1 */
const HEIGHT = 0.15
const EYE: Vec3 = [0, 1 + HEIGHT, 0]
/** How far the ground moves in a second, at most */
const SPEED = 0.0007

/**
 * The pictures show a band of the Earth beside the path of the station: from
 * WEST to EAST along that path, and from NEAR to FAR to the left of it.
 */
const WEST = -36 * DEGREES
const EAST = 36 * DEGREES
const NEAR = 6.5 * DEGREES
const FAR = 27 * DEGREES
/** The way the station flies, to the right of straight ahead */
const COURSE = 80 * DEGREES
/** The station goes to and fro over this much of its path */
const SWAY = 10 * DEGREES

/** Size of the picture of the aurora, compared to the canvas */
const SOFT = 0.5
/** How much of the screen's height the Earth and its aurora can reach */
const TOP = 0.5

/** A number, written the way shaders want it */
const f = (n: number) => n.toFixed(6)
const HORIZON = Math.sqrt(EYE[1] ** 2 - 1)

const VIEW = `
  uniform vec2 u_resolution;
  uniform vec3 u_right, u_up, u_ahead;
  uniform float u_time, u_calm, u_zoom;
  const vec3 EYE = vec3(0.0, ${f(EYE[1])}, 0.0);

  // The page's column stays dark enough to read on
  float calm(vec2 pixel) {
    float x = abs(pixel.x - 0.5 * u_resolution.x) / u_resolution.y;
    return mix(1.0, u_calm, smoothstep(0.62, 0.26, x));
  }
`

const EARTH_FS = `
  ${VIEW}
  uniform vec3 u_moon;
  uniform float u_along, u_lit;
  uniform sampler2D u_noise, u_ground, u_lights, u_clouds, u_curtains;

  // Along the path of the station, and away from it to the left
  vec2 place(vec3 n) {
    const vec3 along = vec3(${f(Math.sin(COURSE))}, 0.0, ${f(Math.cos(COURSE))});
    const vec3 aside = vec3(${f(-Math.cos(COURSE))}, 0.0, ${f(Math.sin(COURSE))});
    return vec2(atan(dot(n, along), n.y) + u_along, asin(clamp(dot(n, aside), -1.0, 1.0)));
  }
  vec2 onMap(vec2 q) {
    return (q - vec2(${f(WEST)}, ${f(NEAR)})) / vec2(${f(EAST - WEST)}, ${f(FAR - NEAR)});
  }

  // Lightning, deep inside the thickest clouds
  float lightning(vec2 q) {
    vec2 cell = floor(q * 16.0);
    float beat = u_time * 0.9 + hash12(cell) * 9.0;
    float when = fract(beat);
    beat = floor(beat);
    float strike = step(0.88, hash12(cell + beat * 0.37)) * step(0.55, hash12(cell + 3.0));
    strike *= exp(-when * 7.0) * (0.6 + 0.4 * sin(when * 50.0));
    vec2 inside = fract(q * 16.0) - 0.3 - 0.4 * hash22(cell + beat);
    return strike * exp(-dot(inside, inside) * 30.0);
  }

  // The Earth at one point: ground, cities and clouds
  vec3 surface(vec3 n, vec3 ray, float shine) {
    vec2 q = place(n), map = onMap(q);
    float moon = max(0.0, dot(n, u_moon));
    float height = texture2D(u_ground, map).r;
    float lamps = texture2D(u_lights, map).r;
    float around = texture2D(u_lights, map, 2.5).r;
    float cloud = texture2D(u_clouds, map + vec2(u_time * 0.000025, 0.0)).r;

    // Sea by moonlight, with the Moon's path on the water
    vec3 light = vec3(0.0030, 0.0085, 0.0215) * (0.7 + 0.5 * moon);
    vec3 between = normalize(u_moon - ray);
    float sheen = max(0.0, dot(n, between));
    if (sheen > 0.85) {
      vec2 waves = (texture2D(u_noise, q * 31.0 + u_time * 0.002).rg - 0.5) * 0.034;
      float glint = pow(max(0.0, dot(normalize(n + vec3(waves.x, 0.0, waves.y)), between)), 300.0);
      float wind = texture2D(u_noise, q * vec2(5.0, 9.0) + 0.2).r;
      light += vec3(0.50, 0.62, 0.85) * glint * wind * 0.62 + vec3(0.032, 0.054, 0.100) * pow(sheen, 40.0);
    }
    // Land, with the mountains lit from the side
    float relief = 0.12 + 0.88 * max(0.0, height - 0.30) / 0.70;
    vec3 soil = mix(vec3(0.026, 0.036, 0.052), vec3(0.046), smoothstep(0.35, 0.8, relief));
    light = mix(light, soil * relief * sqrt(relief) * (0.9 + 2.8 * moon), smoothstep(0.03, 0.27, height));

    // Cities: gold streets with a whiter heart, and their glow in the air
    float grain = texture2D(u_noise, q * 47.0).b;
    float streets = lamps * lamps * (0.30 + 1.8 * grain);
    vec3 city = vec3(1.0, 0.56, 0.21) * streets * 1.9 + vec3(1.0, 0.86, 0.66) * streets * streets * 2.6;
    float haze = exp(-max(0.0, dot(n, -ray)) * 6.0);
    float glow = around * around * u_lit;
    light += (city * u_lit + vec3(1.0, 0.50, 0.17) * glow * 0.55) * mix(1.0, 0.55, haze);

    // Clouds, lit by the Moon from above and by the cities from below
    float thick = smoothstep(0.0, 0.62, cloud) * 0.93;
    vec3 white = vec3(0.270, 0.335, 0.460) * cloud * sqrt(cloud) * (0.45 + 0.85 * moon) + vec3(1.0, 0.60, 0.28) * glow * 0.8;
    if (cloud > 0.4) white += vec3(0.55, 0.68, 1.0) * lightning(q) * (cloud - 0.4) * 2.0;
    light = mix(light, white, thick);

    // More and more air lies in between towards the edge
    return light * mix(1.0, 0.5, haze) + vec3(0.022, 0.056, 0.135) * haze * shine;
  }

  void main() {
    vec2 at = (gl_FragCoord.xy * 2.0 - u_resolution) / u_resolution.y;
    vec3 ray = normalize(at.x * u_right + at.y * u_up + u_zoom * u_ahead);
    float b = dot(EYE, ray);
    // How far the line of sight stays above the ground. Below zero, it hits it
    float over = sqrt(max(0.0, dot(EYE, EYE) - b * b)) - 1.0;
    float pixel = ${f(HORIZON * 2)} / u_zoom / u_resolution.y;
    float cover = smoothstep(pixel, -pixel, over);
    // The Moon lights the air best on its own side
    float shine = 0.55 + 0.9 * pow(max(0.0, dot(ray, u_moon)), 3.0);

    vec3 light = vec3(0.0);
    if (cover > 0.0) {
      vec3 n = normalize(EYE + ray * (-b - sqrt(max(0.0, b * b - dot(EYE, EYE) + 1.0))));
      light = surface(n, ray, shine) * cover;
    }
    if (cover < 1.0) {
      // Air above the edge, thinner and thinner, under a faint airglow
      float up = max(0.0, over), glow = (over - 0.0230) / 0.0065;
      vec3 air = vec3(0.080, 0.180, 0.400) * exp(-up / 0.0030) * shine;
      air += vec3(0.016, 0.044, 0.120) * exp(-up / 0.0100) * shine;
      air += vec3(0.010, 0.016, 0.008) * exp(-glow * glow);
      vec3 curtains = texture2D(u_curtains, gl_FragCoord.xy / u_resolution).rgb;
      light += (air + curtains * curtains) * (1.0 - cover);
    }
    light = filmic(light * calm(gl_FragCoord.xy));
    // Hides the stars behind the Earth, and lets them fade in the air above it
    float alpha = max(cover, clamp(max(light.g, light.b), 0.0, 1.0));
    gl_FragColor = vec4(min(dither(light), alpha), alpha);
  }
`

/**
 * Curtains of aurora, as folded sheets of light standing in the air far away
 * behind the edge of the Earth. Where a fold is seen from the side there is
 * more light in a row, so it is brighter.
 */
const AURORA_VS = `
  ${VIEW}
  attribute vec4 a_sheet;  // place along it, height, which sheet, its own luck
  uniform vec2 u_aurora;
  varying vec4 v_at;
  varying float v_light;

  vec3 stand(float s, float high) {
    float t = u_time, k = a_sheet.z, luck = a_sheet.w;
    float turned = (s - 0.5) * 2.0, x = u_aurora.x + turned * u_aurora.y;
    // It sinks behind the edge of the Earth to both sides
    float z = 0.640 + 0.030 * k + 0.075 * turned * turned;
    float f = x * 11.0;
    // Slow large folds with quicker small ones on them
    z += 0.030 * sin(f * 0.62 + t * 0.050 + k * 2.1) + 0.014 * sin(f * 1.7 - t * 0.090 + k * 4.0);
    x += 0.022 * sin(f * 1.31 - t * 0.070 + k * 1.3) + 0.0075 * sin(f * 3.9 + t * 0.160 + k * 5.0);
    x += luck * 0.0030;
    float r = 1.0 + 0.0150 + high;
    return r * vec3(sin(z) * sin(x), cos(z), sin(z) * cos(x));
  }
  vec2 seen(vec3 p) {
    vec3 v = p - EYE;
    return u_zoom * vec2(dot(v, u_right), dot(v, u_up)) / dot(v, u_ahead);
  }
  void main() {
    float s = a_sheet.x, k = a_sheet.z;
    float tall = 0.150 + 0.045 * sin(s * 9.0 + u_time * 0.06 + k * 2.0);
    vec2 at = seen(stand(s, a_sheet.y * tall));
    // The closer its columns stand on the screen, the brighter
    vec2 next = seen(stand(s + 0.004, a_sheet.y * tall));
    float spread = abs(next.x - at.x) / (0.008 * u_aurora.y * 2.4);
    v_light = 1.02 / (spread + 0.70) * smoothstep(0.0, 0.55, spread) * smoothstep(0.0, 0.35, s) * smoothstep(1.0, 0.60, s);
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
    float rays = texture2D(u_noise, vec2(s * 1.6 + u_time * 0.0040 + k * 0.3, k * 0.37 + u_time * 0.0060)).r;
    float fine = texture2D(u_noise, vec2(s * 4.2 - u_time * 0.0070, k * 0.21 + u_time * 0.0090 + y * 0.015)).g;
    float stroke = smoothstep(0.30, 0.72, rays * 0.55 + fine * 0.45);
    float patches = smoothstep(0.30, 0.62, texture2D(u_noise, vec2(s * 0.6 - u_time * 0.0030, k * 0.4 + 0.1)).g);
    float reach = 0.35 + 0.65 * stroke;
    float body = smoothstep(0.0, 0.045, y) * exp(-y * 3.1 / reach) * smoothstep(1.0, 0.72, y);
    vec3 c = mix(vec3(0.20, 0.86, 0.50), vec3(0.20, 0.60, 0.64), smoothstep(0.12, 0.42, y));
    c = mix(c, vec3(0.52, 0.18, 0.62), smoothstep(0.30, 0.80, y));
    float light = v_light * body * patches * (0.30 + 0.95 * stroke) * 0.25;
    gl_FragColor = vec4(c * light * 1.5, 1.0);
  }
`

const SHEETS = 2
const LAYERS = 3
const COLUMNS = 140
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

/**
 * Which way the camera looks: just over the horizon, with the Earth a little
 * tilted. `peak` is how far below the middle of the screen the horizon is, in
 * half screen heights.
 */
function camera(yaw: number, pitch: number, zoom: number, peak: number) {
  const roll = 0.1
  const tilt = Math.acos(1 / EYE[1]) - Math.atan(peak / zoom) + pitch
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
  const earth = r.program(EARTH_FS)
  const aurora = r.program(AURORA_FS, AURORA_VS)
  const sheets = auroraSheets()
  const buffer = r.buffer(sheets)
  const ground = r.picture(groundUrl)
  const lights = r.picture(lightsUrl)
  const clouds = r.picture(cloudsUrl)
  let curtains: Target | null = null
  // When the lights came on; they are on already if they loaded beforehand
  let since = -10

  return {
    resize(width: number, height: number) {
      r.release(curtains)
      curtains = r.target(Math.ceil(width * SOFT), Math.ceil(height * SOFT))
    },
    /** `moon` is where the Moon is on the canvas, since it lights the scene */
    draw(f: Frame, moon: readonly [number, number]) {
      if (!curtains) return
      if (!ground.loaded || !lights.loaded || !clouds.loaded) since = f.time
      const wide = f.width > f.height
      const zoom = wide ? 1.7 : 1.3
      const px = (f.pointer[0] / f.width - 0.5) * f.pointerOn
      const py = (f.pointer[1] / f.height - 0.5) * f.pointerOn
      const view = camera(px * 0.012, -py * 0.008, zoom, 0.42)
      const x = (moon[0] * 2 - f.width) / f.height
      const y = (moon[1] * 2 - f.height) / f.height
      // Phones see less to the sides, so they start right in front of Italy
      const start = wide ? 0 : Math.asin((-6 * DEGREES) / SWAY)
      const uniforms = {
        ...view,
        u_zoom: zoom,
        u_resolution: [f.width, f.height],
        u_time: f.time,
        u_calm: wide ? 0.36 : 0.62,
        u_lit: Math.min(1, (f.time - since) / 1.5),
        u_along: SWAY * Math.sin(start + (f.time * SPEED) / SWAY),
        // Where the aurora stands, and how far it reaches to both sides
        u_aurora: wide ? [-0.6, 0.5] : [-0.1, 0.3],
        u_moon: normalize(
          add(
            add(add([0, 0, 0], view.u_right, x), view.u_up, y),
            view.u_ahead,
            zoom,
          ),
        ),
      }
      const u_noise = r.noise()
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
        uniforms,
        {
          u_noise,
          u_ground: ground.texture,
          u_lights: lights.texture,
          u_clouds: clouds.texture,
          u_curtains: curtains.texture,
        },
        null,
        [0, Math.ceil(f.height * TOP)],
      )
      gl.disable(gl.BLEND)
    },
  }
}
