import ArrowDropDown from '~icons/material-symbols/arrow-drop-down-rounded'
import Check from '~icons/material-symbols/check-rounded'
import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Select as SelectPrimitive } from 'radix-ui'
import {
  Children,
  ComponentProps,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react'
import { chains, cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useBackGestureLayer } from './back-gesture'
import { useFloatingBoundary } from './floating-boundary'
import {
  floatingSurfaceVariants,
  type FloatingSurfaceVariant,
} from './glass-surface'
import { launcherMenuChipClassName } from './launcher-menu'
import { getPopupRevealMotion } from './m3e-motion'
import {
  menuItemVariants,
  menuLabelVariants,
  type MenuDensity,
} from './menu-surface'

export const selectTriggerVariants = cva(
  [
    'group relative box-border inline-flex w-full flex-auto items-baseline',
    'cursor-pointer',
    'px-4 py-4 outline-none',
    // TODO: size variants, fix this
    'flex h-14 items-center justify-between',
    'text-on-surface',
  ],
  {
    variants: {
      variant: {
        filled: [
          'rounded-t-medium bg-surface-container-highest',
          'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2',
        ],
        // outlined renders its notched border via selectValuePlaceholderFieldsetVariants
        outlined: '',
        // compact pill that sits at the end of a menu row
        chip: [
          launcherMenuChipClassName,
          'gap-1',
          'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2',
          'data-[state=open]:outline-solid data-[state=open]:outline-2 data-[state=open]:outline-primary data-[state=open]:-outline-offset-2',
        ],
      },
      havePlaceholder: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'outlined',
        havePlaceholder: true,
        // Keep the notched border at top-2 and the floating label at top-0
        // inside the trigger box so overflow-hidden / scroll ancestors never
        // clip the label.
        className: 'h-16 pt-2 pb-0',
      },
    ],
    defaultVariants: {
      variant: 'filled',
      havePlaceholder: false,
    },
  },
)

export type SelectTriggerVariants = Omit<
  VariantProps<typeof selectTriggerVariants>,
  'havePlaceholder'
>

export const selectLineVariants = cva('', {
  variants: {
    variant: {
      filled: [
        'pointer-events-none absolute inset-x-0 bottom-0 h-px w-full bg-outline-variant',
        // pseudo elements overlay parent element without affecting layout
        'after:absolute after:inset-x-0 after:bottom-0 after:z-10 after:h-0.5',
        "after:origin-center after:scale-x-0 after:bg-primary after:opacity-0 after:content-['']",
        'after:transition-[transform,opacity] after:duration-200 motion-reduce:after:transition-none',
        // sync parent group state, state from radix-ui
        'group-data-[state=open]:after:scale-x-100',
        'group-data-[state=open]:after:opacity-100',
        'peer-focus:after:scale-x-100',
        'peer-focus:after:opacity-100',
        'group-aria-invalid:bg-error group-aria-invalid:after:bg-error',
      ],
      // hidden line for outlined variant
      outlined: 'hidden',
      chip: 'hidden',
    },
  },
  defaultVariants: {
    variant: 'filled',
  },
})

export type SelectLineVariants = VariantProps<typeof selectLineVariants>

export const selectValueVariants = cva(
  'pointer-events-none transition-[margin] duration-150 motion-reduce:transition-none',
  {
    variants: {
      variant: {
        filled: '',
        outlined: '',
        chip: 'truncate',
      },
      haveValue: {
        true: '',
        false: '',
      },
      havePlaceholder: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'filled',
        haveValue: true,
        havePlaceholder: true,
        className: 'mt-3!',
      },
    ],
    defaultVariants: {
      variant: 'filled',
      haveValue: false,
      havePlaceholder: false,
    },
  },
)

export type SelectValueVariants = VariantProps<typeof selectValueVariants>

export const selectValuePlaceholderVariants = cva(
  [
    'pointer-events-none absolute start-4 top-4 select-none',
    'text-on-surface-variant text-base',
    'transition-[top,font-size,color] duration-150 motion-reduce:transition-none',
  ],
  {
    variants: {
      variant: {
        filled: [
          'group-data-[state=open]:top-1.5',
          'group-data-[state=open]:text-xs group-data-[state=open]:text-primary',
          'group-aria-invalid:text-error',
        ],
        outlined: [
          'top-6',
          'group-data-[state=open]:top-0',
          'group-data-[state=open]:text-xs group-data-[state=open]:text-primary',
          'group-aria-invalid:text-error',
        ],
        chip: 'hidden',
      },
      focus: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'filled',
        focus: true,
        className: 'top-1.5 text-xs',
      },
      {
        variant: 'outlined',
        focus: true,
        className: 'top-0 text-xs',
      },
    ],
    defaultVariants: {
      variant: 'filled',
      focus: false,
    },
  },
)

export type SelectValuePlaceholderVariants = VariantProps<
  typeof selectValuePlaceholderVariants
>

export const selectValuePlaceholderFieldsetVariants = cva(
  [
    'pointer-events-none absolute inset-x-0 top-2 bottom-0 m-0 min-w-0 p-0 text-start',
    'rounded-medium',
  ],
  {
    variants: {
      variant: {
        // only for outlined variant
        filled: 'hidden',
        outlined: '',
        chip: 'hidden',
      },
      layer: {
        base: [
          'border border-outline-variant',
          'group-aria-invalid:border-error',
        ],
        focus: [
          'border-2 border-primary opacity-0',
          'transition-opacity duration-150 motion-reduce:transition-none',
          'group-focus-visible:opacity-100 group-data-[state=open]:opacity-100',
          'group-aria-invalid:border-error',
        ],
      },
      havePlaceholder: {
        true: '',
        false: 'top-0',
      },
    },
    defaultVariants: {
      variant: 'filled',
      layer: 'base',
      havePlaceholder: false,
    },
  },
)

export type SelectValuePlaceholderFieldsetVariants = VariantProps<
  typeof selectValuePlaceholderFieldsetVariants
>

export const selectValuePlaceholderLegendVariants = cva(
  'invisible h-0 max-w-full overflow-hidden px-1 text-xs leading-none whitespace-nowrap',
  {
    variants: {
      variant: {
        // only for outlined variant
        filled: 'hidden',
        outlined: '',
        chip: 'hidden',
      },
      layer: {
        // Align both 1px and 2px border notches at 12px from the outer edge so
        // the 12px rounded-medium corner arc stays intact with zero shift.
        base: 'ms-[11px]',
        focus: 'ms-[10px]',
      },
      haveValue: {
        true: 'block',
        false: 'hidden',
      },
    },
    defaultVariants: {
      variant: 'filled',
      layer: 'base',
      haveValue: false,
    },
  },
)

export type SelectValuePlaceholderLegendVariants = VariantProps<
  typeof selectValuePlaceholderLegendVariants
>

export const selectContentVariants = cva(
  'relative z-50 w-full overflow-auto rounded-medium p-1',
  {
    variants: {
      variant: {
        filled: '',
        outlined: '',
        chip: 'min-w-40 rounded-large',
      },
      surface: {
        solid: floatingSurfaceVariants({ surface: 'solid' }),
        glass: floatingSurfaceVariants({ surface: 'glass' }),
      },
    },
    defaultVariants: {
      variant: 'filled',
      surface: 'solid',
    },
  },
)

export type SelectContentVariants = VariantProps<typeof selectContentVariants>

type SelectContextType = {
  haveValue?: boolean
  open?: boolean
  surface: FloatingSurfaceVariant
  density: MenuDensity
  resolvedLabel?: ReactNode
  registerLabels: (next: Map<string, ReactNode>) => void
} & SelectTriggerVariants

function collectSelectItemLabels(
  nodes: ReactNode,
  labels: Map<string, ReactNode>,
) {
  Children.forEach(nodes, (child) => {
    if (!isValidElement<{ value?: unknown; children?: ReactNode }>(child)) {
      return
    }

    if (
      (child.type === SelectItem || child.type === SelectPrimitive.Item) &&
      typeof child.props.value === 'string'
    ) {
      labels.set(child.props.value, child.props.children)
      return
    }

    if (child.props.children !== undefined) {
      collectSelectItemLabels(child.props.children, labels)
    }
  })
}

function hasSelectPlaceholder(nodes: ReactNode): boolean {
  let found = false

  Children.forEach(nodes, (child) => {
    if (
      found ||
      !isValidElement<{ placeholder?: ReactNode; children?: ReactNode }>(child)
    ) {
      return
    }

    if (
      (child.type === SelectValue || child.type === SelectPrimitive.Value) &&
      Boolean(child.props.placeholder)
    ) {
      found = true
      return
    }

    if (child.props.children !== undefined) {
      found = hasSelectPlaceholder(child.props.children)
    }
  })

  return found
}

function mapsEqual(a: Map<string, ReactNode>, b: Map<string, ReactNode>) {
  if (a.size !== b.size) return false
  for (const [key, value] of a) {
    if (!b.has(key) || b.get(key) !== value) return false
  }
  return true
}

const SelectContext = createContext<SelectContextType | null>(null)

const useSelectContext = () => {
  const context = useContext(SelectContext)

  if (!context) {
    throw new Error('useSelectContext must be used within a SelectProvider')
  }

  return context
}

export const SelectLine = ({ className, ...props }: ComponentProps<'div'>) => {
  const { variant } = useSelectContext()

  return (
    <div
      className={cn(
        selectLineVariants({
          variant,
        }),
        className,
      )}
      {...props}
    />
  )
}

export const Select = ({
  value: inputValue,
  defaultValue,
  onValueChange,
  variant,
  surface = 'solid',
  density = 'comfortable',
  open: inputOpen,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root> &
  SelectTriggerVariants & {
    surface?: FloatingSurfaceVariant
    density?: MenuDensity
  }) => {
  const [open, setOpen] = useControllableState({
    prop: inputOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })
  useBackGestureLayer(open)

  const [value, setValue] = useControllableState({
    prop: inputValue,
    defaultProp: defaultValue ?? '',
    onChange: onValueChange,
  })

  const [itemLabels, setItemLabels] = useState<Map<string, ReactNode>>(
    () => new Map(),
  )

  const registerLabels = useCallback((next: Map<string, ReactNode>) => {
    setItemLabels((current) => (mapsEqual(current, next) ? current : next))
  }, [])

  const haveValue = Boolean(value)
  const resolvedLabel = haveValue ? itemLabels.get(value) : undefined

  return (
    <SelectContext.Provider
      value={{
        open,
        haveValue,
        variant,
        surface,
        density,
        resolvedLabel,
        registerLabels,
      }}
    >
      <SelectPrimitive.Root
        open={open}
        onOpenChange={setOpen}
        value={inputValue !== undefined ? value : undefined}
        defaultValue={inputValue === undefined ? defaultValue : undefined}
        onValueChange={chains(setValue)}
        {...props}
      />
    </SelectContext.Provider>
  )
}

export type SelectProps = ComponentProps<typeof Select>

export const SelectValue = ({
  className,
  placeholder,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Value>) => {
  const { haveValue, open, variant, resolvedLabel } = useSelectContext()
  const havePlaceholder = Boolean(placeholder)
  const floated = Boolean(haveValue || open)

  return (
    <>
      <div
        className={cn(
          selectValueVariants({
            variant,
            haveValue,
            havePlaceholder,
          }),
          className,
        )}
      >
        <SelectPrimitive.Value {...props}>
          {children ?? resolvedLabel}
        </SelectPrimitive.Value>
      </div>

      {variant === 'outlined' && (
        <>
          <fieldset
            aria-hidden="true"
            className={selectValuePlaceholderFieldsetVariants({
              variant,
              layer: 'base',
              havePlaceholder,
            })}
          >
            {/* an empty legend would still cut a notch into the outlined border */}
            {placeholder && (
              <legend
                className={selectValuePlaceholderLegendVariants({
                  variant,
                  layer: 'base',
                  haveValue: floated,
                })}
              >
                {placeholder}
              </legend>
            )}
          </fieldset>

          <fieldset
            aria-hidden="true"
            className={selectValuePlaceholderFieldsetVariants({
              variant,
              layer: 'focus',
              havePlaceholder,
            })}
          >
            {placeholder && (
              <legend
                className={selectValuePlaceholderLegendVariants({
                  variant,
                  layer: 'focus',
                  haveValue: floated,
                })}
              >
                {placeholder}
              </legend>
            )}
          </fieldset>
        </>
      )}

      {placeholder && (
        <div
          className={cn(
            selectValuePlaceholderVariants({
              variant,
              focus: floated,
            }),
          )}
        >
          {placeholder}
        </div>
      )}
    </>
  )
}

export const SelectGroup = (
  props: ComponentProps<typeof SelectPrimitive.Group>,
) => {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />
}

export const SelectLabel = ({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Label>) => {
  const { density } = useSelectContext()

  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn(
        menuLabelVariants({ variant: 'default', density }),
        'text-primary',
        className,
      )}
      {...props}
    />
  )
}

export const SelectTrigger = ({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger>) => {
  const { variant } = useSelectContext()
  const havePlaceholder = hasSelectPlaceholder(children)

  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        selectTriggerVariants({
          variant,
          havePlaceholder,
        }),
        className,
      )}
      {...props}
    >
      {children}

      <SelectLine />

      <SelectIcon />
    </SelectPrimitive.Trigger>
  )
}

export const SelectIcon = ({
  asChild,
  children,
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Icon>) => {
  const { variant } = useSelectContext()

  return (
    <SelectPrimitive.Icon
      data-slot="select-icon"
      className={cn(
        'transition-transform duration-200 group-data-[state=open]:rotate-180 motion-reduce:transition-none',
        variant === 'chip'
          ? '-me-1 size-5 shrink-0'
          : 'ms-auto size-5 shrink-0',
        className,
      )}
      asChild
      {...props}
    >
      {asChild ? children : <ArrowDropDown />}
    </SelectPrimitive.Icon>
  )
}

function SelectSurface({
  className,
  children,
  variant,
  surface,
  'data-side': side,
  'data-align': align,
  ...props
}: ComponentProps<typeof motion.div> & {
  variant?: SelectContentVariants['variant']
  surface?: FloatingSurfaceVariant
  'data-side'?: string
  'data-align'?: string
}) {
  const reduceMotion = Boolean(useReducedMotion())
  const reveal = getPopupRevealMotion({
    side: side ?? 'bottom',
    speed: 'fast',
    reducedMotion: reduceMotion,
  })

  return (
    <motion.div
      {...props}
      data-side={side}
      data-align={align}
      data-slot="select-content"
      className={cn(
        selectContentVariants({
          variant,
          surface,
        }),
        className,
      )}
      style={{
        ...props.style,
        width:
          variant === 'chip' ? undefined : 'var(--radix-popper-anchor-width)',
        maxHeight: 'var(--radix-popper-available-height)',
        transformOrigin: 'var(--radix-popper-transform-origin)',
      }}
      {...reveal}
    >
      {children}
    </motion.div>
  )
}

export const SelectContent = ({
  className,
  children,
  surface: surfaceProp,
  sideOffset = 4,
  collisionBoundary,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof SelectPrimitive.Content> & {
  surface?: FloatingSurfaceVariant
}) => {
  const {
    open,
    variant,
    surface: contextSurface,
    registerLabels,
  } = useSelectContext()
  const defaultBoundary = useFloatingBoundary()
  const surface = surfaceProp ?? contextSurface

  // Keep SelectValue populated even while AnimatePresence unmounts the portal
  // when closed so Radix does not clear the displayed label between opens.
  useLayoutEffect(() => {
    const labels = new Map<string, ReactNode>()
    collectSelectItemLabels(children, labels)
    registerLabels(labels)
  }, [children, registerLabels])

  return (
    <AnimatePresence initial={false}>
      {open && (
        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            sideOffset={sideOffset}
            collisionBoundary={collisionBoundary ?? defaultBoundary}
            collisionPadding={collisionPadding}
            {...props}
            position="popper"
            asChild
          >
            <SelectSurface
              variant={variant}
              surface={surface}
              className={className}
            >
              <SelectPrimitive.Viewport className="flex flex-col gap-0.5">
                {children}
              </SelectPrimitive.Viewport>
            </SelectSurface>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}

export const SelectItem = ({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item>) => {
  const { density, variant } = useSelectContext()

  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        menuItemVariants({
          variant: 'default',
          density,
          checkedHighlight: true,
        }),
        variant !== 'chip' && 'rounded-small',
        'data-[state=checked]:font-medium',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemIndicator
        data-slot="select-item-indicator"
        className="text-on-primary-container inline-flex shrink-0"
      >
        <Check className="size-4.5" aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>

      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}
