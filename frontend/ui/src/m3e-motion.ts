/**
 * Material 3 Expressive spring physics presets for `motion/react`.
 *
 * Spatial springs govern position, size, scale, and radius (may overshoot);
 * effects springs govern opacity, color, and blur (`dampingRatio: 1.0`, never overshoot).
 */
export const M3E_MOTION = {
  expressive: {
    fastSpatial: {
      type: 'spring' as const,
      stiffness: 800,
      damping: 33.9,
      mass: 1,
    },
    defaultSpatial: {
      type: 'spring' as const,
      stiffness: 380,
      damping: 31.2,
      mass: 1,
    },
    slowSpatial: {
      type: 'spring' as const,
      stiffness: 200,
      damping: 22.6,
      mass: 1,
    },
    fastEffects: {
      type: 'spring' as const,
      stiffness: 3800,
      damping: 123.3,
      mass: 1,
    },
    defaultEffects: {
      type: 'spring' as const,
      stiffness: 1600,
      damping: 80.0,
      mass: 1,
    },
    slowEffects: {
      type: 'spring' as const,
      stiffness: 800,
      damping: 56.6,
      mass: 1,
    },
  },
  standard: {
    fastSpatial: {
      type: 'spring' as const,
      stiffness: 1400,
      damping: 67.3,
      mass: 1,
    },
    defaultSpatial: {
      type: 'spring' as const,
      stiffness: 700,
      damping: 47.6,
      mass: 1,
    },
    slowSpatial: {
      type: 'spring' as const,
      stiffness: 300,
      damping: 31.2,
      mass: 1,
    },
    fastEffects: {
      type: 'spring' as const,
      stiffness: 3800,
      damping: 123.3,
      mass: 1,
    },
    defaultEffects: {
      type: 'spring' as const,
      stiffness: 1600,
      damping: 80.0,
      mass: 1,
    },
    slowEffects: {
      type: 'spring' as const,
      stiffness: 800,
      damping: 56.6,
      mass: 1,
    },
  },
  instant: {
    duration: 0,
  },
} as const

export type PopupRevealSpeed = 'fast' | 'default'

export interface PopupRevealOptions {
  side?: string
  speed?: PopupRevealSpeed
  /** Slide in from the anchor as well as grow; off, the anchor edge stays put. */
  slide?: boolean
  reducedMotion?: boolean
}

/**
 * Shared anchor-origin transform + opacity pop animation for floating overlays
 * (`Popover`, `DropdownMenu`, `ContextMenu`, `Menubar`, `SplitButton`, `Select`,
 * `HoverCard`).
 *
 * Intentionally avoids CSS `clip-path: inset(... round ...)`, which cuts a
 * circular arc and clips `corner-shape: superellipse(1.25)` borders and outer
 * box shadows. Uses GPU-composited `scaleX`/`scaleY`/`x`/`y` anchored at the
 * Radix popper transform-origin instead.
 */
export function getPopupRevealMotion({
  side = 'bottom',
  speed = 'fast',
  slide = true,
  reducedMotion = false,
}: PopupRevealOptions = {}) {
  const distance = slide ? 6 : 0
  const closed =
    side === 'top'
      ? { opacity: 0, scaleX: 0.9, scaleY: 0.78, y: distance, x: 0 }
      : side === 'left'
        ? { opacity: 0, scaleX: 0.78, scaleY: 0.9, x: distance, y: 0 }
        : side === 'right'
          ? { opacity: 0, scaleX: 0.78, scaleY: 0.9, x: -distance, y: 0 }
          : { opacity: 0, scaleX: 0.9, scaleY: 0.78, y: -distance, x: 0 }

  const open = { opacity: 1, scaleX: 1, scaleY: 1, x: 0, y: 0 }

  const spatial =
    speed === 'default'
      ? M3E_MOTION.expressive.defaultSpatial
      : M3E_MOTION.expressive.fastSpatial
  const effects =
    speed === 'default'
      ? M3E_MOTION.expressive.defaultEffects
      : M3E_MOTION.expressive.fastEffects

  return {
    initial: reducedMotion ? (false as const) : closed,
    animate: reducedMotion ? { opacity: 1 } : open,
    exit: reducedMotion ? { opacity: 0 } : closed,
    transition: reducedMotion
      ? M3E_MOTION.instant
      : {
          scaleX: spatial,
          scaleY: spatial,
          x: spatial,
          y: spatial,
          opacity: effects,
        },
  }
}
