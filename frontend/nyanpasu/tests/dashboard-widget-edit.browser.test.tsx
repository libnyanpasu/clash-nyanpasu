import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { useEffect, type PropsWithChildren } from 'react'
import { expect, onTestFinished, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ToastProvider } from '@nyanpasu/ui/toast'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import {
  DashboardProvider,
  useDashboardContext,
} from '@/components/widgets/provider'
import { WidgetId } from '@/components/widgets/widget-config'
import { Route as DashboardRoute } from '@/pages/(main)/main/dashboard'
import { m } from '@/paraglide/messages'
import {
  createIconTransport,
  createRpcClient,
  type RpcEventTransport,
} from '@nyanpasu/rpc'
import { QueryClient } from '@tanstack/react-query'
import { TestQueryProvider } from './query-provider'

vi.mock('@/components/widgets/core', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/components/widgets/core')>()
  const { DndGridItem } = await import('@nyanpasu/ui/dnd-grid')

  return {
    ...actual,
    WidgetPreview: () => null,
    WidgetGridHost: ({
      item,
      onRemove,
    }: {
      item: { id: string }
      onRemove: (id: string) => void
    }) => (
      <DndGridItem id={item.id}>
        <button data-layout-widget={item.id} onClick={() => onRemove(item.id)}>
          {item.id}
        </button>
      </DndGridItem>
    ),
  }
})

vi.mock('@/components/widgets/widget-config-menu', () => ({
  default: () => null,
  WidgetConfigSaveStatus: () => null,
}))

function Editing({ children }: PropsWithChildren) {
  const { setIsEditing } = useDashboardContext()

  useEffect(() => setIsEditing(true), [setIsEditing])

  return children
}

// A 4 x 5 grid holding one widget, `w` x `h` cells large.
async function renderDashboard(w: number, h: number) {
  const item = { id: 'only', type: WidgetId.Memory, x: 0, y: 0, w, h }
  let stored = JSON.stringify({ '4x5': [item] })
  let revision = 0
  const writes: string[] = []
  const events: RpcEventTransport = {
    listen: async () => () => {},
    once: async () => () => {},
    emit: async () => {},
    listenResync: () => () => {},
    dispose: () => {},
  }
  const rpc = createRpcClient({
    icons: createIconTransport(false),
    commands: {
      invoke: async <T,>(method: string, params?: Record<string, unknown>) => {
        const layout = params?.key === 'dashboard-widgets'
        if (method === 'get_storage_item') {
          return { value: layout ? stored : null, revision } as T
        }
        if (method === 'set_storage_item' && layout) {
          stored = String(params?.value)
          writes.push(stored)
          return ++revision as T
        }
        throw new Error(`Unexpected RPC method: ${method}`)
      },
    },
    events,
  })
  const DashboardPage = DashboardRoute.options.component!

  await page.viewport(400, 600)
  const view = await render(
    <div style={{ display: 'flex', width: 352, height: 432 }}>
      <ToastProvider>
        <TestQueryProvider client={new QueryClient()} rpc={rpc}>
          <DashboardProvider>
            <ContextMenuProvider>
              <Editing>
                <DashboardPage />
              </Editing>
            </ContextMenuProvider>
          </DashboardProvider>
        </TestQueryProvider>
      </ToastProvider>
    </div>,
  )
  onTestFinished(async () => {
    await view.unmount()
    rpc.dispose()
    localStorage.clear()
  })

  const items = () =>
    (
      JSON.parse(writes.at(-1)!) as {
        entries: { items: (typeof item)[] }[]
      }
    ).entries[0].items

  return { view, item, items, writes }
}

test('a full dashboard says there is no room and saves nothing', async () => {
  const { view, writes } = await renderDashboard(4, 5)

  await view.getByRole('button', { name: m.dashboard_add_widget() }).click()

  await expect
    .element(page.getByText(m.dashboard_widget_library_full()))
    .toBeVisible()
  const refused = page.getByRole('button', {
    name: m.dashboard_widget_library_no_room(),
  })
  await expect.element(refused.first()).toBeDisabled()
  expect(writes).toEqual([])
})

test('a removed widget can be put back where it was', async () => {
  const { view, item, items } = await renderDashboard(2, 2)

  await view.getByText('only').click()
  await expect
    .poll(() => document.querySelector('[data-layout-widget]'))
    .toBe(null)

  await page.getByRole('button', { name: m.activity_undo() }).click()

  await expect.element(view.getByText('only')).toBeVisible()
  await expect.poll(items).toEqual([item])
})
