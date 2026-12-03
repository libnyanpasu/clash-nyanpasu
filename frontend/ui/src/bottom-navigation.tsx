import { cva } from 'class-variance-authority'
import { motion, useReducedMotion } from 'motion/react'
import { Slot } from 'radix-ui'
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useId,
  useMemo,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { M3E_MOTION } from './m3e-motion'

export const bottomNavigationBarVariants = cva([
  'box-border flex h-[calc(5rem+env(safe-area-inset-bottom))] w-full items-center justify-around gap-1',
  'px-2 pb-[env(safe-area-inset-bottom)]',
  'bg-surface-container text-on-surface',
])

export const bottomNavigationItemVariants = cva([
  'group relative flex min-h-12 min-w-12 flex-1 cursor-pointer flex-col items-center justify-center gap-1',
  'rounded-large px-1 py-2 outline-none select-none',
  'text-on-surface-variant transition-colors duration-150 motion-reduce:transition-none',
  'data-[active=true]:text-on-surface',
  'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
  'disabled:pointer-events-none disabled:opacity-38',
])

const bottomNavigationBadgeVariants = cva(
  [
    'pointer-events-none absolute z-20 flex items-center justify-center rounded-full',
    'bg-error text-on-error',
  ],
  {
    variants: {
      kind: {
        dot: 'top-1 right-4 size-1.5',
        count:
          'top-0.5 right-2.5 h-4 min-w-4 px-1 text-[11px] leading-none font-medium tabular-nums',
      },
    },
    defaultVariants: {
      kind: 'dot',
    },
  },
)

const BottomNavigationContext = createContext<{
  value: string | undefined
  onSelect: (value: string) => void
  layoutId: string
  reducedMotion: boolean
} | null>(null)

function useBottomNavigationContext() {
  const context = useContext(BottomNavigationContext)

  if (!context) {
    throw new Error(
      'BottomNavigationItem must be rendered inside BottomNavigationBar',
    )
  }

  return context
}

export interface BottomNavigationBarProps extends ComponentProps<'nav'> {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
}

/**
 * M3E Compact Bottom Navigation Bar (`80px` interactive height + bottom safe-area
 * inset) for 3–5 top-level destinations on compact viewports.
 */
export function BottomNavigationBar({
  value: controlledValue,
  defaultValue,
  onValueChange,
  'aria-label': ariaLabel = 'Bottom navigation',
  className,
  children,
  ...props
}: BottomNavigationBarProps) {
  const layoutId = useId()
  const reducedMotion = Boolean(useReducedMotion())
  const [value, setValue] = useControllableState({
    prop: controlledValue,
    defaultProp: defaultValue ?? '',
    onChange: onValueChange,
  })

  const contextValue = useMemo(
    () => ({
      value: value || undefined,
      onSelect: setValue,
      layoutId,
      reducedMotion,
    }),
    [value, setValue, layoutId, reducedMotion],
  )

  return (
    <BottomNavigationContext.Provider value={contextValue}>
      <nav
        aria-label={ariaLabel}
        data-slot="bottom-navigation-bar"
        className={cn(bottomNavigationBarVariants(), className)}
        {...props}
      >
        {children}
      </nav>
    </BottomNavigationContext.Provider>
  )
}

function formatBadge(
  badge: boolean | number | string | undefined,
): { kind: 'dot' | 'count'; text: string | null } | null {
  if (badge == null || badge === false || badge === '' || badge === 0) {
    return null
  }

  if (badge === true) {
    return { kind: 'dot', text: null }
  }

  if (typeof badge === 'number') {
    return {
      kind: 'count',
      text: badge > 99 ? '99+' : String(badge),
    }
  }

  return { kind: 'count', text: badge }
}

export interface BottomNavigationItemProps extends Omit<
  ComponentProps<'button'>,
  'value'
> {
  /** Destination identifier matched against `BottomNavigationBar`'s `value`. */
  value?: string
  /** Explicit active override when driving selection from a router. */
  active?: boolean
  /** Default (inactive) icon. */
  icon: ReactNode
  /** Optional filled/emphasized icon shown while active. */
  activeIcon?: ReactNode
  /** `true` renders a 6px dot; a number (`> 99` -> `99+`) or string renders a count pill. */
  badge?: boolean | number | string
  /** Render the interactive element via a child (for example a router `<Link>`). */
  asChild?: boolean
}

export function BottomNavigationItem({
  value,
  active: activeProp,
  icon,
  activeIcon,
  badge,
  asChild = false,
  className,
  children,
  onClick,
  type = 'button',
  ...props
}: BottomNavigationItemProps) {
  const {
    value: activeValue,
    onSelect,
    layoutId,
    reducedMotion,
  } = useBottomNavigationContext()
  const indicatorDependency = useId()

  const isActive =
    activeProp ?? (value !== undefined ? activeValue === value : false)
  const resolvedIcon = isActive && activeIcon != null ? activeIcon : icon
  const resolvedBadge = formatBadge(badge)

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event)
    if (!event.defaultPrevented && value !== undefined) {
      onSelect(value)
    }
  }

  const renderContent = (labelNode: ReactNode) => (
    <>
      <span
        data-slot="bottom-navigation-indicator-track"
        className="relative flex h-8 w-16 items-center justify-center rounded-full"
      >
        {isActive && (
          <motion.span
            aria-hidden
            data-slot="bottom-navigation-indicator"
            layout
            layoutId={layoutId}
            layoutDependency={indicatorDependency}
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : M3E_MOTION.expressive.fastSpatial
            }
            className="bg-secondary-container absolute inset-0 rounded-full"
          />
        )}

        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-0 rounded-full',
            'transition-colors duration-150 motion-reduce:transition-none',
            'group-hover:bg-on-surface/8',
          )}
        />

        <span
          aria-hidden
          data-slot="bottom-navigation-icon"
          className={cn(
            'relative z-10 grid place-items-center [&>svg]:size-6',
            isActive
              ? 'text-on-secondary-container'
              : 'text-on-surface-variant',
          )}
        >
          {resolvedIcon}
        </span>

        {resolvedBadge && (
          <span
            data-slot="bottom-navigation-badge"
            data-badge-kind={resolvedBadge.kind}
            aria-hidden={resolvedBadge.kind === 'dot' ? true : undefined}
            className={bottomNavigationBadgeVariants({
              kind: resolvedBadge.kind,
            })}
          >
            {resolvedBadge.text}
          </span>
        )}
      </span>

      <span
        data-slot="bottom-navigation-label"
        className={cn(
          'max-w-full truncate text-xs leading-4 tracking-[0.04em]',
          isActive
            ? 'text-on-surface font-semibold'
            : 'text-on-surface-variant font-medium',
        )}
      >
        {labelNode}
      </span>
    </>
  )

  if (asChild) {
    if (!isValidElement<{ children?: ReactNode }>(children)) {
      throw new Error(
        'BottomNavigationItem with asChild expects a single React element child',
      )
    }

    const innerLabel = children.props.children

    return (
      <Slot.Root
        data-slot="bottom-navigation-item"
        data-active={String(isActive)}
        aria-current={isActive ? 'page' : undefined}
        className={cn(bottomNavigationItemVariants(), className)}
        onClick={handleClick}
        {...props}
      >
        {cloneElement(children, undefined, renderContent(innerLabel))}
      </Slot.Root>
    )
  }

  return (
    <button
      type={type}
      data-slot="bottom-navigation-item"
      data-active={String(isActive)}
      aria-current={isActive ? 'page' : undefined}
      className={cn(bottomNavigationItemVariants(), className)}
      onClick={handleClick}
      {...props}
    >
      {renderContent(children)}
    </button>
  )
}
