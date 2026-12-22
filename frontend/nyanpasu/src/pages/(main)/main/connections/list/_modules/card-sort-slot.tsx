import {
  createContext,
  use,
  useState,
  type Dispatch,
  type PropsWithChildren,
  type SetStateAction,
} from 'react'

// The card list owns its sorting, while its choices belong in the filter
// drawer; the drawer holds a slot that the list portals them into.
const CardSortSlotContext = createContext<
  [HTMLElement | null, Dispatch<SetStateAction<HTMLElement | null>>] | null
>(null)

export function CardSortSlotProvider({ children }: PropsWithChildren) {
  const slot = useState<HTMLElement | null>(null)

  return <CardSortSlotContext value={slot}>{children}</CardSortSlotContext>
}

/** Where the card list's sort choices show. */
export function CardSortSlot() {
  const setSlot = use(CardSortSlotContext)?.[1]

  return (
    <div
      ref={setSlot}
      className="contents"
      data-slot="connections-card-sort-slot"
    />
  )
}

/** The element to portal the sort choices into; null while none shows. */
export function useCardSortSlot() {
  return use(CardSortSlotContext)?.[0] ?? null
}
