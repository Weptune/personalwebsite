import type { Renderer } from '@/lib/backgrounds/gl'
import { picture, smooth, type Act } from './act'

/**
 * A long exposure of the night: every star draws an arc around the pole as the
 * sky turns, then gathers itself into a point again.
 */
const TRAILS = `
  uniform float u_head, u_tail;

  // One star at most per slot of a ring, so a pixel only has to look at one
  vec3 trails(vec2 way, float gap, float seed, float bright) {
    float r = length(way);
    float ring = floor(r / gap);
    float luck = hash12(vec2(ring, seed));
    float radius = (ring + 0.3 + 0.4 * luck) * gap;
    const float SLOTS = 6.0;
    float slot = TURN / SLOTS;
    float turn = mod(atan(way.y, way.x) + luck * 40.0 - u_tail, TURN);
    float k = floor(turn / slot);
    vec2 one = hash22(vec2(ring * 1.7 + seed, k + 3.0));
    vec2 two = hash22(vec2(k * 5.3 + seed, ring + 11.0));
    // As many stars per area near the pole as far away
    if (one.x > 0.10 + 0.90 * smoothstep(0.0, 760.0, radius)) return vec3(0.0);

    float from = slot * 0.04 + slot * 0.12 * one.y;
    float len = (u_head - u_tail) * (0.80 + 0.20 * two.y);
    float along = (turn - k * slot - from) * radius;
    float past = max(max(-along, along - len * radius), 0.0);
    float d = length(vec2(past, r - radius));

    float m = pow(two.x, 5.0);
    float wide = mix(0.42, 1.15, m);
    float line = smoothstep(wide + 0.55, wide - 0.35, d);
    // The light lies thinner along a trail than in a point
    float drawn = smoothstep(0.0, 26.0, len * radius);
    float trail = mix(1.0, mix(0.25, 1.0, clamp(along / max(1.0, len * radius), 0.0, 1.0)), drawn);
    vec3 warm = vec3(1.0, 0.70, 0.44), cool = vec3(0.50, 0.68, 1.0), violet = vec3(0.78, 0.55, 1.0);
    vec3 tint = one.y < 0.26 ? warm : mix(cool, violet, smoothstep(0.35, 0.95, one.y));
    tint = mix(tint, vec3(1.0), 0.10 + 0.40 * m);
    return tint * line * trail * mix(0.32, 1.0, m) * bright;
  }

  vec4 act(vec2 p) {
    vec2 pole = u_size * vec2(0.5, 0.56);
    vec2 way = p - pole;
    float far = length(way) / length(u_size * 0.5);
    float low = 1.0 - p.y / u_size.y;

    vec3 night = mix(vec3(0.020, 0.014, 0.052), vec3(0.070, 0.036, 0.150), smoothstep(0.35, 1.05, low));
    night += vec3(0.050, 0.026, 0.110) * exp(-far * far * 5.0);
    // The Milky Way, smeared by the same turning into faint rings of light
    float band = noise(vec2(far * 1.1, 0.23)).r * 0.7 + noise(vec2(far * 5.0, 0.6)).g * 0.3;
    float turned = atan(way.y, way.x) - u_head;
    band = smoothstep(0.40, 0.68, band) * (0.55 + 0.45 * sin(turned + 0.6));
    night += mix(vec3(0.050, 0.040, 0.130), vec3(0.120, 0.045, 0.120), smoothstep(0.3, 0.9, far)) * band * smoothstep(0.08, 0.5, far);
    night *= 1.0 - 0.35 * far * far;

    vec3 light = trails(way, 3.6, 1.0, 0.62) + trails(way, 5.2, 2.0, 0.80)
      + trails(way, 8.0, 3.0, 1.0) + trails(way, 19.0, 4.0, 1.35);
    float on = smoothstep(0.05, 0.9, u_veil) * (1.0 - smoothstep(0.20, 0.90, u_lift));
    float cover = smoothstep(0.0, 1.0, u_veil) * (1.0 - smoothstep(0.0, 0.85, u_lift));
    return over(night, cover, min(light, 1.0) * on);
  }
`

export function starsAct(r: Renderer): Act {
  const sky = picture(r, TRAILS)
  return {
    draw(s) {
      // The heads run ahead and slow down; the tails follow them home
      const go = smooth(0.0, 1.75, s.time)
      const end = smooth(0.84, 1.9, s.time)
      sky(s, { u_head: 1.35 * go, u_tail: 1.35 * end })
    },
  }
}
