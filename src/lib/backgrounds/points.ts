import type { Frame, Renderer } from './gl'

/** Repeatable random numbers, so a sky looks the same on every visit */
export function seeded(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Star {
  /** 0 to 1 across the screen, origin bottom left */
  x: number
  y: number
  /** Core radius in CSS pixels */
  size: number
  brightness: number
  color: readonly [number, number, number]
  /** 0 is far away, 1 is close: how much it shifts with the pointer */
  depth: number
  /** 0 to 1: strength of the diffraction spikes */
  spikes?: number
}

const STAR_VS = `
  attribute vec2 a_position;
  attribute vec4 a_look;   // size, brightness, phase, depth
  attribute vec4 a_color;  // rgb, spikes
  uniform vec2 u_resolution;
  uniform vec2 u_pointer;
  uniform float u_pointerOn, u_time, u_scale, u_twinkle, u_lens, u_light;
  uniform vec3 u_hide;     // a disc that covers the stars behind it
  varying vec4 v_color;
  varying float v_extent;
  void main() {
    float phase = a_look.z * 6.2831853;
    float depth = a_look.w;
    vec2 p = a_position * u_resolution;
    p += (u_resolution * 0.5 - u_pointer) * u_pointerOn * 0.03 * depth;
    p += vec2(sin(u_time * 0.013), cos(u_time * 0.011)) * 14.0 * u_scale * depth;

    vec2 away = p - u_pointer;
    float reach = 0.2 * u_resolution.y;
    float d = max(length(away), 1.0);
    p += away / d * u_lens * u_pointerOn * 0.022 * u_resolution.y * pow(max(0.0, 1.0 - d / reach), 2.0) * smoothstep(0.0, 0.45, d / reach);

    float twinkle = sin(u_time * (0.7 + a_look.z * 1.9) + phase) * 0.6
                  + sin(u_time * (2.3 + a_look.z * 2.7) + phase * 5.0) * 0.4;
    float brightness = a_look.y * (1.0 + twinkle * u_twinkle);

    // Below a pixel a star gets fainter, not smaller
    float radius = a_look.x * u_scale;
    float drawn = max(radius, 0.62);
    brightness *= min(1.0, (radius * radius) / (drawn * drawn));

    brightness *= u_light * step(u_hide.z, distance(p, u_hide.xy));

    v_extent = mix(4.5, 26.0, step(0.001, a_color.a));
    gl_PointSize = drawn * v_extent * 2.0;
    v_color = vec4(a_color.rgb * brightness, a_color.a);
    gl_Position = vec4(p / u_resolution * 2.0 - 1.0, 0.0, 1.0);
  }
`

const STAR_FS = `
  varying vec4 v_color;
  varying float v_extent;
  void main() {
    vec2 p = (gl_PointCoord - 0.5) * 2.0 * v_extent;
    float r2 = dot(p, p);
    float light = exp(-r2 * 0.9) + 0.09 / (1.0 + r2 * 0.55);
    if (v_color.a > 0.001) {
      vec2 a = abs(p);
      float along = max(a.x, a.y), across = min(a.x, a.y);
      light += v_color.a * exp(-across * across * 5.0) * exp(-along * 0.24) * 0.55;
      light += v_color.a * 0.05 * exp(-sqrt(r2) * 0.22);
    }
    light *= smoothstep(1.0, 0.55, sqrt(r2) / v_extent);
    vec3 c = v_color.rgb * light + vec3(exp(-r2 * 1.6)) * max(0.0, dot(v_color.rgb, vec3(0.33)) - 0.55) * 0.8;
    // Only as solid as it is bright, for a canvas that lets the page through
    gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
  }
`

export function starField(
  r: Renderer,
  stars: Star[],
  twinkle: number,
  lens = 0,
) {
  const { gl } = r
  const program = r.program(STAR_FS, STAR_VS)
  const random = seeded(99)
  const stride = 10
  const data = new Float32Array(stars.length * stride)
  stars.forEach((s, i) => {
    data.set(
      [
        s.x,
        s.y,
        s.size,
        s.brightness,
        random(),
        s.depth,
        ...s.color,
        s.spikes ?? 0,
      ],
      i * stride,
    )
  })
  const buffer = r.buffer(data)
  const layout = [
    ['a_position', 2, 0],
    ['a_look', 4, 2],
    ['a_color', 4, 6],
  ] as const

  return (
    f: Frame,
    hide: readonly [number, number, number] = [0, 0, 0],
    light = 1,
  ) => {
    gl.viewport(0, 0, f.width, f.height)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    program.use()
    program.set({
      u_resolution: [f.width, f.height],
      u_pointer: f.pointer,
      u_pointerOn: f.pointerOn,
      u_time: f.time,
      u_scale: f.scale,
      u_twinkle: twinkle,
      u_lens: lens,
      u_hide: hide,
      u_light: light,
    })
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    for (const [name, size, offset] of layout) {
      const at = program.attrib(name)
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, offset * 4)
    }
    gl.drawArrays(gl.POINTS, 0, stars.length)
    for (const [name] of layout)
      gl.disableVertexAttribArray(program.attrib(name))
    gl.disable(gl.BLEND)
  }
}

/** Star colours by temperature, cool orange through white to hot blue */
const TEMPERATURES = [
  [1.0, 0.72, 0.5],
  [1.0, 0.86, 0.7],
  [1.0, 0.96, 0.9],
  [0.9, 0.94, 1.0],
  [0.72, 0.82, 1.0],
] as const

export function starColor(
  random: () => number,
  coolness = 0.5,
): [number, number, number] {
  const at = Math.min(
    3.999,
    Math.max(0, (random() * 0.75 + coolness * 0.5 - 0.1) * 4),
  )
  const i = Math.floor(at)
  const k = at - i
  const mix = (c: number) =>
    TEMPERATURES[i][c] * (1 - k) + TEMPERATURES[i + 1][c] * k
  return [mix(0), mix(1), mix(2)]
}
