import type { Frame, Renderer } from './gl'
import { Geometry, model, MODEL_VS, type Instance, type Vec3 } from './mesh'
import { seeded } from './points'

const PETAL_VS = `
  ${MODEL_VS}
  void main() {
    vec3 p = a_position;
    // Thin enough to bend in the wind
    p.z += 0.16 * sin(u_time * 2.1 + a_place.w + p.x * 2.0) * p.x;
    v_normal = turned(a_normal);
    v_extra = a_extra;
    v_free = a_turn.w;
    project(turned(p));
  }
`
const PETAL_FS = `
  varying vec3 v_normal;
  varying vec4 v_extra;
  varying float v_free;
  void main() {
    vec3 n = normalize(v_normal);
    float along = v_extra.x, across = v_extra.y;
    vec3 sun = normalize(vec3(-0.75, 0.10, -0.30));
    float front = max(0.0, dot(n, sun)), behind = max(0.0, -dot(n, sun));
    // Pale rim, deeper pink at the base, fine veins fanning out
    float veins = 0.86 + 0.14 * cos(across * 34.0 / (0.35 + along));
    vec3 skin = mix(vec3(0.62, 0.10, 0.24), vec3(0.95, 0.55, 0.66), smoothstep(0.0, 0.65, along)) * veins;
    skin = mix(skin, vec3(1.0, 0.82, 0.86), smoothstep(0.75, 1.0, max(along, abs(across))) * 0.5);
    // Sunlight glows through the petal as well as off it
    vec3 c = skin * (vec3(1.0, 0.58, 0.42) * (front * 0.75 + behind * 0.55) + vec3(0.20, 0.16, 0.34));
    c = mix(c, vec3(0.10, 0.055, 0.13), v_free);
    gl_FragColor = vec4(filmic(c), 1.0);
  }
`

function petalGeometry() {
  const g = new Geometry()
  g.surface(
    14,
    16,
    (u, v) => {
      const w = u * 2 - 1
      // Widest past the middle, with the notch of a cherry petal at the tip
      const wide =
        0.78 *
        Math.pow(Math.sin(Math.PI * Math.pow(v * 0.93 + 0.012, 0.85)), 0.75)
      const notch = 0.24 * Math.exp(-w * w * 16) * Math.pow(v, 6)
      const cup = 0.3 * w * w * Math.sin(v * Math.PI) + 0.26 * v * v
      return [
        v * 2 - 1 - notch,
        w * wide,
        cup + 0.03 * Math.sin(w * 9 + v * 5) * v,
      ]
    },
    (u, v) => [v, u * 2 - 1, 0, 0],
  )
  return g
}

const BIRD_VS = `
  ${MODEL_VS}
  void main() {
    vec3 p = a_position;
    float reach = a_extra.x;
    // A strong stroke, then a glide; the outer wing trails the inner one
    float beat = u_time * a_turn.w + a_place.w;
    float work = 0.35 + 0.65 * smoothstep(-0.4, 0.5, sin(u_time * 0.35 + a_place.w));
    float inner = 0.16 + 0.52 * work * sin(beat), outer = 0.05 + 0.62 * work * sin(beat - 0.9);
    float side = sign(p.z), out_ = abs(p.z), joint = 0.42;
    float near = min(out_, joint), rest = max(0.0, out_ - joint);
    p.z = mix(p.z, side * (near * cos(inner) + rest * cos(inner + outer)), step(0.5, a_extra.y));
    p.y += step(0.5, a_extra.y) * (near * sin(inner) + rest * sin(inner + outer));
    v_normal = turned(a_normal);
    v_extra = a_extra;
    v_free = 0.0;
    project(turned(p));
  }
`
const BIRD_FS = `
  varying vec3 v_normal;
  varying vec4 v_extra;
  void main() {
    vec3 n = normalize(v_normal);
    float rim = max(0.0, dot(n, normalize(vec3(-0.8, 0.25, 0.2))));
    vec3 c = vec3(0.012, 0.008, 0.024) + vec3(0.34, 0.12, 0.09) * rim * rim * 0.55;
    c += vec3(0.05, 0.02, 0.04) * v_extra.x;
    gl_FragColor = vec4(filmic(c), 1.0);
  }
`

/** A crane in flight: long neck, trailing legs, fingered wing tips */
function birdGeometry() {
  const g = new Geometry()
  g.tube(
    26,
    8,
    (t) => [0.78 - 1.25 * t, 0.05 * Math.sin(t * 5) * (1 - t), 0],
    (t) =>
      t < 0.08
        ? 0.006 + t * 0.2
        : t < 0.42
          ? 0.022
          : 0.022 + 0.062 * Math.sin((Math.PI * (t - 0.42)) / 0.58),
    () => [0, 0, 0, 0],
  )
  for (const s of [-1, 1])
    g.tube(
      4,
      4,
      (t) => [-0.44 - 0.42 * t, -0.01, s * 0.018],
      () => 0.007,
      () => [0, 0, 0, 0],
    )
  for (const side of [-1, 1]) {
    g.surface(
      34,
      7,
      (u, v) => {
        const lead = 0.17 + 0.1 * Math.sin(u * Math.PI * 0.9) - 0.16 * u * u
        const chord = 0.3 * (1 - 0.45 * u)
        // The last fifth opens into separate feathers
        const finger =
          u > 0.74
            ? (0.55 + 0.45 * Math.cos(((u - 0.74) / 0.26) * Math.PI * 9)) * 0.16
            : 0
        return [
          lead - v * (chord - finger * v),
          0.022 * Math.sin(v * Math.PI) * (1 - u),
          side * (0.03 + u * 0.97),
        ] as Vec3
      },
      (u) => [u, 1, 0, 0],
      side < 0,
    )
  }
  return g
}

export const petalModel = (r: Renderer) =>
  model(r, r.program(PETAL_FS, PETAL_VS), petalGeometry())

/** Cherry blossom on the wind, and one loose flock flying home */
export function petalsAndBirds(r: Renderer) {
  const petal = petalModel(r)
  const bird = model(r, r.program(BIRD_FS, BIRD_VS), birdGeometry())
  const random = seeded(52)
  const petals = Array.from({ length: 58 }, () => {
    const near = Math.pow(random(), 2.2)
    return {
      x: random(),
      y: random(),
      near,
      phase: random() * 50,
      spin: 0.5 + random() * 1.3,
      lean: random() * 6.28,
    }
  })
  petals.sort((a, b) => a.near - b.near)
  const flock = Array.from({ length: 9 }, (_, i) => ({
    row: Math.ceil(i / 2) + random() * 0.4,
    side: i % 2 ? 1 : -1,
    phase: random() * 6.28,
    beat: 4.4 + random() * 0.9,
  }))

  return (f: Frame) => {
    const { gl } = r
    const { time: s, width: w, height: h, scale } = f
    const uniforms = { u_resolution: [w, h], u_time: s }
    const small = w / scale < 700
    gl.clear(gl.DEPTH_BUFFER_BIT)

    // The flock crosses the page, then stays away for a while
    const flight = ((s * 0.0125 + 0.16) % 1.45) * 1.15 - 0.08
    if (flight < 1.2) {
      const span = (small ? 11 : 17) * scale
      bird.draw(
        flock.map((b) => ({
          x: w * flight - b.row * span * 2.3,
          y:
            h * (0.72 + 0.09 * flight) -
            b.side * b.row * span * 0.75 +
            Math.sin(s * 0.5 + b.row * 2) * 3 * scale,
          size: span,
          phase: b.phase,
          yaw: 0.34,
          pitch: 0.06,
          roll: 0.62,
          free: b.beat,
        })),
        uniforms,
      )
    }

    gl.clear(gl.DEPTH_BUFFER_BIT)
    const instances: Instance[] = []
    for (let i = 0; i < petals.length; i += small ? 2 : 1) {
      const p = petals[i]
      // Gusts carry the petals along, each a little differently
      const gust = s + 1.6 * Math.sin(s * 0.35 + p.y * 4)
      const across = (18 + 52 * p.near) * scale
      const down = (8 + 17 * p.near) * scale
      const room = 30 * scale
      const wrap = (value: number, size: number) =>
        ((value % size) + size) % size
      instances.push({
        x: wrap(p.x * (w + room * 2) + gust * across, w + room * 2) - room,
        y:
          h +
          room -
          wrap(
            p.y * (h + room * 2) +
              s * down +
              Math.sin(s * 1.1 + p.phase) * 7 * scale,
            h + room * 2,
          ),
        size: (2.9 + 7.6 * p.near) * scale,
        phase: p.phase,
        yaw: p.phase + s * p.spin * 0.8,
        pitch: p.lean + Math.sin(s * 0.7 + p.phase) * 0.7,
        roll: s * p.spin + p.phase,
        free: 0.42 * (1 - p.near),
      })
    }
    petal.draw(instances, uniforms)
  }
}
