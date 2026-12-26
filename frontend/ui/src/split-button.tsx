import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { DropdownMenu as DropdownMenuPrimitive, Slot } from 'radix-ui'
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  type ComponentProps,
} from 'react'
import { chains, cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useBackGestureLayer } from './back-gesture'
import { useFloatingBoundary } from './floating-boundary'
import { M3E_MOTION } from './m3e-motion'
import {
  menuContentVariants,
  menuItemVariants,
  MenuSurface,
  type MenuDensity,
  type MenuSurfaceVariant,
  type MenuVariant,
} from './menu-surface'
import { useRipple } from './ripple'

const LazyRipple = lazy(() =>
  import('./ripple').then((mod) => ({ default: mod.Ripple })),
)

export type SplitButtonVariant = 'flat' | 'tonal' | 'stroked' | 'raised'
export type SplitButtonSize = 'xs' | 'sm' | 'md'

export const splitButtonVariants = cva('inline-flex items-stretch gap-0.5')

const splitButtonSegmentBase = [
  'relative overflow-hidden inline-flex items-center justify-center whitespace-nowrap',
  'cursor-pointer font-medium select-none',
  'transition-[background-color,color,shadow,filter,border-radius] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
  'focus:outline-hidden focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2',
  '[&_svg]:shrink-0',
]

const splitButtonVariantStyles = {
  flat: [
    'bg-primary text-on-primary',
    'hover:brightness-95 dark:hover:brightness-105',
  ],
  tonal: [
    'bg-secondary-container text-on-secondary-container',
    'hover:brightness-95 dark:hover:brightness-105',
  ],
  stroked: [
    'border border-outline bg-transparent-fallback-surface text-primary',
    'hover:bg-on-surface/8',
  ],
  raised: [
    'bg-surface-container-low text-primary shadow-xs',
    'hover:bg-surface-container hover:shadow-sm focus:shadow-sm',
  ],
}

const splitButtonDisabledCompound = [
  {
    variant: 'flat' as const,
    disabled: true,
    className:
      'bg-on-surface/12 text-on-surface/38 hover:bg-on-surface/12 hover:brightness-100',
  },
  {
    variant: 'tonal' as const,
    disabled: true,
    className:
      'bg-on-surface/12 text-on-surface/38 hover:bg-on-surface/12 hover:brightness-100',
  },
  {
    variant: 'stroked' as const,
    disabled: true,
    className:
      'border-on-surface/12 bg-transparent text-on-surface/38 hover:bg-transparent',
  },
  {
    variant: 'raised' as const,
    disabled: true,
    className: 'bg-on-surface/12 text-on-surface/38 hover:bg-on-surface/12',
  },
]

export const splitButtonActionVariants = cva(
  [...splitButtonSegmentBase, 'gap-2 rounded-s-full'],
  {
    variants: {
      variant: splitButtonVariantStyles,
      size: {
        xs: 'h-8 pl-3.5 pr-2.5 text-xs rounded-e-extra-small',
        sm: 'h-10 pl-5 pr-3.5 text-sm rounded-e-small',
        md: 'h-14 pl-6 pr-4 text-base rounded-e-small',
      },
      disabled: {
        true: 'cursor-not-allowed shadow-none hover:shadow-none focus:shadow-none',
        false: '',
      },
    },
    compoundVariants: [
      ...splitButtonDisabledCompound,
      {
        size: ['xs', 'sm'],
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
      variant: 'flat',
      size: 'sm',
      disabled: false,
    },
  },
)

export const splitButtonMenuTriggerVariants = cva(
  [...splitButtonSegmentBase, 'rounded-e-full'],
  {
    variants: {
      variant: splitButtonVariantStyles,
      size: {
        xs: 'h-8 w-8 rounded-s-extra-small',
        sm: 'h-10 w-10 rounded-s-small',
        md: 'h-14 w-14 rounded-s-small',
      },
      open: {
        true: 'rounded-full',
        false: '',
      },
      disabled: {
        true: 'cursor-not-allowed shadow-none hover:shadow-none focus:shadow-none',
        false: '',
      },
    },
    compoundVariants: [
      ...splitButtonDisabledCompound,
      {
        open: false,
        size: ['xs', 'sm'],
        disabled: false,
        className: 'active:rounded-small',
      },
      {
        open: false,
        size: 'md',
        disabled: false,
        className: 'active:rounded-medium',
      },
    ],
    defaultVariants: {
      variant: 'flat',
      size: 'sm',
      open: false,
      disabled: false,
    },
  },
)

const splitButtonChevronSizeVariants = cva(
  'inline-flex shrink-0 items-center justify-center',
  {
    variants: {
      size: {
        xs: 'size-4 [&_svg]:size-4',
        sm: 'size-5 [&_svg]:size-5',
        md: 'size-6 [&_svg]:size-6',
      },
    },
    defaultVariants: {
      size: 'sm',
    },
  },
)

export type SplitButtonActionVariantsProps = VariantProps<
  typeof splitButtonActionVariants
>

const SplitButtonContext = createContext<{
  open: boolean
  variant: SplitButtonVariant
  size: SplitButtonSize
  disabled: boolean
  surface: MenuSurfaceVariant
  menuVariant: MenuVariant
  density: MenuDensity
} | null>(null)

const useSplitButton = () => {
  const context = useContext(SplitButtonContext)

  if (context === null) {
    throw new Error(
      'SplitButton compound components must be rendered inside SplitButton',
    )
  }

  return context
}

export interface SplitButtonProps extends ComponentProps<
  typeof DropdownMenuPrimitive.Root
> {
  variant?: SplitButtonVariant
  size?: SplitButtonSize
  disabled?: boolean
  surface?: MenuSurfaceVariant
  menuVariant?: MenuVariant
  density?: MenuDensity
  className?: string
}

/**
 * M3E Split Button pairing a primary leading action with a trailing menu trigger
 * separated by a 2px gap. Opening the menu rotates the chevron 180deg and morphs
 * the trailing trigger into a full circle.
 */
export function SplitButton({
  variant = 'flat',
  size = 'sm',
  disabled = false,
  surface = 'solid',
  menuVariant = 'default',
  density = 'comfortable',
  open: inputOpen,
  defaultOpen,
  onOpenChange,
  className,
  children,
  ...props
}: SplitButtonProps) {
  const [open, setOpen] = useControllableState({
    prop: inputOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })
  useBackGestureLayer(open)

  const context = useMemo(
    () => ({ open, variant, size, disabled, surface, menuVariant, density }),
    [open, variant, size, disabled, surface, menuVariant, density],
  )

  return (
    <SplitButtonContext.Provider value={context}>
      <DropdownMenuPrimitive.Root {...props} open={open} onOpenChange={setOpen}>
        <div
          role="group"
          data-slot="split-button"
          className={cn(splitButtonVariants(), className)}
        >
          {children}
        </div>
      </DropdownMenuPrimitive.Root>
    </SplitButtonContext.Provider>
  )
}

export interface SplitButtonActionProps extends ComponentProps<'button'> {
  asChild?: boolean
  disableRipple?: boolean
}

export function SplitButtonAction({
  asChild = false,
  disableRipple = false,
  disabled: itemDisabled,
  className,
  children,
  onClick,
  onPointerDown,
  type = 'button',
  ...props
}: SplitButtonActionProps) {
  const { variant, size, disabled: groupDisabled } = useSplitButton()
  const disabled = Boolean(groupDisabled || itemDisabled)
  const Comp = asChild ? Slot.Root : 'button'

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

  return (
    <Comp
      type={asChild ? undefined : type}
      data-slot="split-button-action"
      disabled={disabled}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      className={cn(
        splitButtonActionVariants({ variant, size, disabled }),
        className,
      )}
      {...props}
    >
      <Slot.Slottable>{children}</Slot.Slottable>

      <Suspense>
        {rippleEnabled && (
          <LazyRipple ripples={ripple.ripples} onClear={handleClear} />
        )}
      </Suspense>
    </Comp>
  )
}

export interface SplitButtonMenuTriggerProps extends Omit<
  ComponentProps<typeof DropdownMenuPrimitive.Trigger>,
  'asChild'
> {
  disableRipple?: boolean
}

export function SplitButtonMenuTrigger({
  className,
  disabled: itemDisabled,
  disableRipple = false,
  onClick,
  onPointerDown,
  'aria-label': ariaLabel = 'More options',
  children,
  ...props
}: SplitButtonMenuTriggerProps) {
  const { open, variant, size, disabled: groupDisabled } = useSplitButton()
  const disabled = Boolean(groupDisabled || itemDisabled)
  const reduceMotion = useReducedMotion()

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

  return (
    <DropdownMenuPrimitive.Trigger
      type="button"
      data-slot="split-button-menu-trigger"
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      className={cn(
        splitButtonMenuTriggerVariants({ variant, size, open, disabled }),
        className,
      )}
      {...props}
    >
      <motion.span
        aria-hidden="true"
        data-slot="split-button-chevron"
        data-open={String(open)}
        className={splitButtonChevronSizeVariants({ size })}
        animate={{ rotate: open ? 180 : 0 }}
        transition={
          reduceMotion ? M3E_MOTION.instant : M3E_MOTION.expressive.fastSpatial
        }
      >
        {children ?? <ExpandMoreRounded />}
      </motion.span>

      <Suspense>
        {rippleEnabled && (
          <LazyRipple ripples={ripple.ripples} onClear={handleClear} />
        )}
      </Suspense>
    </DropdownMenuPrimitive.Trigger>
  )
}

export interface SplitButtonMenuContentProps extends ComponentProps<
  typeof DropdownMenuPrimitive.Content
> {
  surface?: MenuSurfaceVariant
  menuVariant?: MenuVariant
}

export function SplitButtonMenuContent({
  children,
  className,
  align = 'end',
  sideOffset = 4,
  collisionBoundary,
  collisionPadding = 8,
  surface: surfaceProp,
  menuVariant: menuVariantProp,
  ...props
}: SplitButtonMenuContentProps) {
  const {
    open,
    surface: contextSurface,
    menuVariant: contextMenuVariant,
  } = useSplitButton()
  const defaultBoundary = useFloatingBoundary()
  const surface = surfaceProp ?? contextSurface
  const menuVariant = menuVariantProp ?? contextMenuVariant

  return (
    <AnimatePresence initial={false}>
      {open && (
        <DropdownMenuPrimitive.Portal forceMount>
          <DropdownMenuPrimitive.Content
            align={align}
            sideOffset={sideOffset}
            collisionBoundary={collisionBoundary ?? defaultBoundary}
            collisionPadding={collisionPadding}
            {...props}
            asChild
          >
            <MenuSurface
              data-slot="split-button-menu-content"
              surface={surface}
              className={cn(
                menuContentVariants({ variant: menuVariant }),
                'min-w-44',
                className,
              )}
            >
              {children}
            </MenuSurface>
          </DropdownMenuPrimitive.Content>
        </DropdownMenuPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}

export function SplitButtonMenuItem({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Item>) {
  const { menuVariant, density } = useSplitButton()

  return (
    <DropdownMenuPrimitive.Item
      data-slot="split-button-menu-item"
      className={cn(
        menuItemVariants({ variant: menuVariant, density }),
        className,
      )}
      {...props}
    />
  )
}
