// Tailwind sizes the scroll area, so the list has cards out of view.
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Modal } from '@nyanpasu/ui/modal'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { QueryClient } from '@tanstack/react-query'
import {
  CardSortMenuSlot,
  CardSortSlotProvider,
} from '../src/pages/(main)/main/connections/list/_modules/card-sort-slot'
import { ConnectionCard } from '../src/pages/(main)/main/connections/list/_modules/connection-card'
import ConnectionsCardList from '../src/pages/(main)/main/connections/list/_modules/connections-card-list'
import type { ConnectionColumn } from '../src/pages/(main)/main/connections/list/_modules/connections-table'
import { TestQueryProvider } from './query-provider'

type Row = { id: string; host: string; download: number }

const rows: Row[] = Array.from({ length: 200 }, (_, index) => ({
  id: `row-${index + 1}`,
  host: `host-${index + 1}.example.com`,
  download: index,
}))

const columns: Array<ConnectionColumn<Row>> = [
  {
    id: 'Host',
    header: () => 'Host',
    accessorFn: ({ host }) => host,
    cell: (info) => info.row.original.host,
  },
  {
    id: 'Downloaded',
    header: () => 'Downloaded',
    accessorFn: ({ download }) => download,
    sortFn: (rowA, rowB) => rowA.original.download - rowB.original.download,
    cell: (info) => info.row.original.download,
  },
]

const rowId = (row: Row) => row.id

function mountList({
  data = rows,
  focusRowId,
  onViewDetails = () => {},
  onCloseConnection,
}: {
  data?: Row[]
  focusRowId?: string
  onViewDetails?: (row: Row) => void
  onCloseConnection?: (row: Row) => void
}) {
  const queries = new QueryClient()
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)

  function List() {
    const [mount, setMount] = useState(0)

    return (
      <Modal>
        <TestQueryProvider client={queries} kvPersistence="local">
          <CardSortSlotProvider>
            <button
              type="button"
              data-remount={mount}
              onClick={() => setMount((n) => n + 1)}
            />
            {/* The page title the sort menu shows in. */}
            <CardSortMenuSlot />

            <ScrollArea key={mount} className="h-[40rem]">
              <ConnectionsCardList
                settingsKey="connections-columns-test"
                columns={columns}
                data={data}
                getRowId={rowId}
                renderCard={(row, focused) => (
                  <ConnectionCard
                    host={row.host}
                    chains={['node', 'group']}
                    rule={{ kind: 'MATCH', payload: '' }}
                    process="curl"
                    startMs={Date.now()}
                    download={row.download}
                    upload={0}
                    downloadSpeed={0}
                    uploadSpeed={0}
                    search=""
                    focused={focused}
                    onViewDetails={() => onViewDetails(row)}
                    onCloseConnection={
                      onCloseConnection && (() => onCloseConnection(row))
                    }
                  />
                )}
                emptyMessage="No connections"
                focusRowId={focusRowId}
              />
            </ScrollArea>
          </CardSortSlotProvider>
        </TestQueryProvider>
      </Modal>
    )
  }

  root.render(<List />)

  return {
    container,
    cleanup() {
      root.unmount()
      container.remove()
      queries.clear()
      localStorage.clear()
    },
  }
}

const hosts = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-slot="connection-card-open"]')].map(
    (button) => button.getAttribute('aria-label'),
  )

test('renders only the cards near the viewport', async ({ onTestFinished }) => {
  const { container, cleanup } = mountList({})
  onTestFinished(cleanup)

  await expect.poll(() => hosts(container).length).toBeGreaterThan(0)

  expect(hosts(container).length).toBeLessThan(rows.length)
  expect(hosts(container)[0]).toBe('host-1.example.com')
})

test('sorts by the column chosen in the sort menu and keeps it across remounts', async ({
  onTestFinished,
}) => {
  const { container, cleanup } = mountList({})
  onTestFinished(cleanup)

  await page.getByRole('button', { name: 'Sort' }).click()
  await page.getByRole('menuitem', { name: 'Downloaded' }).click()

  // The first sort of a number goes from the largest.
  await expect.poll(() => hosts(container)[0]).toBe('host-200.example.com')

  container.querySelector<HTMLButtonElement>('[data-remount="0"]')!.click()
  await expect
    .poll(() => container.querySelector('[data-remount="1"]'))
    .not.toBeNull()
  await expect.poll(() => hosts(container)[0]).toBe('host-200.example.com')
})

test('a tap on a card opens its details, and the menu closes it', async ({
  onTestFinished,
}) => {
  const onViewDetails = vi.fn()
  const onCloseConnection = vi.fn()

  const { container, cleanup } = mountList({
    data: rows.slice(0, 3),
    onViewDetails,
    onCloseConnection,
  })
  onTestFinished(cleanup)

  await expect.poll(() => hosts(container).length).toBe(3)

  await page
    .getByRole('button', { name: 'host-2.example.com', exact: true })
    .click()

  expect(onViewDetails).toHaveBeenCalledExactlyOnceWith(rows[1])

  await userEvent.click(
    container.querySelectorAll<HTMLElement>(
      '[data-slot="connection-card-actions"]',
    )[2],
  )
  await page.getByRole('menuitem', { name: 'Close Connection' }).click()

  expect(onCloseConnection).toHaveBeenCalledExactlyOnceWith(rows[2])
})

test('the focused card scrolls into view and is highlighted', async ({
  onTestFinished,
}) => {
  const { container, cleanup } = mountList({ focusRowId: 'row-150' })
  onTestFinished(cleanup)

  await expect
    .poll(() =>
      container
        .querySelector('[data-slot="connection-card"][data-focused="true"]')
        ?.querySelector('[data-slot="connection-card-open"]')
        ?.getAttribute('aria-label'),
    )
    .toBe('host-150.example.com')
})
