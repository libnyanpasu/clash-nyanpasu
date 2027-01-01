import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import { mockActiveConnections } from '@nyanpasu/mock/generators'
import type { ClashConnection_Serialize } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import CloseConnections from '../src/pages/(main)/main/connections/list/_modules/close-connections'
import { TestQueryProvider } from './query-provider'

beforeEach(() => vi.stubGlobal('isTauri', true))
afterEach(() => vi.unstubAllGlobals())

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ isMinimized: async () => false }),
}))

const [template] = mockActiveConnections(0) as [ClashConnection_Serialize]

const connections = ['video.one', 'video.two', 'mail'].map((host, index) => ({
  ...template,
  id: `id-${index}`,
  chains: ['DIRECT'],
  metadata: { ...template.metadata!, host: `${host}.example` },
}))

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashConnectionDetails: () => ({ data: { connections } }),
}))

function render(search: string, onTestFinished: (fn: () => void) => void) {
  const closed: unknown[] = []
  mockIPC((command, args) => {
    if (command !== 'call_rpc') return null
    const { method, params } = args as {
      method: string
      params: { id: string | null }
    }
    if (method === 'get_storage_item') return { value: null, revision: 0 }
    if (method === 'clash_api_delete_connections') closed.push(params.id)
    return null
  })

  const queries = new QueryClient()
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(async () => {
    root.unmount()
    container.remove()
    queries.clear()
    await new Promise((resolve) => setTimeout(resolve))
    clearMocks()
    localStorage.clear()
  })
  root.render(
    <TestQueryProvider client={queries}>
      <CloseConnections search={search} filters={[]} />
    </TestQueryProvider>,
  )

  return closed
}

const open = async (name: string) => {
  await page.getByRole('button', { name }).click()
  await expect.element(page.getByRole('alertdialog')).toBeVisible()
}

const confirm = () =>
  page.getByRole('button', { name: m.common_close(), exact: true }).click()

test('closes only the searched connections, after asking how many', async ({
  onTestFinished,
}) => {
  const closed = render('video', onTestFinished)

  await open(m.connections_close_count({ count: '2' }))
  await expect
    .element(page.getByText(m.connections_close_confirm_title({ count: 2 })))
    .toBeVisible()
  expect(closed).toEqual([])

  await confirm()
  await expect.poll(() => [...closed].sort()).toEqual(['id-0', 'id-1'])
})

test('can close every connection instead while a search is on', async ({
  onTestFinished,
}) => {
  const closed = render('video', onTestFinished)

  await open(m.connections_close_count({ count: '2' }))
  await page.getByRole('switch').click()
  await expect
    .element(page.getByText(m.connections_close_confirm_title({ count: 3 })))
    .toBeVisible()

  await confirm()
  await expect.poll(() => closed).toEqual([null])
})

test('closes every connection when nothing narrows the list', async ({
  onTestFinished,
}) => {
  const closed = render('', onTestFinished)

  await open(m.connections_close_all())
  await confirm()
  await expect.poll(() => closed).toEqual([null])
})
