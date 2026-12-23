import { useReducedMotion } from 'motion/react'
import { useEffect, type RefObject } from 'react'

export type WaveDrift = {
  // A CSS length covering whole wave periods, so the loop is seamless.
  distance: string
  duration: number
  direction: PlaybackDirection
}

/**
 * Drifts the `[data-wave-drift]` elements under the root sideways, one `drifts`
 * entry each in document order. Motion rests while the graphic is hidden or
 * offscreen, and never starts with reduced motion.
 */
export function useWaveDrift(
  rootRef: RefObject<HTMLElement | null>,
  drifts: WaveDrift[],
) {
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const root = rootRef.current
    if (!root || reducedMotion || drifts.length === 0) return

    const animations = Array.from(
      root.querySelectorAll('[data-wave-drift]'),
      (wave, index) => {
        const { distance, duration, direction } = drifts[index]

        return wave.animate(
          [
            { transform: 'translateX(0)' },
            { transform: `translateX(${distance})` },
          ],
          { duration, direction, iterations: Infinity },
        )
      },
    )

    let visible = true
    const sync = () => {
      for (const animation of animations) {
        if (visible && !document.hidden) animation.play()
        else animation.pause()
      }
    }
    const observer = new IntersectionObserver((entries) => {
      visible = entries.at(-1)?.isIntersecting ?? false
      sync()
    })
    observer.observe(root)
    document.addEventListener('visibilitychange', sync)
    sync()

    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      animations.forEach((animation) => animation.cancel())
    }
  }, [rootRef, reducedMotion, drifts])
}
