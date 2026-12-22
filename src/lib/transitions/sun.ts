import type { Renderer } from '@/lib/backgrounds/gl'
import { sunGeometry } from '@/lib/backgrounds/sun'
import { picture, smooth, type Act } from './act'

/**
 * Sunrise seen from orbit: a thread of light runs along the curve of a dark
 * planet, the air above it catches fire in layers, and the Sun comes up.
 */
const SUNRISE = `
  uniform vec3 u_limb;     // centre and radius of the curve
  uniform float u_spread;  // how far the light has run along it
  uniform float u_rise;    // how far the Sun is up
  uniform float u_dim, u_disc;

  vec4 act(vec2 p) {
    vec2 way = p - u_limb.xy;
    float r = length(way);
    float d = r - u_limb.z;                      // CSS pixels above the edge
    float s = atan(way.x, way.y) * u_limb.z;     // along it, from the top
    float half_ = 0.5 * u_size.x;
    float k = s / half_;
    vec2 sun = vec2(u_limb.x, u_limb.y + u_limb.z + mix(-0.020, 0.017, u_rise) * min(u_size.x, u_size.y));
    float unit = min(u_size.x, u_size.y);
    vec2 to = p - sun;
    float near = length(to);

    // Light along the edge falls off away from the Sun
    float run = exp(-pow(abs(k) / (0.06 + 1.05 * u_spread), 1.7));
    float up = max(d, 0.0);

    vec3 light = vec3(0.0);
    // Layers of air: white gold at the ground, then orange, red, and thin blue
    float haze = noise(vec2(s / 2600.0, up / 420.0)).r;
    float layer = up * (0.92 + 0.35 * haze);
    vec3 air = vec3(1.0, 0.90, 0.68) * exp(-layer / 3.2) * 1.15;
    air += vec3(1.0, 0.56, 0.17) * exp(-layer / 13.0) * 0.72;
    air += vec3(0.86, 0.22, 0.05) * exp(-layer / 40.0) * 0.42;
    air += vec3(0.30, 0.055, 0.045) * exp(-layer / 130.0) * 0.42;
    air += vec3(0.10, 0.23, 0.40) * exp(-pow((layer - 30.0) / 15.0, 2.0)) * 0.34 * smoothstep(0.12, 0.75, abs(k));
    // Thin sheets of cloud lie edge-on in it
    float sheets = noise(vec2(s / 900.0 + 0.2, up / 46.0)).g;
    air *= 1.0 - 0.42 * smoothstep(0.52, 0.72, sheets) * smoothstep(2.0, 9.0, up) * smoothstep(60.0, 20.0, up);
    light += air * run * smoothstep(-0.7, 0.7, d);

    // The Sun and the light it throws into the lens
    float above = smoothstep(-0.8, 0.8, d);
    float disc = exp(-pow(near / (unit * 0.022), 3.0)) * above * u_disc;
    float bloom = 0.80 * exp(-near / (unit * 0.036)) + 0.42 * exp(-near / (unit * 0.105)) + 0.15 * exp(-near / (unit * 0.33));
    float turn = atan(to.y, to.x) / TURN;
    float fan = noise(vec2(turn * 2.0 + 0.13, 0.81 + u_time * 0.012)).r * 0.6 + noise(vec2(turn * 5.0 + 0.4, 0.45 - u_time * 0.016)).g * 0.4;
    float beams = smoothstep(0.36, 0.74, fan) * exp(-near / (unit * 0.34)) * 0.20 * smoothstep(-2.0, 90.0, d);
    // A thin glint drawn out sideways by the air
    vec2 flat_ = vec2(to.x, d - 4.0);
    float glint = exp(-abs(flat_.x) / (unit * 0.16)) * exp(-abs(flat_.y) / 1.6) * 0.7 * above;
    vec3 gold = mix(vec3(1.0, 0.50, 0.16), vec3(1.0, 0.90, 0.70), exp(-near / (unit * 0.06)));
    light += u_rise * (vec3(1.0, 0.97, 0.90) * disc * 1.6 + gold * (bloom + beams + glint) * mix(0.30, 1.0, above));

    // The dark side: cloud tops drawn out towards the edge, touched by the light
    vec3 scene = vec3(0.012, 0.006, 0.005);
    if (d < 1.0) {
      float deep = -d;
      float tilt = sqrt(deep + 3.0);
      vec2 g = vec2(s / (240.0 + deep * 3.4), 30.0 / tilt);
      float clouds = noise(g * vec2(0.55, 0.42)).r * 0.65 + noise(g * vec2(1.7, 1.25) + 0.3).b * 0.45;
      // Too fine to draw right at the edge, where they melt together
      float tops = mix(0.35, smoothstep(0.50, 0.80, clouds), smoothstep(3.0, 26.0, deep));
      float graze = exp(-deep / 70.0) * run;
      scene += vec3(0.95, 0.42, 0.13) * graze * (0.06 + 0.42 * tops);
      // The Sun's path over the water below
      float path = exp(-pow(s / (16.0 + deep * 0.75), 2.0)) * exp(-deep / 120.0);
      scene += vec3(1.0, 0.62, 0.28) * path * u_rise * (0.18 + 0.34 * (1.0 - tops));
    } else {
      vec2 cell = floor(p / 30.0);
      vec2 luck = hash22(cell + 3.0);
      float star = length(p - (cell + 0.2 + 0.6 * luck) * 30.0);
      float m = pow(hash12(cell + 13.0), 8.0);
      scene += vec3(1.0, 0.92, 0.84) * smoothstep(1.4, 0.2, star / (0.6 + 0.7 * m)) * step(0.5, luck.y)
        * (0.13 + 0.7 * m) * smoothstep(60.0, 260.0, d) * (1.0 - 0.75 * u_rise * exp(-near / (unit * 0.6)));
    }
    light = 1.0 - exp(-light * 1.35);
    float cover = smoothstep(0.0, 1.0, u_veil) * (1.0 - smoothstep(0.05, 0.95, u_lift));
    return over(scene, cover, light * u_dim);
  }
`

export function sunAct(r: Renderer): Act {
  const sunrise = picture(r, SUNRISE)
  return {
    draw(s) {
      const w = s.width / s.scale
      const h = s.height / s.scale
      // The curve of the planet lies where the theme has the edge of its Sun
      const { x, y, radius } = sunGeometry(w, h, 1)
      const lift = (1 - smooth(0.4, 1.8, s.time)) * h * 0.1
      sunrise(s, {
        u_limb: [x, y + lift, radius],
        u_spread: smooth(0.08, 1.35, s.time),
        u_rise: smooth(0.45, 1.3, s.time),
        u_disc: 1 - smooth(1.2, 1.6, s.time),
        u_dim: smooth(0.02, 0.35, s.time) * (1 - smooth(1.3, 1.9, s.time)),
      })
    },
  }
}
