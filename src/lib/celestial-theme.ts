import type { CelestialTheme } from '@/lib/backgrounds'

/** Everything that decides which of the five skies the site is showing */

const COLORS: Record<
  CelestialTheme,
  { primary: string; nebula: string[]; deep: [string, string] }
> = {
  stars: {
    primary: 'oklch(0.76 0.22 295)',
    nebula: [
      '0.35 0.18 280',
      '0.28 0.15 200',
      '0.2 0.1 270',
      '0.22 0.12 300',
      '0.20 0.1 210',
    ],
    deep: ['oklch(0.06 0.01 260)', 'oklch(0.03 0 0)'],
  },
  sun: {
    primary: 'oklch(0.85 0.08 75)',
    nebula: [
      '0.12 0.02 30',
      '0.10 0.015 50',
      '0.08 0.01 25',
      '0.11 0.02 35',
      '0.07 0.01 15',
    ],
    deep: ['oklch(0.05 0.015 35)', 'oklch(0.02 0.005 20)'],
  },
  ocean: {
    primary: 'oklch(0.82 0.08 185)',
    nebula: [
      '0.24 0.10 195',
      '0.18 0.08 175',
      '0.15 0.06 210',
      '0.22 0.09 190',
      '0.14 0.05 230',
    ],
    deep: ['oklch(0.05 0.02 200)', 'oklch(0.02 0.01 220)'],
  },
  sky: {
    primary: 'oklch(0.82 0.18 345)',
    nebula: [
      '0.24 0.09 340',
      '0.20 0.07 300',
      '0.18 0.06 320',
      '0.25 0.08 355',
      '0.16 0.05 270',
    ],
    deep: ['oklch(0.05 0.02 280)', 'oklch(0.02 0.01 300)'],
  },
  moon: {
    primary: 'oklch(0.82 0 0)',
    nebula: [
      '0.08 0.01 240',
      '0.06 0.008 240',
      '0.04 0.005 240',
      '0.07 0.009 240',
      '0.05 0.006 240',
    ],
    deep: ['oklch(0.03 0.005 240)', 'oklch(0.01 0.002 240)'],
  },
}

export const savedTheme = () => {
  const theme = localStorage.getItem('celestial-theme') as CelestialTheme
  return theme in COLORS ? theme : 'stars'
}

/** Puts a theme's colours on the page (Head.astro does the same before load) */
export function applyThemeColors(theme: CelestialTheme) {
  const { primary, nebula, deep } = COLORS[theme]
  const root = document.documentElement
  root.setAttribute('data-celestial-theme', theme)
  root.style.colorScheme = 'dark'
  root.style.backgroundColor = deep[1]
  root.style.setProperty('--background', deep[0])
  root.style.setProperty('--primary', primary)
  nebula.forEach((color, i) =>
    root.style.setProperty(`--nebula-color-${i + 1}`, `oklch(${color})`),
  )
  root.style.setProperty('--deep-space-1', deep[0])
  root.style.setProperty('--deep-space-2', deep[1])
}

function switchTo(theme: CelestialTheme) {
  localStorage.setItem('celestial-theme', theme)
  applyThemeColors(theme)
  document.dispatchEvent(
    new CustomEvent('celestial-theme-change', { detail: { theme } }),
  )
}

const loadStage = () => import('@/lib/transitions')

/** The theme that is sweeping in right now */
let incoming: CelestialTheme | null = null
/** Asked for meanwhile, to follow when it is done */
let upNext: (() => void) | null = null

/** Where the pointer last pressed: animations start from there */
let pressed = { x: -1, y: -1, at: 0 }
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (e) => (pressed = { x: e.clientX, y: e.clientY, at: performance.now() }),
    { passive: true, capture: true },
  )
}

/** Gets an animation ready early, for example while its button is hovered */
export function warmTheme(theme: CelestialTheme) {
  if (theme === savedTheme() || incoming) return
  loadStage()
    .then((stage) => stage.warm(theme))
    .catch(() => {})
}

/**
 * Changes the theme: the new sky sweeps in behind the page. Asking for the theme that is already
 * showing, or already on its way, changes nothing; another one waits its turn.
 */
export async function changeTheme(
  theme: CelestialTheme,
  /** Runs just before the rest of the page hears about the change */
  before: () => void = () => {},
) {
  if (incoming) {
    upNext = theme === incoming ? null : () => void changeTheme(theme, before)
    return
  }
  if (theme === document.documentElement.getAttribute('data-celestial-theme')) {
    if (localStorage.getItem('celestial-theme') !== theme) switchTo(theme)
    return
  }
  incoming = theme
  let switched = false
  const once = () => {
    if (switched) return
    switched = true
    before()
    switchTo(theme)
  }
  const recent = performance.now() - pressed.at < 1500
  const from = recent
    ? { x: pressed.x, y: pressed.y }
    : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  try {
    await (await loadStage()).play(theme, from, once)
  } catch (error) {
    console.error(error)
  } finally {
    once()
    incoming = null
    const next = upNext
    upNext = null
    next?.()
  }
}
