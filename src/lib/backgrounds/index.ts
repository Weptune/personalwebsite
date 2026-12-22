import { Renderer, type Scene } from './gl'
import { moonScene } from './moon'
import { oceanScene } from './ocean'
import { skyScene } from './sky'
import { starsScene } from './stars'
import { sunScene } from './sun'

export type CelestialTheme = 'stars' | 'sun' | 'ocean' | 'sky' | 'moon'

/**
 * `detail` is the share of the screen's own resolution to draw at. Whatever is
 * soft and always moving (water, plasma, clouds) is drawn smaller inside its
 * scene and shown at full size, with the crisp things drawn on top.
 */
const SCENES: Record<
  CelestialTheme,
  { create: (r: Renderer) => Scene; detail: number; maxDpr: number }
> = {
  stars: { create: starsScene, detail: 1, maxDpr: 2 },
  moon: { create: moonScene, detail: 1, maxDpr: 2 },
  sun: { create: sunScene, detail: 1, maxDpr: 1.5 },
  ocean: { create: oceanScene, detail: 1, maxDpr: 1.5 },
  sky: { create: skyScene, detail: 1, maxDpr: 1.5 },
}

export interface Background {
  /** False while shaders are still compiling. Throws if one of them failed. */
  ready(): boolean
  prepare(width: number, height: number): void
  resize(width: number, height: number, quality?: number): void
  draw(seconds: number, pointer?: { x: number; y: number; on: number }): void
  dispose(): void
}

/** Sets a theme up on a canvas without starting any animation */
export function createBackground(
  canvas: HTMLCanvasElement,
  theme: CelestialTheme,
): Background | null {
  const gl = canvas.getContext('webgl')
  if (!gl) return null
  const { create, detail, maxDpr } = SCENES[theme]
  const renderer = new Renderer(gl)
  let scene: Scene
  try {
    scene = create(renderer)
  } catch (error) {
    console.error(error)
    renderer.dispose()
    return null
  }
  const fullScale = () =>
    Math.min(window.devicePixelRatio || 1, maxDpr) * detail
  let scale = 1

  return {
    ready: () => renderer.ready(),
    prepare(width, height) {
      const s = fullScale()
      scene.prepare?.(Math.round(width * s), Math.round(height * s), s)
    },
    resize(width, height, quality = 1) {
      scale = fullScale() * quality
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      scene.resize?.(canvas.width, canvas.height, scale)
    },
    draw(seconds, pointer) {
      scene.draw({
        time: seconds,
        width: canvas.width,
        height: canvas.height,
        scale,
        pointer: pointer
          ? [pointer.x * scale, canvas.height - pointer.y * scale]
          : [canvas.width / 2, canvas.height / 2],
        pointerOn: pointer?.on ?? 0,
      })
    },
    dispose: () => renderer.dispose(),
  }
}

/**
 * Phones resize the page whenever the address bar slides away. Redrawing for
 * that would make scrolling stutter, so only real size changes count.
 */
export function isRealResize(
  width: number,
  height: number,
  newWidth: number,
  newHeight: number,
) {
  return newWidth !== width || Math.abs(newHeight - height) > 140
}

/** The theme on screen, and others waiting on the same canvas to take over */
let running: { canvas: HTMLCanvasElement } | null = null
const waiting = new Map<CelestialTheme, Background>()

/** Sets a theme up while another one keeps playing, so it can start at once */
export function prepareBackground(theme: CelestialTheme) {
  if (!running || waiting.has(theme)) return
  const { canvas } = running
  const background = createBackground(canvas, theme)
  if (!background) return
  waiting.set(theme, background)
  canvas.addEventListener('webglcontextlost', () => waiting.delete(theme), {
    once: true,
  })
}

/** False while a prepared theme is still compiling */
export function backgroundReady(theme: CelestialTheme) {
  try {
    return waiting.get(theme)?.ready() ?? true
  } catch {
    return true // The start itself reports what is wrong
  }
}

/** Paints what a compiled theme needs, so that nothing stutters when it starts */
export function paintBackground(theme: CelestialTheme) {
  waiting.get(theme)?.prepare(window.innerWidth, window.innerHeight)
}

let held = false
/** Stops drawing for as long as something covers the whole page */
export function holdBackground(hold: boolean) {
  held = hold
}

let still = false
/**
 * While something else moves in front of a theme and has to line up with it,
 * the theme takes no notice of the pointer. It eases towards it afterwards.
 */
export function ignorePointer(ignore: boolean) {
  still = ignore
}

/** Runs a theme until the returned function is called */
export function startBackground(
  canvas: HTMLCanvasElement,
  theme: CelestialTheme,
  getPointer: () => { x: number; y: number } | null,
  /** Called once: true when the first picture is up, false if there is none */
  onReady: (shown: boolean) => void = () => {},
): (() => void) | null {
  const background = waiting.get(theme) ?? createBackground(canvas, theme)
  waiting.delete(theme)
  if (!background) return null

  let width = window.innerWidth
  let height = window.innerHeight
  let quality = 1
  let started = false

  const pointer = { x: width / 2, y: height / 2, on: 0 }
  let frame = 0
  let last = 0
  let seconds = 0
  // Frame pacing: total time and count since the last check
  let spent = 0
  let counted = 0
  let paceBefore = 0
  let settled = false

  const me = { canvas }

  function render(now: number) {
    frame = requestAnimationFrame(render)
    if (document.hidden) {
      last = 0
      return
    }
    if (!started) {
      try {
        if (!background!.ready()) return
        background!.resize(width, height, quality)
        background!.draw(seconds, pointer)
      } catch (error) {
        console.error(error)
        stop()
        onReady(false)
        return
      }
      started = true
      running = me
      onReady(true)
      return
    }
    if (held) {
      last = 0
      return
    }
    const elapsed = last ? now - last : 16
    if (elapsed < 15) return
    last = now
    seconds += Math.min(elapsed, 100) / 1000

    // Ease towards the pointer so nothing ever jumps
    const at = still ? null : getPointer()
    const ease = 1 - Math.exp(-Math.min(elapsed, 100) / 140)
    if (at) {
      if (pointer.on < 0.01) Object.assign(pointer, at)
      pointer.x += (at.x - pointer.x) * ease
      pointer.y += (at.y - pointer.y) * ease
    }
    pointer.on += ((at ? 1 : 0) - pointer.on) * ease * 0.5

    // On devices that can't keep up, trade some sharpness for smoothness
    if (!settled && elapsed < 250) {
      spent += elapsed
      counted++
    }
    if (counted >= 90) {
      const pace = spent / counted
      spent = counted = 0
      if (paceBefore && pace > paceBefore * 0.92) {
        // Drawing less didn't help, so something else sets the pace (such as a
        // phone's low power mode). Go back to the sharper picture and stay there.
        quality /= 0.78
        settled = true
        background!.resize(width, height, quality)
      } else if (pace > 25 && quality > 0.6) {
        paceBefore = pace
        quality *= 0.78
        background!.resize(width, height, quality)
      } else {
        paceBefore = 0
      }
    }

    background!.draw(seconds, pointer)
  }
  frame = requestAnimationFrame(render)

  let settle = 0
  function onResize() {
    window.clearTimeout(settle)
    settle = window.setTimeout(() => {
      if (!isRealResize(width, height, window.innerWidth, window.innerHeight))
        return
      width = window.innerWidth
      height = window.innerHeight
      if (started) background!.resize(width, height, quality)
    }, 120)
  }
  window.addEventListener('resize', onResize)

  function stop() {
    cancelAnimationFrame(frame)
    window.clearTimeout(settle)
    window.removeEventListener('resize', onResize)
    background!.dispose()
    if (running === me) running = null
  }
  return stop
}
