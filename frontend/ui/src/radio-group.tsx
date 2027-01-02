import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
import {
  createContext,
  useContext,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { M3E_MOTION } from './m3e-motion'

const RadioGroupContext = createContext<{ value?: string | null }>({})

export const radioGroupVariants = cva('flex flex-col gap-2', {
  variants: {
    orientation: {
      vertical: 'flex-col',
      horizontal: 'flex-row flex-wrap',
    },
  },
  defaultVariants: {
    orientation: 'vertical',
  },
})

export type RadioGroupProps = ComponentProps<typeof RadioGroupPrimitive.Root> &
  VariantProps<typeof radioGroupVariants>

export function RadioGroup({
  value: controlledValue,
  defaultValue,
  onValueChange,
  orientation = 'vertical',
  className,
  ...props
}: RadioGroupProps) {
  const [value, setValue] = useControllableState<string | null>({
    prop: controlledValue,
    defaultProp: defaultValue ?? null,
    onChange: (next) => {
      if (next != null) {
        onValueChange?.(next)
      }
    },
  })

  return (
    <RadioGroupContext.Provider value={{ value }}>
      <RadioGroupPrimitive.Root
        data-slot="radio-group"
        value={value}
        onValueChange={setValue}
        orientation={orientation ?? undefined}
        className={cn(radioGroupVariants({ orientation }), className)}
        {...props}
      />
    </RadioGroupContext.Provider>
  )
}

export const radioGroupItemVariants = cva([
  'relative inline-grid size-5 shrink-0 cursor-pointer place-content-center rounded-full',
  'border-outline border-2 transition-colors motion-reduce:transition-none',
  'data-[state=checked]:border-primary',
  'before:absolute before:-inset-2.5 before:rounded-full before:transition-colors before:content-[""]',
  'hover:before:bg-on-surface/8 data-[state=checked]:hover:before:bg-primary/8',
  'focus-visible:outline-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
  'disabled:cursor-not-allowed disabled:opacity-38 disabled:before:hidden',
])

export type RadioGroupItemProps = ComponentProps<
  typeof RadioGroupPrimitive.Item
>

export function RadioGroupItem({
  value,
  className,
  ...props
}: RadioGroupItemProps) {
  const { value: selectedValue } = useContext(RadioGroupContext)
  const reducedMotion = useReducedMotion()
  const isChecked = selectedValue === value

  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      value={value}
      className={cn(radioGroupItemVariants(), className)}
      {...props}
    >
      <AnimatePresence initial={false}>
        {isChecked && (
          <RadioGroupPrimitive.Indicator forceMount asChild>
            <motion.span
              data-slot="radio-group-indicator"
              aria-hidden="true"
              className="bg-primary block size-2.5 rounded-full"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={
                reducedMotion
                  ? M3E_MOTION.instant
                  : {
                      scale: M3E_MOTION.expressive.fastSpatial,
                      opacity: M3E_MOTION.expressive.fastEffects,
                    }
              }
            />
          </RadioGroupPrimitive.Indicator>
        )}
      </AnimatePresence>
    </RadioGroupPrimitive.Item>
  )
}

export const radioCardVariants = cva(
  [
    'group relative flex w-full cursor-pointer items-center gap-3 text-left',
    'bg-surface-container-lowest dark:bg-surface-container text-on-surface',
    'hover:bg-surface-container-high',
    'data-[state=checked]:bg-secondary-container data-[state=checked]:text-on-secondary-container',
    'data-[state=checked]:hover:bg-secondary-container data-[state=checked]:hover:brightness-95 dark:data-[state=checked]:hover:brightness-105',
    'focus-visible:outline-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
    'disabled:cursor-not-allowed disabled:opacity-38',
  ],
  {
    variants: {
      variant: {
        outlined: [
          'min-h-14 rounded-large border border-outline-variant px-4 py-3',
          'transition-colors motion-reduce:transition-none',
          'data-[state=checked]:border-primary',
        ],
        tile: [
          'min-h-12 rounded-small px-4 py-2',
          'transition-[border-radius,background-color,color] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
          'data-[state=checked]:rounded-full',
        ],
      },
    },
    defaultVariants: {
      variant: 'outlined',
    },
  },
)

export interface RadioCardProps
  extends
    Omit<ComponentProps<typeof RadioGroupPrimitive.Item>, 'title'>,
    VariantProps<typeof radioCardVariants> {
  /** Optional leading icon rendered ahead of the label. */
  icon?: ReactNode
  /** Primary option title. */
  title?: ReactNode
  /** Optional supporting description below the title. */
  description?: ReactNode
  /** Optional trailing content rendered before the radio indicator. */
  trailing?: ReactNode
}

export function RadioCard({
  value,
  variant = 'outlined',
  icon,
  title,
  description,
  trailing,
  children,
  className,
  ...props
}: RadioCardProps) {
  const { value: selectedValue } = useContext(RadioGroupContext)
  const reducedMotion = useReducedMotion()
  const isChecked = selectedValue === value

  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-card"
      data-variant={variant}
      value={value}
      className={cn(radioCardVariants({ variant }), className)}
      {...props}
    >
      {icon != null && (
        <span
          data-slot="radio-card-icon"
          aria-hidden="true"
          className={cn(
            'text-on-surface-variant inline-flex shrink-0 items-center justify-center',
            'group-data-[state=checked]:text-on-secondary-container',
          )}
        >
          {icon}
        </span>
      )}

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {title != null && (
          <span
            data-slot="radio-card-title"
            className="text-sm leading-5 font-medium"
          >
            {title}
          </span>
        )}

        {description != null && (
          <span
            data-slot="radio-card-description"
            className={cn(
              'text-on-surface-variant text-xs leading-4',
              'group-data-[state=checked]:text-on-secondary-container/80',
            )}
          >
            {description}
          </span>
        )}

        {children}
      </span>

      {trailing != null && (
        <span data-slot="radio-card-trailing" className="shrink-0">
          {trailing}
        </span>
      )}

      {variant !== 'tile' && (
        <span
          aria-hidden="true"
          data-slot="radio-card-ring"
          className={cn(
            'inline-grid size-5 shrink-0 place-content-center rounded-full',
            'border-outline border-2 transition-colors motion-reduce:transition-none',
            'group-data-[state=checked]:border-primary',
          )}
        >
          <AnimatePresence initial={false}>
            {isChecked && (
              <RadioGroupPrimitive.Indicator forceMount asChild>
                <motion.span
                  data-slot="radio-card-indicator"
                  className="bg-primary block size-2.5 rounded-full"
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0, opacity: 0 }}
                  transition={
                    reducedMotion
                      ? M3E_MOTION.instant
                      : {
                          scale: M3E_MOTION.expressive.fastSpatial,
                          opacity: M3E_MOTION.expressive.fastEffects,
                        }
                  }
                />
              </RadioGroupPrimitive.Indicator>
            )}
          </AnimatePresence>
        </span>
      )}
    </RadioGroupPrimitive.Item>
  )
}
