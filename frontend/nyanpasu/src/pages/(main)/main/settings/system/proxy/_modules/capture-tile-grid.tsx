import type { PropsWithChildren } from 'react'

/** Equal tiles that fill the row, whichever of them are shown. */
export default function CaptureTileGrid({ children }: PropsWithChildren) {
  return (
    <div
      className="grid auto-rows-fr grid-cols-[repeat(auto-fit,minmax(min(100%,12.5rem),1fr))] gap-2"
      data-slot="capture-tile-grid"
    >
      {children}
    </div>
  )
}
