import {
  backgroundReady,
  prepareBackground,
  redrawBackground,
  type CelestialTheme,
} from '@/lib/backgrounds'
import { EDGES, type View } from './edges'
import { createStage, type Stage } from './stage'

let stage: Stage | null = null

/** One small canvas is kept, so shaders are only ever compiled once */
function getStage() {
  if (!stage || stage.lost())
    stage = createStage(document.createElement('canvas'))
  return stage
}

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Compiles what a change to this theme needs, while the old one plays on */
export function warm(theme: CelestialTheme) {
  getStage()?.prepare(calm() ? 'plain' : theme)
  prepareBackground(theme)
}

const nextFrame = () =>
  new Promise<number>((resolve) => requestAnimationFrame(resolve))

/** Resolves when the new theme has drawn its first picture */
function themeShown() {
  return new Promise<void>((resolve) => {
    const done = () => {
      window.clearTimeout(timer)
      document.removeEventListener('celestial-background-ready', done)
      resolve()
    }
    const timer = window.setTimeout(done, 3000)
    document.addEventListener('celestial-background-ready', done)
  })
}

/**
 * Lays a still of the old sky over the background, calls `change` to start the
 * new theme underneath, and sweeps the still away. The page stays in front of
 * it all, readable and clickable.
 */
export async function play(
  theme: CelestialTheme,
  from: { x: number; y: number },
  change: () => void,
) {
  const sky = document.getElementById('celestial-bg')
  const on = document.hidden || !sky ? null : getStage()
  if (!on || !sky) return change()
  const look = calm() ? 'plain' : theme
  warm(theme)
  while (!on.ready() || !backgroundReady(theme)) await nextFrame()
  await nextFrame()

  const picture = redrawBackground()
  if (!picture) return change()
  const width = window.innerWidth
  const height = window.innerHeight
  // Sharp on any screen; only beyond 4K is it scaled down
  const scale = Math.min(
    window.devicePixelRatio || 1,
    2,
    Math.sqrt(8_300_000 / (width * height)),
  )
  const { canvas } = on
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
  const view: View = {
    width: canvas.width,
    height: canvas.height,
    scale,
    from: [from.x * scale, (height - from.y) * scale],
  }

  try {
    const stars = document.getElementById('starfield')
    on.capture(picture, stars as HTMLCanvasElement | null)
    on.draw(look, 0, view)
    sky.append(canvas)

    const shown = themeShown()
    change()
    await shown

    const seconds = look === 'plain' ? 0.4 : EDGES[look].seconds
    let last = await nextFrame()
    for (let share = 0; share < 1; ) {
      const now = await nextFrame()
      // A late frame may hurry the sweep a little, but never make it jump
      share += Math.min(now - last, 50) / 1000 / seconds
      last = now
      on.draw(look, Math.min(1, share), view)
    }
  } finally {
    on.rest()
  }
}
