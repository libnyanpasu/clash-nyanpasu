import BoltRounded from '~icons/material-symbols/bolt-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@nyanpasu/ui/button'
import { useFloatingObstacle } from '@nyanpasu/ui/floating-inset'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { Ripple, useRipple } from '@nyanpasu/ui/ripple'
import { useScrollAreaViewportElement } from '@nyanpasu/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { useClashProxies, type ClashDelayOptions } from '@nyanpasu/query'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { Route as NameRoute } from '../$name'

type DelayMorphPhase = 'idle' | 'testing' | 'success' | 'error'

// The button and its watermark share one anchor. It clears the floating navbar,
// except from 600px up, where the capped navbar leaves the corner free and the
// button sits on its line.
const delayTestAnchorVariants = cva([
  'absolute right-4 bottom-[calc(var(--app-bottom-inset,0px)+16px)]',
  'sm:max-md:bottom-[calc(16px+env(safe-area-inset-bottom))]',
])

const RIPPLE_OPACITY = 0.09
const RIPPLE_SPARKLE_OPACITY = 0.45
const RIPPLE_RADIUS_SCALE = 0.85
const WATERMARK_OPACITY = 0.12
const RESULT_HOLD_MS = 1500

export default function DelayTestButton({
  delayOptions,
  onTestingChange,
}: {
  delayOptions: ClashDelayOptions
  onTestingChange?: (testing: boolean) => void
}) {
  const { name } = NameRoute.useParams()
  const { updateGroupDelay } = useClashProxies()
  const reducedMotion = Boolean(useReducedMotion())
  const viewportElement = useScrollAreaViewportElement()
  const stageElement =
    viewportElement?.closest<HTMLElement>(
      '[data-slot="proxies-content-scroll-area"]',
    ) ?? null

  const [phase, setPhase] = useState<DelayMorphPhase>('idle')
  const [rippleTone, setRippleTone] = useState<'success' | 'error'>('success')

  const fabRef = useRef<HTMLDivElement>(null)
  const watermarkRef = useRef<HTMLDivElement>(null)
  const resetTimerRef = useRef<number | null>(null)
  const stageRipple = useRipple({ getHost: () => stageElement })
  const handleRippleClear = stageRipple.onClear

  useFloatingObstacle('delay-test-fab', fabRef, {
    tier: 'fab',
    gap: 12,
  })

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current)
      }
    }
  }, [])

  const blockTask = useBlockTask(`delay-group-test-${name}`, async () => {
    await updateGroupDelay.mutateAsync([name, delayOptions])
  })

  const isTesting = blockTask.isPending || phase === 'testing'

  useEffect(() => {
    onTestingChange?.(isTesting)
  }, [isTesting, onTestingChange])

  useEffect(() => {
    return () => onTestingChange?.(false)
  }, [onTestingChange])

  const triggerCompletionRipple = (outcome: 'success' | 'error') => {
    setRippleTone(outcome)
    if (reducedMotion || !stageElement) return
    const stageRect = stageElement.getBoundingClientRect()
    const markRect = watermarkRef.current?.getBoundingClientRect()
    stageRipple.trigger(
      markRect
        ? {
            x: markRect.left + markRect.width / 2 - stageRect.left,
            y: markRect.top + markRect.height / 2 - stageRect.top,
          }
        : undefined,
    )
  }

  const handleClick = useLockFn(async () => {
    if (isTesting) return
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current)
      resetTimerRef.current = null
    }

    setPhase('testing')
    let outcome: 'success' | 'error' = 'success'
    try {
      await blockTask.execute()
    } catch {
      outcome = 'error'
    }

    setPhase(outcome)
    triggerCompletionRipple(outcome)
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null
      setPhase('idle')
    }, RESULT_HOLD_MS)
  })

  const showResultIcon = phase === 'success' || phase === 'error'
  const iconKey = showResultIcon ? phase : 'idle'
  const fabIconTransition = reducedMotion
    ? M3E_MOTION.instant
    : {
        scale: M3E_MOTION.expressive.fastSpatial,
        rotate: M3E_MOTION.expressive.fastSpatial,
        opacity: M3E_MOTION.expressive.fastEffects,
      }

  const content = (
    <>
      {/* Background layer (z-0): concentrically anchored to the exact FAB center */}
      <div
        ref={watermarkRef}
        aria-hidden
        data-slot="delay-test-watermark"
        className={cn(
          delayTestAnchorVariants(),
          'pointer-events-none z-0 flex size-14 items-center justify-center',
        )}
      >
        <motion.div
          className="flex size-64 shrink-0 items-center justify-center"
          initial={false}
          animate={
            isTesting
              ? { scale: 1, opacity: WATERMARK_OPACITY }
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
            spinning={isTesting && !reducedMotion}
            petals={12}
            depth={isTesting ? 5 : 0}
            spinDuration={16}
            className={cn(
              'size-full transition-colors duration-300',
              phase === 'error' ? 'bg-error' : 'bg-primary',
            )}
          />
        </motion.div>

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

      {/* Interactive FAB trigger (z-20): morphs straight in place into the watermark */}
      <motion.div
        ref={fabRef}
        data-slot="delay-test-button"
        data-success={String(phase === 'success')}
        data-loading={String(isTesting)}
        className={cn(delayTestAnchorVariants(), 'z-20 w-fit')}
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
              data-slot="delay-test-button-trigger"
              data-success={String(phase === 'success')}
              data-loading={String(isTesting)}
              variant="fab"
              icon
              aria-label={
                isTesting
                  ? m.proxies_group_delay_test_pending_title()
                  : m.proxies_group_delay_test_title()
              }
              aria-busy={isTesting}
              onClick={handleClick}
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

          <TooltipContent data-slot="delay-test-button-tooltip">
            <span>
              {isTesting
                ? m.proxies_group_delay_test_pending_title()
                : m.proxies_group_delay_test_title()}
            </span>
          </TooltipContent>
        </Tooltip>
      </motion.div>

      {/* Full-stage completion ripple anchored at the measured watermark center */}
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
          opacity={RIPPLE_OPACITY}
          sparkleOpacity={RIPPLE_SPARKLE_OPACITY}
          radiusScale={RIPPLE_RADIUS_SCALE}
          target="touch"
          onClear={handleRippleClear}
        />
      </div>
    </>
  )

  return stageElement ? createPortal(content, stageElement) : null
}
