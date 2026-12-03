import { cva, type VariantProps } from 'class-variance-authority'
import { motion, useReducedMotion, type HTMLMotionProps } from 'motion/react'
import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui'
import {
  cloneElement,
  createContext,
  isValidElement,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type PointerEvent,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import { chains, cn } from '@nyanpasu/utils'
import { buttonVariants, type ButtonVariantsProps } from './button'
import { M3E_MOTION } from './m3e-motion'
import { useRipple } from './ripple'

const LazyRipple = lazy(() =>
  import('./ripple').then((mod) => ({ default: mod.Ripple })),
)

export type ConnectedButtonGroupSize = 'xs' | 'sm' | 'md'
export type ConnectedButtonGroupShape = 'round' | 'square'
export type ConnectedButtonGroupColor = 'secondary' | 'primary'

export const connectedButtonGroupVariants = cva(
  'inline-flex flex-nowrap items-stretch gap-0.5',
)

export const connectedButtonGroupItemVariants = cva(
  [
    'relative inline-flex items-center justify-center gap-2 whitespace-nowrap',
    'cursor-pointer font-medium select-none',
    'bg-surface-container-high text-on-surface-variant',
    'hover:brightness-95 dark:hover:brightness-105',
    'transition-[background-color,color,border-radius,filter] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
    'focus:outline-hidden focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2',
    'data-disabled:cursor-not-allowed data-disabled:bg-on-surface/12 data-disabled:text-on-surface/38 data-disabled:hover:brightness-100',
    '[&_svg]:shrink-0',
  ],
  {
    variants: {
      size: {
        xs: [
          'h-8 min-w-12 px-3 text-xs rounded-extra-small',
          'before:absolute before:-inset-y-2 before:inset-x-0 before:content-[""]',
        ],
        sm: [
          'h-10 min-w-12 px-4 text-sm rounded-small',
          'before:absolute before:-inset-y-1 before:inset-x-0 before:content-[""]',
        ],
        md: 'h-14 min-w-14 px-6 text-base rounded-small',
      },
      shape: {
        round: 'first:rounded-s-full last:rounded-e-full',
        square: '',
      },
      color: {
        secondary: [
          'data-[state=on]:bg-secondary-container',
          'data-[state=on]:text-on-secondary-container',
        ],
        primary: [
          'data-[state=on]:bg-primary',
          'data-[state=on]:text-on-primary',
        ],
      },
      disabled: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        shape: 'square',
        size: 'xs',
        className: 'first:rounded-s-small last:rounded-e-small',
      },
      {
        shape: 'square',
        size: 'sm',
        className: 'first:rounded-s-medium last:rounded-e-medium',
      },
      {
        shape: 'square',
        size: 'md',
        className: 'first:rounded-s-large last:rounded-e-large',
      },
      {
        size: ['xs', 'sm', 'md'],
        className: [
          'data-[state=on]:rounded-full',
          'data-[state=on]:first:rounded-s-full',
          'data-[state=on]:last:rounded-e-full',
        ],
      },
      {
        size: 'xs',
        disabled: false,
        className: 'active:rounded-extra-small',
      },
      {
        size: 'sm',
        disabled: false,
        className: 'active:rounded-small',
      },
      {
        size: 'md',
        disabled: false,
        className: 'active:rounded-medium',
      },
    ],
    defaultVariants: {
      size: 'sm',
      shape: 'round',
      color: 'secondary',
      disabled: false,
    },
  },
)

export type ConnectedButtonGroupItemVariantsProps = VariantProps<
  typeof connectedButtonGroupItemVariants
>

const ConnectedButtonGroupContext = createContext<{
  size: ConnectedButtonGroupSize
  shape: ConnectedButtonGroupShape
  color: ConnectedButtonGroupColor
  disabled: boolean
} | null>(null)

const useConnectedButtonGroup = () => {
  const context = useContext(ConnectedButtonGroupContext)

  if (context === null) {
    throw new Error(
      'ConnectedButtonGroupItem must be rendered inside ConnectedButtonGroup',
    )
  }

  return context
}

export type ConnectedButtonGroupProps = ComponentProps<
  typeof ToggleGroupPrimitive.Root
> & {
  size?: ConnectedButtonGroupSize
  shape?: ConnectedButtonGroupShape
  color?: ConnectedButtonGroupColor
}

/**
 * M3E Connected Button Group for single- or multi-select view/mode switching.
 * Uses a 2px gap, asymmetric inner/outer corners, pill morphing on selection
 * without shifting neighbor widths, and Radix ToggleGroup arrow-key navigation.
 */
export function ConnectedButtonGroup({
  size = 'sm',
  shape = 'round',
  color = 'secondary',
  disabled = false,
  className,
  ...props
}: ConnectedButtonGroupProps) {
  const context = useMemo(
    () => ({ size, shape, color, disabled }),
    [size, shape, color, disabled],
  )

  return (
    <ConnectedButtonGroupContext.Provider value={context}>
      <ToggleGroupPrimitive.Root
        data-slot="connected-button-group"
        disabled={disabled}
        className={cn(connectedButtonGroupVariants(), className)}
        {...props}
      />
    </ConnectedButtonGroupContext.Provider>
  )
}

export interface ConnectedButtonGroupItemProps extends ComponentProps<
  typeof ToggleGroupPrimitive.Item
> {
  disableRipple?: boolean
}

export function ConnectedButtonGroupItem({
  asChild,
  className,
  children,
  disabled: itemDisabled,
  disableRipple = false,
  onClick,
  onPointerDown,
  ...props
}: ConnectedButtonGroupItemProps) {
  const {
    size,
    shape,
    color,
    disabled: groupDisabled,
  } = useConnectedButtonGroup()
  const disabled = Boolean(groupDisabled || itemDisabled)

  const ripple = useRipple()
  const rippleEnabled = !disableRipple && !disabled

  const handleClick = disabled
    ? undefined
    : rippleEnabled
      ? chains(onClick, ripple.onClick)
      : onClick
  const handlePointerDown = rippleEnabled
    ? chains(onPointerDown, ripple.onPointerDown)
    : onPointerDown

  const handleClear = useCallback(
    (key: React.Key) => {
      ripple.onClear(key)
    },
    [ripple],
  )

  const contentNode = (value: ReactNode) => (
    <span
      data-slot="connected-button-group-item-content"
      className="relative z-10 inline-flex items-center justify-center gap-2"
    >
      {value}
    </span>
  )

  const rippleNode = (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <Suspense>
        {rippleEnabled && (
          <LazyRipple ripples={ripple.ripples} onClear={handleClear} />
        )}
      </Suspense>
    </span>
  )

  const itemChildren =
    asChild && isValidElement<PropsWithChildren>(children) ? (
      cloneElement(
        children,
        {},
        contentNode(children.props.children),
        rippleNode,
      )
    ) : (
      <>
        {contentNode(children)}
        {rippleNode}
      </>
    )

  return (
    <ToggleGroupPrimitive.Item
      asChild={asChild}
      data-slot="connected-button-group-item"
      disabled={disabled}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      className={cn(
        connectedButtonGroupItemVariants({ size, shape, color, disabled }),
        className,
      )}
      {...props}
    >
      {itemChildren}
    </ToggleGroupPrimitive.Item>
  )
}

export type StandardButtonGroupSize = NonNullable<ButtonVariantsProps['size']>
export type StandardButtonGroupVariant = Exclude<
  NonNullable<ButtonVariantsProps['variant']>,
  'fab' | 'glass'
>

export const standardButtonGroupVariants = cva(
  'inline-flex flex-nowrap items-center',
  {
    variants: {
      size: {
        xs: 'gap-[18px]',
        sm: 'gap-3',
        md: 'gap-2',
        lg: 'gap-2',
        xl: 'gap-2',
      },
    },
    defaultVariants: {
      size: 'sm',
    },
  },
)

const STANDARD_GROUP_PADDING: Record<
  StandardButtonGroupSize,
  { resting: number; expanded: number; yielding: number }
> = {
  xs: { resting: 12, expanded: 18, yielding: 8 },
  sm: { resting: 16, expanded: 24, yielding: 12 },
  md: { resting: 24, expanded: 32, yielding: 18 },
  lg: { resting: 48, expanded: 58, yielding: 40 },
  xl: { resting: 64, expanded: 76, yielding: 54 },
}

const STANDARD_GROUP_ICON_WIDTH: Record<
  StandardButtonGroupSize,
  { resting: number; expanded: number; yielding: number }
> = {
  xs: { resting: 32, expanded: 40, yielding: 28 },
  sm: { resting: 40, expanded: 48, yielding: 36 },
  md: { resting: 56, expanded: 66, yielding: 50 },
  lg: { resting: 96, expanded: 108, yielding: 88 },
  xl: { resting: 136, expanded: 150, yielding: 126 },
}

const StandardButtonGroupContext = createContext<{
  size: StandardButtonGroupSize
  variant: StandardButtonGroupVariant
  activeId: string | null
  setActiveId: (id: string | null) => void
} | null>(null)

const useStandardButtonGroup = () => {
  const context = useContext(StandardButtonGroupContext)

  if (context === null) {
    throw new Error(
      'StandardButtonGroupItem must be rendered inside StandardButtonGroup',
    )
  }

  return context
}

export interface StandardButtonGroupProps extends ComponentProps<'div'> {
  size?: StandardButtonGroupSize
  variant?: StandardButtonGroupVariant
}

/**
 * M3E Standard Button Group for closely related primary actions.
 * Pressing an item briefly expands its width while siblings yield/compress
 * with M3E expressive fastSpatial spring physics.
 */
export function StandardButtonGroup({
  size = 'sm',
  variant = 'tonal',
  className,
  ...props
}: StandardButtonGroupProps) {
  const [activeId, setActiveId] = useState<string | null>(null)

  const context = useMemo(
    () => ({ size, variant, activeId, setActiveId }),
    [size, variant, activeId],
  )

  return (
    <StandardButtonGroupContext.Provider value={context}>
      <div
        role="group"
        data-slot="standard-button-group"
        className={cn(standardButtonGroupVariants({ size }), className)}
        {...props}
      />
    </StandardButtonGroupContext.Provider>
  )
}

export interface StandardButtonGroupItemProps extends Omit<
  HTMLMotionProps<'button'>,
  'children' | 'disabled'
> {
  children?: ReactNode
  variant?: StandardButtonGroupVariant
  shape?: NonNullable<ButtonVariantsProps['shape']>
  selected?: boolean
  icon?: boolean
  disabled?: boolean
  disableRipple?: boolean
}

export function StandardButtonGroupItem({
  variant: itemVariant,
  shape = 'round',
  selected,
  icon = false,
  disabled = false,
  disableRipple = false,
  className,
  children,
  onClick,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
  onKeyDown,
  onKeyUp,
  onBlur,
  'aria-pressed': ariaPressed,
  ...props
}: StandardButtonGroupItemProps) {
  const itemId = useId()
  const reduceMotion = useReducedMotion()
  const {
    size,
    variant: groupVariant,
    activeId,
    setActiveId,
  } = useStandardButtonGroup()

  const variant = itemVariant ?? groupVariant
  const isPressed = activeId === itemId
  const isYielding = activeId !== null && activeId !== itemId

  const ripple = useRipple()
  const rippleEnabled = !disableRipple && !disabled

  const handleClear = useCallback(
    (key: React.Key) => {
      ripple.onClear(key)
    },
    [ripple],
  )

  const release = useCallback(() => {
    setActiveId(null)
  }, [setActiveId])

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!disabled) {
      setActiveId(itemId)
      if (rippleEnabled) {
        ripple.onPointerDown(event)
      }
    }
    onPointerDown?.(event)
  }

  const handlePointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (isPressed) release()
    onPointerUp?.(event)
  }

  const handlePointerCancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (isPressed) release()
    onPointerCancel?.(event)
  }

  const handlePointerLeave = (event: PointerEvent<HTMLButtonElement>) => {
    if (isPressed) release()
    onPointerLeave?.(event)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!disabled && (event.key === ' ' || event.key === 'Enter')) {
      setActiveId(itemId)
    }
    onKeyDown?.(event)
  }

  const handleKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (isPressed && (event.key === ' ' || event.key === 'Enter')) {
      release()
    }
    onKeyUp?.(event)
  }

  const handleBlur = (event: React.FocusEvent<HTMLButtonElement>) => {
    if (isPressed) release()
    onBlur?.(event)
  }

  const handleClick = disabled
    ? undefined
    : rippleEnabled
      ? chains(onClick, ripple.onClick)
      : onClick

  const paddingMetrics = STANDARD_GROUP_PADDING[size]
  const iconMetrics = STANDARD_GROUP_ICON_WIDTH[size]

  const motionTarget = reduceMotion
    ? undefined
    : icon
      ? {
          width: isPressed
            ? iconMetrics.expanded
            : isYielding
              ? iconMetrics.yielding
              : iconMetrics.resting,
        }
      : {
          flexGrow: isPressed ? 1.12 : isYielding ? 0.92 : 1,
          paddingLeft: isPressed
            ? paddingMetrics.expanded
            : isYielding
              ? paddingMetrics.yielding
              : paddingMetrics.resting,
          paddingRight: isPressed
            ? paddingMetrics.expanded
            : isYielding
              ? paddingMetrics.yielding
              : paddingMetrics.resting,
        }

  return (
    <motion.button
      type="button"
      data-slot="standard-button-group-item"
      data-pressed={isPressed ? 'true' : undefined}
      data-yielding={isYielding ? 'true' : undefined}
      data-selected={
        selected !== undefined ? String(Boolean(selected)) : undefined
      }
      aria-pressed={
        ariaPressed !== undefined
          ? ariaPressed
          : selected !== undefined
            ? Boolean(selected)
            : undefined
      }
      disabled={disabled}
      animate={motionTarget}
      transition={
        reduceMotion ? M3E_MOTION.instant : M3E_MOTION.expressive.fastSpatial
      }
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerLeave}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={handleBlur}
      className={cn(
        buttonVariants({
          variant,
          size,
          shape,
          selected: selected ?? undefined,
          icon,
          disabled,
        }),
        className,
      )}
      {...props}
    >
      <span
        data-slot="standard-button-group-item-content"
        className="relative z-10 inline-flex items-center justify-center gap-2"
      >
        {children}
      </span>

      <Suspense>
        {rippleEnabled && (
          <LazyRipple ripples={ripple.ripples} onClear={handleClear} />
        )}
      </Suspense>
    </motion.button>
  )
}
