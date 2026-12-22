import type { CelestialTheme } from '@/lib/backgrounds'
import { Renderer, type Program } from '@/lib/backgrounds/gl'
import type { Instance } from '@/lib/backgrounds/mesh'
import { petalModel } from '@/lib/backgrounds/petals'
import { seeded } from '@/lib/backgrounds/points'
import { EDGES, type View } from './edges'

const frame = (sweep: string) => `
  uniform vec2 u_resolution, u_origin;
  uniform float u_scale, u_time, u_go, u_calm;
  uniform sampler2D u_old, u_over, u_noise;
  float dot_;

  vec4 noise(vec2 p, float level) { return textureAt(u_noise, p, level); }
  // The old sky: its picture with the layer of stars drawn on top
  vec3 old(vec2 p) {
    vec2 uv = p * vec2(u_resolution.y / u_resolution.x, 1.0) + 0.5;
    vec4 over = texture2D(u_over, uv);
    return texture2D(u_old, uv).rgb * (1.0 - over.a) + over.rgb;
  }
  // A clean line, so many CSS pixels wide
  float line(float d, float wide) {
    float x = d / (max(wide, 0.6 / u_scale) * dot_);
    return exp(-x * x);
  }
  ${sweep}
  void main() {
    dot_ = u_scale / u_resolution.y;
    vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
    vec3 light;
    vec4 sky = sweep(p, light);
    light *= u_calm;
    // The light adds to whichever sky is behind it
    vec3 c = sky.rgb * sky.a;
    c += light * (1.0 - c);
    float alpha = max(sky.a, max(light.r, max(light.g, light.b)));
    gl_FragColor = vec4(min(dither(c), alpha), alpha);
  }
`

const PLAIN = `
  vec4 sweep(vec2 p, out vec3 light) {
    light = vec3(0.0);
    return vec4(old(p), 1.0 - u_go);
  }
`

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/** Draws the old sky giving way to the new one, on its own canvas */
export function createStage(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl')
  if (!gl) return null
  const r = new Renderer(gl)
  const programs = new Map<CelestialTheme | 'plain', Program>()
  const pictures = [gl.createTexture()!, gl.createTexture()!]
  let petals: ReturnType<typeof createPetals> | null = null

  function program(theme: CelestialTheme | 'plain') {
    let made = programs.get(theme)
    if (!made) {
      made = r.program(frame(theme === 'plain' ? PLAIN : EDGES[theme].sweep))
      programs.set(theme, made)
      if (theme === 'sky') petals = createPetals(r)
    }
    return made
  }

  return {
    canvas,
    prepare: (theme: CelestialTheme | 'plain') => void program(theme),
    ready: () => r.ready(),
    lost: () => gl.isContextLost(),

    /** Keeps a picture of the sky as it is now */
    capture(...layers: (HTMLCanvasElement | null)[]) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      pictures.forEach((texture, i) => {
        const layer = layers[i]
        gl.bindTexture(gl.TEXTURE_2D, texture)
        for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
          gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        const [format, type] = [gl.RGBA, gl.UNSIGNED_BYTE]
        if (layer?.width && layer.height)
          gl.texImage2D(gl.TEXTURE_2D, 0, format, format, type, layer)
        else
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            format,
            1,
            1,
            0,
            format,
            type,
            new Uint8Array(4),
          )
      })
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    },

    /** share: 0, only the old sky is showing, to 1, only the new one */
    draw(theme: CelestialTheme | 'plain', share: number, view: View) {
      const { width, height, scale } = view
      const { seconds, origin } =
        theme === 'plain' ? { seconds: 0.4, origin: null } : EDGES[theme]
      const [x, y] = origin?.(view) ?? [0, 0]
      r.fill(
        program(theme),
        {
          u_resolution: [width, height],
          u_origin: [(x - width / 2) / height, (y - height / 2) / height],
          u_scale: scale,
          u_time: share * seconds,
          // Quick to leave, so a click is answered at once
          u_go: smooth(0, 1, Math.pow(share, 0.82)),
          // The edge appears and leaves gently
          u_calm: smooth(0, 0.14, share) * (1 - smooth(0.82, 1, share)),
        },
        { u_old: pictures[0], u_over: pictures[1], u_noise: r.noise() },
      )
      if (theme === 'sky') petals?.(share, view)
    },

    /** Gives the memory for the pictures back */
    rest() {
      canvas.remove()
      canvas.width = canvas.height = 1
      this.capture(null, null)
    },
  }
}

export type Stage = NonNullable<ReturnType<typeof createStage>>

/** A few blossom petals carried out by the first breath of the dawn */
function createPetals(r: Renderer) {
  const petal = petalModel(r)
  const random = seeded(31)
  const petals = Array.from({ length: 16 }, () => ({
    x: random(),
    y: random(),
    near: random(),
    phase: random() * 40,
    spin: 1 + random() * 2,
  }))
  return (share: number, { width, height, scale }: View) => {
    const { gl } = r
    const time = share * EDGES.sky.seconds
    const small = width / scale < 700
    const instances: Instance[] = petals
      .slice(0, small ? 9 : 16)
      .map(({ x, y, near, phase, spin }) => ({
        x: width * (x * 0.9 - 0.12 + share * (0.22 + 0.3 * near)),
        y:
          height *
          (0.12 + y * 0.8 + 0.05 * Math.sin(phase + time * 3) - 0.06 * share),
        size:
          (5 + 9 * near * near) *
          scale *
          smooth(x * 0.35, x * 0.35 + 0.25, share) *
          (1 - smooth(0.72, 1, share)),
        phase,
        yaw: phase + time * spin,
        pitch: phase * 1.7 + time * spin * 0.8,
        roll: phase * 2 + time * spin * 0.5,
        free: 0.2,
      }))
    gl.clear(gl.DEPTH_BUFFER_BIT)
    petal.draw(instances, { u_resolution: [width, height], u_time: time })
  }
}
