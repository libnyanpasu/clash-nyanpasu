import TuneRounded from '~icons/material-symbols/tune-rounded'
import { cva } from 'class-variance-authority'
import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  type ComponentProps,
  type Dispatch,
  type PropsWithChildren,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
} from '@nyanpasu/ui/drawer'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { RadioGroup, RadioGroupItem } from '@nyanpasu/ui/radio-group'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { cn } from '@nyanpasu/utils'

// Below the desktop layout, a page's filter and sort choices go into one bottom
// drawer. See "Adaptive width tiers" in the design language.

/** A section's heading in the filter drawer. */
export const filterHeadingVariants = cva(
  'text-primary px-4 text-sm font-medium',
)

const filterMarkerVariants = cva('bg-primary absolute size-2 rounded-full', {
  variants: {
    size: {
      default: 'top-2 right-2',
      small: 'top-1 right-1',
    },
  },
})

/**
 * The open state of a page's filter drawer, shared by its button and itself.
 * `enabled` is false in the desktop layout, which has no drawer.
 */
export function useFilterDrawer(enabled: boolean) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const openDrawer = useCallback(() => setOpen(true), [])

  // Widening to the desktop layout leaves nothing for the drawer to do.
  if (open && !enabled) {
    setOpen(false)
  }

  return {
    buttonProps: { ref: buttonRef, onClick: openDrawer },
    drawerProps: {
      open,
      onOpenChange: setOpen,
      // The button is not part of the drawer, so it gets the focus back here.
      onClosed: () => buttonRef.current?.focus({ preventScroll: true }),
    },
  }
}

/** Opens the drawer; its dot says that a filter narrows the list. */
export function FilterDrawerButton({
  slot,
  label,
  marked = false,
  size = 'default',
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'slot' | 'size' | 'children'> & {
  /** Names the button's parts, as `${slot}-button` and `${slot}-marker`. */
  slot: string
  /** The accessible name, which also says that the list is narrowed. */
  label: string
  marked?: boolean
  /** `small` fits a row of 32px buttons. */
  size?: 'default' | 'small'
}) {
  return (
    <Button
      icon
      className={cn(
        'relative shrink-0',
        size === 'small' && 'size-8',
        className,
      )}
      aria-label={label}
      aria-haspopup="dialog"
      data-slot={`${slot}-button`}
      {...props}
    >
      <TuneRounded
        className={size === 'small' ? 'size-4' : 'size-5'}
        aria-hidden
      />

      {marked && (
        <span
          className={filterMarkerVariants({ size })}
          data-slot={`${slot}-marker`}
          aria-hidden
        />
      )}
    </Button>
  )
}

/**
 * The drawer's shell. Each choice in its sections applies at once and the
 * drawer stays open. Keep it outside whatever a choice remounts.
 */
export function FilterDrawer({
  slot,
  title,
  open,
  onOpenChange,
  onClosed,
  onEscapeKeyDown,
  children,
}: {
  /** Names the scrolled sections, as `${slot}-scroll-area`. */
  slot: string
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onClosed: () => void
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  children: ReactNode
}) {
  const contentRef = useRef<HTMLDivElement>(null)

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        ref={contentRef}
        aria-describedby={undefined}
        className="max-h-[85dvh] max-w-120 pb-[env(safe-area-inset-bottom)]"
        // A page can portal sections in, which the dialog would take for
        // being outside it.
        onInteractOutside={(event) => {
          if (contentRef.current?.contains(event.target as Node)) {
            event.preventDefault()
          }
        }}
        onEscapeKeyDown={onEscapeKeyDown}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClosed()
        }}
      >
        <DrawerHandle />

        <DrawerTitle className="shrink-0 px-4 pt-1 pb-3 text-lg font-semibold">
          {title}
        </DrawerTitle>

        <ScrollArea
          className="min-h-0 flex-1"
          data-slot={`${slot}-scroll-area`}
        >
          <div className="flex flex-col gap-4 pb-6">{children}</div>
        </ScrollArea>
      </DrawerContent>
    </Drawer>
  )
}

export function FilterSection({
  heading,
  children,
}: {
  heading: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2" data-slot="filter-section">
      <h3 className={filterHeadingVariants()}>{heading}</h3>

      {children}
    </section>
  )
}

/** A section that picks one of a set of values. */
export function FilterRadioSection<T extends string>({
  heading,
  value,
  choices,
  onValueChange,
}: {
  heading: string
  value: T
  choices: readonly {
    value: T
    label: string
    description?: string
    disabled?: boolean
  }[]
  onValueChange: (value: T) => void
}) {
  return (
    <FilterSection heading={heading}>
      <RadioGroup
        className="gap-0 px-3"
        aria-label={heading}
        value={value}
        onValueChange={(next) => onValueChange(next as T)}
      >
        <ItemGroup>
          {choices.map((choice) => (
            <Item key={choice.value} asChild className="min-h-12 py-2">
              <label>
                <RadioGroupItem
                  value={choice.value}
                  disabled={choice.disabled}
                />

                <ItemContent>
                  <ItemTitle className="break-all">{choice.label}</ItemTitle>

                  {choice.description && (
                    <ItemDescription>{choice.description}</ItemDescription>
                  )}
                </ItemContent>
              </label>
            </Item>
          ))}
        </ItemGroup>
      </RadioGroup>
    </FilterSection>
  )
}

// A choice can belong to a component that the drawer is not inside, one that
// owns its state and can remount under the open drawer. The drawer then holds
// a slot that the owner portals the section into.
const FilterSlotContext = createContext<
  [HTMLElement | null, Dispatch<SetStateAction<HTMLElement | null>>] | null
>(null)

export function FilterSlotProvider({ children }: PropsWithChildren) {
  const slot = useState<HTMLElement | null>(null)

  return <FilterSlotContext value={slot}>{children}</FilterSlotContext>
}

/** Where the portaled sections show. */
export function FilterSlot(props: ComponentProps<'div'>) {
  const setSlot = use(FilterSlotContext)?.[1]

  return (
    <div
      ref={setSlot}
      // The sections lay out as the drawer's own.
      className="contents"
      data-slot="filter-slot"
      {...props}
    />
  )
}

/** The element to portal sections into; null while the drawer is closed. */
export function useFilterSlot() {
  return use(FilterSlotContext)?.[0] ?? null
}
