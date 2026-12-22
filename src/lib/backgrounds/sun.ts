import type { Renderer, Scene } from './gl'

/**
 * The limb of the sun filling the bottom of the page, seen the way solar
 * telescopes see it: churning plasma, a hairy edge of spicules, and loops of
 * plasma following the magnetic field.
 */

/** Position along the limb (0 centre, ±1 screen edges), half width, height, phase */
const LOOPS = [
  [-0.8, 0.085, 0.17, 0.0],
  [-0.63, 0.05, 0.085, 1.7],
  [-0.3, 0.04, 0.05, 3.1],
  [0.16, 0.05, 0.06, 4.4],
  [0.66, 0.06, 0.1, 5.2],
  [0.84, 0.095, 0.2, 2.4],
] as const

const SUN_FS = `
  uniform vec2 u_resolution, u_center, u_pointer;
  uniform float u_radius, u_time, u_pointerOn, u_span, u_calm;
  uniform sampler2D u_noise;

  vec4 N(vec2 p) { return texture2D(u_noise, p); }

  // Black, ember red, orange, gold, white: how hot plasma looks
  vec3 heat(float t) {
    t = max(0.0, t);
    return vec3(1.15, 0.20, 0.018) * t + vec3(0.55, 0.50, 0.07) * t * t + vec3(0.15, 0.30, 0.26) * t * t * t;
  }

  float loopAt(vec2 q, float at, float halfWidth, float height, float phase, float wobble) {
    height *= 0.92 + 0.08 * sin(u_time * 0.11 + phase);
    vec2 e = vec2((q.x - at) / halfWidth, (q.y + 0.012) / height);
    e.x += e.y * 0.22 * sin(phase * 2.0) + (wobble - 0.5) * 0.30 * e.y;
    float r = length(e);
    if (r > 1.35 || q.y < -0.02) return 0.0;
    // A bundle of nested strands, with plasma sliding along them
    float along = atan(e.y, e.x);
    float bundle = smoothstep(0.52, 0.86, r) * smoothstep(1.16, 0.98, r);
    float strands = N(vec2(r * 0.95 + phase, along * 0.05 + phase * 0.3)).a;
    float flow = N(vec2(along * 0.35 - u_time * 0.018 * sign(sin(phase + 0.5)), r * 0.35 + phase)).r;
    float feet = 1.0 + 1.2 * exp(-e.y * 4.0);
    return bundle * (0.12 + 1.1 * smoothstep(0.40, 0.85, strands)) * smoothstep(0.30, 0.72, flow) * feet;
  }

  void main() {
    vec2 d = gl_FragCoord.xy - u_center;
    float dist = length(d);
    float unit = u_resolution.y;
    float h = (dist - u_radius) / unit;            // height above the limb
    float a = atan(d.x, d.y) * u_radius / unit;    // distance along it
    float t = u_time;

    float near = u_pointerOn * exp(-dot(gl_FragCoord.xy - u_pointer, gl_FragCoord.xy - u_pointer) / (0.02 * unit * unit));
    vec3 col = vec3(0.0);

    // The fringe of spicules makes the edge uneven
    vec2 lean = vec2(a + h * 0.35 * sin(a * 5.0), h);
    float hair = N(vec2(lean.x * 1.7, lean.y * 0.55 - t * 0.010)).r;
    float hair2 = N(vec2(lean.x * 4.1 + 0.3, lean.y * 0.9 - t * 0.017)).g;
    float fringe = 0.004 + 0.034 * hair * hair2 + 0.020 * smoothstep(0.55, 0.85, hair);

    if (h < 0.006) {
      // Unroll the sphere so that cells flatten out towards the limb
      float s = acos(clamp(dist / u_radius, 0.0, 1.0)) * u_radius / unit;
      vec2 q = vec2(a, s);
      vec2 flow = vec2(N(q * 0.55 + vec2(t * 0.0021, 0.0)).r, N(q * 0.55 - vec2(0.0, t * 0.0024)).g) - 0.5;
      vec2 w = q + flow * 0.16;
      vec4 big = N(w * 0.62 + vec2(t * 0.0012, 0.2));
      vec4 mid = N(w * 1.65 + flow * 0.25 - vec2(0.0, t * 0.0035));
      vec4 fine = N(w * 3.9 + vec2(t * 0.006, -t * 0.004));

      float threads = mid.a * 0.65 + fine.a * 0.35;
      float cells = mid.b * 0.5 + fine.b * 0.5;
      float active = smoothstep(0.53, 0.72, big.r);
      float quiet = smoothstep(0.50, 0.32, big.g);

      float glow = 0.10 + 0.24 * cells * cells + 0.34 * threads * threads;
      glow *= 1.0 - 0.45 * quiet;
      glow += active * (0.16 + 0.85 * threads * threads * threads);
      // Dark filaments: cooler plasma hanging above the surface
      glow *= 1.0 - 0.75 * smoothstep(0.70, 0.90, N(w * vec2(0.55, 0.9) + 0.37).a) * (1.0 - active);
      // Looking through more plasma near the edge makes it brighter
      float rim = exp(-s * 6.5);
      glow *= 0.72 + 0.75 * rim;
      glow += 0.50 * exp(-s * 16.0) * (0.55 + 0.9 * hair);
      glow += near * 0.14 * threads;
      // Fade to dark at the bottom, where the page's text sits
      glow *= mix(0.42, 1.0, smoothstep(-0.24, -0.02, h));
      col = heat(glow);
    }

    if (h > -0.004) {
      float up = max(0.0, h);
      float edge = smoothstep(fringe, 0.0, up);
      vec3 sky = vec3(0.0055, 0.0022, 0.0014);

      // Corona: tight glow, then streamers that thin out into the dark
      float ray = N(vec2(a * 0.42 + 0.1 * sin(up * 3.0), up * 0.10 - t * 0.0011)).r;
      float ray2 = N(vec2(a * 1.05 + 0.4, up * 0.16 - t * 0.0019)).g;
      float streamers = smoothstep(0.30, 0.80, ray * 0.65 + ray2 * 0.40);
      sky += vec3(1.0, 0.24, 0.03) * exp(-up * 21.0) * (0.20 + 0.35 * hair);
      sky += vec3(0.75, 0.17, 0.03) * exp(-up * 6.0) * (0.035 + 0.17 * streamers);
      sky += vec3(0.42, 0.10, 0.03) * exp(-up * 2.1) * (0.010 + 0.055 * streamers);

      float wobble = N(vec2(a * 0.8, up * 0.8 - t * 0.004)).r;
      float loops = 0.0;
      ${LOOPS.map(
        ([at, w, h, phase]) =>
          `loops += loopAt(vec2(a, h), ${at.toFixed(3)} * u_span, ${w.toFixed(3)}, ${h.toFixed(3)}, ${phase.toFixed(2)}, wobble);`,
      ).join('\n      ')}
      sky += heat(loops * (0.55 + 0.7 * near));

      vec3 fringeCol = heat(0.62 + 0.42 * hair2 + 0.25 * hair - up * 9.0);
      sky = mix(sky, fringeCol, edge * edge * 0.95);
      col = mix(col, sky, smoothstep(-0.004, 0.004, h));
    }

    // Calmer behind the page's column, so its text stays easy to read
    float column = smoothstep(0.52, 0.30, abs(d.x) / unit) * smoothstep(0.17, 0.02, h);
    col *= mix(1.0, u_calm, column);

    gl_FragColor = vec4(dither(filmic(col)), 1.0);
  }
`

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
  const program = r.program(SUN_FS)
  return {
    draw(f) {
      const sun = sunGeometry(f.width, f.height, f.scale)
      r.fill(
        program,
        {
          u_resolution: [f.width, f.height],
          u_center: [sun.x, sun.y],
          u_radius: sun.radius,
          u_span:
            (Math.asin(Math.min(1, f.width / 2 / sun.radius)) * sun.radius) /
            f.height,
          u_calm: f.width > f.height ? 0.36 : 0.5,
          u_pointer: f.pointer,
          u_pointerOn: f.pointerOn,
          u_time: f.time,
        },
        { u_noise: r.noise() },
      )
    },
  }
}
