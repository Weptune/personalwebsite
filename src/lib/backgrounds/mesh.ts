import type { Program, Renderer, Uniforms } from './gl'

/**
 * Real 3D models for the backgrounds. Everything is built from code when a
 * theme starts, kept on the graphics card, and animated in vertex shaders.
 */

export type Vec3 = [number, number, number]
export type Extra = [number, number, number, number]

export const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
]
export const sub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

const FLOATS = 10

/** Collects triangles: position, normal and four free values per vertex */
export class Geometry {
  data: number[] = []
  indices: number[] = []

  get count() {
    return this.data.length / FLOATS
  }

  vertex(p: Vec3, n: Vec3, extra: Extra) {
    this.data.push(
      p[0],
      p[1],
      p[2],
      n[0],
      n[1],
      n[2],
      extra[0],
      extra[1],
      extra[2],
      extra[3],
    )
    return this.count - 1
  }

  /** A smooth sheet over u and v from 0 to 1 */
  surface(
    nu: number,
    nv: number,
    at: (u: number, v: number) => Vec3,
    extra: (u: number, v: number) => Extra,
    flip = false,
  ) {
    const first = this.count
    const e = 1e-3
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        // Slopes are measured just inside the edges, where poles still have one
        const u = i / nu
        const v = j / nv
        const uc = Math.min(1 - e, Math.max(e, u))
        const vc = Math.min(1 - e, Math.max(e, v))
        const du = sub(at(uc + e, vc), at(uc - e, vc))
        const dv = sub(at(uc, vc + e), at(uc, vc - e))
        const n = normalize(flip ? cross(dv, du) : cross(du, dv))
        this.vertex(at(u, v), n, extra(u, v))
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = first + j * (nu + 1) + i
        const b = a + nu + 1
        this.indices.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }

  /** A round tube along a path; the radius may change along the way */
  tube(
    steps: number,
    sides: number,
    path: (t: number) => Vec3,
    radius: (t: number) => number,
    extra: (t: number) => Extra,
  ) {
    const e = 1e-3
    const frames = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps
      const along = normalize(
        sub(path(Math.min(1, t + e)), path(Math.max(0, t - e))),
      )
      const side = normalize(
        cross(along, Math.abs(along[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]),
      )
      return { t, center: path(t), side, up: cross(side, along) }
    })
    const first = this.count
    for (const f of frames) {
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2
        const n = add(
          [0, 0, 0],
          add(add([0, 0, 0], f.side, Math.cos(a)), f.up, Math.sin(a)),
        )
        this.vertex(add(f.center, n, radius(f.t)), n, extra(f.t))
      }
    }
    for (let i = 0; i < steps; i++) {
      for (let k = 0; k < sides; k++) {
        const a = first + i * (sides + 1) + k
        const b = a + sides + 1
        this.indices.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }

  /** A box; extra receives the face's own 0 to 1 coordinates */
  box(center: Vec3, size: Vec3, extra: (u: number, v: number) => Extra) {
    for (let axis = 0; axis < 3; axis++) {
      for (const sign of [-1, 1]) {
        const a = (axis + 1) % 3
        const b = (axis + 2) % 3
        const n: Vec3 = [0, 0, 0]
        n[axis] = sign
        const first = this.count
        for (const [s, t] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          const p: Vec3 = [...center]
          p[axis] += (sign * size[axis]) / 2
          p[a] += (s - 0.5) * size[a]
          p[b] += (t - 0.5) * size[b]
          this.vertex(p, n, extra(s, t))
        }
        this.indices.push(
          first,
          first + 1,
          first + 2,
          first,
          first + 2,
          first + 3,
        )
      }
    }
  }
}

/** Vertex shader part shared by all models. turn() is yaw, pitch, roll. */
export const MODEL_VS = `
  attribute vec3 a_position, a_normal;
  attribute vec4 a_extra;
  attribute vec4 a_place;  // x, y and size in pixels, phase
  attribute vec4 a_turn;   // yaw, pitch, roll, free value
  uniform vec2 u_resolution;
  uniform float u_time;
  varying vec3 v_normal;
  varying vec4 v_extra;
  varying float v_free;

  vec3 turned(vec3 p) {
    float c = cos(a_turn.z), s = sin(a_turn.z);
    p = vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
    c = cos(a_turn.x); s = sin(a_turn.x);
    p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
    c = cos(a_turn.y); s = sin(a_turn.y);
    return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
  }
  void project(vec3 p) {
    vec2 at = a_place.xy + p.xy * a_place.z;
    gl_Position = vec4(at / u_resolution * 2.0 - 1.0, clamp(-p.z * a_place.z / u_resolution.y, -0.99, 0.99), 1.0);
  }
`

export interface Instance {
  x: number
  y: number
  size: number
  phase: number
  yaw: number
  pitch: number
  roll: number
  free: number
}

export interface Model {
  draw(
    instances: Instance[],
    uniforms: Uniforms,
    textures?: Record<string, WebGLTexture>,
  ): void
}

export function model(
  r: Renderer,
  program: Program,
  geometry: Geometry,
  blend: 'solid' | 'glow' = 'solid',
): Model {
  const { gl } = r
  if (geometry.count > 65535) throw new Error('Model has too many vertices')
  const vertices = r.buffer(new Float32Array(geometry.data))
  const indices = r.indexBuffer(new Uint16Array(geometry.indices))
  const instancing = gl.getExtension('ANGLE_instanced_arrays')
  const places = r.buffer(new Float32Array(8))
  const count = geometry.indices.length

  return {
    draw(instances, uniforms, textures = {}) {
      if (!instances.length) return
      program.use()
      program.set(uniforms)
      r.bindTextures(program, textures)

      const enabled: number[] = []
      const pointer = (
        name: string,
        size: number,
        stride: number,
        offset: number,
      ) => {
        const at = program.attrib(name)
        if (at < 0) return -1
        gl.enableVertexAttribArray(at)
        gl.vertexAttribPointer(
          at,
          size,
          gl.FLOAT,
          false,
          stride * 4,
          offset * 4,
        )
        enabled.push(at)
        return at
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
      pointer('a_position', 3, FLOATS, 0)
      pointer('a_normal', 3, FLOATS, 3)
      pointer('a_extra', 4, FLOATS, 6)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)

      if (blend === 'glow') {
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.ONE, gl.ONE)
      } else {
        gl.enable(gl.DEPTH_TEST)
      }

      if (instancing) {
        const data = new Float32Array(instances.length * 8)
        instances.forEach((i, k) =>
          data.set(
            [i.x, i.y, i.size, i.phase, i.yaw, i.pitch, i.roll, i.free],
            k * 8,
          ),
        )
        gl.bindBuffer(gl.ARRAY_BUFFER, places)
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
        const slots = [
          pointer('a_place', 4, 8, 0),
          pointer('a_turn', 4, 8, 4),
        ].filter((at) => at >= 0)
        slots.forEach((at) => instancing.vertexAttribDivisorANGLE(at, 1))
        instancing.drawElementsInstancedANGLE(
          gl.TRIANGLES,
          count,
          gl.UNSIGNED_SHORT,
          0,
          instances.length,
        )
        slots.forEach((at) => instancing.vertexAttribDivisorANGLE(at, 0))
      } else {
        for (const i of instances) {
          gl.vertexAttrib4f(
            program.attrib('a_place'),
            i.x,
            i.y,
            i.size,
            i.phase,
          )
          gl.vertexAttrib4f(
            program.attrib('a_turn'),
            i.yaw,
            i.pitch,
            i.roll,
            i.free,
          )
          gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0)
        }
      }

      enabled.forEach((at) => gl.disableVertexAttribArray(at))
      gl.disable(gl.BLEND)
      gl.disable(gl.DEPTH_TEST)
    },
  }
}
