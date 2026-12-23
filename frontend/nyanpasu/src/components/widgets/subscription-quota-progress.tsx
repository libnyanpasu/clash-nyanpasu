import { cva } from 'class-variance-authority'
import { line, range } from 'd3'
import { useMemo, useRef } from 'react'
import { useWaveDrift } from './use-subscription-quota-wave-drift'

const WAVELENGTH = 20
const AMPLITUDE = 3
const HEIGHT = 10

// Longer than any widget is wide, so the bar never runs out of wave.
const samples = range(0, 2001, 2)

const waveStrokeVariants = cva('', {
  variants: {
    tone: { normal: 'stroke-primary', low: 'stroke-error' },
  },
})

const stopVariants = cva('absolute right-0 size-1 rounded-full', {
  variants: {
    tone: { normal: 'bg-primary', low: 'bg-error' },
  },
})

/** A Material 3 Expressive wavy progress bar of the remaining quota. */
export function SubscriptionQuotaProgress({
  percent,
  animateWave,
  isLow,
}: {
  percent: number
  animateWave: boolean
  isLow: boolean
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const clamped = Math.max(0, Math.min(100, percent))
  const hasActive = clamped > 0
  const isFull = clamped === 100
  const tone = isLow ? 'low' : 'normal'
  const amplitude = animateWave ? AMPLITUDE : 0
  const path = line<number>()
    .x((x) => x)
    .y(
      (x) => HEIGHT / 2 + amplitude * Math.sin((x / WAVELENGTH) * Math.PI * 2),
    )(samples)

  const drifts = useMemo(
    () =>
      animateWave && hasActive
        ? [
            {
              distance: `-${WAVELENGTH}px`,
              duration: 1000,
              direction: 'normal' as const,
            },
          ]
        : [],
    [animateWave, hasActive],
  )

  useWaveDrift(rootRef, drifts)

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      data-slot="subscription-quota-progress"
      data-percent={percent}
      className="pointer-events-none flex h-2.5 shrink-0 items-center gap-1.5"
    >
      {hasActive && (
        <div
          className="relative h-full shrink-0 overflow-hidden rounded-full transition-[width] duration-700 ease-in-out motion-reduce:transition-none"
          // Short of 100%, room is kept for the gap and the end of the track.
          style={{
            width: isFull
              ? '100%'
              : `max(0.25rem, (100% - 0.875rem) * ${clamped / 100})`,
          }}
          data-slot="subscription-quota-progress-indicator"
        >
          <svg
            data-wave-drift
            width={2000}
            height={HEIGHT}
            className="absolute top-0 left-0"
          >
            <path
              d={path ?? ''}
              fill="none"
              strokeWidth={4}
              strokeLinecap="round"
              className={waveStrokeVariants({ tone })}
            />
          </svg>
        </div>
      )}

      {!isFull && (
        <div
          className="bg-surface-container-highest relative flex h-1 min-w-0 flex-1 items-center rounded-full"
          data-slot="subscription-quota-progress-track"
        >
          <span
            className={stopVariants({ tone })}
            data-slot="subscription-quota-progress-stop"
          />
        </div>
      )}
    </div>
  )
}
