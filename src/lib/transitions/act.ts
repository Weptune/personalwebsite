import type { Program, Renderer, Target } from '@/lib/backgrounds/gl'

/** How large the overlay is */
export interface Size {
  /** Drawing buffer pixels */
  width: number
  height: number
  /** Drawing buffer pixels per CSS pixel */
  scale: number
}

/** One moment of an animation */
export interface Shot extends Size {
  /** Seconds since the start */
  time: number
  /** 0 to 1: how far the old page has gone dark */
  veil: number
  /** 0 to 1: how far the animation has given way to the new theme */
  lift: number
}

export interface Act {
  /** Paints what only has to be painted once. `draw` does it if this didn't. */
  prepare?(size: Size): void
  draw(shot: Shot): void
}

/** From the click until the page is back, in seconds */
export const SECONDS = 1.9
/** When the old page is fully covered, and the theme changes behind it */
export const COVERED = 0.42
/** When the new theme starts to show through */
export const LIFTING = 1.22

export const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}
export const mix = (a: number, b: number, k: number) => a + (b - a) * k

/**
 * A full-screen picture. `source` defines `vec4 act(vec2 p)`, with p in CSS
 * pixels from the bottom left, and returns colour already multiplied by how
 * much of the page it hides. Light may be brighter than that: it adds on top.
 */
export function picture(r: Renderer, source: string) {
  const program: Program = r.program(`
    uniform vec2 u_size;
    uniform float u_scale, u_time, u_veil, u_lift;
    uniform sampler2D u_noise;
    const float TURN = 6.2831853;
    vec4 noise(vec2 p) { return textureAt(u_noise, p, 0.0); }
    // Lays light over a scene that hides \`cover\` of what is behind it
    vec4 over(vec3 scene, float cover, vec3 light) {
      vec3 c = scene * cover;
      c += light * (1.0 - c);
      return vec4(c, max(cover, max(light.r, max(light.g, light.b))));
    }
    ${source}
    void main() {
      vec4 c = act(gl_FragCoord.xy / u_scale);
      gl_FragColor = vec4(min(dither(c.rgb), c.a), c.a);
    }
  `)
  return (
    s: Shot,
    uniforms: Record<string, number | readonly number[]> = {},
    target: Target | null = null,
  ) => {
    const width = target?.width ?? s.width
    const size = [s.width / s.scale, s.height / s.scale]
    r.fill(
      program,
      {
        u_size: size,
        u_scale: width / size[0],
        u_time: s.time,
        u_veil: s.veil,
        u_lift: s.lift,
        ...uniforms,
      },
      { u_noise: r.noise() },
      target,
    )
    r.gl.viewport(0, 0, s.width, s.height)
  }
}

const BLUR = `
  uniform vec2 u_size, u_step;
  uniform float u_strength;
  uniform sampler2D u_layer;
  void main() {
    vec2 at = gl_FragCoord.xy / u_size;
    vec4 c = vec4(0.0);
    // Points on a spiral, so out of focus things melt into round spots
    for (int i = 0; i < 14; i++) {
      float k = float(i) + 0.5;
      float a = k * 2.39996;
      c += texture2D(u_layer, at + vec2(cos(a), sin(a)) * sqrt(k / 14.0) * u_step);
    }
    gl_FragColor = c / 14.0 * u_strength;
  }
`

/**
 * Things too near or too far to be in focus: drawn small, then shown at full
 * size through a round blur `soft` CSS pixels wide.
 */
export function outOfFocus(r: Renderer, share: number, soft: number) {
  const { gl } = r
  const blur = r.program(BLUR)
  let layer: Target | null = null
  return (s: Shot, strength: number, draw: (size: Shot) => void) => {
    const width = Math.max(1, Math.round((s.width / s.scale) * share))
    const height = Math.max(1, Math.round((s.height / s.scale) * share))
    if (layer?.width !== width || layer.height !== height) {
      r.release(layer)
      layer = r.target(width, height, false, true)
    }
    r.into(layer, () => {
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      draw({ ...s, width, height, scale: share })
    })
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    r.fill(
      blur,
      {
        u_size: [s.width, s.height],
        u_step: [soft / (width / share), soft / (height / share)],
        u_strength: strength,
      },
      { u_layer: layer.texture },
    )
    gl.disable(gl.BLEND)
    gl.viewport(0, 0, s.width, s.height)
  }
}
