import type { Renderer, Scene, Target } from './gl'
import { spacecraft } from './spacecraft'
import { seeded, starColor, starField, type Star } from './points'

/** Shape of the large galaxy: how tightly its arms wind, and how we see it */
export const WIND = 3.1
export const ANGLE = -0.62
export const TILT = 0.42
/** The painting is shown a touch larger, to leave room for the lens */
export const SHOWN = 0.985

/** Centre and radius, measured in screen heights from the middle */
export function galaxyPlace(width: number, height: number) {
  const half = width / height / 2
  return [-half * 0.755, -0.2, Math.min(half * 0.36, 0.235)]
}

export const GALAXY = `
  const float WIND = ${WIND.toFixed(2)};
  // A tilted spiral: warm bulge, blue arms, torn dust lanes on their inner edge.
  // Its brighter stars are added on top, one by one (see diskStars).
  // p lies in its disc, flat_ is how high that is on screen. It can be wound
  // less tightly, turned, and drawn with more detail for a near view.
  vec4 spiral(vec2 p, float flat_, float tilt, float wind, float spin, float near) {
    float r = length(p);
    if (r > 1.9) return vec4(0.0, 0.0, 0.0, 1.0);
    float turn = atan(p.y, p.x) - log(r + 0.05) * wind - spin;
    // Noise drawn out along the arms, the way rotation shears real clouds
    vec2 along = vec2(log(r + 0.05) * 1.3, turn / 3.14159265);
    float big = textureAt(u_noise, along * vec2(1.0, 1.0), 0.0).r;
    float mid = textureAt(u_noise, along * vec2(3.0, 2.0) + 0.3, 0.0).g;
    float fine = textureAt(u_noise, along * vec2(8.0, 5.0) + 0.6, 0.0).r;
    float feather = textureAt(u_noise, along * vec2(4.0, 3.0) + vec2(0.0, 0.5), 0.0).a;
    float torn = textureAt(u_noise, mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * p * 0.9 + 0.2, 0.0).a;
    float haze = 0.16, spread = 2.7;
    if (near > 0.0) {
      // Close up, billowing clouds and branching threads of dust instead of
      // noise that is drawn out this far. They keep still as the arms wind.
      float at = turn + log(r + 0.05) * WIND;
      vec2 q = r * vec2(cos(at), sin(at));
      vec2 fold = vec2(textureAt(u_noise, q * 0.9 + 0.11, 0.0).r, textureAt(u_noise, q * 0.9 + 0.63, 0.0).g) - 0.5;
      vec2 w = q + fold * 0.16;
      float billows = textureAt(u_noise, w * 1.7 + 0.2, 0.0).r * 0.60 + textureAt(u_noise, w * 5.3, 0.0).g * 0.27 + textureAt(u_noise, w * 15.0, 0.0).r * 0.13;
      float knots = textureAt(u_noise, w * 4.1 + 0.5, 0.0).g * 0.62 + textureAt(u_noise, w * 13.0 + 0.7, 0.0).r * 0.38;
      // Dust trails along the arms, and frays
      vec2 trail = along * vec2(4.0, 2.0) + fold * 0.34;
      float threads_ = textureAt(u_noise, trail + 0.3, 0.0).a * 0.50 + textureAt(u_noise, trail * vec2(2.0, 3.0) + 0.7, 0.0).a * 0.26 + textureAt(u_noise, w * 7.0 + 0.8, 0.0).a * 0.24;
      mid = mix(mid, billows, near * 0.85);
      fine = mix(fine, knots, near * 0.92);
      feather = mix(feather, threads_, near);
      torn = mix(torn, textureAt(u_noise, w * 2.3 + 0.35, 0.0).a * 0.7 + billows * 0.3, near);
      haze = mix(haze, 0.02 + 0.38 * smoothstep(0.30, 0.72, billows), near);
      spread = mix(spread, 2.25, near);
    }

    float wave = turn * 2.0 + (big - 0.5) * 2.6 + (mid - 0.5) * 1.1;
    float arms = pow(0.5 + 0.5 * cos(wave), 2.2);
    float disk = exp(-r * spread) * smoothstep(1.9, 0.6, r);
    float clumps = smoothstep(mix(0.30, 0.38, near), mix(0.75, 0.64, near), mid * 0.6 + fine * 0.4);
    vec3 tint = mix(vec3(1.0, 0.74, 0.52), vec3(0.36, 0.52, 1.0), smoothstep(0.04, 0.55, r + (arms - 0.5) * 0.16));
    vec3 col = tint * disk * (haze + 1.75 * arms * (0.35 + 1.0 * clumps));

    // Dust hugs the inside of each arm, with feathers reaching across
    float lane = pow(0.5 + 0.5 * cos(wave + 1.35), 5.0);
    float dust = lane * (0.55 + 1.3 * smoothstep(0.35, 0.8, mid)) + 0.95 * smoothstep(0.52, 0.85, feather * 0.6 + torn * 0.45);
    dust *= smoothstep(0.05, 0.22, r) * smoothstep(1.5, 0.7, r);
    col *= exp(-dust * vec3(1.15, 1.65, 2.1));

    // Star-forming clouds, pink with hydrogen
    float nursery = smoothstep(mix(0.62, 0.57, near), mix(0.78, 0.68, near), fine * 0.55 + mid * 0.45) * arms * smoothstep(0.12, 0.3, r) * smoothstep(1.2, 0.6, r);
    col += vec3(1.0, 0.24, 0.42) * nursery * disk * 2.4;

    float bulge = length(vec2(p.x, flat_ * 1.55 / mix(tilt, 1.0, 0.35)));
    vec3 core = vec3(1.0, 0.78, 0.54) * (exp(-bulge * 10.0) * 1.2 + exp(-bulge * 34.0) * 1.9);
    col += core * exp(-dust * vec3(0.5, 0.75, 0.95) * smoothstep(-0.02, 0.05, -flat_));
    // How much of what lies behind shows through
    return vec4(col, 1.0 - 0.75 * smoothstep(1.2, 0.2, r));
  }
`

/**
 * The Milky Way over deep space. The gas, dust and galaxies hold still, so
 * they are painted once in full detail and only composited each frame.
 */
const PAINT_FS = `
  uniform vec2 u_resolution;
  uniform sampler2D u_noise;
  uniform vec3 u_galaxy;

  float cloud(vec2 p) { return texture2D(u_noise, p).r; }

  // Detail at every size, from sweeping clouds down to single pixels
  float billow(vec2 p) {
    return cloud(p) * 0.52 + texture2D(u_noise, p * 2.7 + 0.31).g * 0.27
         + texture2D(u_noise, p * 7.1 + 0.77).r * 0.14 + texture2D(u_noise, p * 17.0 + 0.13).g * 0.07;
  }
  // Fine threads that fold around the clouds
  float threads(vec2 p, vec2 warp) {
    return texture2D(u_noise, p + warp * 0.9).a * 0.50 + texture2D(u_noise, p * 2.3 + warp * 1.7 + 0.4).a * 0.32
         + texture2D(u_noise, p * 5.9 + warp * 2.6 + 0.8).a * 0.18;
  }

  ${GALAXY}
  vec4 galaxy(vec2 p, float radius, float angle, float tilt) {
    float c = cos(angle), s = sin(angle);
    p = mat2(c, -s, s, c) * p / radius;
    return spiral(vec2(p.x, p.y / tilt), p.y, tilt, WIND, 0.0, 0.0);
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
    float fine = billow(w * 0.75 + 0.3) * 1.04;
    float finer = billow(w * 1.9 + warp);
    vec2 fold = vec2(cloud(w * 1.3 + 0.9), texture2D(u_noise, w * 1.3 + 0.2).g) - 0.5;
    float silk = threads(w * 1.05 + 0.6, fold * 0.55);
    float bulge = exp(-pow((q.x - 0.62) / 0.42, 2.0));
    float width = 0.13 + 0.10 * bulge;
    float band = exp(-pow(q.y / width, 2.0));
    float wide = exp(-pow(q.y / (width * 2.6), 2.0));

    // Starlight of the band, warmer towards the core
    vec3 light = mix(vec3(0.30, 0.33, 0.62), vec3(1.0, 0.60, 0.42), bulge * 0.85 * band);
    float wisps = texture2D(u_noise, w * vec2(1.3, 2.6) + 0.4).a;
    float clumpy = 0.12 + 1.5 * fine * fine * (0.45 + 1.1 * silk) + 0.75 * wisps * finer;
    vec3 col = light * band * (0.030 + 0.095 * bulge) * clumpy;
    col += vec3(0.15, 0.10, 0.34) * wide * (0.03 + 0.17 * fine * fine);

    // Violet and teal gas drifting off the band
    float gas = smoothstep(0.42, 0.86, cloud(w * 0.42 + 0.71) * 0.7 + finer * 0.35);
    float gas2 = smoothstep(0.46, 0.85, cloud(w * 0.36 + 0.21) * 0.75 + fine * 0.3);
    col += vec3(0.30, 0.09, 0.52) * gas * (0.03 + 0.17 * wide) * (0.25 + 1.65 * silk);
    col += vec3(0.04, 0.17, 0.32) * gas2 * (0.03 + 0.11 * wide) * (0.25 + 1.65 * threads(w * 0.8 + 0.1, -fold * 0.6));

    // Glowing hydrogen
    float knots = smoothstep(0.56, 0.80, cloud(w * 1.15 + 0.05) * 0.75 + silk * 0.28) * band;
    col += vec3(0.95, 0.17, 0.36) * knots * (0.15 + 1.5 * silk * silk) * 0.30;

    // Dust: absorbs blue first, so its edges turn brown
    float rift = texture2D(u_noise, w * vec2(0.42, 0.85) + vec2(0.4, 0.1)).a;
    float lane = exp(-pow((q.y + 0.018 + warp.y * 0.12) / (width * 0.62), 2.0));
    float thread = texture2D(u_noise, w * vec2(1.1, 2.1) + warp * 0.6 + 0.15).a;
    float dust = smoothstep(0.36, 0.84, rift * 0.62 + finer * 0.36 + thread * 0.16 + (silk - 0.5) * 0.30) * lane * 3.8;
    dust += smoothstep(0.50, 0.88, thread * 0.62 + finer * 0.34 + rift * 0.12 + (silk - 0.5) * 0.26) * wide * 1.35;
    col *= exp(-dust * vec3(0.75, 1.05, 1.3));

    // Unresolved stars: a fine powder that follows the light
    vec2 cell = floor(gl_FragCoord.xy);
    float powder = pow(hash12(cell), 26.0) * (band * 0.55 + 0.05) * exp(-dust * 0.9);
    col += mix(vec3(0.7, 0.78, 1.0), vec3(1.0, 0.86, 0.72), hash12(cell + 9.0)) * powder * 0.30;

    vec4 large = galaxy(p - u_galaxy.xy, u_galaxy.z, ${ANGLE.toFixed(3)}, ${TILT.toFixed(3)});
    col = col * large.a + large.rgb * 0.62;
    vec4 small = galaxy(p - vec2(0.435 * u_resolution.x / u_resolution.y, -0.33), u_galaxy.z * 0.24, 0.9, 0.22);
    col = col * small.a + small.rgb * 0.45;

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
    gl_FragColor = vec4(texture2D(u_painting, (uv - 0.5) * ${SHOWN} + 0.5).rgb, 1.0);
  }
`

/** Thousands of single stars, painted into the picture once */
const DUST_VS = `
  attribute vec4 a_place;  // x, y, size, share of the light
  attribute vec3 a_color;
  uniform float u_scale;
  varying vec3 v_color;
  void main() {
    float size = a_place.z * u_scale;
    float drawn = max(size, 1.0);
    v_color = a_color * a_place.w * min(1.0, size * size / (drawn * drawn));
    gl_PointSize = drawn * 3.0;
    gl_Position = vec4(a_place.xy, 0.0, 1.0);
  }
`
const DUST_FS = `
  varying vec3 v_color;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    gl_FragColor = vec4(v_color * exp(-dot(p, p) * 4.5) * smoothstep(1.0, 0.7, length(p)), 1.0);
  }
`

const wide = (random: () => number) =>
  (random() + random() + random()) / 1.5 - 1

/**
 * Sun-like stars in the bulge, blue giants along the arms. Eight numbers each:
 * place in the disc (x, y) and above it, size, light, colour.
 */
export function diskStars(random: () => number, count: number) {
  const data: number[] = []
  for (let i = 0; i < count; i++) {
    const r = Math.min(1.7, -Math.log(1 - random() * 0.985) * 0.34)
    const inArm = random() < 0.7
    // The shader's arms sit where its winding angle is 0 or half a turn
    const arm = random() < 0.5 ? 0 : Math.PI
    const a = inArm
      ? arm + Math.log(r + 0.05) * WIND + wide(random) * (1.15 - 0.3 * r)
      : random() * Math.PI * 2
    const above = wide(random) * 0.025 * Math.exp(-r)
    const young = inArm && r > 0.16
    const giant = Math.pow(random(), 9)
    const color = !young
      ? [1, 0.8, 0.6]
      : random() < 0.07
        ? [1, 0.42, 0.55]
        : random() < 0.75
          ? [0.62, 0.76, 1]
          : [1, 0.94, 0.88]
    data.push(
      Math.cos(a) * r,
      Math.sin(a) * r,
      above,
      0.42 + giant * 0.85,
      (0.16 + random() * 0.3 + giant * 0.5) *
        (young ? Math.min(1, 0.25 + r * 1.3) : r < 0.2 ? 0.2 : 0.5),
      ...color,
    )
  }
  return data
}

/** Knots of young stars strung along the arms, laid out the same way */
export function diskClusters(random: () => number, count: number) {
  const data: number[] = []
  for (let i = 0; i < count; i++) {
    const r = 0.22 + random() * 0.85
    const a =
      (i % 2) * Math.PI + Math.log(r + 0.05) * WIND + wide(random) * 0.32
    const color = random() < 0.4 ? [1, 0.55, 0.68] : [0.66, 0.8, 1]
    for (let k = 0; k < 14; k++) {
      data.push(
        Math.cos(a) * r + wide(random) * 0.022,
        Math.sin(a) * r + wide(random) * 0.022,
        0,
        0.4 + random() * 0.5,
        0.25 + random() * 0.4,
        ...color,
      )
    }
  }
  return data
}

/** The stars of the large galaxy, the same ones every time */
export function galaxyDisk(random = seeded(31415)) {
  return [...diskStars(random, 9000), ...diskClusters(random, 70)]
}

/** Every single star of the painting, where it lies on screen */
function paintedStars(width: number, height: number) {
  const random = seeded(31415)
  const aspect = width / height
  const [cx, cy, radius] = galaxyPlace(width, height)
  const c = Math.cos(ANGLE)
  const s = Math.sin(ANGLE)
  const data: number[] = []
  const disk = galaxyDisk(random)
  for (let i = 0; i < disk.length; i += 8) {
    const x = disk[i]
    const y = disk[i + 1] * TILT + disk[i + 2]
    // Out of the plane of the disc, then turned the way the shader does
    const px = (c * x - s * y) * radius + cx
    const py = (s * x + c * y) * radius + cy
    data.push((px * 2) / aspect, py * 2, ...disk.slice(i + 3, i + 8))
  }
  // A globular cluster, far off in the other corner
  const gx = aspect * 0.405
  const gy = 0.33
  for (let i = 0; i < 1500; i++) {
    const r = 0.032 * Math.pow(random(), 1.9) * (0.4 + random())
    const a = random() * Math.PI * 2
    const m = Math.pow(random(), 7)
    data.push(
      ((gx + Math.cos(a) * r) * 2) / aspect,
      (gy + Math.sin(a) * r) * 2,
      0.38 + m * 0.7,
      0.13 + random() * 0.24 + m * 0.6,
      ...(random() < 0.3 ? [1, 0.74, 0.5] : [1, 0.93, 0.84]),
    )
  }
  return new Float32Array(data)
}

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

/** Paints the sky, with its large galaxy or without */
export function skyPainter(r: Renderer) {
  const paint = r.program(PAINT_FS)
  return (width: number, height: number, galaxy: boolean) => {
    const sky = r.target(width, height)
    r.fill(
      paint,
      {
        u_resolution: [width, height],
        u_galaxy: galaxy ? galaxyPlace(width, height) : [-99, 0, 0.001],
      },
      { u_noise: r.noise() },
      sky,
    )
    return sky
  }
}

export const nightStars = (r: Renderer, lens = 1) =>
  starField(r, makeStars(), 0.3, lens)

export function starsScene(r: Renderer): Scene {
  const paint = skyPainter(r)
  const compose = r.program(COMPOSE_FS)
  const dust = r.program(DUST_FS, DUST_VS)
  const craft = spacecraft(r, false)
  const { gl } = r
  const drawStars = nightStars(r)
  let painting: Target | null = null

  return {
    resize(width, height, scale) {
      r.release(painting)
      painting = paint(width, height, true)
      const data = paintedStars(width, height)
      const buffer = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      r.into(painting, () => {
        dust.use()
        dust.set({ u_scale: scale })
        const place = dust.attrib('a_place')
        const color = dust.attrib('a_color')
        gl.enableVertexAttribArray(place)
        gl.enableVertexAttribArray(color)
        gl.vertexAttribPointer(place, 4, gl.FLOAT, false, 28, 0)
        gl.vertexAttribPointer(color, 3, gl.FLOAT, false, 28, 16)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.ONE, gl.ONE)
        gl.drawArrays(gl.POINTS, 0, data.length / 7)
        gl.disable(gl.BLEND)
        gl.disableVertexAttribArray(place)
        gl.disableVertexAttribArray(color)
      })
      gl.deleteBuffer(buffer)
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
      craft(f)
    },
  }
}
