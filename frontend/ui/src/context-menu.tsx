import ArrowRight from '~icons/material-symbols/arrow-right-rounded'
import Check from '~icons/material-symbols/check-rounded'
import RadioChecked from '~icons/material-symbols/radio-button-checked'
import Radio from '~icons/material-symbols/radio-button-unchecked'
import { cva } from 'class-variance-authority'
import { AnimatePresence } from 'motion/react'
import { ContextMenu as ContextMenuPrimitive, Slot } from 'radix-ui'
import { ComponentProps, createContext, useContext, useState } from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useBackGestureLayer } from './back-gesture'
import { useFloatingBoundary } from './floating-boundary'
import {
  MenuSurface,
  preserveSubmenuOnEnterContent,
  type MenuDensity,
} from './menu-surface'

/**
 * The project's one context menu style, after the AOSP launcher's long-press
 * menu: an opaque rounded panel whose rows span its full width.
 */
const contextMenuContentVariants = cva(
  [
    'max-w-[var(--radix-popper-available-width,calc(100vw-1rem))]',
    'overflow-x-hidden overflow-y-auto p-0',
  ],
  {
    variants: {
      density: {
        comfortable: 'rounded-extra-large min-w-54',
        compact: 'rounded-large-increased min-w-44',
      },
    },
  },
)

const contextMenuItemVariants = cva(
  [
    'relative flex cursor-pointer items-center justify-start px-4',
    'text-sm outline-hidden select-none',
    'transition-colors duration-150 motion-reduce:transition-none',
    'hover:bg-on-surface/8 data-[highlighted]:bg-on-surface/8',
    'data-[disabled]:pointer-events-none data-[disabled]:opacity-38',
    '[&_svg]:shrink-0',
  ],
  {
    variants: {
      density: {
        comfortable: 'min-h-13 gap-4 py-2 [&_svg]:size-5',
        compact: 'min-h-9 gap-3 py-1.5 [&_svg]:size-4.5',
      },
      openHighlight: {
        true: 'data-[state=open]:bg-on-surface/8',
      },
      checkedHighlight: {
        true: [
          'data-[state=checked]:bg-primary-container data-[state=checked]:text-on-primary-container',
          'data-[state=indeterminate]:bg-primary-container data-[state=indeterminate]:text-on-primary-container',
        ],
      },
    },
  },
)

const contextMenuLabelVariants = cva(
  [
    'flex cursor-default items-center justify-start gap-2 px-4',
    'text-on-surface-variant text-xs font-medium outline-hidden',
  ],
  {
    variants: {
      density: {
        comfortable: 'min-h-10 pt-2',
        compact: 'min-h-8 pt-1',
      },
    },
  },
)

const ContextMenuContext = createContext<{
  open: boolean
  density: MenuDensity
  setInputDensity: (density: MenuDensity) => void
} | null>(null)

const useContextMenuContext = () => {
  const context = useContext(ContextMenuContext)

  if (context === null) {
    throw new Error(
      'ContextMenu compound components cannot be rendered outside the ContextMenu component',
    )
  }

  return context
}

/**
 * `density` follows the pointer that opens the menu: compact for a mouse,
 * comfortable for touch and pen. Pass it only to pin one of the two.
 */
export const ContextMenu = ({
  density,
  open: inputOpen,
  onOpenChange,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Root> & {
  open?: boolean
  density?: MenuDensity
}) => {
  const [open, setOpen] = useControllableState({
    prop: inputOpen,
    defaultProp: false,
    onChange: onOpenChange,
  })
  useBackGestureLayer(open)
  const [inputDensity, setInputDensity] = useState<MenuDensity>('compact')

  return (
    <ContextMenuContext.Provider
      value={{ open, density: density ?? inputDensity, setInputDensity }}
    >
      <ContextMenuPrimitive.Root {...props} onOpenChange={setOpen} />
    </ContextMenuContext.Provider>
  )
}

export function ContextMenuTrigger({
  onPointerDownCapture,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  const { setInputDensity } = useContextMenuContext()

  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      onPointerDownCapture={(event) => {
        onPointerDownCapture?.(event)
        setInputDensity(
          event.pointerType === 'mouse' ? 'compact' : 'comfortable',
        )
      }}
      {...props}
    />
  )
}

export function ContextMenuGroup(
  props: ComponentProps<typeof ContextMenuPrimitive.Group>,
) {
  return (
    <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />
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
  const { density } = useContextMenuContext()

  return (
    <ContextMenuPrimitive.SubTrigger
      data-slot="context-menu-sub-trigger"
      className={cn(
        contextMenuItemVariants({ density, openHighlight: true }),
        'pe-3',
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
        className="text-on-surface-variant ms-auto rtl:rotate-180"
      />
    </ContextMenuPrimitive.SubTrigger>
  )
}

export function ContextMenuSubContent({
  children,
  className,
  collisionBoundary,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  const { open } = useContextMenuSubContext()
  const defaultBoundary = useFloatingBoundary()
  const { density } = useContextMenuContext()

  return (
    <AnimatePresence initial={false}>
      {open && (
        <ContextMenuPortal forceMount>
          <ContextMenuPrimitive.SubContent
            collisionBoundary={collisionBoundary ?? defaultBoundary}
            collisionPadding={collisionPadding}
            {...props}
            asChild
          >
            <MenuSurface
              data-slot="context-menu-sub-content"
              className={cn(contextMenuContentVariants({ density }), className)}
            >
              {children}
            </MenuSurface>
          </ContextMenuPrimitive.SubContent>
        </ContextMenuPortal>
      )}
    </AnimatePresence>
  )
}

export const ContextMenuContent = ({
  children,
  className,
  collisionBoundary,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Content>) => {
  const { open, density } = useContextMenuContext()
  const defaultBoundary = useFloatingBoundary()

  return (
    <AnimatePresence initial={false}>
      {open && (
        <ContextMenuPrimitive.Portal forceMount>
          <ContextMenuPrimitive.Content
            collisionBoundary={collisionBoundary ?? defaultBoundary}
            collisionPadding={collisionPadding}
            {...props}
            asChild
          >
            <MenuSurface
              data-slot="context-menu-content"
              // Rows reach the edge of the panel, so sliding would put one
              // under the pointer, and releasing the button would select it.
              slide={false}
              className={cn(contextMenuContentVariants({ density }), className)}
              onContextMenu={(e) => {
                e.preventDefault()
              }}
            >
              {children}
            </MenuSurface>
          </ContextMenuPrimitive.Content>
        </ContextMenuPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}

export const ContextMenuItem = ({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Item>) => {
  const { density } = useContextMenuContext()

  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(contextMenuItemVariants({ density }), className)}
      {...props}
    />
  )
}

export const ContextMenuCheckboxItem = ({
  children,
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.CheckboxItem>) => {
  const { density } = useContextMenuContext()

  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      className={cn(
        contextMenuItemVariants({ density, checkedHighlight: true }),
        className,
      )}
      {...props}
    >
      <ContextMenuPrimitive.ItemIndicator
        forceMount
        data-slot="context-menu-item-indicator"
        className="data-[state=unchecked]:invisible"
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
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) => {
  const [value, setValue] = useControllableState({
    prop: inputValue,
    defaultProp: defaultValue != null ? String(defaultValue) : '',
    onChange: onValueChange,
  })

  return (
    <ContextMenuRadioGroupContext.Provider value={{ value }}>
      <ContextMenuPrimitive.RadioGroup
        data-slot="context-menu-radio-group"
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
  const { density } = useContextMenuContext()
  const context = useContextMenuRadioGroupContext()
  const selected = context.value === value

  return (
    <ContextMenuPrimitive.RadioItem
      data-slot="context-menu-radio-item"
      className={cn(
        contextMenuItemVariants({ density, checkedHighlight: true }),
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
  const { density } = useContextMenuContext()

  return (
    <ContextMenuPrimitive.Label
      data-slot="context-menu-label"
      className={cn(contextMenuLabelVariants({ density }), className)}
      {...props}
    />
  )
}

export const ContextMenuSeparator = ({
  className,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Separator>) => {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn('bg-outline-variant/50 h-px', className)}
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
