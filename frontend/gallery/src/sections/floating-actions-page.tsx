import AddRounded from '~icons/material-symbols/add-rounded'
import ArrowDownwardRounded from '~icons/material-symbols/arrow-downward-rounded'
import BoltRounded from '~icons/material-symbols/bolt-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import CloudUploadRounded from '~icons/material-symbols/cloud-upload-rounded'
import EditRounded from '~icons/material-symbols/edit-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import FilterListRounded from '~icons/material-symbols/filter-list-rounded'
import FlashOnRounded from '~icons/material-symbols/flash-on-rounded'
import KeepRounded from '~icons/material-symbols/keep-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import UndoRounded from '~icons/material-symbols/undo-rounded'
import {
  animate,
  AnimatePresence,
  motion,
  useReducedMotion,
} from 'motion/react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  ActionSwapText,
  Badge,
  Button,
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
  FabMenu,
  FabMenuContent,
  FabMenuItem,
  FabMenuTrigger,
  floatingSurfaceVariants,
  FloatingToolbar,
  FloatingToolbarButton,
  M3E_MOTION,
  MaterialShape,
  Ripple,
  Slider,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useRipple,
  type RippleTargetMode,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { PageHeader, SpecimenCard } from '../studio/stage'

type UtilityState = 'idle' | 'loading' | 'success' | 'error'
type BottomInsetPreset = '0' | '56' | '72'
type SurfaceChoice = 'solid' | 'glass'
type StackSizeChoice = 'matched-56' | 'centered-48'
type MorphPhase = 'idle' | 'testing' | 'success' | 'error'

interface DemoProxyNode {
  id: string
  name: string
  type: string
  features: readonly string[]
  fixed?: boolean
  before: number | null
  after: number
}

const DEMO_PROXY_NODES: readonly DemoProxyNode[] = [
  {
    id: 'tokyo-01',
    name: 'Tokyo-01 · IEPL',
    type: 'Trojan',
    features: ['UDP', 'TFO'],
    fixed: true,
    before: 32,
    after: 28,
  },
  {
    id: 'singapore-02',
    name: 'Singapore-02 · Direct',
    type: 'VLESS',
    features: ['UDP', 'XUDP'],
    before: 48,
    after: 41,
  },
  {
    id: 'osaka-03',
    name: 'Osaka-03 · Anycast',
    type: 'Hysteria2',
    features: ['UDP'],
    before: 148,
    after: 112,
  },
  {
    id: 'hongkong-04',
    name: 'HongKong-04 · BGP',
    type: 'AnyTLS',
    features: ['UDP', 'TFO'],
    before: null,
    after: 19,
  },
]

function delayToneClass(delay: number | 'timeout' | 'testing'): string {
  if (delay === 'testing') return 'text-on-surface-variant'
  if (delay === 'timeout') return 'text-error'
  if (delay > 300) return 'text-error'
  if (delay > 100) return 'text-warn'
  return 'text-ok'
}

function ProxyNodeFeatureChip({
  label,
  variant = 'feature',
}: {
  label: string
  variant?: 'type' | 'feature'
}) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-1.5 py-0.5 text-[9px] leading-none font-medium uppercase',
        variant === 'type'
          ? 'bg-primary/10 text-primary'
          : 'bg-secondary-container text-on-secondary-container',
      )}
    >
      {label}
    </span>
  )
}

function AnimatedLatencyValue({
  value,
  reducedMotion,
  className,
}: {
  value: number
  reducedMotion: boolean
  className?: string
}) {
  const [displayed, setDisplayed] = useState(value)
  const prevRef = useRef<number>(value)

  useEffect(() => {
    const from = prevRef.current
    prevRef.current = value
    if (reducedMotion || from === value) {
      setDisplayed(value)
      return
    }

    const controls = animate(from, value, {
      duration: 0.48,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setDisplayed(Math.round(latest)),
    })

    return () => controls.stop()
  }, [value, reducedMotion])

  return (
    <span
      className={cn(
        'text-center font-mono text-[10px] leading-none font-medium tabular-nums',
        className,
      )}
    >
      {displayed} ms
    </span>
  )
}

function DemoProxyNodeCard({
  node,
  active,
  groupTesting,
  groupError,
  updated,
  reducedMotion,
  watermarkOpacity,
  rippleOpacity,
  sparkleOpacity,
  radiusScale,
  rippleTarget,
  onSelect,
}: {
  node: DemoProxyNode
  active: boolean
  groupTesting: boolean
  groupError: boolean
  updated: boolean
  reducedMotion: boolean
  watermarkOpacity: number
  rippleOpacity: number
  sparkleOpacity: number
  radiusScale: number
  rippleTarget: RippleTargetMode
  onSelect: () => void
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const cardWatermarkRef = useRef<HTMLDivElement>(null)
  const cardRipple = useRipple({ getHost: () => cardRef.current })
  const handleCardRippleClear = cardRipple.onClear
  const [nodeTesting, setNodeTesting] = useState(false)
  const [singleTestResult, setSingleTestResult] = useState<number | null>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (groupTesting) {
      setSingleTestResult(null)
    }
  }, [groupTesting])

  const delayValue = groupError
    ? 'timeout'
    : (singleTestResult ?? (updated ? node.after : node.before))

  const handleDelayClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (groupTesting || nodeTesting) return
    setNodeTesting(true)
    timerRef.current = window.setTimeout(() => {
      const base =
        singleTestResult ?? (updated ? node.after : node.before) ?? node.after
      // Small deterministic delta so repeated single-node tests show the count animation.
      const next =
        base === node.after ? Math.max(12, node.after - 4) : node.after
      setSingleTestResult(next)
      setNodeTesting(false)
      if (!reducedMotion) {
        const cardRect = cardRef.current?.getBoundingClientRect()
        const markRect = cardWatermarkRef.current?.getBoundingClientRect()
        cardRipple.trigger(
          cardRect && markRect
            ? {
                x: markRect.left + markRect.width / 2 - cardRect.left,
                y: markRect.top + markRect.height / 2 - cardRect.top,
              }
            : undefined,
        )
      }
      timerRef.current = null
    }, 900)
  }

  return (
    <Button
      variant="fab"
      asChild
      data-slot="proxy-node-card"
      data-active={String(active)}
      onClick={onSelect}
      className={cn(
        'group/node flex h-14 w-full flex-col items-stretch justify-center gap-1 overflow-hidden px-2 text-left',
        // Isolate the state layer below chips and delay button so hover never
        // dims nested controls or breaks readability over the z-0 watermark.
        'isolate hover:filter-none!',
        'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:transition-colors before:duration-200',
        'active:rounded-medium transition-[background-color,color,box-shadow,border-radius] duration-200',
        active
          ? [
              'bg-primary-container/75 text-on-primary-container shadow-sm',
              'dark:bg-primary-container/50',
              'hover:before:bg-on-primary-container/6',
              'hover:shadow-md',
            ]
          : [
              'bg-surface-container-lowest/78 text-on-surface shadow-none hover:shadow-none',
              'dark:bg-surface-container/70',
              'hover:before:bg-on-surface/6',
            ],
      )}
    >
      <div
        ref={cardRef}
        role="button"
        tabIndex={0}
        aria-pressed={active}
        aria-busy={nodeTesting}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onSelect()
          }
        }}
      >
        {/* Single-node bottom-right spinning MaterialShape watermark (~135° arc tucked into corner) */}
        <div
          ref={cardWatermarkRef}
          aria-hidden
          data-slot="proxy-node-watermark"
          className="pointer-events-none absolute -right-8 -bottom-8 -z-10 flex size-20 items-center justify-center"
        >
          <motion.div
            className="flex size-full items-center justify-center"
            initial={false}
            animate={
              nodeTesting
                ? { scale: 1, opacity: watermarkOpacity }
                : { scale: 0.3, opacity: 0 }
            }
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : {
                    scale: M3E_MOTION.expressive.defaultSpatial,
                    opacity: M3E_MOTION.expressive.defaultEffects,
                  }
            }
          >
            <MaterialShape
              spinning={nodeTesting}
              petals={12}
              depth={nodeTesting ? 5 : 0}
              spinDuration={16}
              className={cn(
                'size-full transition-colors duration-300',
                active ? 'bg-on-primary-container' : 'bg-primary',
              )}
            />
          </motion.div>
        </div>

        {/* Single-node completion ripple (reuses A17 WebGL <Ripple />, matching DelayTestFab tuning) */}
        <div
          aria-hidden
          className="text-ok pointer-events-none absolute inset-0 -z-10"
        >
          <Ripple
            ripples={cardRipple.ripples}
            opacity={rippleOpacity}
            sparkleOpacity={sparkleOpacity}
            radiusScale={radiusScale}
            target={rippleTarget}
            onClear={handleCardRippleClear}
          />
        </div>

        <div className="flex w-full items-center justify-between gap-2 px-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {node.name}
          </span>

          {node.fixed && (
            <span
              className={cn(
                'shrink-0 transition-colors',
                active ? 'text-on-primary-container' : 'text-primary',
              )}
              title="Pinned selection"
              data-slot="proxy-node-fixed-icon"
            >
              <KeepRounded className="size-4" />
            </span>
          )}
        </div>

        <div className="flex w-full items-center justify-between gap-2 px-2">
          <div
            className="flex min-w-0 items-center gap-1 overflow-hidden"
            data-slot="proxy-node-features"
          >
            <ProxyNodeFeatureChip label={node.type} variant="type" />
            {node.features.map((feature) => (
              <ProxyNodeFeatureChip key={feature} label={feature} />
            ))}
          </div>

          {/* Delay pill hides while the bottom-right corner MaterialShape watermark owns testing feedback */}
          <div className="relative shrink-0">
            <motion.div
              initial={false}
              animate={
                nodeTesting
                  ? { opacity: 0, scale: 0.72 }
                  : { opacity: 1, scale: 1 }
              }
              transition={
                reducedMotion
                  ? M3E_MOTION.instant
                  : {
                      scale: M3E_MOTION.expressive.fastSpatial,
                      opacity: M3E_MOTION.expressive.fastEffects,
                    }
              }
              style={{ pointerEvents: nodeTesting ? 'none' : 'auto' }}
            >
              <Button
                variant="raised"
                disabled={groupTesting}
                tabIndex={nodeTesting ? -1 : undefined}
                onClick={handleDelayClick}
                aria-label={`Test latency for ${node.name}`}
                aria-hidden={nodeTesting || undefined}
                data-slot="proxy-node-delay-trigger"
                className={cn(
                  'grid h-5 min-w-11 shrink-0 place-content-center rounded-full px-2 text-center shadow-none',
                  'bg-surface-container-high/90 hover:bg-surface-container-highest',
                  'transition-[background-color,color,opacity,transform] duration-200 active:scale-95',
                  groupTesting &&
                    'hover:bg-surface-container-high/90 cursor-default opacity-55',
                )}
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  {delayValue === null ? (
                    <motion.span
                      key="node-idle-icon"
                      className="grid place-content-center"
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.6, opacity: 0 }}
                      transition={M3E_MOTION.expressive.fastEffects}
                    >
                      <FlashOnRounded
                        className="text-on-surface-variant size-3.5"
                        aria-hidden
                      />
                    </motion.span>
                  ) : (
                    <motion.span
                      key={
                        delayValue === 'timeout'
                          ? 'node-timeout'
                          : 'node-delay-value'
                      }
                      className="grid place-content-center"
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      transition={
                        reducedMotion
                          ? M3E_MOTION.instant
                          : M3E_MOTION.expressive.fastEffects
                      }
                    >
                      {delayValue === 'timeout' ? (
                        <ActionSwapText
                          value="timeout"
                          className={cn(
                            'text-center font-mono text-[10px] leading-none font-medium tabular-nums',
                            delayToneClass('timeout'),
                          )}
                        />
                      ) : (
                        <AnimatedLatencyValue
                          value={delayValue}
                          reducedMotion={reducedMotion}
                          className={delayToneClass(delayValue)}
                        />
                      )}
                    </motion.span>
                  )}
                </AnimatePresence>
              </Button>
            </motion.div>
          </div>
        </div>
      </div>
    </Button>
  )
}

function DelayTestMorphSpecimen({ reducedMotion }: { reducedMotion: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null)
  const watermarkRef = useRef<HTMLDivElement>(null)
  const stageRipple = useRipple({ getHost: () => stageRef.current })
  const handleRippleClear = stageRipple.onClear
  const [phase, setPhase] = useState<MorphPhase>('idle')
  const [rippleTone, setRippleTone] = useState<'success' | 'error'>('success')
  const [autoComplete, setAutoComplete] = useState(true)
  const [updatedValues, setUpdatedValues] = useState(false)
  const [activeNodeId, setActiveNodeId] = useState('tokyo-01')
  const [rippleOpacity, setRippleOpacity] = useState(0.09)
  const [sparkleOpacity, setSparkleOpacity] = useState(0.45)
  const [radiusScale, setRadiusScale] = useState(0.85)
  const [rippleTarget, setRippleTarget] = useState<RippleTargetMode>('touch')
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.12)
  const timersRef = useRef<number[]>([])

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current = []
  }

  useEffect(() => clearTimers, [])

  const getWatermarkCenter = () => {
    const stageRect = stageRef.current?.getBoundingClientRect()
    const markRect = watermarkRef.current?.getBoundingClientRect()
    if (!stageRect || !markRect) return undefined
    return {
      x: markRect.left + markRect.width / 2 - stageRect.left,
      y: markRect.top + markRect.height / 2 - stageRect.top,
    }
  }

  const finishTest = (outcome: 'success' | 'error') => {
    clearTimers()
    setRippleTone(outcome)
    setPhase(outcome)
    if (outcome === 'success') {
      setUpdatedValues((prev) => !prev)
    }

    if (!reducedMotion) {
      stageRipple.trigger(getWatermarkCenter())
    }

    timersRef.current.push(
      window.setTimeout(() => {
        setPhase('idle')
      }, 1500),
    )
  }

  const startTest = () => {
    if (phase === 'testing') return
    clearTimers()
    setPhase('testing')

    if (autoComplete) {
      timersRef.current.push(
        window.setTimeout(() => {
          finishTest('success')
        }, 1900),
      )
    }
  }

  const replayRipple = (tone: 'success' | 'error') => {
    setRippleTone(tone)
    if (!reducedMotion) {
      stageRipple.trigger(getWatermarkCenter())
    }
  }

  const isTesting = phase === 'testing'
  const showResultIcon = phase === 'success' || phase === 'error'
  const statusLabel = isTesting
    ? 'Testing nodes...'
    : phase === 'success'
      ? 'Updated'
      : phase === 'error'
        ? 'Failed'
        : 'Click bolt FAB'
  const iconKey = showResultIcon ? phase : 'idle'
  const fabIconTransition = reducedMotion
    ? M3E_MOTION.instant
    : {
        scale: M3E_MOTION.expressive.fastSpatial,
        rotate: M3E_MOTION.expressive.fastSpatial,
        opacity: M3E_MOTION.expressive.fastEffects,
      }

  return (
    <SpecimenCard
      title="DelayTestFab Prototype (In-Place Shape Morph + Full-Stage Ripple)"
      description="Gallery prototype (business UI untouched): clicking morphs the 56×56 button straight in place (zero upward drift) into the 12-petal MaterialShape spinning behind content (depth 0 → 5, petals={12}, spinDuration={16} matching core-manager-card.tsx). On completion, it coasts to symmetry, triggers the shared A17 WebGL Ripple shader (useRipple.trigger) with semantic green (text-ok) or error (text-error), and folds back."
      slots={[
        'delay-test-morph-stage',
        'delay-test-watermark',
        'delay-test-ripple',
        'delay-test-morph-fab',
      ]}
      defaultSurface="canvas"
      controls={
        <div className="flex w-full flex-col gap-3 text-xs font-medium">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                <Switch
                  checked={autoComplete}
                  onCheckedChange={setAutoComplete}
                />
                <span>Auto-complete (1.9s)</span>
              </label>
              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={rippleTarget}
                onValueChange={(next) => {
                  if (next === 'touch' || next === 'center') {
                    setRippleTarget(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="touch">
                  Anchor: FAB
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="center">
                  Drift: Center
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>
              <span className="bg-surface-container-highest text-on-surface-variant rounded-full px-2.5 py-0.5 font-mono text-[11px]">
                phase: {phase}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="flat"
                onClick={startTest}
                disabled={isTesting}
              >
                <BoltRounded className="size-3.5" />
                <span>Run Test</span>
              </Button>
              <Button
                size="xs"
                variant="tonal"
                onClick={() =>
                  isTesting ? finishTest('success') : replayRipple('success')
                }
              >
                {isTesting ? 'Finish (Success)' : 'Replay OK Ripple'}
              </Button>
              <Button
                size="xs"
                variant="stroked"
                onClick={() =>
                  isTesting ? finishTest('error') : replayRipple('error')
                }
              >
                {isTesting ? 'Finish (Error)' : 'Replay Error Ripple'}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-on-surface-variant">Ripple opacity</span>
                <span className="font-mono tabular-nums">
                  {rippleOpacity.toFixed(2)}
                </span>
              </div>
              <Slider
                aria-label="Ripple opacity"
                min={0.02}
                max={0.25}
                step={0.01}
                value={rippleOpacity}
                onValueChange={setRippleOpacity}
              />
            </label>

            <label className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-on-surface-variant">Sparkle alpha</span>
                <span className="font-mono tabular-nums">
                  {sparkleOpacity.toFixed(2)}
                </span>
              </div>
              <Slider
                aria-label="Sparkle alpha"
                min={0}
                max={1}
                step={0.05}
                value={sparkleOpacity}
                onValueChange={setSparkleOpacity}
              />
            </label>

            <label className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-on-surface-variant">Radius scale</span>
                <span className="font-mono tabular-nums">
                  {radiusScale.toFixed(2)}×
                </span>
              </div>
              <Slider
                aria-label="Ripple radius scale"
                min={0.35}
                max={1.2}
                step={0.05}
                value={radiusScale}
                onValueChange={setRadiusScale}
              />
            </label>

            <label className="flex flex-col gap-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-on-surface-variant">
                  Watermark opacity
                </span>
                <span className="font-mono tabular-nums">
                  {watermarkOpacity.toFixed(2)}
                </span>
              </div>
              <Slider
                aria-label="Watermark opacity"
                min={0.04}
                max={0.24}
                step={0.01}
                value={watermarkOpacity}
                onValueChange={setWatermarkOpacity}
              />
            </label>
          </div>
        </div>
      }
      code={`const stageRipple = useRipple({ getHost: () => stageRef.current })

// Restrained completion ripple: low opacity, reduced sparkle, stays at FAB anchor
<div
  aria-hidden
  className={cn(
    'pointer-events-none absolute inset-0 z-30',
    tone === 'error' ? 'text-error' : 'text-ok',
  )}
>
  <Ripple
    ripples={stageRipple.ripples}
    opacity={${rippleOpacity.toFixed(2)}}
    sparkleOpacity={${sparkleOpacity.toFixed(2)}}
    radiusScale={${radiusScale.toFixed(2)}}
    target="${rippleTarget}"
    onClear={handleRippleClear}
  />
</div>`}
    >
      <div
        ref={stageRef}
        data-slot="delay-test-morph-stage"
        className="bg-surface-container-low dark:bg-surface rounded-extra-large relative h-[320px] overflow-hidden p-4"
      >
        {/* Background layer (z-0): concentrically anchored to the exact FAB center (right-4 bottom-4 size-14) */}
        <div
          ref={watermarkRef}
          aria-hidden
          data-slot="delay-test-watermark"
          className="pointer-events-none absolute right-4 bottom-4 z-0 flex size-14 items-center justify-center"
        >
          <motion.div
            className="flex size-64 shrink-0 items-center justify-center"
            initial={false}
            animate={
              isTesting
                ? { scale: 1, opacity: watermarkOpacity }
                : { scale: 56 / 256, opacity: 0 }
            }
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : {
                    scale: M3E_MOTION.expressive.defaultSpatial,
                    opacity: M3E_MOTION.expressive.defaultEffects,
                  }
            }
          >
            <MaterialShape
              spinning={isTesting}
              petals={12}
              depth={isTesting ? 5 : 0}
              spinDuration={16}
              className={cn(
                'size-full transition-colors duration-300',
                phase === 'error' ? 'bg-error' : 'bg-primary',
              )}
            />
          </motion.div>

          {/* Pulsing bolt emblem stays upright at the exact FAB center while the petals spin */}
          <AnimatePresence initial={false}>
            {isTesting && (
              <motion.span
                key="delay-test-watermark-bolt"
                aria-hidden
                data-slot="delay-test-watermark-bolt"
                className="text-primary absolute inset-0 flex items-center justify-center"
                initial={
                  reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72 }
                }
                animate={
                  reducedMotion
                    ? { opacity: 0.55, scale: 1 }
                    : {
                        opacity: [0.38, 0.82, 0.38],
                        scale: [0.92, 1.12, 0.92],
                      }
                }
                exit={
                  reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72 }
                }
                transition={
                  reducedMotion
                    ? M3E_MOTION.instant
                    : {
                        opacity: {
                          duration: 1.4,
                          repeat: Infinity,
                          ease: 'easeInOut',
                        },
                        scale: {
                          duration: 1.4,
                          repeat: Infinity,
                          ease: 'easeInOut',
                        },
                      }
                }
              >
                <BoltRounded className="size-8" />
              </motion.span>
            )}
          </AnimatePresence>
        </div>

        {/* Foreground content layer (z-10) — slightly translucent cards let the z-0 watermark breathe */}
        <div className="relative z-10 flex flex-col gap-2">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="text-on-surface-variant text-xs font-medium">
              Proxies Group · Background Watermark Demo
            </span>
            <ActionSwapText
              value={statusLabel}
              className="text-on-surface-variant text-right font-mono text-[11px]"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {DEMO_PROXY_NODES.map((node) => (
              <DemoProxyNodeCard
                key={node.id}
                node={node}
                active={activeNodeId === node.id}
                groupTesting={isTesting}
                groupError={phase === 'error'}
                updated={updatedValues}
                reducedMotion={reducedMotion}
                watermarkOpacity={watermarkOpacity}
                rippleOpacity={rippleOpacity}
                sparkleOpacity={sparkleOpacity}
                radiusScale={radiusScale}
                rippleTarget={rippleTarget}
                onSelect={() => setActiveNodeId(node.id)}
              />
            ))}
          </div>
        </div>

        {/* Interactive trigger (z-20) — stays on exact same center and morphs into the shape */}
        <motion.div
          data-slot="delay-test-morph-fab"
          className="absolute right-4 bottom-4 z-20"
          initial={false}
          animate={
            isTesting ? { opacity: 0, scale: 0.72 } : { opacity: 1, scale: 1 }
          }
          transition={
            reducedMotion
              ? M3E_MOTION.instant
              : {
                  scale: M3E_MOTION.expressive.fastSpatial,
                  opacity: M3E_MOTION.expressive.fastEffects,
                }
          }
          style={{ pointerEvents: isTesting ? 'none' : 'auto' }}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="fab"
                icon
                onClick={startTest}
                aria-label="Test group latency"
                aria-busy={isTesting}
                className={cn(
                  'transition-[background-color,color,box-shadow,border-radius] duration-400 ease-[cubic-bezier(0.2,0,0,1)]',
                  showResultIcon && 'rounded-extra-large',
                  phase === 'success' &&
                    'bg-green-container text-on-green-container',
                  phase === 'error' &&
                    'bg-error-container text-on-error-container',
                )}
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={iconKey}
                    className="grid size-6 place-content-center"
                    initial={
                      reducedMotion
                        ? { opacity: 0 }
                        : { scale: 0.4, rotate: -45, opacity: 0 }
                    }
                    animate={{ scale: 1, rotate: 0, opacity: 1 }}
                    exit={
                      reducedMotion
                        ? { opacity: 0 }
                        : { scale: 0.4, rotate: 45, opacity: 0 }
                    }
                    transition={fabIconTransition}
                  >
                    {iconKey === 'success' ? (
                      <CheckRounded className="size-6" />
                    ) : iconKey === 'error' ? (
                      <ErrorOutlineRounded className="size-6" />
                    ) : (
                      <BoltRounded className="size-6" />
                    )}
                  </motion.span>
                </AnimatePresence>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Test group latency</TooltipContent>
          </Tooltip>
        </motion.div>

        {/* Full-stage completion ripple — reuses the shared A17 WebGL <Ripple /> shader via useRipple.trigger */}
        <div
          aria-hidden
          data-slot="delay-test-ripple"
          className={cn(
            'pointer-events-none absolute inset-0 z-30',
            rippleTone === 'error' ? 'text-error' : 'text-ok',
          )}
        >
          <Ripple
            ripples={stageRipple.ripples}
            opacity={rippleOpacity}
            sparkleOpacity={sparkleOpacity}
            radiusScale={radiusScale}
            target={rippleTarget}
            onClear={handleRippleClear}
          />
        </div>
      </div>
    </SpecimenCard>
  )
}

const TAXONOMY_ROWS = [
  {
    role: 'Primary FAB / FabMenu',
    examples: 'Import profile, Create rule, Add item',
    visual: 'variant="fab" · primary-container / on-primary-container',
    size: '56×56px · rounded-large (16px)',
    placement: 'Bottom-trailing · inset + 16px',
    limit: 'Max 1 per screen',
  },
  {
    role: 'Utility FAB (Single Action)',
    examples: 'Delay test, Trigger sync, Quick refresh',
    visual: 'variant="fab" solid or floatingSurfaceVariants("glass")',
    size: '56×56px · rounded-large (16px)',
    placement: 'Bottom-trailing · inset + 16px',
    limit: '1 action + Tooltip required',
  },
  {
    role: 'Scroll-to-Bottom / Follow',
    examples: 'Live lists without a bottom dock (dock pages embed it in-row)',
    visual: 'variant="tonal" · secondary-container / on-secondary-container',
    size: '56×56px · rounded-full (or h-11 inline pill in a page dock)',
    placement: 'Corner stack when standalone; left of tabs inside a dock',
    limit: 'Transient; badge cap 99+',
  },
  {
    role: 'Floating Dock / Save Pill',
    examples: 'DataPage tools, FloatingSaveDock (Save/Discard)',
    visual: 'FloatingToolbar surface="glass"',
    size: 'h-14 pill · rounded-full',
    placement: 'Bottom-center · inset + 16–32px',
    limit: 'Never duplicate with corner FABs',
  },
] as const

const APP_AUDIT_ROWS = [
  {
    file: 'proxies/group/_modules/delay-test-button.tsx',
    current:
      'bg-primary-container/35 backdrop-blur, bg-green-500/30, top-[calc(100vh-...)]',
    target:
      'Utility FAB + floatingSurfaceVariants + semantic success flash + bottom inset anchor',
    status: 'Needs unification',
  },
  {
    file: 'profiles/_modules/import-button.tsx',
    current: 'FabMenu with hard-coded top-[calc(100vh-40px-72px-...)]',
    target:
      'Primary FabMenu anchored via bottom-[calc(var(--app-bottom-inset,0px)+16px)]',
    status: 'Positioning debt',
  },
  {
    file: 'logs/list/_modules/log-viewer.tsx',
    current:
      'Inline secondary-container pill in the single-row bottom dock (cap 99+)',
    target: 'Canonical single-row page dock pattern (see #patterns/page-dock)',
    status: 'Aligned',
  },
  {
    file: 'profiles/global/route.tsx',
    current:
      'Twin variant="fab" buttons (Reset + Apply) pinned right-4 bottom-4',
    target:
      'Replace with centered FloatingSaveDock (FloatingToolbar surface="glass")',
    status: 'Pattern mismatch',
  },
  {
    file: 'dashboard/_modules/edit-action.tsx',
    current:
      'Custom dark:bg-surface/30 backdrop-blur-lg pill duplicating FloatingToolbar',
    target: 'Compose directly from FloatingToolbar surface="glass"',
    status: 'Needs unification',
  },
] as const

export function FloatingActionsPage() {
  const reducedMotion = Boolean(useReducedMotion())
  const [bottomInset, setBottomInset] = useState<BottomInsetPreset>('56')
  const [surface, setSurface] = useState<SurfaceChoice>('solid')
  const [scrollBtnSize, setScrollBtnSize] =
    useState<StackSizeChoice>('matched-56')
  const [showPrimaryFab, setShowPrimaryFab] = useState(false)
  const [showUtilityFab, setShowUtilityFab] = useState(true)
  const [showScrollBottom, setShowScrollBottom] = useState(true)
  const [unseenCount, setUnseenCount] = useState(14)
  const [utilityState, setUtilityState] = useState<UtilityState>('idle')
  const resetTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current)
      }
    }
  }, [])

  const runDelayTest = (shouldFail = false) => {
    if (utilityState === 'loading') return
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current)
    }

    setUtilityState('loading')
    resetTimerRef.current = window.setTimeout(() => {
      setUtilityState(shouldFail ? 'error' : 'success')
      resetTimerRef.current = window.setTimeout(() => {
        setUtilityState('idle')
        resetTimerRef.current = null
      }, 1400)
    }, 900)
  }

  const insetPx = Number(bottomInset)
  const primaryAnchorBottom = insetPx + 16
  const scrollSizeClass = scrollBtnSize === 'matched-56' ? 'size-14' : 'size-12'

  const utilitySurfaceClass =
    utilityState === 'success'
      ? 'bg-green-container text-on-green-container'
      : utilityState === 'error'
        ? 'bg-error-container text-on-error-container'
        : surface === 'glass'
          ? cn(
              floatingSurfaceVariants({ surface: 'glass' }),
              'text-on-primary-container',
            )
          : 'bg-primary-container text-on-primary-container shadow-sm hover:shadow-md'

  const springTransition = reducedMotion
    ? M3E_MOTION.instant
    : {
        y: M3E_MOTION.expressive.fastSpatial,
        scale: M3E_MOTION.expressive.fastSpatial,
        opacity: M3E_MOTION.expressive.fastEffects,
      }

  return (
    <div
      className="flex flex-col gap-6"
      data-slot="gallery-floating-actions-page"
    >
      <PageHeader
        eyebrow="Patterns · Floating Actions"
        title="Unified FAB & Floating Action Spec"
        description="One visual and positioning contract for Primary FABs, contextual Utility FABs (e.g. Delay Test), transient Scroll-to-Bottom buttons (e.g. Logs), and centered Floating Docks — replacing ad-hoc translucent hacks and hard-coded 100vh offsets."
        badges={[
          'FabMenu',
          'DelayTestFab',
          'Scroll-to-Bottom',
          'FloatingToolbar',
          '--app-bottom-inset',
        ]}
      />

      {/* Hero Prototype: DelayTestFab morphing into z-0 MaterialShape watermark + completion ripple */}
      <DelayTestMorphSpecimen reducedMotion={reducedMotion} />

      {/* Interactive Unified Corner & Clearance Stage */}
      <SpecimenCard
        title="Interactive Stacking, Inset & Surface Simulator"
        description="Toggle the bottom dock height, active corner actions, and solid vs. Android 17 glass surfaces. Scroll-to-Bottom automatically yields above a dock or corner FAB with a 12px vertical gap."
        slots={[
          'floating-actions-stage',
          'delay-test-fab',
          'scroll-bottom-button',
          'floating-toolbar',
        ]}
        defaultSurface="canvas"
        controls={
          <div className="flex w-full flex-wrap items-center justify-between gap-4 text-xs font-medium">
            <div className="flex flex-wrap items-center gap-3">
              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={bottomInset}
                onValueChange={(next) => {
                  if (next === '0' || next === '56' || next === '72') {
                    setBottomInset(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="0">
                  No Dock (0px)
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="56">
                  Dock (56px)
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="72">
                  Tall Dock (72px)
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>

              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={surface}
                onValueChange={(next) => {
                  if (next === 'solid' || next === 'glass') {
                    setSurface(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="solid">
                  Solid Tonal
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="glass">
                  A17 Glass
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>

              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={scrollBtnSize}
                onValueChange={(next) => {
                  if (next === 'matched-56' || next === 'centered-48') {
                    setScrollBtnSize(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="matched-56">
                  Matched 56px
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="centered-48">
                  Centered 48px
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2">
                <Switch
                  checked={showUtilityFab}
                  onCheckedChange={(checked) => {
                    setShowUtilityFab(checked)
                    if (checked) setShowPrimaryFab(false)
                  }}
                />
                <span>Delay Test FAB</span>
              </label>

              <label className="flex items-center gap-2">
                <Switch
                  checked={showPrimaryFab}
                  onCheckedChange={(checked) => {
                    setShowPrimaryFab(checked)
                    if (checked) setShowUtilityFab(false)
                  }}
                />
                <span>Primary FabMenu</span>
              </label>

              <label className="flex items-center gap-2">
                <Switch
                  checked={showScrollBottom}
                  onCheckedChange={setShowScrollBottom}
                />
                <span>Scroll to Bottom</span>
              </label>
            </div>
          </div>
        }
        code={`{/* Unified bottom-trailing stack — ONE container guarantees centerline alignment */}
<div
  data-slot="floating-action-stack"
  className="absolute right-4 z-20 flex flex-col items-center gap-3 bottom-[calc(var(--app-bottom-inset,0px)+16px)]"
>
  {/* Transient Scroll-to-Bottom helper (matches 56×56 FAB footprint; differentiated by circle shape & secondary tone) */}
  {showScrollBottom && (
    <div data-slot="logs-follow-button" className="relative">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="tonal"
            icon
            aria-label="Jump to latest"
            className="size-14 rounded-extra-large active:rounded-medium [corner-shape:round] shadow-sm transition-[background-color,color,box-shadow,filter,border-radius] duration-300 ease-[cubic-bezier(0.2,0,0,1)]"
          >
            <ArrowDownwardRounded className="size-6" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Jump to latest</TooltipContent>
      </Tooltip>
      {unseen > 0 && (
        <Badge size="count" variant="primary" className="pointer-events-none absolute -top-1 -right-1 px-1.5">
          {unseen > 99 ? '99+' : unseen}
        </Badge>
      )}
    </div>
  )}

  {/* Single Utility or Primary FAB (56×56 rounded-large) */}
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        variant="fab"
        icon
        loading={pending}
        aria-label="Test group latency"
        className={cn(
          state === 'success' && 'bg-green-container text-on-green-container',
          state === 'error' && 'bg-error-container text-on-error-container',
        )}
      >
        <BoltRounded className="size-6" />
      </Button>
    </TooltipTrigger>
    <TooltipContent>Test group latency</TooltipContent>
  </Tooltip>
</div>`}
      >
        <div
          data-slot="floating-actions-stage"
          className="bg-surface-container-low dark:bg-surface rounded-extra-large relative h-[430px] overflow-hidden p-4"
        >
          {/* Simulated scrolling rows underneath to evaluate readability & glass fallback */}
          <div className="flex flex-col gap-2 pb-28">
            <div className="flex items-center justify-between gap-2 pb-1">
              <span className="text-on-surface-variant font-mono text-[11px]">
                Anchor inset: --app-bottom-inset = {insetPx}px
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="basic"
                  onClick={() => setUnseenCount((n) => n + 5)}
                >
                  +5 Unseen
                </Button>
                <Button
                  size="xs"
                  variant="basic"
                  onClick={() => runDelayTest(true)}
                >
                  Simulate Error
                </Button>
              </div>
            </div>

            {[
              {
                name: 'Tokyo-01 · Trojan',
                meta: '18:14:02 · info · rule matched GEOSITE,github',
                badge: '32 ms',
              },
              {
                name: 'Singapore-02 · VLESS',
                meta: '18:14:05 · info · dns fake-ip 198.18.0.42',
                badge: '48 ms',
              },
              {
                name: 'Osaka-03 · Hysteria2',
                meta: '18:14:09 · warn · udp fallback engaged',
                badge: '61 ms',
              },
              {
                name: 'Frankfurt-01 · SS2022',
                meta: '18:14:11 · info · keep-alive pool reused',
                badge: '154 ms',
              },
              {
                name: 'HongKong-04 · AnyTLS',
                meta: '18:14:14 · info · tunnel stream established',
                badge: '24 ms',
              },
            ].map((row) => (
              <div
                key={row.name}
                className="bg-surface-container-lowest dark:bg-surface-container rounded-large flex items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="text-on-surface truncate font-medium">
                    {row.name}
                  </div>
                  <div className="text-on-surface-variant truncate font-mono text-[11px]">
                    {row.meta}
                  </div>
                </div>
                <span className="text-ok shrink-0 font-mono tabular-nums">
                  {row.badge}
                </span>
              </div>
            ))}
          </div>

          {/* Optional centered Floating Dock */}
          <AnimatePresence>
            {insetPx > 0 && (
              <motion.div
                key="sim-dock"
                className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2"
                initial={
                  reducedMotion ? false : { opacity: 0, y: 24, scale: 0.96 }
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={
                  reducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: 24, scale: 0.96 }
                }
                transition={springTransition}
              >
                <FloatingToolbar
                  aria-label="Simulated bottom dock"
                  surface={surface}
                  className={insetPx === 72 ? 'h-16 px-3' : 'h-12 px-2'}
                >
                  <FloatingToolbarButton icon aria-label="Search">
                    <SearchRounded className="size-4.5" />
                  </FloatingToolbarButton>
                  <FloatingToolbarButton icon active aria-label="Filter">
                    <FilterListRounded className="size-4.5" />
                  </FloatingToolbarButton>
                  <FloatingToolbarButton icon aria-label="Refresh">
                    <RefreshRounded className="size-4.5" />
                  </FloatingToolbarButton>
                </FloatingToolbar>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Unified bottom-trailing stack — ONE flex-col items-center container locks centerline alignment */}
          <div
            data-slot="floating-action-stack"
            className="absolute right-4 z-20 flex flex-col items-center gap-3"
            style={{ bottom: primaryAnchorBottom }}
          >
            <AnimatePresence>
              {showScrollBottom && (
                <motion.div
                  key="sim-scroll-bottom"
                  layout
                  data-slot="scroll-bottom-button"
                  className="relative"
                  initial={
                    reducedMotion ? false : { opacity: 0, scale: 0.85, y: 12 }
                  }
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={
                    reducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 0.85, y: 12 }
                  }
                  transition={springTransition}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="tonal"
                        icon
                        onClick={() => setUnseenCount(0)}
                        aria-label="Jump to latest"
                        className={cn(
                          scrollSizeClass,
                          // Use half-height radius (28px) instead of `rounded-full` (9999px)
                          // so the CSS border-radius transition morphs visibly instead of snapping.
                          'rounded-extra-large active:rounded-medium [corner-shape:round]',
                          'transition-[width,height,background-color,color,box-shadow,filter,border-radius] duration-300 ease-[cubic-bezier(0.2,0,0,1)]',
                          surface === 'glass'
                            ? cn(
                                floatingSurfaceVariants({ surface: 'glass' }),
                                'text-on-secondary-container',
                              )
                            : 'bg-secondary-container text-on-secondary-container shadow-sm hover:brightness-95 dark:hover:brightness-105',
                        )}
                      >
                        <ArrowDownwardRounded className="size-6" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Jump to latest</TooltipContent>
                  </Tooltip>

                  <AnimatePresence initial={false}>
                    {unseenCount > 0 && (
                      <motion.span
                        key="scroll-unseen-badge"
                        className="pointer-events-none absolute -top-1 -right-1"
                        initial={
                          reducedMotion ? false : { scale: 0.4, opacity: 0 }
                        }
                        animate={{ scale: 1, opacity: 1 }}
                        exit={
                          reducedMotion
                            ? { opacity: 0 }
                            : { scale: 0.4, opacity: 0 }
                        }
                        transition={
                          reducedMotion
                            ? M3E_MOTION.instant
                            : {
                                scale: M3E_MOTION.expressive.fastSpatial,
                                opacity: M3E_MOTION.expressive.fastEffects,
                              }
                        }
                      >
                        <Badge
                          size="count"
                          variant="primary"
                          className="px-1.5"
                        >
                          {unseenCount > 99 ? '99+' : unseenCount}
                        </Badge>
                      </motion.span>
                    )}
                  </AnimatePresence>
                </motion.div>
              )}

              {showPrimaryFab && (
                <motion.div
                  key="sim-primary-fab"
                  layout
                  initial={
                    reducedMotion ? false : { opacity: 0, scale: 0.85, y: 12 }
                  }
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={
                    reducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 0.85, y: 12 }
                  }
                  transition={springTransition}
                >
                  <FabMenu>
                    <FabMenuTrigger
                      icon={<AddRounded className="size-6" />}
                      aria-label="Import profile"
                    />
                    <FabMenuContent>
                      <FabMenuItem
                        icon={<CloudUploadRounded className="size-5" />}
                      >
                        Remote URL
                      </FabMenuItem>
                      <FabMenuItem icon={<EditRounded className="size-5" />}>
                        Local Profile
                      </FabMenuItem>
                    </FabMenuContent>
                  </FabMenu>
                </motion.div>
              )}

              {showUtilityFab && (
                <motion.div
                  key="sim-utility-fab"
                  layout
                  data-slot="delay-test-fab"
                  initial={
                    reducedMotion ? false : { opacity: 0, scale: 0.85, y: 12 }
                  }
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={
                    reducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 0.85, y: 12 }
                  }
                  transition={springTransition}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="fab"
                        icon
                        loading={utilityState === 'loading'}
                        onClick={() => runDelayTest(false)}
                        aria-label="Test group latency"
                        className={cn(
                          'transition-[background-color,color,box-shadow,border-radius] duration-400 ease-[cubic-bezier(0.2,0,0,1)]',
                          (utilityState === 'success' ||
                            utilityState === 'error') &&
                            'rounded-extra-large',
                          utilitySurfaceClass,
                        )}
                      >
                        <AnimatePresence mode="popLayout" initial={false}>
                          <motion.span
                            key={utilityState}
                            className="grid size-6 place-content-center"
                            initial={
                              reducedMotion
                                ? { opacity: 0 }
                                : { scale: 0.4, rotate: -45, opacity: 0 }
                            }
                            animate={{ scale: 1, rotate: 0, opacity: 1 }}
                            exit={
                              reducedMotion
                                ? { opacity: 0 }
                                : { scale: 0.4, rotate: 45, opacity: 0 }
                            }
                            transition={
                              reducedMotion
                                ? M3E_MOTION.instant
                                : {
                                    scale: M3E_MOTION.expressive.fastSpatial,
                                    rotate: M3E_MOTION.expressive.fastSpatial,
                                    opacity: M3E_MOTION.expressive.fastEffects,
                                  }
                            }
                          >
                            {utilityState === 'success' ? (
                              <CheckRounded className="size-6" />
                            ) : utilityState === 'error' ? (
                              <ErrorOutlineRounded className="size-6" />
                            ) : (
                              <BoltRounded className="size-6" />
                            )}
                          </motion.span>
                        </AnimatePresence>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {utilityState === 'loading'
                        ? 'Testing group latency...'
                        : utilityState === 'success'
                          ? 'Latency updated'
                          : utilityState === 'error'
                            ? 'Latency test failed'
                            : 'Test group latency'}
                    </TooltipContent>
                  </Tooltip>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </SpecimenCard>

      {/* Delay Test State Matrix */}
      <SpecimenCard
        title="Utility FAB State Vocabulary (Delay Test Reference)"
        description="Use semantic M3E roles for transient completion states instead of hardcoded green/red Tailwind hues or unbacked translucent fills."
        defaultSurface="nested-well"
      >
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            {
              label: 'Idle',
              token: 'bg-primary-container',
              node: (
                <Button variant="fab" icon aria-label="Idle delay test">
                  <BoltRounded className="size-6" />
                </Button>
              ),
              note: 'Tooltip required',
            },
            {
              label: 'Pending',
              token: 'loading={true}',
              node: (
                <Button variant="fab" icon loading aria-label="Testing latency">
                  <BoltRounded className="size-6" />
                </Button>
              ),
              note: 'Locks duplicate clicks',
            },
            {
              label: 'Success (1–1.4s)',
              token: 'bg-green-container',
              node: (
                <Button
                  variant="fab"
                  icon
                  aria-label="Latency updated"
                  className="bg-green-container text-on-green-container"
                >
                  <CheckRounded className="size-6" />
                </Button>
              ),
              note: 'Theme token; ripple uses text-ok',
            },
            {
              label: 'Error (1–1.4s)',
              token: 'bg-error-container',
              node: (
                <Button
                  variant="fab"
                  icon
                  aria-label="Latency test failed"
                  className="bg-error-container text-on-error-container"
                >
                  <ErrorOutlineRounded className="size-6" />
                </Button>
              ),
              note: 'Pair with Activity/Snackbar',
            },
          ].map((item) => (
            <div
              key={item.label}
              className="bg-surface-container-lowest dark:bg-surface-container rounded-large flex flex-col items-center gap-3 p-4 text-center"
            >
              {item.node}
              <div className="flex flex-col gap-0.5">
                <span className="text-on-surface text-xs font-semibold">
                  {item.label}
                </span>
                <code className="text-on-surface-variant font-mono text-[11px]">
                  {item.token}
                </code>
                <span className="text-on-surface-variant text-[11px]">
                  {item.note}
                </span>
              </div>
            </div>
          ))}
        </div>
      </SpecimenCard>

      {/* Scroll-to-Bottom vs Save Dock comparison */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="Scroll-to-Bottom Contract"
          description="Calm helper control — intentionally smaller and quieter than a primary FAB so it never steals CTA focus."
          allowSurfaceSwitch={false}
        >
          <ul className="text-on-surface-variant flex flex-col gap-2.5 text-xs leading-5">
            <li>
              <strong className="text-on-surface">Size &amp; alignment:</strong>{' '}
              Match the FAB footprint at <code>size-14 rounded-full</code>{' '}
              (56×56) inside a shared{' '}
              <code>flex flex-col items-center gap-3</code> container so both
              vertical centerlines align exactly. Only use <code>size-12</code>{' '}
              (48×48) when standalone or centered on the same axis.
            </li>
            <li>
              <strong className="text-on-surface">Hierarchy cue:</strong> Use{' '}
              <code>secondary-container / on-secondary-container</code> and
              circle geometry vs. the FAB&apos;s <code>primary-container</code>{' '}
              squircle (<code>rounded-large</code>).
            </li>
            <li>
              <strong className="text-on-surface">Visibility:</strong> Hidden
              while pinned to the bottom; appears with <code>fastSpatial</code>{' '}
              spring only after scrolling up.
            </li>
            <li>
              <strong className="text-on-surface">Dock integration:</strong> On
              data pages with a single-row bottom dock (such as Logs), move
              follow-latest into the dock row directly left of the source tabs
              as an inline <code>h-11</code> <code>secondary-container</code>{' '}
              pill with the count beside the arrow instead of floating over the
              list (see <code>#patterns/page-dock</code>).
            </li>
            <li>
              <strong className="text-on-surface">Accessibility:</strong>{' '}
              Requires <code>aria-label</code>, <code>Tooltip</code>, and
              reduced-motion instant swap.
            </li>
          </ul>
        </SpecimenCard>

        <SpecimenCard
          title="Draft Save / Reset Actions"
          description="Never pair two FAB buttons in the corner for Reset + Apply. Use the centered glass FloatingSaveDock."
          allowSurfaceSwitch={false}
        >
          <div className="flex flex-col items-center justify-center gap-4 py-3">
            <FloatingToolbar surface="glass" className="gap-1.5">
              <Button variant="glass" className="gap-1.5">
                <UndoRounded className="size-4" />
                <span>Discard</span>
              </Button>
              <Button variant="flat" className="gap-1.5">
                <CheckRounded className="size-4" />
                <span>Save</span>
              </Button>
            </FloatingToolbar>
            <p className="text-on-surface-variant text-center text-xs leading-5">
              Leave <code>pb-20</code> under scrolling content so neither docks
              nor corner FABs obscure the final row.
            </p>
          </div>
        </SpecimenCard>
      </div>

      {/* Unified Spec Table */}
      <SpecimenCard
        title="Floating Action Matrix"
        description="Canonical mapping between user intent, visual emphasis, dimensions, corner anchor, and multiplicity limit."
        allowSurfaceSwitch={false}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-outline-variant/50 text-on-surface-variant border-b">
                <th className="py-2 pr-4 font-semibold">Category</th>
                <th className="py-2 pr-4 font-semibold">Examples</th>
                <th className="py-2 pr-4 font-semibold">Visual Token</th>
                <th className="py-2 pr-4 font-semibold">Geometry</th>
                <th className="py-2 pr-4 font-semibold">Anchor</th>
                <th className="py-2 font-semibold">Constraint</th>
              </tr>
            </thead>
            <tbody className="divide-outline-variant/30 divide-y">
              {TAXONOMY_ROWS.map((row) => (
                <tr key={row.role}>
                  <td className="text-on-surface py-2.5 pr-4 font-medium whitespace-nowrap">
                    {row.role}
                  </td>
                  <td className="text-on-surface-variant py-2.5 pr-4">
                    {row.examples}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[11px]">
                    {row.visual}
                  </td>
                  <td className="text-on-surface-variant py-2.5 pr-4 whitespace-nowrap">
                    {row.size}
                  </td>
                  <td className="text-on-surface-variant py-2.5 pr-4 whitespace-nowrap">
                    {row.placement}
                  </td>
                  <td className="text-on-surface-variant py-2.5">
                    {row.limit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SpecimenCard>

      {/* Current App Audit */}
      <SpecimenCard
        title="Current App Call-Site Audit"
        description="Concrete places in frontend/nyanpasu/src/ to align when implementing this unified direction."
        allowSurfaceSwitch={false}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-outline-variant/50 text-on-surface-variant border-b">
                <th className="py-2 pr-4 font-semibold">Call Site</th>
                <th className="py-2 pr-4 font-semibold">Current</th>
                <th className="py-2 pr-4 font-semibold">Unified Target</th>
                <th className="py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-outline-variant/30 divide-y">
              {APP_AUDIT_ROWS.map((row) => (
                <tr key={row.file}>
                  <td className="py-2.5 pr-4 font-mono text-[11px]">
                    {row.file}
                  </td>
                  <td className="text-on-surface-variant py-2.5 pr-4">
                    {row.current}
                  </td>
                  <td className="text-on-surface py-2.5 pr-4">{row.target}</td>
                  <td className="py-2.5 whitespace-nowrap">
                    <Badge
                      size="sm"
                      variant={
                        row.status === 'Aligned' ? 'secondary' : 'neutral'
                      }
                    >
                      {row.status}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SpecimenCard>
    </div>
  )
}
