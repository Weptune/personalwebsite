import {
  backgroundReady,
  holdBackground,
  ignorePointer,
  paintBackground,
  prepareBackground,
  type CelestialTheme,
} from '@/lib/backgrounds'
import { Renderer } from '@/lib/backgrounds/gl'
import {
  COVERED,
  LIFTING,
  SECONDS,
  type Act,
  type Shot,
  type Size,
} from './act'
import { moonAct } from './moon'
import { oceanAct } from './ocean'
import { skyAct } from './sky'
import { starsAct } from './stars'
import { sunAct } from './sun'

const ACTS: Record<CelestialTheme, (r: Renderer) => Act> = {
  stars: starsAct,
  sun: sunAct,
  ocean: oceanAct,
  sky: skyAct,
  moon: moonAct,
}

/** When the page starts to come back */
const RETURN = 1.3

/** Time lost to a slow start is made up for, so it is never longer than this */
const LIMIT = 2

/** The most pixels worth drawing: a 1440p screen, one to one */
const MOST_PIXELS = 3_700_000

interface Stage {
  canvas: HTMLCanvasElement
  renderer: Renderer
  acts: Partial<Record<CelestialTheme, Act>>
}
let stage: Stage | null = null

/** One hidden canvas is kept, so an animation is only ever set up once */
function getStage(): Stage | null {
  if (stage && !stage.renderer.gl.isContextLost()) return stage
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.width = canvas.height = 1
  canvas.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;z-index:9998;touch-action:none'
  const gl = canvas.getContext('webgl')
  if (!gl) return null
  return (stage = { canvas, renderer: new Renderer(gl), acts: {} })
}

const getAct = (on: Stage, theme: CelestialTheme) =>
  (on.acts[theme] ??= ACTS[theme](on.renderer))

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const nextFrame = () =>
  new Promise<number>((resolve) => requestAnimationFrame(resolve))

/** The size to draw at in this window */
function fitted(quality = 1): Size {
  const { innerWidth: w, innerHeight: h, devicePixelRatio: dpr } = window
  const scale =
    quality * Math.min(dpr || 1, 2, Math.sqrt(MOST_PIXELS / (w * h)))
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale,
  }
}

/** Sets up what a change to this theme needs, while the old one plays on */
export async function warm(theme: CelestialTheme) {
  prepareBackground(theme)
  const on = calm() ? null : getStage()
  if (!on) return
  const act = getAct(on, theme)
  while (!on.renderer.ready() || !backgroundReady(theme)) await nextFrame()
  if (stage !== on) return
  act.prepare?.(fitted())
  paintBackground(theme)
}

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

/** For people who prefer less motion, and browsers without WebGL */
async function fade(change: () => void) {
  const sheet = document.createElement('div')
  sheet.style.cssText =
    'position:fixed;inset:0;z-index:9998;background:#05040a;opacity:0'
  document.body.append(sheet)
  const to = (opacity: number) =>
    sheet.animate([{ opacity: 1 - opacity }, { opacity }], {
      duration: 240,
      fill: 'both',
    }).finished
  try {
    await to(1)
    const shown = themeShown()
    change()
    await shown
    await to(0)
  } finally {
    sheet.remove()
  }
}

/** Keys that would press or move something on the page nobody can see */
const PAGE_KEYS = new Set([
  'Enter',
  ' ',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
])

/**
 * Covers the whole page, calls `change` while nothing of it can be seen, and
 * gives way to the new theme and then to the page. Over in two seconds.
 */
export async function play(theme: CelestialTheme, change: () => void) {
  if (document.hidden) return change()
  const on = calm() ? null : getStage()
  if (!on) return fade(change)
  const { canvas, renderer } = on
  prepareBackground(theme)
  const act = getAct(on, theme)
  while (!renderer.ready() || !backgroundReady(theme)) await nextFrame()

  // Leaving for another page ends it at once
  let cut = false
  const onLeave = () => (cut = true)
  document.addEventListener('astro:before-swap', onLeave)

  const shot: Shot = {
    time: 0,
    veil: 0,
    lift: 0,
    width: 1,
    height: 1,
    scale: 1,
  }
  const holdKeys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || shot.time > RETURN) return
    if (!PAGE_KEYS.has(e.key)) return
    e.preventDefault()
    e.stopPropagation()
  }
  window.addEventListener('keydown', holdKeys, true)

  let quality = 1
  let size = [0, 0]
  const fit = () => {
    size = [window.innerWidth, window.innerHeight]
    Object.assign(shot, fitted(quality))
    canvas.width = shot.width
    canvas.height = shot.height
  }
  const show = (time: number) => {
    shot.time = time
    shot.veil = Math.min(1, time / COVERED)
    shot.lift = Math.min(1, Math.max(0, (time - LIFTING) / (SECONDS - LIFTING)))
    const { gl } = renderer
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    act.draw(shot)
  }

  let page: Animation[] = []
  try {
    fit()
    paintBackground(theme)
    show(0)
    // Reading a pixel waits for whatever that had to paint, so that the clock
    // starts with nothing left to do
    const { gl } = renderer
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    canvas.style.pointerEvents = 'auto'
    document.body.append(canvas)

    let shown = false
    let slow = 0
    // The first frame can still carry the time from before that wait
    await nextFrame()
    let last = await nextFrame()
    const start = last
    for (let time = 0; time < SECONDS && !cut; ) {
      const now = await nextFrame()
      const gap = now - last
      last = now
      if (
        window.innerWidth !== size[0] ||
        // Phones change the height a little as their toolbar slides away
        Math.abs(window.innerHeight - size[1]) > 120
      )
        fit()
      // A device that can't keep up gets a softer picture instead of a slow one
      slow = gap > 24 && gap < 200 ? slow + 1 : Math.max(0, slow - 0.5)
      if (slow > 4 && quality > 0.5) {
        quality *= 0.72
        slow = 0
        fit()
      }

      const left = Math.max(0.1, LIMIT - (now - start) / 1000)
      const hurry = Math.min(1.5, Math.max(1, (SECONDS - time) / left))
      time += (Math.min(gap, 100) / 1000) * hurry
      if (!page.length) time = Math.min(time, COVERED)
      // The Sky shows the new theme early, the others keep it for the end
      else if (!shown)
        time = Math.min(time, theme === 'sky' ? COVERED + 0.03 : LIFTING)
      show(time)

      if (time === COVERED && !page.length) {
        // The covered page has to be on screen before it changes underneath
        await nextFrame()
        page = Array.from(
          document.querySelectorAll<HTMLElement>(
            'body > header, body > main, body > footer',
          ),
          (part) => {
            const back = part.animate([{ opacity: 0 }, { opacity: 1 }], {
              duration: (SECONDS - RETURN) * 1000,
              easing: 'cubic-bezier(0.3, 0, 0.3, 1)',
              fill: 'both',
            })
            back.pause()
            return back
          },
        )
        themeShown().then(() => {
          shown = true
          // Nothing of it can be seen yet, so it need not be drawn
          if (theme !== 'sky') holdBackground(true)
        })
        ignorePointer(true)
        change()
        last = await nextFrame()
      }
      if (time >= LIFTING - 0.05) holdBackground(false)
      if (time >= RETURN) {
        canvas.style.pointerEvents = 'none'
        for (const part of page) part.currentTime = (time - RETURN) * 1000
      }
    }
  } finally {
    holdBackground(false)
    ignorePointer(false)
    document.removeEventListener('astro:before-swap', onLeave)
    window.removeEventListener('keydown', holdKeys, true)
    page.forEach((part) => part.cancel())
    canvas.remove()
    canvas.width = canvas.height = 1
  }
}
