import ArrowRight from '~icons/material-symbols/arrow-right-rounded'
import Check from '~icons/material-symbols/check-rounded'
import RadioChecked from '~icons/material-symbols/radio-button-checked'
import Radio from '~icons/material-symbols/radio-button-unchecked'
import { AnimatePresence } from 'motion/react'
import { ContextMenu as ContextMenuPrimitive, Slot } from 'radix-ui'
import { ComponentProps, createContext, useContext } from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useFloatingBoundary } from './floating-boundary'
import {
  menuContentVariants,
  menuGroupVariants,
  menuItemVariants,
  menuLabelVariants,
  menuSeparatorVariants,
  MenuSurface,
  preserveSubmenuOnEnterContent,
  type MenuDensity,
  type MenuSurfaceVariant,
  type MenuVariant,
} from './menu-surface'

export type ContextMenuVariant = MenuVariant

const ContextMenuContext = createContext<{
  open: boolean
  variant: ContextMenuVariant
  surface: MenuSurfaceVariant
  density: MenuDensity
} | null>(null)

const ContextMenuSurfaceContext = createContext<{
  variant: ContextMenuVariant
  surface: MenuSurfaceVariant
  density: MenuDensity
} | null>(null)

const ContextMenuGroupContext = createContext(false)

const useContextMenuContext = () => {
  const context = useContext(ContextMenuContext)

  if (context === null) {
    throw new Error(
      'ContextMenu compound components cannot be rendered outside the ContextMenu component',
    )
  }

  return context
}

const useContextMenuStyle = () => {
  const surfaceContext = useContext(ContextMenuSurfaceContext)
  const rootContext = useContext(ContextMenuContext)

  return {
    variant: surfaceContext?.variant ?? rootContext?.variant ?? 'default',
    surface: surfaceContext?.surface ?? rootContext?.surface ?? 'solid',
    density: surfaceContext?.density ?? rootContext?.density ?? 'comfortable',
  }
}

export const ContextMenu = ({
  variant = 'default',
  surface = 'solid',
  density = 'comfortable',
  open: inputOpen,
  onOpenChange,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Root> & {
  open?: boolean
  variant?: ContextMenuVariant
  surface?: MenuSurfaceVariant
  density?: MenuDensity
}) => {
  const [open, setOpen] = useControllableState({
    prop: inputOpen,
    defaultProp: false,
    onChange: onOpenChange,
  })

  return (
    <ContextMenuContext.Provider value={{ open, variant, surface, density }}>
      <ContextMenuPrimitive.Root {...props} onOpenChange={setOpen} />
    </ContextMenuContext.Provider>
  )
}

export function ContextMenuTrigger(
  props: ComponentProps<typeof ContextMenuPrimitive.Trigger>,
) {
  return (
    <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />
  )
}

export function ContextMenuGroup({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Group>) {
  const { variant } = useContextMenuStyle()

  return (
    <ContextMenuGroupContext.Provider value>
      <ContextMenuPrimitive.Group
        data-slot="context-menu-group"
        className={cn(menuGroupVariants({ variant }), className)}
        {...props}
      />
    </ContextMenuGroupContext.Provider>
  )
}

export const ContextMenuPortal = ContextMenuPrimitive.Portal

const ContextMenuSubContext = createContext<{
  open: boolean
} | null>(null)

const useContextMenuSubContext = () => {
  const context = useContext(ContextMenuSubContext)

  if (context === null) {
    throw new Error(
      'ContextMenuSub compound components cannot be rendered outside the ContextMenuSub component',
    )
  }

  return context
}

export const ContextMenuSub = ({
  open: inputOpen,
  defaultOpen,
  onOpenChange,
  children,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Sub>) => {
  const [open, setOpen] = useControllableState({
    prop: inputOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  return (
    <ContextMenuSubContext.Provider value={{ open }}>
      <ContextMenuPrimitive.Sub {...props} open={open} onOpenChange={setOpen}>
        {children}
      </ContextMenuPrimitive.Sub>
    </ContextMenuSubContext.Provider>
  )
}

export function ContextMenuSubTrigger({
  children,
  className,
  onPointerLeave,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubTrigger>) {
  const { variant, density } = useContextMenuStyle()

  return (
    <ContextMenuPrimitive.SubTrigger
      data-slot="context-menu-sub-trigger"
      className={cn(
        menuItemVariants({ variant, density, openHighlight: true }),
        'pe-2',
        className,
      )}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        preserveSubmenuOnEnterContent(event)
      }}
      {...props}
    >
      <Slot.Slottable>{children}</Slot.Slottable>

      <ArrowRight
        data-slot="context-menu-sub-arrow"
        aria-hidden="true"
        className="text-on-surface-variant ms-auto size-6 shrink-0 rtl:rotate-180"
      />
    </ContextMenuPrimitive.SubTrigger>
  )
}

export function ContextMenuSubContent({
  children,
  className,
  variant: variantProp,
  surface: surfaceProp,
  density: densityProp,
  collisionBoundary,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubContent> & {
  variant?: ContextMenuVariant
  surface?: MenuSurfaceVariant
  density?: MenuDensity
}) {
  const { open } = useContextMenuSubContext()
  const defaultBoundary = useFloatingBoundary()
  const inherited = useContextMenuStyle()
  const variant = variantProp ?? inherited.variant
  const surface = surfaceProp ?? inherited.surface
  const density = densityProp ?? inherited.density

  return (
    <AnimatePresence initial={false}>
      {open && (
        <ContextMenuPortal forceMount>
          <ContextMenuSurfaceContext.Provider
            value={{ variant, surface, density }}
          >
            <ContextMenuPrimitive.SubContent
              collisionBoundary={collisionBoundary ?? defaultBoundary}
              collisionPadding={collisionPadding}
              {...props}
              asChild
            >
              <MenuSurface
                data-slot="context-menu-sub-content"
                surface={surface}
                className={cn(menuContentVariants({ variant }), className)}
              >
                {children}
              </MenuSurface>
            </ContextMenuPrimitive.SubContent>
          </ContextMenuSurfaceContext.Provider>
        </ContextMenuPortal>
      )}
    </AnimatePresence>
  )
}

export const ContextMenuContent = ({
  children,
  className,
  variant: variantProp,
  surface: surfaceProp,
  density: densityProp,
  collisionBoundary,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Content> & {
  variant?: ContextMenuVariant
  surface?: MenuSurfaceVariant
  density?: MenuDensity
}) => {
  const {
    open,
    variant: contextVariant,
    surface: contextSurface,
    density: contextDensity,
  } = useContextMenuContext()
  const defaultBoundary = useFloatingBoundary()
  const variant = variantProp ?? contextVariant
  const surface = surfaceProp ?? contextSurface
  const density = densityProp ?? contextDensity

  return (
    <AnimatePresence initial={false}>
      {open && (
        <ContextMenuPrimitive.Portal forceMount>
          <ContextMenuSurfaceContext.Provider
            value={{ variant, surface, density }}
          >
            <ContextMenuPrimitive.Content
              collisionBoundary={collisionBoundary ?? defaultBoundary}
              collisionPadding={collisionPadding}
              {...props}
              asChild
            >
              <MenuSurface
                data-slot="context-menu-content"
                surface={surface}
                className={cn(
                  'min-w-40',
                  menuContentVariants({ variant }),
                  variant === 'launcher' && 'min-w-60',
                  className,
                )}
                onContextMenu={(e) => {
                  e.preventDefault()
                }}
              >
                {children}
              </MenuSurface>
            </ContextMenuPrimitive.Content>
          </ContextMenuSurfaceContext.Provider>
        </ContextMenuPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}

export const ContextMenuItem = ({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Item>) => {
  const { variant, density } = useContextMenuStyle()

  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(menuItemVariants({ variant, density }), className)}
      {...props}
    />
  )
}

export const ContextMenuCheckboxItem = ({
  children,
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.CheckboxItem>) => {
  const { variant, density } = useContextMenuStyle()

  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      className={cn(
        menuItemVariants({ variant, density, checkedHighlight: true }),
        'ps-12',
        className,
      )}
      {...props}
    >
      <ContextMenuPrimitive.ItemIndicator
        data-slot="context-menu-item-indicator"
        className="text-on-primary-container absolute start-4 top-1/2 inline-flex -translate-y-1/2"
      >
        <Check aria-hidden="true" />
      </ContextMenuPrimitive.ItemIndicator>

      <Slot.Slottable>{children}</Slot.Slottable>
    </ContextMenuPrimitive.CheckboxItem>
  )
}

const ContextMenuRadioGroupContext = createContext<{
  value: string | null
}>({ value: null })

const useContextMenuRadioGroupContext = () => {
  const context = useContext(ContextMenuRadioGroupContext)

  if (context === undefined) {
    throw new Error(
      'ContextMenuRadioGroup compound components cannot be rendered outside the ContextMenuRadioGroup component',
    )
  }

  return context
}

export const ContextMenuRadioGroup = ({
  value: inputValue,
  defaultValue,
  onValueChange,
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) => {
  const { variant } = useContextMenuStyle()
  const inGroup = useContext(ContextMenuGroupContext)

  const [value, setValue] = useControllableState({
    prop: inputValue,
    defaultProp: defaultValue != null ? String(defaultValue) : '',
    onChange: onValueChange,
  })

  return (
    <ContextMenuRadioGroupContext.Provider value={{ value }}>
      <ContextMenuPrimitive.RadioGroup
        data-slot="context-menu-radio-group"
        className={cn(
          !inGroup && menuGroupVariants({ variant }),
          inGroup && variant === 'launcher' && 'flex flex-col gap-0.5',
          className,
        )}
        {...props}
        value={value}
        onValueChange={setValue}
      />
    </ContextMenuRadioGroupContext.Provider>
  )
}

export const ContextMenuRadioItem = ({
  value,
  children,
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.RadioItem>) => {
  const { variant, density } = useContextMenuStyle()
  const context = useContextMenuRadioGroupContext()
  const selected = context.value === value

  return (
    <ContextMenuPrimitive.RadioItem
      data-slot="context-menu-radio-item"
      className={cn(
        menuItemVariants({ variant, density, checkedHighlight: true }),
        className,
      )}
      value={value}
      {...props}
    >
      <ContextMenuPrimitive.ItemIndicator data-slot="context-menu-item-indicator">
        <RadioChecked
          className="text-on-primary-container"
          aria-hidden="true"
        />
      </ContextMenuPrimitive.ItemIndicator>

      {!selected && (
        <span aria-hidden="true">
          <Radio className="text-on-surface-variant" />
        </span>
      )}

      <div className="flex-1">{children}</div>
    </ContextMenuPrimitive.RadioItem>
  )
}

export const ContextMenuLabel = ({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Label>) => {
  const { variant, density } = useContextMenuStyle()
  const inGroup = useContext(ContextMenuGroupContext)

  return (
    <ContextMenuPrimitive.Label
      data-slot="context-menu-label"
      className={cn(
        menuLabelVariants({ variant, density, inGroup }),
        className,
      )}
      {...props}
    />
  )
}

export const ContextMenuSeparator = ({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Separator>) => {
  const { variant } = useContextMenuStyle()

  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn(menuSeparatorVariants({ variant }), className)}
      {...props}
    />
  )
}

export const ContextMenuShortcut = ({
  className,
  ...props
}: ComponentProps<'span'>) => {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn(
        'text-on-surface-variant ms-auto ps-4 text-xs tracking-widest',
        className,
      )}
      {...props}
    />
  )
}
