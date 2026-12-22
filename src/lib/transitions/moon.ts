import type { Renderer, Target } from '@/lib/backgrounds/gl'
import {
  MOONLIT,
  PHASE,
  moonLight,
  moonPainter,
  moonPlacement,
  moonStars,
} from '@/lib/backgrounds/moon'
import { mix, smooth, type Act, type Size } from './act'

/**
 * The Moon itself, drawn the way the theme draws it. `u_cover` is how much of
 * the page its night hides, `u_rest` where the theme's own Moon waits and how
 * much of that is still hidden.
 */
const MOVING_FS = `
  ${MOONLIT}
  uniform vec4 u_rest;
  uniform float u_turn, u_near, u_cover, u_fade;
  void main() {
    vec2 at = gl_FragCoord.xy;
    float c = cos(u_turn), s = sin(u_turn);
    vec3 light = moonlit(at, mat2(c, -s, s, c), u_near);
    float disc = smoothstep(1.4, -1.4, distance(at, u_center) - u_radius);
    float waits = u_rest.w * smoothstep(3.2, 1.2, distance(at, u_rest.xy) / u_rest.z);
    float alpha = max(u_cover, max(waits, disc * u_fade));
    gl_FragColor = vec4(min(dither(light * alpha), alpha), alpha);
  }
`

/**
 * The page darkens over a close view of the Moon, still in its own night. The
 * sun comes up across the craters, and the Moon drifts back to its place in
 * the theme.
 */
export function moonAct(r: Renderer): Act {
  const moon = r.program(MOVING_FS)
  const paint = moonPainter(r)
  const drawStars = moonStars(r)
  let surface: Target | null = null
  const getSurface = ({ width, height, scale }: Size) =>
    (surface ??= paint(Math.max(width, height) / scale < 1000 ? 1024 : 2048))

  return {
    prepare: getSurface,
    draw(s) {
      const { width, height, scale } = s
      const rest = moonPlacement(width, height, scale)
      // Close enough to fill the page from edge to edge
      const from = { x: width * 0.5 - height * 0.1, y: height * 0.4 }
      const full = Math.hypot(width - from.x, height - from.y) * 1.06

      const back = smooth(0.42, 1.62, s.time)
      const drift = 1 + 0.05 * (1 - smooth(0, 0.9, s.time))
      // Sizes change by equal ratios, which looks like steady travel
      const radius = full * drift * Math.pow(rest.radius / full, back)
      const x = mix(from.x, rest.x, back)
      const y = mix(from.y, rest.y, back)

      const day = smooth(-0.3, 1.2, s.time)
      const landed = smooth(1.62, 1.86, s.time)
      const night = smooth(0, 1, s.veil) * (1 - smooth(0.05, 0.75, s.lift))
      r.fill(
        moon,
        {
          u_resolution: [width, height],
          u_center: [x, y],
          u_radius: radius,
          u_time: 0,
          u_light: moonLight(mix(PHASE - 1.3, PHASE, day)),
          u_rest: [rest.x, rest.y, rest.radius, s.lift > 0 ? 1 - landed : 0],
          u_turn: 0.42 * (1 - back),
          u_near: smooth(1.2, 2.6, radius / (1024 * scale)),
          u_cover: night,
          u_fade: smooth(0.1, 0.9, s.veil) * (1 - landed),
        },
        { u_surface: getSurface(s).texture, u_noise: r.noise() },
      )
      drawStars(
        {
          time: 0,
          width,
          height,
          scale,
          pointer: [width / 2, height / 2],
          pointerOn: 0,
        },
        [x, y, radius],
        night,
      )
    },
  }
}
