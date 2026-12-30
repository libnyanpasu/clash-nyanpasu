import ArrowUpwardRounded from '~icons/material-symbols/arrow-upward-rounded'
import { memo, useMemo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { FilterChip } from '@nyanpasu/ui/chip'
import { useScrollAreaViewportElement } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { useTable, type RowData } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useDataPageBottomInset } from '../../../_modules/data-page'
import {
  filterHeadingVariants,
  useFilterSlot,
} from '../../../_modules/filter-drawer'
import { useFocusHighlight } from '../../../_modules/focus-highlight'
import NoMatchState from '../../../_modules/no-match-state'
import { useScrollMargin } from '../../../_modules/use-scroll-margin'
import { RowsTickContext } from './cells'
import { useColumnSettings } from './column-settings'
import {
  connectionTableFeatures,
  type ConnectionColumn,
} from './connections-table'
import { useEndReached } from './use-end-reached'

// The page title's sticky bar, above the cards.
const PAGE_TITLE_BAR_HEIGHT = 64

// A card's height before it is measured, and the space between two cards.
const CARD_HEIGHT_ESTIMATE = 172
const CARD_GAP = 8

const rowKey = (row: { id: string }) => row.id

type CardRowProps<TRow> = {
  row: TRow
  // Highlighted as the row the page was returned to.
  focused: boolean
  renderCard: (row: TRow, focused: boolean) => ReactNode
  isRowEqual: (a: TRow, b: TRow) => boolean
}

// A new sample replaces every row object, but most rows show the same values
// as before, so a card re-renders only when `isRowEqual` tells its data apart.
const CardRow = memo(
  function CardRow<TRow>({ row, focused, renderCard }: CardRowProps<TRow>) {
    return renderCard(row, focused)
  },
  (prev, next) =>
    prev.focused === next.focused &&
    prev.renderCard === next.renderCard &&
    next.isRowEqual(prev.row, next.row),
) as <TRow>(props: CardRowProps<TRow>) => ReactNode

/**
 * The connections of a narrow window as a virtual list of cards. It takes the
 * table's columns, so the cards sort by the same values as the table's header.
 */
function ConnectionsCardList<TRow extends RowData>({
  settingsKey,
  columns,
  data,
  getRowId,
  renderCard,
  isRowEqual = Object.is,
  emptyMessage,
  emptySearch,
  onClearSearch,
  onEndReached,
  focusRowId,
}: {
  settingsKey: string
  columns: Array<ConnectionColumn<TRow>>
  data: TRow[]
  getRowId: (row: TRow) => string
  renderCard: (row: TRow, focused: boolean) => ReactNode
  // Whether a row from a new sample shows the same as the one it replaces.
  isRowEqual?: (a: TRow, b: TRow) => boolean
  emptyMessage: string
  // The search that left the list empty, offered to be cleared.
  emptySearch?: string
  onClearSearch?: () => void
  onEndReached?: () => void
  // The row to scroll to and highlight once it appears.
  focusRowId?: string
}) {
  const columnIds = useMemo(() => columns.map((column) => column.id), [columns])

  const { sorting, setSorting } = useColumnSettings(settingsKey, columnIds)

  const viewportElement = useScrollAreaViewportElement()

  const table = useTable({
    features: connectionTableFeatures,
    data,
    columns,
    // Row identity must follow the connection, not its position in the
    // current sample, or cards and their menus are reused for other ones.
    getRowId,
    state: {
      sorting,
    },
    onSortingChange: setSorting,
  })

  const { rows } = table.getRowModel()

  const headerOf = (id: string) =>
    columns.find((column) => column.id === id)?.header()

  const sortableColumns = table
    .getAllLeafColumns()
    .filter((column) => column.getCanSort())

  const sortSlot = useFilterSlot()

  const bottomInset = useDataPageBottomInset()

  // The page title scrolls above the cards.
  const { ref: cards, scrollMargin } = useScrollMargin(viewportElement)

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    gap: CARD_GAP,
    scrollMargin,
    paddingEnd: bottomInset,
    scrollPaddingStart: PAGE_TITLE_BAR_HEIGHT,
    scrollPaddingEnd: bottomInset,
    getScrollElement: () => viewportElement,
    estimateSize: () => CARD_HEIGHT_ESTIMATE,
    overscan: 6,
  })

  const virtualItems = rowVirtualizer.getVirtualItems()

  useEndReached(rows.length, virtualItems.at(-1)?.index, onEndReached)

  // Rows arrive after the list mounts, so the focus waits for its row; pages
  // are not loaded to find it.
  const focusedRowId = useFocusHighlight(
    focusRowId,
    rows,
    rowKey,
    rowVirtualizer,
  )

  if (rows.length === 0) {
    return (
      <NoMatchState
        className="absolute inset-0"
        data-slot="connections-no-connections"
        search={emptySearch}
        onClearSearch={onClearSearch}
        message={
          <span data-slot="connections-no-connections-message">
            {emptyMessage}
          </span>
        }
      />
    )
  }

  return (
    <div className="min-h-full" data-slot="connections-card-list">
      {sortSlot &&
        createPortal(
          <section
            className="flex flex-col gap-2"
            data-slot="connections-card-sort"
          >
            <h3 className={filterHeadingVariants()}>
              {m.connections_card_sort()}
            </h3>

            <div className="flex flex-wrap gap-2 px-4">
              {sortableColumns.map((column) => {
                const sorted = column.getIsSorted()

                return (
                  <FilterChip
                    key={column.id}
                    pressed={Boolean(sorted)}
                    onPressedChange={() => column.toggleSorting()}
                  >
                    {headerOf(column.id)}{' '}
                    {sorted && (
                      <>
                        <ArrowUpwardRounded
                          className={cn(
                            'size-4',
                            sorted === 'desc' && 'rotate-180',
                          )}
                          aria-hidden
                        />

                        <span className="sr-only">
                          {sorted === 'desc'
                            ? m.connections_sort_descending()
                            : m.connections_sort_ascending()}
                        </span>
                      </>
                    )}
                  </FilterChip>
                )
              })}
            </div>
          </section>,
          sortSlot,
        )}

      <div
        ref={cards}
        className="relative mx-3"
        style={{ height: rowVirtualizer.getTotalSize() }}
      >
        <RowsTickContext.Provider value={data}>
          {virtualItems.map((virtualRow) => {
            const row = rows[virtualRow.index]

            if (!row) {
              return null
            }

            return (
              <div
                key={row.id}
                ref={rowVirtualizer.measureElement}
                data-index={virtualRow.index}
                className="absolute top-0 left-0 w-full"
                style={{
                  transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                }}
              >
                <CardRow
                  row={row.original}
                  focused={row.id === focusedRowId}
                  renderCard={renderCard}
                  isRowEqual={isRowEqual}
                />
              </div>
            )
          })}
        </RowsTickContext.Provider>
      </div>
    </div>
  )
}

// A deferred sample first renders with the previous one; memoized, the list
// skips that render, as its props stay the same.
export default memo(ConnectionsCardList) as typeof ConnectionsCardList
