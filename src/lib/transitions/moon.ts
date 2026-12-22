import type { Renderer } from '@/lib/backgrounds/gl'
import { moonPlacement } from '@/lib/backgrounds/moon'
import { mix, picture, smooth, type Act } from './act'

/**
 * A total eclipse. The last bead of sunlight goes out, the corona opens around
 * the dark Moon, and the light comes back on the side the theme is lit from.
 */
const ECLIPSE = `
  uniform vec3 u_moon;         // centre and radius
  uniform float u_corona;      // how far it has opened
  uniform vec4 u_bead;         // direction, and strength

  float gap(float a, float b) { return abs(mod(a - b + 0.5 * TURN, TURN) - 0.5 * TURN); }

  // One long streamer: broad at the limb, drawn out to a point
  float streamer(float turn, float r, float at, float wide, float reach) {
    float g = gap(turn, at) / (wide * pow(r, -1.75) + 0.012);
    return exp(-g * g) * exp(-(r - 1.0) / reach);
  }

  vec4 act(vec2 p) {
    vec2 q = (p - u_moon.xy) / u_moon.z;
    float r = max(length(q), 0.0001);
    float px = 1.0 / u_moon.z;
    float turn = atan(q.y, q.x);
    float out_ = max(0.0, r - 1.0);

    vec3 light = vec3(0.0);
    if (r > 0.98) {
      // Threads follow the field: they lean a little more the higher they reach
      float bend = (noise(vec2(turn / TURN * 2.0, 0.17)).r - 0.5) * 1.1 * log(r);
      float t = turn + bend;
      float a = t / TURN, l = log(r);
      float fine = noise(vec2(a * 5.0, l * 0.10 + 0.3)).a;
      float finer = noise(vec2(a * 13.0 + 0.4, l * 0.16)).a;
      float broad = noise(vec2(a * 2.0 + 0.2, l * 0.05)).r;
      float threads = 0.50 + 0.65 * smoothstep(0.25, 0.95, fine) + 0.45 * smoothstep(0.3, 0.95, finer) * exp(-out_ * 0.9);

      float reach = mix(0.45, 1.0, u_corona);
      float arms = streamer(t, r, 0.32, 0.52, 1.30 * reach) + 0.8 * streamer(t, r, 3.62, 0.62, 1.05 * reach)
        + 0.62 * streamer(t, r, 2.55, 0.34, 1.05 * reach) + 0.55 * streamer(t, r, 5.45, 0.36, 0.95 * reach)
        + 0.30 * streamer(t, r, 1.45, 0.60, 0.42 * reach) + 0.28 * streamer(t, r, 4.62, 0.62, 0.42 * reach);
      float halo = exp(-out_ * 3.4) * (0.55 + 0.7 * broad);
      float glow = 0.055 / (1.0 + out_ * out_ * 0.55);
      float corona = (arms * 0.62 + halo * 0.75) * threads + glow;
      vec3 pearl = mix(vec3(1.0, 0.985, 0.95), vec3(0.62, 0.76, 1.0), smoothstep(0.0, 2.2, out_));
      light = pearl * corona * u_corona;
      // The thin red edge, and a few flames standing on it
      float flames = smoothstep(0.62, 0.86, noise(vec2(turn / TURN * 3.0 + 0.1, 0.61)).r);
      float rim = exp(-out_ / (0.006 + 0.022 * flames));
      light += vec3(1.0, 0.30, 0.42) * rim * (0.30 + 0.9 * flames) * u_corona;
      light += vec3(1.0, 0.97, 0.93) * exp(-out_ * 26.0) * 0.55 * u_corona;
      light = 1.0 - exp(-light * 1.55);
      light *= smoothstep(1.0 - 0.6 * px, 1.0 + 0.6 * px, r);
    }

    // Sunlight through a valley on the limb
    vec2 bead = u_bead.xy;
    float away = distance(q, bead);
    float power = u_bead.z;
    float edge = exp(-pow(gap(turn, atan(bead.y, bead.x)) / (0.10 + 0.75 * power), 2.0)) * exp(-abs(r - 1.0) / (1.3 * px + 0.012 * power));
    vec2 d = q - bead;
    float rays = 0.0;
    for (int i = 0; i < 3; i++) {
      float t = float(i) * 1.0472 + 0.35;
      vec2 n = vec2(cos(t), sin(t));
      rays += exp(-abs(dot(d, vec2(-n.y, n.x))) / (1.1 * px)) * exp(-abs(dot(d, n)) / (0.10 + 0.55 * power));
    }
    vec3 ring = vec3(1.0, 0.98, 0.94) * (edge * 1.4 + exp(-away * away / (0.0016 + 0.010 * power)) * 1.6 + rays * 0.26)
      + vec3(0.72, 0.82, 1.0) * (0.055 * power / (0.03 + away * away * 1.6));
    light += (1.0 - exp(-ring * power * 1.8)) * (1.0 - light);

    // A few stars come out in the darkened sky
    vec2 cell = floor(p / 34.0);
    vec2 luck = hash22(cell + 7.0);
    float star = length(p - (cell + 0.2 + 0.6 * luck) * 34.0);
    float m = pow(hash12(cell + 21.0), 9.0);
    float stars = smoothstep(1.5, 0.2, star / (0.6 + 0.8 * m)) * step(0.45, luck.x) * (0.16 + 0.8 * m) * step(1.0, r);

    float cover = smoothstep(0.0, 1.0, u_veil) * (1.0 - smoothstep(0.30, 0.95, u_lift));
    vec3 dusk = mix(vec3(0.010, 0.013, 0.024), vec3(0.030, 0.040, 0.075), exp(-out_ * 0.45));
    dusk = mix(vec3(0.004, 0.005, 0.009), dusk, smoothstep(1.0 - px, 1.0 + px, r));
    dusk += vec3(0.80, 0.88, 1.0) * stars * smoothstep(0.5, 1.0, u_veil);
    return over(dusk, cover, light);
  }
`

export function moonAct(r: Renderer): Act {
  const eclipse = picture(r, ECLIPSE)
  return {
    draw(s) {
      const w = s.width / s.scale
      const h = s.height / s.scale
      // It starts large in the middle and ends where the theme has its Moon
      const end = moonPlacement(w, h, 1)
      const go = smooth(0.25, 1.5, s.time)
      const big = Math.min(w, h) * 0.215
      const last = smooth(0.62, 0.05, s.time)
      const first =
        smooth(1.05, 1.42, s.time) * (1 - smooth(1.45, 1.85, s.time))
      const at = first > 0 ? 2.75 : 0.62
      eclipse(s, {
        u_moon: [
          mix(w * 0.5, end.x, go),
          mix(h * 0.54, end.y, go),
          mix(big, end.radius, go),
        ],
        u_corona: smooth(0.12, 0.95, s.time) * (1 - smooth(1.3, 1.8, s.time)),
        u_bead: [
          Math.cos(at),
          Math.sin(at),
          Math.max(last * smooth(0, 0.15, s.time), first),
          0,
        ],
      })
    },
  }
}
