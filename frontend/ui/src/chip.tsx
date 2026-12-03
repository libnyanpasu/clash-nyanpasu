import CheckRounded from '~icons/material-symbols/check-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Toggle as TogglePrimitive } from 'radix-ui'
import type {
  ComponentProps,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'

export type FilterChipProps = Omit<
  ComponentProps<typeof TogglePrimitive.Root>,
  'children'
> & {
  children: ReactNode
}

export const FilterChip = ({
  pressed: controlledPressed,
  defaultPressed,
  onPressedChange,
  className,
  children,
  ...props
}: FilterChipProps) => {
  const reduceMotion = useReducedMotion()

  const [pressed, setPressed] = useControllableState({
    prop: controlledPressed,
    defaultProp: defaultPressed ?? false,
    onChange: onPressedChange,
  })

  return (
    <TogglePrimitive.Root
      data-slot="filter-chip"
      className={cn(
        'rounded-small inline-flex h-8 items-center gap-2 px-4',
        'cursor-pointer text-sm font-medium whitespace-nowrap select-none',
        'transition-[background-color,border-color,color,padding]',
        'border-outline-variant text-on-surface-variant border',
        'hover:bg-on-surface/8',
        'data-[state=on]:bg-secondary-container data-[state=on]:border-transparent',
        'data-[state=on]:text-on-secondary-container data-[state=on]:pl-2',
        'data-[state=on]:hover:bg-secondary-container data-[state=on]:hover:brightness-95',
        'dark:data-[state=on]:hover:brightness-105',
        'focus-visible:outline-primary outline-none focus-visible:outline-2',
        'disabled:cursor-not-allowed disabled:opacity-38 disabled:hover:bg-transparent',
        className,
      )}
      pressed={pressed}
      onPressedChange={setPressed}
      {...props}
    >
      <AnimatePresence initial={false}>
        {pressed && (
          <motion.span
            aria-hidden
            data-slot="filter-chip-check"
            className="inline-flex shrink-0 overflow-hidden"
            initial={{ width: 0, opacity: 0, marginRight: -8 }}
            animate={{ width: 18, opacity: 1, marginRight: 0 }}
            exit={{ width: 0, opacity: 0, marginRight: -8 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { duration: 0.2, ease: 'easeOut' }
            }
          >
            <CheckRounded className="size-[18px] shrink-0" />
          </motion.span>
        )}
      </AnimatePresence>

      {children}
    </TogglePrimitive.Root>
  )
}

export type ChipSurfaceVariant = 'outlined' | 'elevated'

export const chipVariants = cva(
  [
    'rounded-small inline-flex h-8 items-center gap-2',
    'text-sm font-medium whitespace-nowrap select-none',
    'transition-[background-color,border-color,color,shadow] duration-150 motion-reduce:transition-none',
    '[&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        outlined:
          'border border-outline-variant bg-transparent text-on-surface',
        elevated: [
          'border border-transparent bg-surface-container-low text-on-surface shadow-xs',
          'hover:bg-surface-container hover:shadow-sm',
        ],
      },
      interactive: {
        true: [
          'cursor-pointer',
          'focus-visible:outline-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
          'disabled:cursor-not-allowed disabled:opacity-38 disabled:shadow-none disabled:hover:bg-transparent',
        ],
        false: '',
      },
      selected: {
        true: [
          'bg-secondary-container border-transparent text-on-secondary-container',
          'hover:bg-secondary-container hover:brightness-95 dark:hover:brightness-105',
        ],
        false: '',
      },
      disabled: {
        true: 'cursor-not-allowed opacity-38 shadow-none',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'outlined',
        interactive: true,
        selected: false,
        disabled: false,
        className: 'hover:bg-on-surface/8',
      },
    ],
    defaultVariants: {
      variant: 'outlined',
      interactive: true,
      selected: false,
      disabled: false,
    },
  },
)

export type ChipVariantsProps = VariantProps<typeof chipVariants>

export interface AssistChipProps extends ComponentProps<'button'> {
  variant?: ChipSurfaceVariant
  leading?: ReactNode
}

/** M3E Assist Chip representing a smart or contextual action. */
export function AssistChip({
  variant = 'outlined',
  leading,
  disabled = false,
  className,
  children,
  type = 'button',
  ...props
}: AssistChipProps) {
  return (
    <button
      type={type}
      data-slot="assist-chip"
      disabled={disabled}
      className={cn(
        chipVariants({ variant, interactive: true, disabled }),
        leading ? 'pr-4 pl-2' : 'px-4',
        className,
      )}
      {...props}
    >
      {leading != null && (
        <span
          aria-hidden="true"
          data-slot="assist-chip-leading"
          className="text-primary inline-flex size-[18px] shrink-0 items-center justify-center [&_svg]:size-[18px]"
        >
          {leading}
        </span>
      )}

      {children}
    </button>
  )
}

export interface SuggestionChipProps extends ComponentProps<'button'> {
  variant?: ChipSurfaceVariant
  leading?: ReactNode
}

/** M3E Suggestion Chip presenting dynamically generated quick suggestions. */
export function SuggestionChip({
  variant = 'outlined',
  leading,
  disabled = false,
  className,
  children,
  type = 'button',
  ...props
}: SuggestionChipProps) {
  return (
    <button
      type={type}
      data-slot="suggestion-chip"
      disabled={disabled}
      className={cn(
        chipVariants({ variant, interactive: true, disabled }),
        'text-on-surface-variant hover:text-on-surface',
        leading ? 'pr-4 pl-2' : 'px-4',
        className,
      )}
      {...props}
    >
      {leading != null && (
        <span
          aria-hidden="true"
          data-slot="suggestion-chip-leading"
          className="text-on-surface-variant inline-flex size-[18px] shrink-0 items-center justify-center [&_svg]:size-[18px]"
        >
          {leading}
        </span>
      )}

      {children}
    </button>
  )
}

export interface InputChipProps extends Omit<
  ComponentProps<'button'>,
  'onClick'
> {
  variant?: ChipSurfaceVariant
  leading?: ReactNode
  selected?: boolean
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
  onRemove?: () => void
  removeLabel?: string
}

/**
 * M3E Input Chip representing discrete user-entered information (tags, filters,
 * recipients) with optional leading icon/avatar and trailing remove button.
 */
export function InputChip({
  variant = 'outlined',
  leading,
  selected,
  disabled = false,
  onClick,
  onRemove,
  removeLabel = 'Remove',
  className,
  children,
  type = 'button',
  'aria-pressed': ariaPressed,
  ...props
}: InputChipProps) {
  const isSelected = Boolean(selected)
  const resolvedAriaPressed =
    ariaPressed !== undefined
      ? ariaPressed
      : selected !== undefined
        ? isSelected
        : undefined

  const leadingSlot = leading != null && (
    <span
      aria-hidden="true"
      data-slot="input-chip-leading"
      className={cn(
        'inline-flex shrink-0 items-center justify-center',
        '[&>img]:size-6 [&>img]:rounded-full [&>img]:object-cover [&>svg]:size-[18px]',
      )}
    >
      {leading}
    </span>
  )

  if (onRemove) {
    const isActionable = Boolean(onClick) || selected !== undefined

    const handleActionKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!disabled && (event.key === 'Backspace' || event.key === 'Delete')) {
        event.preventDefault()
        onRemove()
      }
    }

    const handleRemoveClick = (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      if (!disabled) {
        onRemove()
      }
    }

    return (
      <span
        data-slot="input-chip"
        data-selected={selected !== undefined ? String(isSelected) : undefined}
        data-disabled={disabled ? 'true' : undefined}
        className={cn(
          chipVariants({
            variant,
            interactive: false,
            selected: isSelected,
            disabled,
          }),
          'gap-1 pr-1.5',
          leading ? 'pl-1.5' : 'pl-3',
          className,
        )}
        {...(!isActionable ? (props as ComponentProps<'span'>) : undefined)}
      >
        {isActionable ? (
          <button
            type={type}
            data-slot="input-chip-action"
            disabled={disabled}
            aria-pressed={resolvedAriaPressed}
            onClick={disabled ? undefined : onClick}
            onKeyDown={handleActionKeyDown}
            className={cn(
              'rounded-extra-small inline-flex h-full cursor-pointer items-center gap-2 bg-transparent pr-1',
              'focus-visible:outline-primary outline-none focus-visible:outline-2',
              'disabled:cursor-not-allowed',
            )}
            {...props}
          >
            {leadingSlot}
            <span>{children}</span>
          </button>
        ) : (
          <span
            data-slot="input-chip-content"
            className="inline-flex items-center gap-2 pr-1"
          >
            {leadingSlot}
            <span>{children}</span>
          </span>
        )}

        <button
          type="button"
          data-slot="input-chip-remove"
          aria-label={removeLabel}
          disabled={disabled}
          onClick={handleRemoveClick}
          className={cn(
            'inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full',
            'text-on-surface-variant transition-colors duration-150 motion-reduce:transition-none',
            'hover:bg-on-surface/10 hover:text-on-surface',
            'focus-visible:outline-primary outline-none focus-visible:outline-2',
            'disabled:cursor-not-allowed disabled:hover:bg-transparent',
          )}
        >
          <CloseRounded className="size-4" aria-hidden="true" />
        </button>
      </span>
    )
  }

  return (
    <button
      type={type}
      data-slot="input-chip"
      data-selected={selected !== undefined ? String(isSelected) : undefined}
      aria-pressed={resolvedAriaPressed}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      className={cn(
        chipVariants({
          variant,
          interactive: true,
          selected: isSelected,
          disabled,
        }),
        leading ? 'pr-3 pl-1.5' : 'px-3',
        className,
      )}
      {...props}
    >
      {leadingSlot}
      {children}
    </button>
  )
}

export type ChipGroupProps = ComponentProps<'div'>

/** Responsive wrapping flex container for M3E chip sets. */
export function ChipGroup({ className, ...props }: ChipGroupProps) {
  return (
    <div
      role="group"
      data-slot="chip-group"
      className={cn('flex flex-wrap items-center gap-2', className)}
      {...props}
    />
  )
}
