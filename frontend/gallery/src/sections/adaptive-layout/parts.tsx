import ArrowBackRounded from '~icons/material-symbols/arrow-back-rounded'
import RouterRounded from '~icons/material-symbols/router-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { Button, M3E_MOTION, ScrollArea } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { useSpecimen, type ListScreenId } from './specimen-context'

export const cardSurfaceVariants = cva(
  'bg-surface-container-lowest dark:bg-surface-container',
)

export function PaneHeader({
  title,
  subtitle,
  backTo,
  children,
}: {
  title: string
  subtitle?: string
  /** The list screen a compact subpage returns to. */
  backTo?: ListScreenId
  children?: ReactNode
}) {
  const { tier, closeDetail } = useSpecimen()
  const showBack = backTo && tier === 'compact'

  return (
    <div
      data-slot="adaptive-layout-pane-header"
      className={cn(
        'flex h-16 shrink-0 items-center gap-1 pr-3',
        showBack ? 'pl-2' : 'pl-6',
      )}
    >
      {showBack && (
        <Button
          icon
          data-slot="adaptive-layout-back"
          aria-label="Back"
          className="text-on-surface"
          onClick={(event) => closeDetail(backTo, event)}
        >
          <ArrowBackRounded className="size-5" />
        </Button>
      )}

      <div className="min-w-0 flex-1">
        <h3
          className={cn(
            'truncate font-bold',
            subtitle ? 'text-lg leading-6' : 'text-[22px] leading-7',
          )}
        >
          {title}
        </h3>

        {subtitle && (
          <p className="text-on-surface-variant truncate text-xs leading-4">
            {subtitle}
          </p>
        )}
      </div>

      {children}
    </div>
  )
}

/** A pane's own scroll region. Its last row clears the floating bar. */
export function PaneScroll({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  const { barVisible } = useSpecimen()

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div
        data-slot="adaptive-layout-pane-content"
        className={cn(className, barVisible ? 'pb-24' : 'pb-4')}
      >
        {children}
      </div>
    </ScrollArea>
  )
}

/**
 * Compact windows push the detail over the list; wider ones show both panes.
 * The list stays mounted underneath, so returning keeps its scroll position.
 */
export function ListDetail({
  screen,
  list,
  detail,
  listClassName,
  className,
}: {
  screen: ListScreenId
  list: ReactNode
  detail: ReactNode
  listClassName: string
  className?: string
}) {
  const { tier, lists } = useSpecimen()
  const reducedMotion = useReducedMotion()

  const compact = tier === 'compact'
  const { selected, open } = lists[screen]

  return (
    <div
      data-slot="adaptive-layout-list-detail"
      className={cn('relative flex h-full min-h-0 overflow-clip', className)}
    >
      <section
        data-slot="adaptive-layout-list"
        aria-label="List"
        inert={compact && open}
        className={cn(
          'flex min-h-0 flex-col',
          compact ? 'absolute inset-0' : ['shrink-0', listClassName],
        )}
      >
        {list}
      </section>

      <motion.section
        // Remounted when the tier crosses 600, so a resize does not slide.
        key={compact ? 'push' : 'pane'}
        data-slot="adaptive-layout-detail"
        aria-label="Detail"
        inert={compact && !open}
        className={cn(
          'flex min-h-0 min-w-0 flex-col',
          compact
            ? 'bg-surface-container-low dark:bg-surface absolute inset-0'
            : 'relative flex-1',
        )}
        initial={false}
        animate={{ x: compact && !open ? '100%' : '0%' }}
        transition={
          reducedMotion
            ? M3E_MOTION.instant
            : M3E_MOTION.expressive.defaultSpatial
        }
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div
            key={selected}
            className="flex h-full min-h-0 w-full flex-col"
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : {
                    y: M3E_MOTION.expressive.defaultSpatial,
                    opacity: M3E_MOTION.expressive.fastEffects,
                  }
            }
          >
            {detail}
          </motion.div>
        </AnimatePresence>
      </motion.section>
    </div>
  )
}

/** The system proxy and TUN toggles, square when on and a pill when off. */
export function ProxyToggles({ offClassName }: { offClassName: string }) {
  const { systemProxy, setSystemProxy, tunMode, setTunMode } = useSpecimen()

  const toggles = [
    {
      label: 'System proxy',
      icon: <SettingsEthernetRounded className="size-6" />,
      on: systemProxy,
      set: setSystemProxy,
    },
    {
      label: 'TUN mode',
      icon: <RouterRounded className="size-6" />,
      on: tunMode,
      set: setTunMode,
    },
  ]

  return (
    <div
      data-slot="adaptive-layout-proxy-toggles"
      className="flex flex-1 gap-2"
    >
      {toggles.map((toggle) => (
        <Button
          key={toggle.label}
          variant={toggle.on ? 'flat' : 'basic'}
          aria-pressed={toggle.on}
          className={cn(
            'h-auto min-h-18 min-w-0 flex-1 justify-start gap-3 px-4',
            'text-left font-semibold whitespace-normal',
            toggle.on
              ? 'rounded-large-increased'
              : ['text-on-surface rounded-extra-extra-large', offClassName],
          )}
          onClick={() => toggle.set(!toggle.on)}
        >
          {toggle.icon}
          <span className="min-w-0">{toggle.label}</span>
        </Button>
      ))}
    </div>
  )
}

export const ROUTING_MODES = [
  { id: 'rule', label: 'Rule' },
  { id: 'global', label: 'Global' },
  { id: 'direct', label: 'Direct' },
] as const
