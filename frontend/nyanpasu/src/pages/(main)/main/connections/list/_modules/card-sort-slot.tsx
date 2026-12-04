import {
  createContext,
  use,
  useState,
  type Dispatch,
  type PropsWithChildren,
  type SetStateAction,
} from 'react'

// The card list owns its sorting, while its menu belongs in the page title
// above it; the title holds a slot that the list portals the menu into.
const CardSortSlotContext = createContext<
  [HTMLElement | null, Dispatch<SetStateAction<HTMLElement | null>>] | null
>(null)

export function CardSortSlotProvider({ children }: PropsWithChildren) {
  const slot = useState<HTMLElement | null>(null)

  return <CardSortSlotContext value={slot}>{children}</CardSortSlotContext>
}

/** Where the card list's sort menu shows, in the page title's actions. */
export function CardSortMenuSlot() {
  const setSlot = use(CardSortSlotContext)?.[1]

  return (
    <div
      ref={setSlot}
      className="contents"
      data-slot="connections-card-sort-slot"
    />
  )
}

/** The element to portal the sort menu into; null outside a page title. */
export function useCardSortSlot() {
  return use(CardSortSlotContext)?.[0] ?? null
}
