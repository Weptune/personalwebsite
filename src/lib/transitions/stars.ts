import type { Renderer, Target } from '@/lib/backgrounds/gl'
import { seeded } from '@/lib/backgrounds/points'
import {
  ANGLE,
  GALAXY,
  SHOWN,
  TILT,
  WIND,
  diskClusters,
  diskStars,
  galaxyDisk,
  galaxyPlace,
  nightStars,
  skyPainter,
} from '@/lib/backgrounds/stars'
import { mix, smooth, type Act, type Size } from './act'

/** Stars that are only there close up, on top of the theme's own */
const MORE_STARS = 22000

/** How the disc is seen: shared by its gas and its stars */
const VIEW = `
  uniform vec2 u_resolution;
  uniform vec4 u_place;  // centre, radius, and how strong the perspective is
  uniform vec4 u_pose;   // cosine and sine of its roll, tilt, turn
  uniform float u_wind;
`

/** The gas and dust of the theme's galaxy, from any side */
const GAS_FS = `
  ${VIEW}
  uniform vec4 u_rest;   // where the theme's galaxy waits, and how hidden it is
  uniform float u_near, u_glow, u_dark, u_cover, u_fade;
  uniform sampler2D u_noise, u_sky;
  ${GALAXY}
  const vec3 REST = vec3(${[Math.cos(ANGLE), Math.sin(ANGLE), TILT].map((n) => n.toFixed(5))});

  // The light that filmic turned into this colour
  vec3 unfilmic(vec3 c) {
    vec3 y = pow(c, vec3(2.2));
    vec3 a = 2.51 - 2.43 * y, b = 0.03 - 0.59 * y;
    return (sqrt(b * b + 0.56 * a * y) - b) / (2.0 * a);
  }

  void main() {
    vec2 at = gl_FragCoord.xy;
    vec2 p = (at - u_place.xy) / u_place.z;
    p = mat2(u_pose.x, -u_pose.y, u_pose.y, u_pose.x) * p;
    float slant = u_pose.z - u_place.w * p.y;
    vec4 disk = vec4(0.0, 0.0, 0.0, 1.0);
    if (slant > 0.02) {
      float y = p.y / slant;
      disk = spiral(vec2(p.x * (1.0 + u_place.w * y), y), p.y, u_pose.z, u_wind, u_pose.w, u_near);
    }
    vec3 sky = unfilmic(texture2D(u_sky, (at / u_resolution - 0.5) * ${SHOWN} + 0.5).rgb) * u_dark;
    vec3 col = filmic(sky * mix(1.0, disk.a, u_glow) + disk.rgb * 0.62 * 1.15 * u_glow);

    // The part of the theme that shows the same galaxy is kept back
    vec2 q = (at - u_rest.xy) / u_rest.z;
    q = mat2(REST.x, -REST.y, REST.y, REST.x) * q / vec2(1.0, REST.z);
    float solid = max(u_cover, u_rest.w * smoothstep(1.7, 0.9, length(q)));
    float glow = max(disk.r, max(disk.g, disk.b)) * u_glow;
    float alpha = max(solid, u_fade * smoothstep(0.004, 0.05, glow));
    gl_FragColor = vec4(min(dither(col * alpha), alpha), alpha);
  }
`

const STARS_VS = `
  attribute vec4 a_place;  // distance from the core, angle, height, when it comes
  attribute vec3 a_look;   // size, light, and 1 if it is only there close up
  attribute vec3 a_color;
  ${VIEW}
  uniform float u_scale, u_near, u_gather, u_light;
  varying vec3 v_color;
  void main() {
    // Each star falls in from farther out, along the way the disc turns
    float late = a_place.w * 0.4;
    float left = 1.0 - smoothstep(late, late + 0.6, u_gather);
    float r = a_place.x + left * (0.35 + 1.1 * a_place.w);
    float turn = a_place.y + log(a_place.x + 0.05) * u_wind + u_pose.w + left * 1.3;
    vec2 p = vec2(cos(turn), sin(turn)) * r;
    float deep = max(1.0 + u_place.w * p.y, 0.05);
    vec2 on = vec2(p.x, p.y * u_pose.z + a_place.z * (1.0 + left * 14.0)) / deep;
    on = mat2(u_pose.x, u_pose.y, -u_pose.y, u_pose.x) * on * u_place.z + u_place.xy;

    float size = a_look.x * u_scale * mix(1.0, 1.15 + 0.9 * a_look.y, u_near) / mix(1.0, deep, 0.7);
    float drawn = max(size, 1.0);
    v_color = a_color * a_look.y * mix(1.0, 1.9, u_near) * mix(1.0, u_near, a_look.z)
      * min(1.0, size * size / (drawn * drawn)) * u_light;
    gl_PointSize = drawn * 3.0;
    gl_Position = vec4(on / u_resolution * 2.0 - 1.0, 0.0, 1.0);
  }
`
const STARS_FS = `
  varying vec3 v_color;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    vec3 c = v_color * exp(-dot(p, p) * 4.5) * smoothstep(1.0, 0.7, length(p));
    gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
  }
`

function starBuffer(r: Renderer) {
  const random = seeded(815)
  const own = galaxyDisk()
  const all = [
    ...own,
    ...diskStars(random, MORE_STARS),
    ...diskClusters(random, 160),
  ]
  const data = new Float32Array((all.length / 8) * 10)
  for (let i = 0, o = 0; i < all.length; i += 8, o += 10) {
    const from = Math.hypot(all[i], all[i + 1])
    data[o] = from
    data[o + 1] = Math.atan2(all[i + 1], all[i]) - Math.log(from + 0.05) * WIND
    data[o + 2] = all[i + 2]
    data[o + 3] = random()
    data[o + 4] = all[i + 3]
    data[o + 5] = all[i + 4]
    data[o + 6] = i < own.length ? 0 : 1
    data.set(all.slice(i + 5, i + 8), o + 7)
  }
  return { buffer: r.buffer(data), count: data.length / 10 }
}

/**
 * The theme's own galaxy comes together. Its stars fall in from all over the
 * page, wind up into two arms around the core, and the whole of it drifts off
 * to its place in the theme.
 */
export function starsAct(r: Renderer): Act {
  const { gl } = r
  const gas = r.program(GAS_FS)
  const stars = r.program(STARS_FS, STARS_VS)
  const { buffer, count } = starBuffer(r)
  const layout = [
    ['a_place', 4, 0],
    ['a_look', 3, 16],
    ['a_color', 3, 28],
  ] as const
  const drawNight = nightStars(r, 0)
  const paint = skyPainter(r)
  let sky: Target | null = null
  let painted = ''

  /** The theme's sky behind it, painted once for each size of window */
  function getSky({ width, height, scale }: Size) {
    const w = width / scale
    const h = height / scale
    const size = `${Math.round(w)} ${Math.round(h)}`
    if (sky && painted === size) return sky
    r.release(sky)
    painted = size
    const fine = Math.max(1, Math.min(2, 1600 / Math.max(w, h)))
    return (sky = paint(Math.round(w * fine), Math.round(h * fine), false))
  }

  return {
    prepare: getSky,
    draw(s) {
      const { width, height, scale } = s
      const [gx, gy, size] = galaxyPlace(width, height)
      const rest = {
        x: width / 2 + (gx * height) / SHOWN,
        y: height / 2 + (gy * height) / SHOWN,
        radius: (size * height) / SHOWN,
      }
      // Close enough for its arms to reach the edges of the page
      const tall = height > width
      const full = tall ? height * 0.5 : Math.max(width * 0.5, height * 0.8)

      const back = smooth(0.66, 1.62, s.time)
      const radius = full * Math.pow(rest.radius / full, back)
      const near = smooth(1.15, 2.6, radius / rest.radius) * (1 - back)
      const spun = 1 - smooth(-0.25, 1.62, s.time)
      const roll = ANGLE + (tall ? -0.75 : 0.42) * (1 - back)
      const landed = smooth(1.62, 1.86, s.time)
      const night = smooth(0, 1, s.veil) * (1 - smooth(0.05, 0.75, s.lift))

      const view = {
        u_resolution: [width, height],
        u_place: [
          mix(width * 0.5, rest.x, back),
          mix(height * 0.5, rest.y, back),
          radius,
          0.34 * (1 - back),
        ],
        u_pose: [
          Math.cos(roll),
          Math.sin(roll),
          mix(0.66, TILT, back),
          2.1 * spun,
        ],
        u_wind: WIND - 1.5 * spun,
        u_near: near,
      }
      r.fill(
        gas,
        {
          ...view,
          u_rest: [rest.x, rest.y, rest.radius, s.lift > 0 ? 1 - landed : 0],
          u_glow: smooth(0.12, 0.85, s.time),
          u_dark: mix(0.3, 1, smooth(0.5, 1.5, s.time)),
          u_cover: night,
          u_fade: 1 - landed,
        },
        { u_noise: r.noise(), u_sky: getSky(s).texture },
      )

      drawNight(
        {
          time: 0,
          width,
          height,
          scale,
          pointer: [width / 2, height / 2],
          pointerOn: 0,
        },
        [0, 0, 0],
        night,
      )

      gl.viewport(0, 0, width, height)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      stars.use()
      stars.set({
        ...view,
        u_scale: scale,
        u_gather: smooth(-0.15, 1.05, s.time),
        u_light: smooth(0, 0.35, s.time) * (1 - landed),
      })
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      for (const [name, size, offset] of layout) {
        const at = stars.attrib(name)
        gl.enableVertexAttribArray(at)
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, 40, offset)
      }
      gl.drawArrays(gl.POINTS, 0, count)
      for (const [name] of layout)
        gl.disableVertexAttribArray(stars.attrib(name))
      gl.disable(gl.BLEND)
    },
  }
}
