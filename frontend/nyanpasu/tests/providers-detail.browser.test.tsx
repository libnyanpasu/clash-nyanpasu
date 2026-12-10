import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { ProviderNodes } from '@/pages/(main)/main/providers/proxies/_modules/provider-nodes'
import { ReferencesCard } from '@/pages/(main)/main/providers/rules/_modules/references-card'
import { m } from '@/paraglide/messages'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

// Client construction selects the desktop adapter for this test.
vi.hoisted(() => {
  Object.assign(window, { __TAURI_INTERNALS__: {}, isTauri: true })
})

const node = (name: string, provider: string | null, all: string[] | null) => ({
  name,
  type: all ? 'Selector' : 'Vless',
  udp: true,
  history: [],
  id: null,
  now: null,
  all,
  testUrl: null,
  expectedStatus: null,
  fixed: null,
  hidden: null,
  icon: null,
  emptyFallback: null,
  provider,
})

const proxies = {
  global: null,
  groups: [],
  nodes: {
    DIRECT: node('DIRECT', null, null),
    REJECT: node('REJECT', null, null),
    Auto: node('Auto', null, ['in-a', 'in-b', 'elsewhere']),
    'in-a': node('in-a', 'sub', null),
    'in-b': node('in-b', 'sub', null),
    elsewhere: node('elsewhere', 'other', null),
  },
}

const rules = {
  rules: [
    { type: 'RuleSet', payload: 'advertising', proxy: 'REJECT-GROUP' },
    { type: 'RuleSet', payload: 'apple', proxy: 'PROXY-GROUP' },
    { type: 'Domain', payload: 'advertising', proxy: 'DIRECT-GROUP' },
  ],
}

async function open(content: React.ReactNode) {
  mockIPC((_, args) => {
    const { method } = args as { method: string }

    if (method === 'get_proxies') return proxies
    if (method === 'clash_api_get_rules') return rules

    return null
  })

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  // A link needs a router, even when the test never navigates.
  const router = createRouter({
    routeTree: createRootRoute({ component: () => content }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })

  const screen = await render(
    <TestQueryProvider client={queries}>
      <BlockTaskProvider>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </BlockTaskProvider>
    </TestQueryProvider>,
  )

  return {
    screen,
    cleanup: async () => {
      await screen.unmount()
      queries.clear()
      await Promise.resolve()
      clearMocks()
    },
  }
}

test('a proxy provider lists only its own nodes', async ({
  onTestFinished,
}) => {
  const { screen, cleanup } = await open(<ProviderNodes provider="sub" />)
  onTestFinished(cleanup)

  await expect.element(screen.getByText('in-a')).toBeInTheDocument()
  await expect.element(screen.getByText('in-b')).toBeInTheDocument()

  // Another provider's node, a built-in and a group are not its nodes.
  expect(screen.container.textContent).not.toContain('elsewhere')
  expect(screen.container.textContent).not.toContain('DIRECT')
  expect(screen.container.textContent).not.toContain('Auto')
})

test('a proxy provider no group uses says so instead of listing nodes', async ({
  onTestFinished,
}) => {
  const { screen, cleanup } = await open(<ProviderNodes provider="unused" />)
  onTestFinished(cleanup)

  await expect
    .element(screen.getByText(m.providers_proxies_nodes_empty()))
    .toBeInTheDocument()
  expect(
    screen.container.querySelector('[data-slot="providers-node"]'),
  ).toBeNull()
})

test('a rule provider lists the rule sets that read it and their policy', async ({
  onTestFinished,
}) => {
  const { screen, cleanup } = await open(
    <ReferencesCard provider="advertising" />,
  )
  onTestFinished(cleanup)

  await expect.element(screen.getByText('REJECT-GROUP')).toBeInTheDocument()

  // Another provider's rule set and another rule type on the same payload.
  expect(screen.container.textContent).not.toContain('PROXY-GROUP')
  expect(screen.container.textContent).not.toContain('DIRECT-GROUP')
})

test('a rule provider no rule reads has no references', async ({
  onTestFinished,
}) => {
  const { screen, cleanup } = await open(<ReferencesCard provider="unused" />)
  onTestFinished(cleanup)

  await expect
    .element(screen.getByText(m.providers_rules_references_empty()))
    .toBeInTheDocument()
  expect(
    screen.container.querySelector('[data-slot="providers-rule-reference"]'),
  ).toBeNull()
})
