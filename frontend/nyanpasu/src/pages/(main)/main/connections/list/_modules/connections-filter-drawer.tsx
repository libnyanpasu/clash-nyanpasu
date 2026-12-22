import TuneRounded from '~icons/material-symbols/tune-rounded'
import { useRef, type ReactNode, type Ref } from 'react'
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
  ItemGroup,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { RadioGroup, RadioGroupItem } from '@nyanpasu/ui/radio-group'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { useOutbounds } from '../../_modules/use-outbounds'
import { CardSortSlot } from './card-sort-slot'
import { filterHeadingVariants } from './filter-heading'

/** Opens the drawer; its dot says that an outbound narrows the list. */
export function ConnectionsFilterButton({
  outbound,
  onClick,
  ref,
}: {
  outbound?: string | null
  onClick: () => void
  ref: Ref<HTMLButtonElement>
}) {
  return (
    <Button
      ref={ref}
      icon
      className="relative shrink-0"
      aria-label={
        outbound
          ? m.connections_filter_button_outbound({ outbound })
          : m.connections_filter_button()
      }
      aria-haspopup="dialog"
      data-slot="connections-filter-button"
      onClick={onClick}
    >
      <TuneRounded className="size-5" aria-hidden />

      {outbound && (
        <span
          className="bg-primary absolute top-2 right-2 size-2 rounded-full"
          data-slot="connections-filter-marker"
          aria-hidden
        />
      )}
    </Button>
  )
}

function OutboundChoices({
  value,
  onValueChange,
}: {
  value?: string | null
  onValueChange: (outbound: string | undefined) => void
}) {
  const outbounds = useOutbounds()

  // No outbound is named by the empty string.
  const choices = [
    { value: '', label: m.connections_all_connections() },
    ...outbounds.map((name) => ({ value: name, label: name })),
  ]

  return (
    <section className="flex flex-col gap-2">
      <h3 className={filterHeadingVariants()}>
        {m.connections_nav_outbound()}
      </h3>

      <RadioGroup
        className="gap-0 px-3"
        aria-label={m.connections_nav_outbound()}
        value={value ?? ''}
        onValueChange={(next) => onValueChange(next || undefined)}
      >
        <ItemGroup>
          {choices.map((choice) => (
            <Item key={choice.value} asChild className="min-h-12 py-2">
              <label>
                <RadioGroupItem value={choice.value} />

                <ItemContent>
                  <ItemTitle className="break-all">{choice.label}</ItemTitle>
                </ItemContent>
              </label>
            </Item>
          ))}
        </ItemGroup>
      </RadioGroup>
    </section>
  )
}

/**
 * The list's filter and sort choices below the desktop layout. Each applies at
 * once and the drawer stays open. It lives outside the list, which remounts
 * when the status changes.
 */
export default function ConnectionsFilterDrawer({
  open,
  onOpenChange,
  onClosed,
  status,
  outbound,
  onOutboundChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Returns focus to the button, which is not part of the drawer. */
  onClosed: () => void
  status: ReactNode
  outbound?: string | null
  onOutboundChange: (outbound: string | undefined) => void
}) {
  const contentRef = useRef<HTMLDivElement>(null)

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        ref={contentRef}
        aria-describedby={undefined}
        className="max-h-[85dvh] max-w-120 pb-[env(safe-area-inset-bottom)]"
        // The list portals the sort choices in, so the dialog would take them
        // for being outside it.
        onInteractOutside={(event) => {
          if (contentRef.current?.contains(event.target as Node)) {
            event.preventDefault()
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClosed()
        }}
      >
        <DrawerHandle />

        <DrawerTitle className="shrink-0 px-4 pt-1 pb-3 text-lg font-semibold">
          {m.connections_filter_button()}
        </DrawerTitle>

        <ScrollArea
          className="min-h-0 flex-1"
          data-slot="connections-filter-scroll-area"
        >
          <div className="flex flex-col gap-4 pb-6">
            <section className="flex flex-col gap-2">
              <h3 className={filterHeadingVariants()}>
                {m.connections_column_status()}
              </h3>

              <div className="px-4">{status}</div>
            </section>

            <OutboundChoices
              value={outbound}
              onValueChange={onOutboundChange}
            />

            <CardSortSlot />
          </div>
        </ScrollArea>
      </DrawerContent>
    </Drawer>
  )
}
