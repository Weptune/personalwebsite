/** Small WebGL1 helpers shared by the celestial backgrounds. */

export type Uniforms = Record<string, number | readonly number[]>

export interface Program {
  use(): void
  set(uniforms: Uniforms): void
  attrib(name: string): number
}

export interface Target {
  texture: WebGLTexture
  framebuffer: WebGLFramebuffer
  depthBuffer: WebGLRenderbuffer | null
  width: number
  height: number
}

export interface Picture {
  texture: WebGLTexture
  loaded: boolean
}

/** What every scene receives when it draws a frame. */
export interface Frame {
  /** Seconds since the scene started */
  time: number
  /** Drawing buffer size in pixels */
  width: number
  height: number
  /** Drawing buffer pixels per CSS pixel */
  scale: number
  /** Eased pointer position in drawing buffer pixels, origin bottom left */
  pointer: readonly [number, number]
  /** 0 when there is no pointer on the page, 1 when there is */
  pointerOn: number
}

export interface Scene {
  /** Does the slow part of `resize` ahead of time, before it is on screen */
  prepare?(width: number, height: number, scale: number): void
  /** (Re)build anything that depends on the drawing buffer size */
  resize?(width: number, height: number, scale: number): void
  draw(frame: Frame): void
}

const FULLSCREEN_VS = `
  attribute vec2 a_position;
  void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`

/** Prepended to every fragment shader. */
const PRELUDE = `
  #ifdef GL_EXT_shader_texture_lod
  #extension GL_EXT_shader_texture_lod : enable
  #endif
  precision highp float;

  // Reads a chosen mip level, for lookups inside loops and branches
  vec4 textureAt(sampler2D map, vec2 p, float level) {
  #ifdef GL_EXT_shader_texture_lod
    return texture2DLodEXT(map, p, max(0.0, level));
  #else
    return texture2D(map, p);
  #endif
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }
  // Breaks up 8-bit banding in the long dark gradients
  vec3 dither(vec3 c) {
    return c + (hash12(gl_FragCoord.xy) + hash12(gl_FragCoord.xy + 71.7) - 1.0) / 255.0;
  }
  vec3 filmic(vec3 x) {
    x = max(vec3(0.0), x);
    return pow(clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0), vec3(1.0 / 2.2));
  }
`

/**
 * Tileable noise, baked once into a texture so that animated shaders can read
 * several octaves with a single lookup.
 * r, g: two independent cloud-like fields. b: billowy cells. a: ridged threads.
 */
const NOISE_FS = `
  uniform float u_size;

  float corner(vec2 cell, vec2 f, vec2 o, float period, float seed) {
    vec2 h = hash22(mod(cell + o, period) + seed) * 2.0 - 1.0;
    return dot(h, f - o);
  }
  float gradient(vec2 p, float period, float seed) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(corner(i, f, vec2(0, 0), period, seed), corner(i, f, vec2(1, 0), period, seed), u.x),
      mix(corner(i, f, vec2(0, 1), period, seed), corner(i, f, vec2(1, 1), period, seed), u.x),
      u.y);
  }
  float cells(vec2 p, float period, float seed) {
    vec2 i = floor(p), f = fract(p);
    float d = 1.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 r = o + hash22(mod(i + o, period) + seed) - f;
      d = min(d, dot(r, r));
    }
    return 1.0 - sqrt(d);
  }
  void main() {
    vec2 uv = gl_FragCoord.xy / u_size;
    float a = 0.0, b = 0.0, c = 0.0, d = 0.0, amp = 0.5, period = 4.0;
    for (int i = 0; i < 6; i++) {
      vec2 p = uv * period;
      float s = float(i) * 17.0;
      a += amp * gradient(p, period, s + 3.0);
      b += amp * gradient(p, period, s + 151.0);
      c += amp * cells(p, period, s + 307.0);
      d += amp * (1.0 - abs(gradient(p, period, s + 463.0)) * 2.4);
      amp *= 0.5;
      period *= 2.0;
    }
    gl_FragColor = clamp(vec4(a * 0.95 + 0.5, b * 0.95 + 0.5, c * 1.15 - 0.12, d * 1.7 - 0.75), 0.0, 1.0);
  }
`

export class Renderer {
  readonly gl: WebGLRenderingContext
  private quad: WebGLBuffer
  private disposers: (() => void)[] = []
  private noiseTarget: Target | null = null
  private noiseProgram: Program
  private waitingSince = 0
  private unchecked: { program: WebGLProgram; check: () => void }[] = []
  /** Lets the browser compile shaders on another thread, where it can */
  private parallel: { COMPLETION_STATUS_KHR: number } | null

  constructor(gl: WebGLRenderingContext) {
    this.gl = gl
    this.quad = this.buffer(new Float32Array([-1, -1, 3, -1, -1, 3]))
    gl.getExtension('EXT_shader_texture_lod')
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    this.parallel = gl.getExtension('KHR_parallel_shader_compile')
    this.noiseProgram = this.program(NOISE_FS)
  }

  buffer(data: Float32Array): WebGLBuffer {
    const { gl } = this
    const buffer = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    this.disposers.push(() => gl.deleteBuffer(buffer))
    return buffer
  }

  indexBuffer(data: Uint16Array): WebGLBuffer {
    const { gl } = this
    const buffer = gl.createBuffer()!
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW)
    this.disposers.push(() => gl.deleteBuffer(buffer))
    return buffer
  }

  /** False while shaders are still compiling. Throws if one of them failed. */
  ready() {
    const { gl, parallel } = this
    if (!this.unchecked.length) return true
    this.waitingSince ||= performance.now()
    if (
      parallel &&
      // Some drivers only finish once they are asked for the result
      performance.now() - this.waitingSince < 3000 &&
      this.unchecked.some(
        ({ program }) =>
          !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR),
      ) &&
      !gl.isContextLost()
    )
      return false
    this.waitingSince = 0
    this.unchecked.splice(0).forEach(({ check }) => check())
    return true
  }

  program(fragment: string, vertex = FULLSCREEN_VS): Program {
    const { gl } = this
    const program = gl.createProgram()!
    const shaders = (
      [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, PRELUDE + fragment],
      ] as const
    ).map(([type, source]) => {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      return shader
    })
    gl.linkProgram(program)
    this.unchecked.push({
      program,
      check: () => {
        if (
          !gl.getProgramParameter(program, gl.LINK_STATUS) &&
          !gl.isContextLost()
        ) {
          const log = shaders.map((s) => gl.getShaderInfoLog(s)).join('\n')
          throw new Error(
            `Background shader failed: ${gl.getProgramInfoLog(program)}\n${log}`,
          )
        }
        shaders.forEach((s) => gl.deleteShader(s))
      },
    })
    this.disposers.push(() => gl.deleteProgram(program))

    const locations = new Map<string, WebGLUniformLocation | null>()
    return {
      use: () => gl.useProgram(program),
      attrib: (name) => gl.getAttribLocation(program, name),
      set: (uniforms) => {
        for (const [name, value] of Object.entries(uniforms)) {
          if (!locations.has(name))
            locations.set(name, gl.getUniformLocation(program, name))
          const at = locations.get(name)!
          if (typeof value === 'number') gl.uniform1f(at, value)
          else if (value.length === 2) gl.uniform2f(at, value[0], value[1])
          else if (value.length === 3)
            gl.uniform3f(at, value[0], value[1], value[2])
          else gl.uniform4f(at, value[0], value[1], value[2], value[3])
        }
      },
    }
  }

  /** depth: also needed when models are drawn into it */
  target(width: number, height: number, repeat = false, depth = false): Target {
    const { gl } = this
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    )
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    const framebuffer = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    )
    let depthBuffer: WebGLRenderbuffer | null = null
    if (depth) {
      depthBuffer = gl.createRenderbuffer()
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer)
      gl.renderbufferStorage(
        gl.RENDERBUFFER,
        gl.DEPTH_COMPONENT16,
        width,
        height,
      )
      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,
        gl.DEPTH_ATTACHMENT,
        gl.RENDERBUFFER,
        depthBuffer,
      )
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const target = { texture, framebuffer, depthBuffer, width, height }
    this.disposers.push(() => this.release(target))
    return target
  }

  release(target: Target | null) {
    if (!target) return
    this.gl.deleteFramebuffer(target.framebuffer)
    this.gl.deleteTexture(target.texture)
    this.gl.deleteRenderbuffer(target.depthBuffer)
  }

  /** Mipmaps need power-of-two sizes in WebGL1 */
  mipmap(target: Target) {
    const { gl } = this
    gl.bindTexture(gl.TEXTURE_2D, target.texture)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    )
  }

  noise(): WebGLTexture {
    if (!this.noiseTarget) {
      const size = 512
      this.noiseTarget = this.target(size, size, true)
      this.fill(this.noiseProgram, { u_size: size }, {}, this.noiseTarget)
      this.mipmap(this.noiseTarget)
    }
    return this.noiseTarget.texture
  }

  /**
   * A black and white picture, as a texture. It is black until it has loaded,
   * and stays so if that fails. Sizes have to be powers of two.
   */
  picture(url: string): Picture {
    const { gl } = this
    const texture = gl.createTexture()!
    const picture: Picture = { texture, loaded: false }
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.LUMINANCE,
      1,
      1,
      0,
      gl.LUMINANCE,
      gl.UNSIGNED_BYTE,
      new Uint8Array(1),
    )
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
    let gone = false
    this.disposers.push(() => {
      gone = true
      gl.deleteTexture(texture)
    })

    const image = new Image()
    image.src = url
    image.decode().then(
      () => {
        if (gone || gl.isContextLost()) return
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.LUMINANCE,
          gl.LUMINANCE,
          gl.UNSIGNED_BYTE,
          image,
        )
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          gl.LINEAR_MIPMAP_LINEAR,
        )
        // Keeps it crisp where it is seen edge on
        const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
        if (sharp)
          gl.texParameterf(
            gl.TEXTURE_2D,
            sharp.TEXTURE_MAX_ANISOTROPY_EXT,
            Math.min(4, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
          )
        picture.loaded = true
      },
      () => console.warn(`Background picture did not load: ${url}`),
    )
    return picture
  }

  /** Runs a fragment shader over the whole canvas, or over a target */
  fill(
    program: Program,
    uniforms: Uniforms,
    textures: Record<string, WebGLTexture> = {},
    target: Target | null = null,
    /** Only draw these rows: bottom and height in pixels */
    rows: readonly [number, number] | null = null,
  ) {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null)
    gl.viewport(
      0,
      0,
      target?.width ?? gl.drawingBufferWidth,
      target?.height ?? gl.drawingBufferHeight,
    )
    program.use()
    program.set(uniforms)
    this.bindTextures(program, textures)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    const at = program.attrib('a_position')
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)
    if (rows) {
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(0, rows[0], target?.width ?? gl.drawingBufferWidth, rows[1])
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (rows) gl.disable(gl.SCISSOR_TEST)
    gl.disableVertexAttribArray(at)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private samplerUnits = new WeakMap<Program, Map<string, number>>()

  /** Draws models into a target instead of the canvas */
  into(target: Target, draw: () => void) {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    draw()
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  bindTextures(program: Program, textures: Record<string, WebGLTexture>) {
    const { gl } = this
    let units = this.samplerUnits.get(program)
    if (!units) this.samplerUnits.set(program, (units = new Map()))
    for (const [name, texture] of Object.entries(textures)) {
      if (!units.has(name)) {
        units.set(name, units.size)
        const current = gl.getParameter(gl.CURRENT_PROGRAM)
        gl.uniform1i(gl.getUniformLocation(current, name), units.get(name)!)
      }
      gl.activeTexture(gl.TEXTURE0 + units.get(name)!)
      gl.bindTexture(gl.TEXTURE_2D, texture)
    }
    gl.activeTexture(gl.TEXTURE0)
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose()
    this.disposers = []
  }
}
