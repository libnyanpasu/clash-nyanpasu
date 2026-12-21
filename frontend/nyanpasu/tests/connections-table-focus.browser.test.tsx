import { Modal } from '@nyanpasu/ui/modal'
// Tailwind sizes the scroll area, so the table has rows out of view.
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { QueryClient } from '@tanstack/react-query'
import ConnectionsTable, {
  type ConnectionColumn,
} from '../src/pages/(main)/main/connections/list/_modules/connections-table'
import { useTabFocus } from '../src/pages/(main)/main/connections/list/_modules/use-connection-rows'
import { TestQueryProvider } from './query-provider'

type Row = { id: string }

const rows: Row[] = Array.from({ length: 300 }, (_, index) => ({
  id: `row-${index + 1}`,
}))

const columns: Array<ConnectionColumn<Row>> = [
  {
    id: 'Host',
    header: () => 'Host',
    accessorFn: ({ id }) => id,
    cell: (info) => info.row.original.id,
  },
]

const rowId = (row: Row) => row.id

test('the focused row scrolls into view and is highlighted', async ({
  onTestFinished,
}) => {
  const queries = new QueryClient()
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    localStorage.clear()
  })

  root.render(
    <Modal>
      <TestQueryProvider client={queries} kvPersistence="local">
        <ScrollArea className="h-96">
          <ConnectionsTable
            settingsKey="connections-columns-focus-test"
            columns={columns}
            data={rows}
            getRowId={rowId}
            emptyMessage=""
            focusRowId="row-150"
          />
        </ScrollArea>
      </TestQueryProvider>
    </Modal>,
  )

  const viewport = () =>
    container.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!

  await expect.poll(() => viewport().scrollTop).toBeGreaterThan(0)
  await expect
    .poll(() => container.querySelector('tr[data-focused="true"]')?.textContent)
    .toBe('row-150')
})

// The page's tables, keyed by tab as the page keys its scroll area.
function Tabs({
  focus,
  onScopeChange,
}: {
  focus: string
  onScopeChange: (setScope: (scope: string) => void) => void
}) {
  const [scope, setScope] = useState('active')

  onScopeChange(setScope)

  const focusRowId = useTabFocus(scope, focus)

  return (
    <ScrollArea key={scope} className="h-96">
      <ConnectionsTable
        settingsKey="connections-columns-focus-test"
        columns={columns}
        data={rows}
        getRowId={rowId}
        emptyMessage=""
        focusRowId={focusRowId}
      />
    </ScrollArea>
  )
}

test('switching tabs and back does not focus the row again', async ({
  onTestFinished,
}) => {
  const queries = new QueryClient()
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    localStorage.clear()
  })

  let setScope: (scope: string) => void = () => {}

  root.render(
    <Modal>
      <TestQueryProvider client={queries} kvPersistence="local">
        <Tabs
          focus="row-150"
          onScopeChange={(next) => {
            setScope = next
          }}
        />
      </TestQueryProvider>
    </Modal>,
  )

  const focused = () => container.querySelector('tr[data-focused="true"]')

  await expect.poll(() => focused()?.textContent).toBe('row-150')

  flushSync(() => setScope('closed'))
  flushSync(() => setScope('active'))

  // The returned-to table starts at the top, with nothing highlighted.
  await expect
    .poll(
      () => container.querySelector('tbody tr:not([aria-hidden])')?.textContent,
    )
    .toBe('row-1')
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(focused()).toBeNull()
})
