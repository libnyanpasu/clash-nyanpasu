import { cva, type VariantProps } from 'class-variance-authority'
import { Toolbar as ToolbarPrimitive } from 'radix-ui'
import {
  cloneElement,
  createContext,
  isValidElement,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  type ComponentProps,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import { chains, cn } from '@nyanpasu/utils'
import {
  floatingSurfaceVariants,
  type FloatingSurfaceVariant,
} from './glass-surface'
import { useRipple } from './ripple'

const LazyRipple = lazy(() =>
  import('./ripple').then((mod) => ({ default: mod.Ripple })),
)

export type FloatingToolbarVariant = 'standard' | 'vibrant'
export type FloatingToolbarSurface = FloatingSurfaceVariant
export type FloatingToolbarOrientation = 'horizontal' | 'vertical'

export const floatingToolbarVariants = cva(
  [
    'inline-flex items-center gap-1 rounded-full',
    'border border-outline-variant/40 shadow-lg',
  ],
  {
    variants: {
      variant: {
        standard: '',
        vibrant: '',
      },
      surface: {
        solid: '',
        glass: '',
      },
      orientation: {
        horizontal: 'flex-row min-h-14 px-2 py-1.5',
        vertical: 'flex-col min-w-14 px-1.5 py-2',
      },
    },
    compoundVariants: [
      {
        variant: 'standard',
        surface: 'solid',
        className: 'bg-surface-container-high text-on-surface shadow-shadow/15',
      },
      {
        variant: 'standard',
        surface: 'glass',
        className: floatingSurfaceVariants({ surface: 'glass' }),
      },
      {
        variant: 'vibrant',
        surface: 'solid',
        className:
          'bg-primary-container text-on-primary-container shadow-shadow/15',
      },
      {
        variant: 'vibrant',
        surface: 'glass',
        className: [
          'bg-primary-container text-on-primary-container shadow-lg',
          'supports-[backdrop-filter]:bg-primary-container/82 supports-[backdrop-filter]:backdrop-blur-xl',
          'motion-reduce:backdrop-blur-none',
          '[@media(prefers-reduced-transparency:reduce)]:bg-primary-container',
          'contrast-more:bg-primary-container',
          'border-outline-variant/40',
          'shadow-shadow/15 dark:shadow-shadow/40',
        ],
      },
    ],
    defaultVariants: {
      variant: 'standard',
      surface: 'solid',
      orientation: 'horizontal',
    },
  },
)

export const floatingToolbarButtonVariants = cva(
  [
    'relative overflow-hidden inline-flex items-center justify-center gap-2 whitespace-nowrap',
    'min-h-10 min-w-10 rounded-full text-sm font-medium',
    'cursor-pointer select-none',
    'transition-[background-color,color,border-radius,filter] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
    'focus:outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current',
    'disabled:cursor-not-allowed disabled:opacity-38 disabled:hover:bg-transparent',
    '[&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        standard: [
          'text-on-surface-variant hover:bg-on-surface/8 hover:text-on-surface',
          'aria-pressed:bg-secondary-container aria-pressed:text-on-secondary-container',
          'aria-pressed:hover:bg-secondary-container aria-pressed:hover:brightness-95 dark:aria-pressed:hover:brightness-105',
        ],
        vibrant: [
          'text-on-primary-container hover:bg-on-primary-container/10',
          'aria-pressed:bg-primary aria-pressed:text-on-primary',
          'aria-pressed:hover:bg-primary aria-pressed:hover:brightness-95 dark:aria-pressed:hover:brightness-105',
        ],
      },
      icon: {
        true: 'w-10 p-0',
        false: 'px-3.5',
      },
      disabled: {
        true: '',
        false: 'active:rounded-small',
      },
    },
    defaultVariants: {
      variant: 'standard',
      icon: false,
      disabled: false,
    },
  },
)

export const floatingToolbarSeparatorVariants = cva('shrink-0', {
  variants: {
    orientation: {
      horizontal: 'mx-0.5 h-6 w-px border-s border-outline-variant/60',
      vertical: 'my-0.5 h-px w-6 border-t border-outline-variant/60',
    },
  },
  defaultVariants: {
    orientation: 'horizontal',
  },
})

export const floatingToolbarContainerVariants = cva(
  'inline-flex items-center gap-2',
  {
    variants: {
      orientation: {
        horizontal: 'flex-row',
        vertical: 'flex-col',
      },
    },
    defaultVariants: {
      orientation: 'horizontal',
    },
  },
)

export type FloatingToolbarVariantsProps = VariantProps<
  typeof floatingToolbarVariants
>

const FloatingToolbarContext = createContext<{
  variant: FloatingToolbarVariant
  orientation: FloatingToolbarOrientation
}>({
  variant: 'standard',
  orientation: 'horizontal',
})

export interface FloatingToolbarProps extends Omit<
  ComponentProps<typeof ToolbarPrimitive.Root>,
  'orientation'
> {
  variant?: FloatingToolbarVariant
  surface?: FloatingToolbarSurface
  orientation?: FloatingToolbarOrientation
}

/**
 * M3E Floating Toolbar: a pill-shaped contextual tool bar with standard or
 * vibrant color roles, solid or Android 17 frosted glass surface, horizontal
 * or vertical orientation, and roving-tabindex keyboard navigation.
 */
export function FloatingToolbar({
  variant = 'standard',
  surface = 'solid',
  orientation = 'horizontal',
  className,
  ...props
}: FloatingToolbarProps) {
  const context = useMemo(
    () => ({ variant, orientation }),
    [variant, orientation],
  )

  return (
    <FloatingToolbarContext.Provider value={context}>
      <ToolbarPrimitive.Root
        data-slot="floating-toolbar"
        data-variant={variant}
        data-surface={surface}
        orientation={orientation}
        className={cn(
          floatingToolbarVariants({ variant, surface, orientation }),
          className,
        )}
        {...props}
      />
    </FloatingToolbarContext.Provider>
  )
}

export interface FloatingToolbarButtonProps extends ComponentProps<
  typeof ToolbarPrimitive.Button
> {
  /** Sets toggle state via `aria-pressed`; omit for one-shot action buttons. */
  active?: boolean
  icon?: boolean
  disableRipple?: boolean
}

export function FloatingToolbarButton({
  asChild,
  active,
  icon = false,
  disabled = false,
  disableRipple = false,
  className,
  children,
  onClick,
  onPointerDown,
  'aria-pressed': ariaPressed,
  ...props
}: FloatingToolbarButtonProps) {
  const { variant } = useContext(FloatingToolbarContext)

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
      data-slot="floating-toolbar-button-content"
      className="relative z-10 inline-flex items-center justify-center gap-2"
    >
      {value}
    </span>
  )

  const rippleNode = (
    <Suspense>
      {rippleEnabled && (
        <LazyRipple ripples={ripple.ripples} onClear={handleClear} />
      )}
    </Suspense>
  )

  const buttonChildren =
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
    <ToolbarPrimitive.Button
      asChild={asChild}
      data-slot="floating-toolbar-button"
      data-active={active !== undefined ? String(Boolean(active)) : undefined}
      aria-pressed={
        ariaPressed !== undefined
          ? ariaPressed
          : active !== undefined
            ? Boolean(active)
            : undefined
      }
      disabled={disabled}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      className={cn(
        floatingToolbarButtonVariants({ variant, icon, disabled }),
        className,
      )}
      {...props}
    >
      {buttonChildren}
    </ToolbarPrimitive.Button>
  )
}

export function FloatingToolbarSeparator({
  className,
  ...props
}: ComponentProps<typeof ToolbarPrimitive.Separator>) {
  const { orientation } = useContext(FloatingToolbarContext)

  return (
    <ToolbarPrimitive.Separator
      data-slot="floating-toolbar-separator"
      orientation={orientation === 'horizontal' ? 'vertical' : 'horizontal'}
      className={cn(
        floatingToolbarSeparatorVariants({ orientation }),
        className,
      )}
      {...props}
    />
  )
}

export interface FloatingToolbarContainerProps extends ComponentProps<'div'> {
  orientation?: FloatingToolbarOrientation
}

/** Layout wrapper for pairing a FloatingToolbar with an adjacent FAB. */
export function FloatingToolbarContainer({
  orientation = 'horizontal',
  className,
  ...props
}: FloatingToolbarContainerProps) {
  return (
    <div
      data-slot="floating-toolbar-container"
      data-orientation={orientation}
      className={cn(
        floatingToolbarContainerVariants({ orientation }),
        className,
      )}
      {...props}
    />
  )
}
