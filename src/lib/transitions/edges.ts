import type { CelestialTheme } from '@/lib/backgrounds'
import { sunGeometry } from '@/lib/backgrounds/sun'

/**
 * How each theme sweeps in. The old sky is a still picture lying over the new
 * one, and `sweep` says how much of it is left at a point and what light the
 * passing edge gives off. Everything fine is measured in `dot`, one CSS pixel,
 * so edges stay as sharp as the screen can show.
 */
export interface Edge {
  seconds: number
  /** GLSL: `vec4 sweep(vec2 p, out vec3 light)`, returning old colour and share */
  sweep: string
  /** Where the sweep starts from, in pixels from the bottom left */
  origin(view: View): readonly [x: number, y: number]
}

export interface View {
  width: number
  height: number
  /** Drawing buffer pixels per CSS pixel */
  scale: number
  /** Where the person clicked */
  from: readonly [x: number, y: number]
}

/** An opening in space: a fine ring that bends the old sky as it passes */
const STARS = `
  vec4 sweep(vec2 p, out vec3 light) {
    vec2 way = p - u_origin;
    float r = length(way);
    vec2 dir = way / max(r, 0.0001);
    float far = length(abs(u_origin) + vec2(0.5 * u_resolution.x / u_resolution.y, 0.5));
    float d = r - u_go * (far + 40.0 * dot_);

    // Light from behind is dragged around the rim
    float pull = exp(-max(0.0, d) / (46.0 * dot_)) * 34.0 * dot_ * u_calm;
    float split = 1.4 * dot_ * exp(-max(0.0, d) / (20.0 * dot_));
    vec3 sky = vec3(
      old(p + dir * (pull - split)).r,
      old(p + dir * pull).g,
      old(p + dir * (pull + split)).b);

    float turn = atan(way.y, way.x);
    float arcs = 0.30 + 0.70 * pow(0.5 + 0.5 * sin(turn * 2.0 + 0.8 + u_go * 2.0), 2.0);
    light = vec3(0.93, 0.88, 1.0) * line(d, 0.75) * arcs;
    light += vec3(0.55, 0.42, 1.0) * line(d - 7.0 * dot_, 0.5) * 0.38 * arcs;
    light += vec3(0.42, 0.28, 0.95) * exp(-abs(d) / (15.0 * dot_)) * 0.20 * arcs;
    light += vec3(0.30, 0.20, 0.80) * exp(-abs(d) / (70.0 * dot_)) * 0.08;
    return vec4(sky, smoothstep(-0.6 * dot_, 0.6 * dot_, d));
  }
`

/** Sunrise: the limb climbs the page, with fine hairs of fire along it */
const SUN = `
  vec4 sweep(vec2 p, out vec3 light) {
    vec2 way = p - u_origin;
    float r = length(way);
    // From just under the page to clear of its corners
    float low = -0.5 - u_origin.y - 60.0 * dot_;
    float high = length(vec2(0.5 * u_resolution.x / u_resolution.y, 0.5 - u_origin.y)) + 90.0 * dot_;
    float d = r - mix(low, high, u_go);

    float along = atan(way.x, way.y) * r / dot_;
    float hair = noise(vec2(along / 300.0, u_time * 0.12), 0.0).a;
    float tuft = noise(vec2(along / 1500.0 + 0.3, u_time * 0.16), 0.0).r;
    float reach = (2.0 + 30.0 * pow(hair, 2.5) * smoothstep(0.25, 0.65, tuft)) * dot_;
    float fire = smoothstep(reach, 0.0, d) * step(0.0, d);

    light = vec3(1.0, 0.93, 0.78) * line(d, 0.85);
    light += vec3(1.0, 0.56, 0.20) * fire * 0.60;
    light += vec3(1.0, 0.36, 0.09) * exp(-abs(d) / (26.0 * dot_)) * 0.24;
    light += vec3(0.95, 0.26, 0.05) * exp(-abs(d) / (130.0 * dot_)) * 0.15;
    return vec4(old(p), smoothstep(-0.6 * dot_, 0.6 * dot_, d));
  }
`

/** The tide comes in: a clear waterline with a few bubbles under it */
const OCEAN = `
  vec4 sweep(vec2 p, out vec3 light) {
    float x = p.x * u_resolution.y / u_scale / 100.0, t = u_time;
    float swell = sin(x * 0.62 - t * 3.1) * 9.0 + sin(x * 1.37 + t * 2.3 + 1.0) * 4.5 + sin(x * 3.3 - t * 5.2) * 1.5;
    float level = mix(-0.5 - 26.0 * dot_, 0.5 + 150.0 * dot_, u_go);
    float d = p.y - level - swell * dot_;
    float under = max(0.0, -d) / dot_;

    // Just below the surface the old sky still shows, rippling away
    float ripple = noise(vec2(x * 0.16 + t * 0.05, under / 260.0 - t * 0.12), 0.0).r - 0.5;
    vec2 bent = p + vec2(ripple * 34.0, ripple * 16.0) * dot_ * step(d, 0.0) * smoothstep(0.0, 14.0, under);
    vec3 sky = old(bent);
    float left = d > 0.0 ? 1.0 : exp(-under / 34.0) * smoothstep(150.0, 90.0, under);
    sky = mix(sky, sky * vec3(0.45, 0.95, 1.0) + vec3(0.0, 0.05, 0.07), step(d, 0.0));

    // Sun through the surface: thin bright threads, gone a little deeper
    float net = noise(vec2(x * 0.20 - t * 0.06, under / 150.0 + ripple * 0.3), 0.0).a;
    light = vec3(0.45, 0.95, 0.95) * pow(net, 5.0) * 0.55 * exp(-under / 42.0) * step(d, 0.0);
    float glint = 0.45 + 0.55 * noise(vec2(x * 0.11 + t * 0.10, 0.2), 0.0).r;
    light += vec3(0.86, 1.0, 1.0) * line(d, 0.8) * glint;
    light += vec3(0.30, 0.80, 0.82) * line(d + 4.0 * dot_, 2.6) * 0.30 * glint;

    // One bubble at most per column, each a crisp little ring
    float column = floor(p.x / dot_ / 22.0);
    float luck = hash12(vec2(column, 4.0));
    if (luck > 0.45) {
      float size = 1.4 + 3.2 * hash12(vec2(column, 9.0));
      vec2 at = vec2((column + 0.5) * 22.0 * dot_, level - (16.0 + 105.0 * fract(luck * 7.0 + t * 0.35)) * dot_);
      float ring = distance(p, at) / dot_ - size;
      light += vec3(0.75, 1.0, 1.0) * (exp(-ring * ring * 2.2) * 0.55 + smoothstep(0.8, -0.8, ring) * 0.07
        + 0.8 * smoothstep(1.1, 0.3, distance(p, at + vec2(-0.35, 0.4) * size * dot_) / dot_) * step(2.4, size))
        * smoothstep(120.0, 60.0, (level - at.y) / dot_);
    }
    return vec4(sky, left);
  }
`

/** First light: a rosy dawn opens out from the sun along the horizon */
const SKY = `
  vec4 sweep(vec2 p, out vec3 light) {
    vec2 way = (p - u_origin) * vec2(0.72, 1.0);
    float far = length((abs(u_origin) + vec2(0.5 * u_resolution.x / u_resolution.y, 0.5)) * vec2(0.72, 1.0));
    float band = 0.34;
    float d = (length(way) - mix(-1.35 * band, far + 0.35 * band, u_go)) / band;   // 0 to 1 across the band
    vec4 wisps = noise(p * vec2(0.55, 1.5) + vec2(u_time * 0.02, 0.0), 0.0);
    d += (wisps.r - 0.5) * 0.7;
    float left = smoothstep(0.0, 1.0, d);
    float glow = exp(-pow((d - 0.45) * 2.1, 2.0));
    light = mix(vec3(1.0, 0.52, 0.42), vec3(0.72, 0.36, 0.80), smoothstep(0.0, 1.0, length(way))) * glow * 0.26;
    return vec4(old(p), left);
  }
`

/** The Moon's night: a curved shadow crosses, lit along its edge by one bead */
const MOON = `
  vec4 sweep(vec2 p, out vec3 light) {
    float wide = 0.5 * u_resolution.x / u_resolution.y;
    // The edge of a great disc coming in from the left, a little tilted
    float big = 1.7;
    vec2 centre = vec2(mix(-wide - 0.46, wide + 0.57, u_go) - big, -0.16);
    vec2 way = p - centre;
    float d = length(way) - big;
    float shade = smoothstep(-0.02, 0.42, d);

    float turn = atan(way.y, way.x) - 0.13;
    float limb = exp(-turn * turn * 34.0);
    light = vec3(0.90, 0.95, 1.0) * line(d, 0.7) * limb;
    light += vec3(0.42, 0.55, 0.85) * exp(-abs(d) / (24.0 * dot_)) * 0.18 * limb;
    vec2 bead = centre + big * vec2(cos(0.13), sin(0.13));
    float near = distance(p, bead) / dot_;
    light += vec3(0.95, 0.97, 1.0) * (exp(-near * near / 9.0) + 0.30 * exp(-near / 16.0));
    return vec4(old(p) * shade * mix(vec3(0.60, 0.72, 1.0), vec3(1.0), shade), smoothstep(-70.0 * dot_, 0.0, d));
  }
`

export const EDGES: Record<CelestialTheme, Edge> = {
  stars: { seconds: 0.95, sweep: STARS, origin: ({ from }) => from },
  sun: {
    seconds: 1.05,
    sweep: SUN,
    origin: ({ width, height, scale }) => {
      const { x, y } = sunGeometry(width, height, scale)
      return [x, y]
    },
  },
  ocean: { seconds: 1.15, sweep: OCEAN, origin: () => [0, 0] },
  sky: {
    seconds: 1.15,
    sweep: SKY,
    // Where the sun stands in the Sky theme
    origin: ({ width, height }) => [
      width * (width > height ? 0.14 : 0.3),
      height * 0.412,
    ],
  },
  moon: { seconds: 1.05, sweep: MOON, origin: () => [0, 0] },
}
