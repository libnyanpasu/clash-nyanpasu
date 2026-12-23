import { cva } from 'class-variance-authority'
import { area, curveBasis, line, range } from 'd3'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@nyanpasu/utils'
import { useWaveDrift } from './use-subscription-quota-wave-drift'
import type { SubscriptionQuotaWaveStyle } from './widget-config'

// Whole periods must fit twice into the 2000-unit width for a seamless loop.
const samples = range(-20, 2021, 10)

const waveFillVariants = cva('', {
  variants: {
    fill: { back: '', front: '', tint: '', tankBack: '', tankFront: '' },
    tone: { normal: '', low: '' },
  },
  compoundVariants: [
    { fill: 'back', tone: 'normal', className: 'fill-primary-container/55' },
    { fill: 'front', tone: 'normal', className: 'fill-primary-container/80' },
    { fill: 'tint', tone: 'normal', className: 'fill-primary/10' },
    { fill: 'back', tone: 'low', className: 'fill-error-container/40' },
    { fill: 'front', tone: 'low', className: 'fill-error-container/60' },
    { fill: 'tint', tone: 'low', className: 'fill-error-container/30' },
    { fill: 'tankBack', tone: 'normal', className: 'fill-primary/50' },
    { fill: 'tankFront', tone: 'normal', className: 'fill-primary' },
    { fill: 'tankBack', tone: 'low', className: 'fill-error/50' },
    { fill: 'tankFront', tone: 'low', className: 'fill-error' },
  ],
})

const waveStrokeVariants = cva('', {
  variants: {
    stroke: { strong: '', faint: '' },
    tone: { normal: '', low: '' },
  },
  compoundVariants: [
    { stroke: 'strong', tone: 'normal', className: 'stroke-primary' },
    { stroke: 'faint', tone: 'normal', className: 'stroke-primary/40' },
    { stroke: 'strong', tone: 'low', className: 'stroke-error' },
    { stroke: 'faint', tone: 'low', className: 'stroke-error/40' },
  ],
})

type WaveLayer = {
  name: string
  phase: number
  duration: number
  direction: PlaybackDirection
  fill?: 'back' | 'front' | 'tint' | 'tankBack' | 'tankFront'
  stroke?: 'strong' | 'faint'
  // A resting waterline is a single line, so the extra layer is dropped.
  animatedOnly?: boolean
}

// Amplitudes are in CSS pixels and stay below the headroom above the 100% level.
const waveStyles = {
  // Water body with two translucent layers, like the website's client preview.
  filled: {
    amplitude: 4,
    period: 500,
    layers: [
      {
        name: 'back',
        phase: Math.PI,
        duration: 12000,
        direction: 'normal',
        fill: 'back',
      },
      {
        name: 'front',
        phase: 0,
        duration: 18000,
        direction: 'reverse',
        fill: 'front',
      },
    ],
  },
  // The original wave lines over a faint tint.
  outline: {
    amplitude: 5,
    period: 1000,
    layers: [
      {
        name: 'primary',
        phase: 0,
        duration: 9000,
        direction: 'normal',
        fill: 'tint',
        stroke: 'strong',
      },
      {
        name: 'secondary',
        phase: Math.PI,
        duration: 13000,
        direction: 'normal',
        stroke: 'faint',
        animatedOnly: true,
      },
    ],
  },
  // The same water in a narrow vessel, so the waves are shallower.
  tank: {
    amplitude: 3,
    period: 1000,
    layers: [
      {
        name: 'back',
        phase: Math.PI,
        duration: 6000,
        direction: 'normal',
        fill: 'tankBack',
      },
      {
        name: 'front',
        phase: 0,
        duration: 9000,
        direction: 'reverse',
        fill: 'tankFront',
      },
    ],
  },
} satisfies Record<
  SubscriptionQuotaWaveStyle | 'tank',
  { amplitude: number; period: number; layers: WaveLayer[] }
>

function visibleLayers(
  waveStyle: keyof typeof waveStyles,
  animateWave: boolean,
): WaveLayer[] {
  return waveStyles[waveStyle].layers.filter(
    (layer: WaveLayer) => animateWave || !layer.animatedOnly,
  )
}

/** The waves and the body below them, filling the box up to `percent`. */
function QuotaWater({
  percent,
  waveStyle,
  animateWave,
  isLow,
  className,
}: {
  percent: number
  waveStyle: keyof typeof waveStyles
  animateWave: boolean
  isLow: boolean
  className: string
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const { amplitude: maxAmplitude, period } = waveStyles[waveStyle]
  const level = 200 * (1 - Math.max(0, Math.min(100, percent)) / 100)
  const hasWater = percent > 0
  const tone = isLow ? 'low' : 'normal'
  const layers = useMemo(
    () => (hasWater ? visibleLayers(waveStyle, animateWave) : []),
    [hasWater, waveStyle, animateWave],
  )
  const drifts = useMemo(
    () =>
      animateWave
        ? layers.map(({ duration, direction }) => ({
            distance: '-50%',
            duration,
            direction,
          }))
        : [],
    [layers, animateWave],
  )

  // The viewBox is stretched over the water area, so a constant pixel amplitude
  // needs the area's layout height.
  const [height, setHeight] = useState(0)
  const amplitude =
    animateWave && height > 0 ? (maxAmplitude * 200) / height : 0

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return

    const measure = () => setHeight(root.offsetHeight)
    measure()

    const observer = new ResizeObserver(measure)
    observer.observe(root)

    return () => observer.disconnect()
  }, [])

  useWaveDrift(rootRef, drifts)

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      data-slot="subscription-quota-wave"
      data-percent={percent}
      className={cn('pointer-events-none overflow-x-clip', className)}
    >
      <div
        className="size-full transition-transform duration-700 ease-in-out motion-reduce:transition-none"
        style={{ transform: `translateY(${level / 2}%)` }}
      >
        {layers.map((layer) => {
          const y = (x: number) =>
            amplitude * Math.sin((x / period) * Math.PI * 2 + layer.phase)
          const body = area<number>()
            .x((x) => x)
            .y0(200)
            .y1(y)
            .curve(curveBasis)
          const outline = line<number>()
            .x((x) => x)
            .y(y)
            .curve(curveBasis)

          return (
            <svg
              key={layer.name}
              data-wave-drift
              viewBox="0 0 2000 200"
              preserveAspectRatio="none"
              className="absolute inset-y-0 left-0 h-full w-[200%] overflow-visible"
            >
              {layer.fill && (
                <path
                  d={body(samples) ?? ''}
                  className={waveFillVariants({ fill: layer.fill, tone })}
                />
              )}
              {layer.stroke && (
                <path
                  d={outline(samples) ?? ''}
                  fill="none"
                  className={waveStrokeVariants({ stroke: layer.stroke, tone })}
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
          )
        })}
      </div>
    </div>
  )
}

/** Water over the card, reaching the top of its box at 100%. */
export function SubscriptionQuotaWave(props: {
  percent: number
  waveStyle: SubscriptionQuotaWaveStyle
  animateWave: boolean
  isLow: boolean
}) {
  return (
    <QuotaWater
      {...props}
      className="absolute inset-x-0 top-(--quota-headroom) bottom-0"
    />
  )
}

/** Water in a rounded vessel, with headroom left above 100%. */
export function SubscriptionQuotaTank(props: {
  percent: number
  animateWave: boolean
  isLow: boolean
}) {
  return (
    <div
      className={cn(
        'bg-surface-container-highest relative w-[min(32cqw,56cqmin)] shrink-0 overflow-hidden',
        'rounded-[max(0.5rem,calc(var(--radius-extra-large)-var(--w-pad-y)))]',
      )}
      data-slot="subscription-quota-tank"
    >
      <QuotaWater
        {...props}
        waveStyle="tank"
        className="absolute inset-x-0 top-2 bottom-0"
      />
    </div>
  )
}
