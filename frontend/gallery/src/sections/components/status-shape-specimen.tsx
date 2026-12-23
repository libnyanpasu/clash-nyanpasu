import { useEffect, useRef, useState } from 'react'
import {
  Button,
  SegmentedButton,
  SegmentedButtonItem,
  Slider,
  STATUS_SHAPE_MOTION,
  StatusShape,
  type StatusShapeMotion,
  type StatusShapeState,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { SpecimenCard } from '../../studio/stage'

const STATES = ['idle', 'active', 'running', 'error'] as const

const STATE_LABELS: Record<StatusShapeState, string> = {
  idle: 'Stopped',
  active: 'Running',
  running: 'Restarting',
  error: 'Core exited unexpectedly',
}

const DEMO_WORK_MS = 2400

/** The slider edits degrees per second, so that zero means still. */
const toDegrees = (turnDuration: number | null) =>
  turnDuration == null ? 0 : 360 / turnDuration

const TUNABLES = [
  { key: 'petals', label: 'Petals', min: 4, max: 16, step: 1 },
  { key: 'depth', label: 'Depth', min: 0, max: 14, step: 1 },
  { key: 'scale', label: 'Scale', min: 0.6, max: 1.2, step: 0.01 },
] as const

export function StatusShapeSpecimen() {
  const [state, setState] = useState<StatusShapeState>('active')
  const [config, setConfig] =
    useState<Record<StatusShapeState, StatusShapeMotion>>(STATUS_SHAPE_MOTION)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  const current = config[state]
  const isSolid = state === 'active' || state === 'running'

  const select = (next: StatusShapeState) => {
    window.clearTimeout(timerRef.current)
    setState(next)
  }

  const playRestart = (outcome: StatusShapeState) => {
    select('running')
    timerRef.current = window.setTimeout(() => setState(outcome), DEMO_WORK_MS)
  }

  const tune = (patch: Partial<StatusShapeMotion>) => {
    setConfig((previous) => ({
      ...previous,
      [state]: { ...previous[state], ...patch },
    }))
  }

  return (
    <SpecimenCard
      title="StatusShape State Machine"
      description="A corner shape whose motion follows a state: still when off, slow when on, faster while work runs, stopped after a failure. Finishing work spreads one ripple from the shape. Tune each state on its own."
      slots={['status-shape', 'status-shape-figure', 'status-shape-spinner']}
      controls={
        <div className="flex w-full flex-col gap-4">
          <SegmentedButton
            variant="tabs"
            size="sm"
            value={state}
            onValueChange={(next) => {
              if (next) select(next as StatusShapeState)
            }}
          >
            {STATES.map((value) => (
              <SegmentedButtonItem key={value} value={value}>
                {value}
              </SegmentedButtonItem>
            ))}
          </SegmentedButton>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-xs">
                <span className="text-on-surface-variant font-medium">
                  Turn
                </span>
                <span className="font-mono tabular-nums">
                  {current.turnDuration == null
                    ? 'still'
                    : `${Number(current.turnDuration.toFixed(1))}s`}
                </span>
              </div>
              <Slider
                aria-label="Turn speed"
                min={0}
                max={360}
                step={7.5}
                value={toDegrees(current.turnDuration)}
                onValueChange={(degrees) =>
                  tune({ turnDuration: degrees === 0 ? null : 360 / degrees })
                }
              />
            </div>

            {TUNABLES.map(({ key, label, ...range }) => (
              <div key={key} className="flex flex-col gap-1">
                <div className="flex justify-between text-xs">
                  <span className="text-on-surface-variant font-medium">
                    {label}
                  </span>
                  <span className="font-mono tabular-nums">{current[key]}</span>
                </div>
                <Slider
                  {...range}
                  aria-label={label}
                  value={current[key]}
                  onValueChange={(value) => tune({ [key]: value })}
                />
              </div>
            ))}
          </div>
        </div>
      }
      code={`<StatusShape state={state} className="text-on-primary" />`}
    >
      <div className="flex flex-col items-center gap-4 py-4">
        <div
          className={cn(
            'rounded-extra-large relative isolate overflow-hidden',
            'flex h-44 w-full max-w-92 flex-col justify-between p-5',
            'transition-colors duration-300 motion-reduce:transition-none',
            isSolid
              ? 'bg-primary text-on-primary'
              : 'bg-surface-container-lowest dark:bg-surface-container text-on-surface',
          )}
        >
          <StatusShape
            state={state}
            motionConfig={config}
            className={cn(
              '-z-10',
              state === 'error'
                ? 'text-error'
                : isSolid
                  ? 'text-on-primary'
                  : 'text-on-surface',
            )}
          />

          <span className="text-3xl font-medium">mihomo</span>
          <span
            className={cn(
              'text-sm font-semibold',
              state === 'error' && 'text-error',
            )}
          >
            {STATE_LABELS[state]}
          </span>
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => playRestart('active')}>
            Restart, succeeds
          </Button>
          <Button onClick={() => playRestart('error')}>Restart, fails</Button>
          <Button onClick={() => setConfig(STATUS_SHAPE_MOTION)}>
            Reset values
          </Button>
        </div>
      </div>
    </SpecimenCard>
  )
}
