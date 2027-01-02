import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion } from 'motion/react'
import { Slot } from 'radix-ui'
import {
  cloneElement,
  isValidElement,
  PropsWithChildren,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react'
import { chains, cn } from '@nyanpasu/utils'
import { GlassControlGroupContext, glassSurfaceVariants } from './glass-surface'
import { CircularProgress } from './progress'
import { Ripple, useRipple } from './ripple'

export const buttonVariants = cva(
  [
    'inline-flex items-center justify-center gap-2 whitespace-nowrap',
    'cursor-pointer select-none',
    'focus:outline-hidden focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2',
    'relative overflow-hidden',
    'font-medium',
    'transition-[background-color,color,shadow,filter,border-radius] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
    '[&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        basic: [
          'px-4',
          'text-primary',
          'bg-transparent-fallback-surface',
          'hover:bg-on-surface/8',
        ],
        tonal: [
          'px-6',
          'text-on-secondary-container',
          'bg-secondary-container',
          'hover:brightness-95 dark:hover:brightness-105',
        ],
        raised: [
          'px-6',
          'text-primary',
          'shadow-xs hover:shadow-sm focus:shadow-sm',
          'bg-surface-container-low',
          'hover:bg-surface-container',
        ],
        glass: [
          glassSurfaceVariants(),
          'text-on-surface-variant',
          'hover:bg-surface-container-highest',
        ],
        stroked: [
          'px-6',
          'text-primary',
          'border border-outline',
          'bg-transparent-fallback-surface',
          'hover:bg-on-surface/8',
        ],
        flat: [
          'px-6',
          'text-on-primary',
          'bg-primary',
          'hover:brightness-95 dark:hover:brightness-105',
        ],
        fab: [
          'shadow-sm',
          'text-on-primary-container',
          'bg-primary-container',
          'hover:shadow-md',
          'hover:brightness-95 dark:hover:brightness-105',
        ],
      },
      size: {
        xs: 'h-8 px-3 text-xs',
        sm: 'h-10 text-sm',
        md: 'h-14 px-6 text-base',
        lg: 'h-24 px-12 text-xl',
        xl: 'h-34 px-16 text-2xl',
      },
      shape: {
        round: '',
        square: '',
      },
      selected: {
        true: '',
        false: '',
      },
      disabled: {
        true: 'cursor-not-allowed shadow-none hover:shadow-none focus:shadow-none',
        false: '',
      },
      icon: {
        true: 'shrink-0 p-0',
        false: 'min-w-16',
      },
    },
    compoundVariants: [
      {
        variant: 'basic',
        disabled: true,
        className: 'bg-transparent text-on-surface/38 hover:bg-transparent',
      },
      {
        variant: 'tonal',
        disabled: true,
        className:
          'bg-on-surface/12 text-on-surface/38 hover:bg-on-surface/12 hover:brightness-100',
      },
      {
        variant: 'raised',
        disabled: true,
        className: 'bg-on-surface/12 text-on-surface/38 hover:bg-on-surface/12',
      },
      {
        variant: 'stroked',
        disabled: true,
        className:
          'border-on-surface/12 bg-transparent text-on-surface/38 hover:bg-transparent',
      },
      {
        variant: 'flat',
        disabled: true,
        className:
          'bg-on-surface/12 text-on-surface/38 hover:bg-on-surface/12 hover:brightness-100',
      },
      {
        variant: 'fab',
        disabled: true,
        className:
          'bg-on-surface/12 text-on-surface/38 hover:bg-on-surface/12 hover:brightness-100 hover:shadow-none',
      },
      {
        variant: 'glass',
        disabled: true,
        className: 'text-on-surface/38 hover:bg-surface-container-high',
      },
      {
        variant: 'fab',
        size: 'sm',
        icon: false,
        className: 'h-14 px-4',
      },
      {
        variant: 'glass',
        size: 'sm',
        icon: false,
        className: 'h-11 px-6',
      },
      {
        icon: true,
        size: 'xs',
        className: 'w-8 p-0',
      },
      {
        icon: true,
        size: 'sm',
        className: 'w-10 p-0',
      },
      {
        icon: true,
        size: 'md',
        className: 'w-14 p-0',
      },
      {
        icon: true,
        size: 'lg',
        className: 'w-24 p-0',
      },
      {
        icon: true,
        size: 'xl',
        className: 'w-34 p-0',
      },
      {
        variant: 'fab',
        size: 'sm',
        icon: true,
        className: 'h-14 w-14 p-0',
      },
      {
        variant: 'glass',
        size: 'sm',
        icon: true,
        className: 'h-11 w-11 p-0',
      },
      {
        shape: 'round',
        selected: false,
        className: 'rounded-full',
      },
      {
        shape: 'square',
        selected: true,
        className: 'rounded-full',
      },
      {
        shape: 'square',
        selected: false,
        size: ['xs', 'sm'],
        className: 'rounded-medium',
      },
      {
        shape: 'square',
        selected: false,
        size: 'md',
        className: 'rounded-large',
      },
      {
        shape: 'square',
        selected: false,
        size: ['lg', 'xl'],
        className: 'rounded-extra-large',
      },
      {
        shape: 'round',
        selected: true,
        size: ['xs', 'sm'],
        className: 'rounded-medium',
      },
      {
        shape: 'round',
        selected: true,
        size: 'md',
        className: 'rounded-large',
      },
      {
        shape: 'round',
        selected: true,
        size: ['lg', 'xl'],
        className: 'rounded-extra-large',
      },
      {
        variant: 'fab',
        shape: 'round',
        selected: false,
        className: 'rounded-large',
      },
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
      {
        size: ['lg', 'xl'],
        disabled: false,
        className: 'active:rounded-large',
      },
      {
        variant: 'fab',
        size: 'sm',
        disabled: false,
        className: 'active:rounded-medium',
      },
    ],
    defaultVariants: {
      variant: 'basic',
      size: 'sm',
      shape: 'round',
      selected: false,
      disabled: false,
      icon: false,
    },
  },
)

export type ButtonVariantsProps = VariantProps<typeof buttonVariants>

const glassGroupButtonVariants = cva('', {
  variants: {
    icon: {
      true: null,
      false: 'flex h-9 min-w-0 shrink-0 items-center gap-1 px-3',
    },
  },
  defaultVariants: {
    icon: false,
  },
})

export interface ButtonProps
  extends
    Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'>,
    ButtonVariantsProps {
  asChild?: boolean
  loading?: boolean
  disableRipple?: boolean
  ref?: React.Ref<HTMLButtonElement>
}

export const Button = ({
  loading,
  asChild,
  variant,
  size,
  shape,
  selected,
  disabled,
  icon,
  className,
  children,
  onClick,
  onPointerDown,
  disableRipple = false,
  'aria-pressed': ariaPressed,
  ...props
}: ButtonProps) => {
  const Comp = asChild ? Slot.Root : 'button'
  const glassGroup = useContext(GlassControlGroupContext)
  const groupedGlass = variant === 'glass' && glassGroup

  const content = (value: ReactNode) => (
    <span className="contents" data-slot="button-content">
      {value}
    </span>
  )
  const buttonChildren =
    asChild && isValidElement<PropsWithChildren>(children)
      ? cloneElement(children, {}, content(children.props.children))
      : content(children)

  const [initialLoading] = useState(Boolean(loading))
  const [showLoadingPresence, setShowLoadingPresence] = useState(
    Boolean(loading),
  )
  if (loading && !showLoadingPresence) {
    setShowLoadingPresence(true)
  }

  const ripple = useRipple()
  const rippleEnabled = !disableRipple && !loading && !disabled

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
      data-slot="button"
      className={cn(
        buttonVariants({
          variant: groupedGlass ? 'basic' : variant,
          size,
          shape,
          selected: selected ?? undefined,
          disabled,
          icon,
        }),
        groupedGlass && glassGroupButtonVariants({ icon }),
        '[&:has(>[data-slot=button-loading])>[data-slot=button-content]]:invisible',
        className,
      )}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      disabled={disabled ?? undefined}
      aria-pressed={
        ariaPressed !== undefined
          ? ariaPressed
          : selected !== undefined
            ? Boolean(selected)
            : undefined
      }
      data-selected={
        selected !== undefined ? String(Boolean(selected)) : undefined
      }
      data-loading={String(Boolean(loading))}
      {...props}
    >
      <Slot.Slottable>{buttonChildren}</Slot.Slottable>

      {showLoadingPresence && (
        <AnimatePresence
          initial={!initialLoading}
          onExitComplete={() => setShowLoadingPresence(false)}
        >
          {loading && (
            <motion.span
              className={cn(
                'absolute inset-0 z-10 flex h-full w-full cursor-wait items-center justify-center',
                'bg-inherit-allow-fallback',
              )}
              data-slot="button-loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <CircularProgress className="size-3/5" indeterminate />
            </motion.span>
          )}
        </AnimatePresence>
      )}

      {rippleEnabled && ripple.ripples.length > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] [corner-shape:inherit]"
        >
          <Ripple ripples={ripple.ripples} onClear={handleClear} />
        </span>
      )}
    </Comp>
  )
}
