import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Modal } from '@nyanpasu/ui/modal'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { m } from '@/paraglide/messages'
import parseTraffic from '@/utils/parse-traffic'
import { mockActiveConnections } from '@nyanpasu/mock/generators'
import type { ClashConnection_Serialize } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import ActiveViewer from '../src/pages/(main)/main/connections/list/_modules/active-viewer'
import { TestQueryProvider as QueryClientProvider } from './query-provider'

// Tables show from the md breakpoint up; narrower windows list cards.
beforeEach(() => page.viewport(1280, 800))

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ isMinimized: async () => false }),
}))

// The active view reads the connection stream from a provider; the test
// publishes its frames directly.
const stream = vi.hoisted(() => {
  let frame: { connections: unknown[] } | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => frame,
    retry: vi.fn(),
    disconnected: false,
    publish(next: { connections: unknown[] } | null) {
      frame = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
})

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashConnectionDetails: () => {
    const data = useSyncExternalStore(stream.subscribe, stream.get)
    return {
      data,
      isLoading: data === null,
      connectorState: stream.disconnected ? 'disconnected' : 'connected',
      retry: stream.retry,
    }
  },
}))

function renderActiveViewer(onTestFinished: (fn: () => void) => void) {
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
      <QueryClientProvider client={queries}>
        <ContextMenuProvider>
          <ScrollArea className="h-96">
            <ActiveViewer search="" filters={[]} />
          </ScrollArea>
        </ContextMenuProvider>
      </QueryClientProvider>
    </Modal>,
  )
  return container
}

test('a disconnect offers retry while an empty live frame has no alert', async ({
  onTestFinished,
}) => {
  await page.viewport(390, 240)
  stream.disconnected = true
  stream.publish(null)
  onTestFinished(() => {
    stream.disconnected = false
  })
  const container = renderActiveViewer(onTestFinished)
  const alert = page.getByRole('alert')
  await expect
    .element(alert.getByText(m.connections_stream_failed()))
    .toBeVisible()
  expect(
    container.querySelector('[data-slot="connections-no-connections"]'),
  ).toBeNull()
  await alert.getByRole('button', { name: m.common_retry() }).click()
  expect(stream.retry).toHaveBeenCalledOnce()

  stream.disconnected = false
  stream.publish({ connections: [] })
  await expect
    .element(page.getByText(m.connections_empty_message()))
    .toBeVisible()
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

// Each sample arrives as new objects, as a deserialized frame does.
const sample = (
  connection: ClashConnection_Serialize,
  changes: Partial<ClashConnection_Serialize> = {},
) => ({ connections: [{ ...connection, ...changes }] })

const rowText = (container: HTMLElement) =>
  container.querySelector('tbody tr:not([aria-hidden])')?.textContent ?? ''

test('a row shows the traffic of each new sample', async ({
  onTestFinished,
}) => {
  const [connection] = mockActiveConnections(0) as [ClashConnection_Serialize]
  stream.publish(sample(connection, { download: 1024 }))

  const container = renderActiveViewer(onTestFinished)

  await expect
    .poll(() => rowText(container))
    .toContain(parseTraffic(1024).join(' '))

  stream.publish(sample(connection, { download: 5 * 1024 * 1024 }))

  await expect
    .poll(() => rowText(container))
    .toContain(parseTraffic(5 * 1024 * 1024).join(' '))
})

test('a row whose traffic did not change still moves its relative time on', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })

  const now = Date.UTC(2026, 0, 1)
  vi.setSystemTime(now)

  const [connection] = mockActiveConnections(0) as [ClashConnection_Serialize]
  const started = {
    ...connection,
    start: new Date(now - 10_000).toISOString(),
  }
  stream.publish(sample(started))

  const container = renderActiveViewer(onTestFinished)

  await expect
    .poll(() => rowText(container))
    .toContain('less than a minute ago')

  vi.setSystemTime(now + 5 * 60_000)
  stream.publish(sample(started))

  await expect.poll(() => rowText(container)).toContain('5 minutes ago')
})

test('a narrow window lists cards that follow each new sample and open details', async ({
  onTestFinished,
}) => {
  await page.viewport(600, 800)
  onTestFinished(() => page.viewport(1280, 800))

  const [connection] = mockActiveConnections(0) as [ClashConnection_Serialize]
  stream.publish(sample(connection, { download: 1024 }))

  const container = renderActiveViewer(onTestFinished)

  const card = () =>
    container.querySelector('[data-slot="connection-card"]')?.textContent ?? ''

  await expect.poll(() => card()).toContain(parseTraffic(1024).join(' '))
  expect(container.querySelector('table')).toBeNull()

  stream.publish(sample(connection, { download: 5 * 1024 * 1024 }))

  await expect
    .poll(() => card())
    .toContain(parseTraffic(5 * 1024 * 1024).join(' '))

  container
    .querySelector<HTMLElement>('[data-slot="connection-card-open"]')!
    .click()

  await expect
    .poll(() => document.querySelector('[data-adaptive-mode="drawer"]'))
    .not.toBeNull()
})
