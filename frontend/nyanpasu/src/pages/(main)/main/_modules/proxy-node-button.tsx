import FlashOnRounded from '~icons/material-symbols/flash-on-rounded'
import KeepRounded from '~icons/material-symbols/keep-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ComponentProps, memo, MouseEvent, useRef, useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import HighlightText from '@nyanpasu/ui/highlight-text'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { Ripple, useRipple } from '@nyanpasu/ui/ripple'
import { useCapabilities } from '@/components/auth/capabilities'
import { useBlockTask } from '@/components/providers/block-task-provider'
import DelayChip from '@/components/proxies/delay-chip'
import DelayHistory from '@/components/proxies/delay-history'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { ClashProxiesQueryProxyItem, MemberState } from '@nyanpasu/query'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'

const RIPPLE_OPACITY = 0.09
const RIPPLE_SPARKLE_OPACITY = 0.45
const RIPPLE_RADIUS_SCALE = 0.85
const WATERMARK_OPACITY = 0.12

function FeatureChip({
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

// Memoized with stable actions: query data keeps unchanged nodes' identity
// across refetches, so only nodes whose data changed re-render.
export default memo(function ProxyNodeButton({
  proxy,
  selectable,
  fixed,
  groupTesting = false,
  onSelect,
  onDelayTest,
  history,
  delay,
  leaf,
  searchText = '',
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick' | 'children' | 'onSelect'> & {
  proxy: ClashProxiesQueryProxyItem
  selectable: boolean
  fixed: boolean
  /** True while a batch/group latency test is active; keeps individual pills calm. */
  groupTesting?: boolean
  onSelect: (proxy: ClashProxiesQueryProxyItem) => Promise<void>
  onDelayTest: (proxy: ClashProxiesQueryProxyItem) => Promise<void>
  /** The samples the delay is the latest of; keep its identity while they hold. */
  history: MemberState['history']
  /** The delay the group sees; a nested group reports its leaf's. */
  delay: MemberState['delay']
  /** The node a nested group member currently resolves to. */
  leaf?: MemberState['leaf']
  /** The term highlighted in the name; empty highlights nothing. */
  searchText?: string
}) {
  // A caller without the `proxy` scope reads the group but cannot change it.
  const { hasPermission } = useCapabilities()
  const canProxy = hasPermission('proxy:write')
  const reducedMotion = Boolean(useReducedMotion())

  const cardRef = useRef<HTMLDivElement>(null)
  const watermarkRef = useRef<HTMLDivElement>(null)
  const cardRipple = useRipple({ getHost: () => cardRef.current })
  const handleCardRippleClear = cardRipple.onClear
  const [rippleTone, setRippleTone] = useState<'success' | 'error'>('success')

  const handleSelectProxy = useLockFn(async () => {
    // The core picks this group's member on its own.
    if (!selectable || !canProxy) {
      return
    }

    await onSelect(proxy)
  })

  const delayTask = useBlockTask(
    `proxy-delay-check-${proxy.name.toLowerCase()}`,
    async () => {
      await onDelayTest(proxy)
    },
  )

  const nodeTesting = delayTask.isPending
  const [everTested, setEverTested] = useState(nodeTesting)
  if (nodeTesting && !everTested) {
    setEverTested(true)
  }

  const [initialDelay] = useState(delay)
  const [delayAnimated, setDelayAnimated] = useState(false)
  if (!delayAnimated && delay !== initialDelay) {
    setDelayAnimated(true)
  }

  const handleDelayClick = useLockFn(
    async (e: MouseEvent<HTMLButtonElement>) => {
      e.preventDefault()
      e.stopPropagation()

      if (!canProxy || groupTesting || nodeTesting) {
        return
      }

      let outcome: 'success' | 'error' = 'success'
      try {
        await delayTask.execute()
      } catch {
        outcome = 'error'
      }

      setRippleTone(outcome)
      if (!reducedMotion) {
        const cardRect = cardRef.current?.getBoundingClientRect()
        const markRect = watermarkRef.current?.getBoundingClientRect()
        cardRipple.trigger(
          cardRect && markRect
            ? {
                x: markRect.left + markRect.width / 2 - cardRect.left,
                y: markRect.top + markRect.height / 2 - cardRect.top,
              }
            : undefined,
        )
      }
    },
  )

  const delayButton = (
    <Button
      className={cn(
        'grid h-5 min-w-11 shrink-0 place-content-center rounded-full px-2 text-center shadow-none',
        'bg-surface-container-high/90 hover:bg-surface-container-highest',
        'transition-[background-color,color,opacity,transform] duration-200 active:scale-95',
        groupTesting &&
          'hover:bg-surface-container-high/90 cursor-default opacity-55',
      )}
      variant="raised"
      tabIndex={nodeTesting ? -1 : undefined}
      aria-hidden={nodeTesting || undefined}
      onClick={handleDelayClick}
      disabled={!canProxy || groupTesting}
      asChild
    >
      <span>
        {delayAnimated || everTested ? (
          <AnimatePresence initial={false}>
            {delay !== undefined && delay > 0 ? (
              <motion.span
                key="node-delay-value"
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
                <DelayChip delay={delay} />
              </motion.span>
            ) : (
              <motion.span
                key="node-idle-icon"
                className="grid place-content-center"
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.6, opacity: 0 }}
                transition={
                  reducedMotion
                    ? M3E_MOTION.instant
                    : M3E_MOTION.expressive.fastEffects
                }
              >
                <FlashOnRounded
                  className="text-on-surface-variant size-3.5"
                  aria-hidden
                />
              </motion.span>
            )}
          </AnimatePresence>
        ) : (
          <span className="grid place-content-center">
            {delay !== undefined && delay > 0 ? (
              <DelayChip delay={delay} />
            ) : (
              <FlashOnRounded
                className="text-on-surface-variant size-3.5"
                aria-hidden
              />
            )}
          </span>
        )}
      </span>
    </Button>
  )

  return (
    <DelayHistory history={history}>
      <Button
        variant="fab"
        asChild
        className={cn(
          'relative flex w-full flex-col justify-center gap-1 overflow-hidden px-2 text-left',
          'active:rounded-medium transition-[background-color,color,box-shadow,border-radius] duration-200',
          // The fab hover brightness filter would dim the nested chips and
          // delay button too, so a state layer below the content tints only
          // the card itself. It fades its color rather than its opacity:
          // WebKit composites an opacity animation, which moves the content
          // above it into layers and makes it jitter.
          'isolate hover:filter-none!',
          'before:absolute before:inset-0 before:-z-10 before:transition-colors',
          'hover:before:bg-on-surface/5',
          'group-data-[active=true]:bg-primary-container/75',
          'dark:group-data-[active=true]:bg-primary-container/50',
          'group-data-[active=false]:bg-on-background/3',
          'dark:group-data-[active=false]:bg-surface/30',
          'group-data-[active=false]:shadow-none',
          'group-data-[active=false]:hover:shadow-none',
          'group-data-[active=false]:hover:bg-on-surface/8',
          'data-[selectable=false]:cursor-default',
          'data-[selectable=false]:hover:before:bg-transparent',
        )}
        data-selectable={String(selectable)}
        // Not `disabled`: the card holds the latency control, which must stay
        // clickable.
        aria-disabled={!selectable}
        aria-busy={nodeTesting || undefined}
        onClick={handleSelectProxy}
        {...props}
      >
        <div
          ref={cardRef}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              handleSelectProxy()
            }
          }}
        >
          {/* Single-node bottom-right spinning MaterialShape watermark (~135° arc) */}
          <div
            ref={watermarkRef}
            aria-hidden
            data-slot="proxy-node-watermark"
            className="pointer-events-none absolute -right-8 -bottom-8 -z-10 flex size-20 items-center justify-center"
          >
            {everTested && (
              <motion.div
                className="flex size-full items-center justify-center"
                initial={false}
                animate={
                  nodeTesting
                    ? { scale: 1, opacity: WATERMARK_OPACITY }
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
                  spinning={nodeTesting && !reducedMotion}
                  petals={12}
                  depth={nodeTesting ? 5 : 0}
                  spinDuration={16}
                  className="bg-primary group-data-[active=true]:bg-on-primary-container size-full transition-colors duration-300"
                />
              </motion.div>
            )}
          </div>

          {/* Single-node completion ripple matching DelayTestFab tuning */}
          {cardRipple.ripples.length > 0 && (
            <div
              aria-hidden
              className={cn(
                'pointer-events-none absolute inset-0 -z-10',
                rippleTone === 'error' ? 'text-error' : 'text-ok',
              )}
            >
              <Ripple
                ripples={cardRipple.ripples}
                opacity={RIPPLE_OPACITY}
                sparkleOpacity={RIPPLE_SPARKLE_OPACITY}
                radiusScale={RIPPLE_RADIUS_SCALE}
                target="touch"
                onClear={handleCardRippleClear}
              />
            </div>
          )}

          <div className="flex w-full items-center justify-between gap-2 px-2">
            <div className="min-w-0 flex-1 truncate text-sm font-medium">
              <HighlightText searchText={searchText}>
                {proxy.name}
              </HighlightText>
            </div>

            {fixed && (
              <span
                className="text-primary shrink-0"
                title={m.proxies_group_fixed_label()}
                data-slot="proxy-node-fixed-icon"
              >
                <KeepRounded className="size-4" />
              </span>
            )}
          </div>

          <div className="flex w-full items-center justify-between gap-2 overflow-hidden px-2">
            <div
              className="flex items-center gap-1 overflow-hidden"
              data-slot="proxy-node-features"
            >
              <FeatureChip label={proxy.type} variant="type" />
              {proxy.udp && <FeatureChip label="UDP" />}
              {proxy.xudp && <FeatureChip label="XUDP" />}
              {proxy.tfo && <FeatureChip label="TFO" />}
            </div>

            {/* The leaf takes only the room the chips and the delay leave, so a
              long name truncates instead of clipping the chips. */}
            {leaf && (
              <span
                className="text-on-surface-variant min-w-0 flex-1 truncate text-xs"
                title={leaf}
                data-slot="proxy-node-leaf"
              >
                → {leaf}
              </span>
            )}

            {/* Hide delay pill while the corner MaterialShape watermark owns testing feedback */}
            {everTested ? (
              <motion.div
                className="shrink-0"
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
                {delayButton}
              </motion.div>
            ) : (
              <div className="shrink-0">{delayButton}</div>
            )}
          </div>
        </div>
      </Button>
    </DelayHistory>
  )
})
