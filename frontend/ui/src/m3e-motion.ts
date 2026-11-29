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
