import ArrowUpwardRounded from '~icons/material-symbols/arrow-upward-rounded'
import SortRounded from '~icons/material-symbols/sort-rounded'
import { memo, type ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { useScrollAreaViewportElement } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { useTable, type RowData } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useDataPageBottomInset } from '../../../_modules/data-page'
import { useFocusHighlight } from '../../../_modules/focus-highlight'
import { useScrollMargin } from '../../../_modules/use-scroll-margin'
import { RowsTickContext } from './cells'
import {
  connectionTableFeatures,
  type ConnectionColumn,
} from './connections-table'
import { useEndReached } from './use-end-reached'

// The sticky bars above the cards: the page title's bar and the sort bar.
const PAGE_TITLE_BAR_HEIGHT = 64
const SORT_BAR_HEIGHT = 40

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
  columns,
  data,
  getRowId,
  renderCard,
  isRowEqual = Object.is,
  emptyMessage,
  onEndReached,
  focusRowId,
}: {
  columns: Array<ConnectionColumn<TRow>>
  data: TRow[]
  getRowId: (row: TRow) => string
  renderCard: (row: TRow, focused: boolean) => ReactNode
  // Whether a row from a new sample shows the same as the one it replaces.
  isRowEqual?: (a: TRow, b: TRow) => boolean
  emptyMessage: string
  onEndReached?: () => void
  // The row to scroll to and highlight once it appears.
  focusRowId?: string
}) {
  const viewportElement = useScrollAreaViewportElement()

  const table = useTable({
    features: connectionTableFeatures,
    data,
    columns,
    // Row identity must follow the connection, not its position in the
    // current sample, or cards and their menus are reused for other ones.
    getRowId,
  })

  const { rows } = table.getRowModel()

  const headerOf = (id: string) =>
    columns.find((column) => column.id === id)?.header()

  const sortableColumns = table
    .getAllLeafColumns()
    .filter((column) => column.getCanSort())

  const sortedColumn = sortableColumns.find((column) => column.getIsSorted())

  const bottomInset = useDataPageBottomInset()

  // The page title and the sort bar scroll above the cards.
  const { ref: cards, scrollMargin } = useScrollMargin(viewportElement)

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    gap: CARD_GAP,
    scrollMargin,
    paddingEnd: bottomInset,
    scrollPaddingStart: PAGE_TITLE_BAR_HEIGHT + SORT_BAR_HEIGHT,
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
      <EmptyState
        className="absolute inset-0"
        data-slot="connections-no-connections"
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
      <div
        className={cn(
          // Pinned under the page title's bar.
          'bg-surface-container-low dark:bg-surface sticky top-16 z-20',
          'flex items-center px-3',
        )}
        style={{ height: SORT_BAR_HEIGHT }}
        data-slot="connections-card-sort"
      >
        <DropdownMenu align="start">
          <DropdownMenuTrigger asChild>
            <Button variant="tonal" size="xs" className="min-w-0 gap-1.5 px-3">
              <SortRounded className="size-4" aria-hidden />

              <span className="truncate">
                {sortedColumn
                  ? headerOf(sortedColumn.id)
                  : m.connections_card_sort()}
              </span>

              {sortedColumn && (
                <ArrowUpwardRounded
                  className={cn(
                    'size-3.5',
                    sortedColumn.getIsSorted() === 'desc' && 'rotate-180',
                  )}
                  aria-hidden
                />
              )}
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="start">
            {sortableColumns.map((column) => {
              const sorted = column.getIsSorted()

              return (
                <DropdownMenuItem
                  key={column.id}
                  onSelect={() => column.toggleSorting()}
                >
                  {sorted ? (
                    <ArrowUpwardRounded
                      className={cn(
                        'size-4',
                        sorted === 'desc' && 'rotate-180',
                      )}
                      aria-hidden
                    />
                  ) : (
                    <span className="size-4" aria-hidden />
                  )}

                  <span>{headerOf(column.id)}</span>
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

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
