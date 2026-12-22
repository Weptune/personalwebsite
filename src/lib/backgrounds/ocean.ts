import type { Renderer, Scene } from './gl'
import { seeded } from './points'

/**
 * Looking up from the reef: the rippling underside of the surface, shafts of
 * sunlight swinging through the water, and the drop-off fading into blue.
 */
const WATER_FS = `
  uniform vec2 u_resolution, u_pointer;
  uniform float u_time, u_pointerOn;
  uniform sampler2D u_noise;

  vec4 N(vec2 p) { return texture2D(u_noise, p); }

  // Bright moving lines where ripples focus the light (after joltz0r)
  float caustic(vec2 p, float t) {
    p = mod(p * 6.2831853, 6.2831853) - 250.0;
    vec2 i = p;
    float c = 1.0;
    for (int n = 0; n < 5; n++) {
      float k = t * (1.0 - 3.5 / float(n + 1));
      i = p + vec2(cos(k - i.x) + sin(k + i.y), sin(k - i.y) + cos(k + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + k) * 200.0), p.y / (cos(i.y + k) * 200.0)));
    }
    c = 1.17 - pow(c / 5.0, 1.4);
    return clamp(pow(abs(c), 8.0), 0.0, 1.0);
  }

  float ridge(float x, float seed, float rough) {
    return (N(vec2(x, seed)).r - 0.5) + (N(vec2(x * 3.7, seed + 0.3)).g - 0.5) * rough;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution;
    float aspect = u_resolution.x / u_resolution.y;
    float x = (uv.x - 0.5) * aspect;
    float y = uv.y;
    float t = u_time;
    float sunX = -0.26 * aspect;

    // Light fades with depth, red first, then green
    float depth = 1.0 - y;
    vec3 col = vec3(0.16, 0.62, 0.66) * exp(-depth * vec3(5.6, 3.35, 2.55)) * 0.52;
    float toSun = length(vec2((x - sunX) * 0.72, 1.12 - y));
    col += vec3(0.25, 0.80, 0.78) * exp(-toSun * 4.6) * 0.75;
    col += vec3(0.0010, 0.0055, 0.0125);

    // Underside of the surface, in perspective
    float rise = y - 0.60;
    if (rise > 0.0) {
      float far = 0.17 / rise;
      vec2 p = vec2((x - sunX * 0.4) * far * 1.5, far * 1.35);
      vec2 bend = vec2(N(p * 0.11 + t * 0.003).r, N(p * 0.11 - t * 0.003).g) - 0.5;
      float ripple = caustic(p * 1.5 + bend * 0.5, t * 0.45);
      float swell = N(p * 0.16 + vec2(t * 0.004, -t * 0.006)).r;
      float fade = smoothstep(0.0, 0.34, rise);
      float window = exp(-pow((x - sunX) * 1.25, 2.0)) * fade;
      vec3 light = mix(vec3(0.12, 0.52, 0.56), vec3(0.80, 1.0, 0.90), window);
      col += light * ripple * fade * fade * (0.14 + 0.75 * window) * smoothstep(0.22, 0.66, swell);
      col += light * (swell - 0.42) * fade * 0.16;
    }

    // Shafts of light fanning out from the sun above the water
    vec2 fromSun = vec2(x - sunX, y - 1.42);
    float a = fromSun.x / -fromSun.y;
    float ray = N(vec2(a * 0.42 + t * 0.0022, t * 0.0042)).r * N(vec2(a * 0.95 - t * 0.0031, 0.5 + t * 0.003)).g;
    float fineRay = N(vec2(a * 2.1 + t * 0.004, 0.2 - t * 0.004)).r;
    ray = smoothstep(0.17, 0.50, ray) * (0.55 + 0.9 * fineRay);
    float reach = exp(-length(fromSun - vec2(0.0, 0.42)) * 2.5) * smoothstep(-0.05, 0.5, y);
    col += vec3(0.22, 0.72, 0.70) * ray * reach * 0.62;

    // The reef: three ridges, each bluer the further away it is
    float mask = 0.0;
    vec3 water = col;
    for (int i = 0; i < 3; i++) {
      float k = float(i);
      float bx = x * (0.34 - k * 0.09) + k * 0.37 + 0.12;
      bx += (u_pointer.x / u_resolution.x - 0.5) * u_pointerOn * (0.004 + k * 0.004);
      float valley = abs(uv.x - 0.5) * 2.0;
      float top = 0.145 - k * 0.055 + valley * valley * (0.035 + 0.065 * k) + ridge(bx * 1.5, 0.17 + k * 0.29, 0.42 + 0.14 * k) * (0.24 - k * 0.02);
      float soft = 0.002 + 0.004 * (2.0 - k);
      float body = smoothstep(soft, -soft, y - top);
      float below = max(0.0, top - y);
      vec3 rock = mix(water, vec3(0.0007, 0.0040, 0.0080), 0.50 + 0.24 * k);
      // Dappled light on the tops
      float dapple = caustic(vec2(x * (3.4 - k * 0.8), below * 9.0 + k * 0.3), t * 0.45);
      float texture_ = N(vec2(bx * 7.0, y * 3.0 + k)).b;
      rock += vec3(0.05, 0.24, 0.25) * exp(-below * 26.0) * (0.10 + 0.55 * dapple) * (0.3 + texture_) * (0.75 - k * 0.12);
      col = mix(col, rock, body);
      mask = max(mask, body);
    }

    gl_FragColor = vec4(dither(filmic(col)), 1.0);
  }
`

/** Marine snow and bubbles, animated entirely on the graphics card */
const DRIFT_VS = `
  attribute vec4 a_seed;
  uniform vec2 u_resolution, u_pointer;
  uniform float u_time, u_scale, u_pointerOn;
  varying float v_alpha;
  varying float v_bubble;
  void main() {
    float near = a_seed.z;
    v_bubble = step(0.90, a_seed.w);
    float speed = mix(-0.0035 - 0.006 * near, 0.022 + 0.03 * near, v_bubble);
    float y = fract(a_seed.y + u_time * speed);
    float x = fract(a_seed.x + u_time * 0.0012 * (near - 0.3));
    x += sin(u_time * mix(0.25, 1.6, v_bubble) + a_seed.w * 90.0) * mix(0.006, 0.0025, v_bubble);
    vec2 p = vec2(x, y) * 1.04 - 0.02;
    p += (0.5 - u_pointer / u_resolution) * u_pointerOn * 0.03 * near;
    float size = mix(mix(1.1, 5.5, near * near * near), 1.6 + 2.6 * near, v_bubble);
    v_alpha = mix(0.34, 0.07, near * near) * (0.25 + 0.95 * y);
    v_alpha = mix(v_alpha, 0.34 * smoothstep(0.0, 0.2, y) * smoothstep(0.95, 0.75, y), v_bubble);
    gl_PointSize = max(1.5, size * u_scale * 2.0);
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }
`
const DRIFT_FS = `
  varying float v_alpha;
  varying float v_bubble;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float mote = smoothstep(1.0, 0.1, r);
    float bubble = smoothstep(0.62, 0.88, r) * smoothstep(1.0, 0.9, r) * 0.7
                 + smoothstep(0.34, 0.0, length(p + vec2(0.32, 0.36)));
    gl_FragColor = vec4(vec3(0.62, 0.92, 0.90) * mix(mote, bubble, v_bubble) * v_alpha, 1.0);
  }
`

export function oceanScene(r: Renderer): Scene {
  const { gl } = r
  const water = r.program(WATER_FS)
  const drift = r.program(DRIFT_FS, DRIFT_VS)
  const count = 260
  const random = seeded(77)
  const seeds = r.buffer(Float32Array.from({ length: count * 4 }, random))

  return {
    draw(f) {
      const uniforms = {
        u_resolution: [f.width, f.height],
        u_pointer: f.pointer,
        u_pointerOn: f.pointerOn,
        u_time: f.time,
      }
      r.fill(water, uniforms, { u_noise: r.noise() })

      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      drift.use()
      drift.set({ ...uniforms, u_scale: f.scale })
      gl.bindBuffer(gl.ARRAY_BUFFER, seeds)
      const at = drift.attrib('a_seed')
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.POINTS, 0, count)
      gl.disableVertexAttribArray(at)
      gl.disable(gl.BLEND)
    },
  }
}
