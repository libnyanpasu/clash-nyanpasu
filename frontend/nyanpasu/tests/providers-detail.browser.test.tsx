import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { Route as ProvidersRoute } from '@/pages/(main)/main/providers/index'
import { ProviderNodes } from '@/pages/(main)/main/providers/proxies/_modules/provider-nodes'
import {
  ProviderRules,
  ProviderRulesList,
  ProviderRulesSearch,
  type ProviderRulesProps,
} from '@/pages/(main)/main/providers/rules/_modules/provider-rules-section'
import { ReferencesCard } from '@/pages/(main)/main/providers/rules/_modules/references-card'
import { Route as ProxiesRoute } from '@/pages/(main)/main/proxies/route'
import { m } from '@/paraglide/messages'
import {
  type RpcDescribeResponse,
  type RuleProviderContentPage,
  type RuleProviderContentQuery,
  type RuleProviderRuleEntry,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { DEFAULT_TEST_CAPABILITIES, TestQueryProvider } from './query-provider'

// Client construction selects the desktop adapter for this test.
vi.hoisted(() => {
  Object.assign(window, { __TAURI_INTERNALS__: {}, isTauri: true })
})

function RuleSet({
  layout,
  ...props
}: Omit<ProviderRulesProps, 'children'> & {
  layout?: 'pane' | 'inline'
}) {
  return (
    <ProviderRules {...props}>
      <ProviderRulesSearch className="p-2" />

      <ProviderRulesList layout={layout} />
    </ProviderRules>
  )
}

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

const classicalEntries: RuleProviderRuleEntry[] = [
  {
    index: 1,
    ruleType: 'DOMAIN-SUFFIX',
    payload: 'ads.example.com',
    params: [],
    truncated: false,
  },
  {
    index: 2,
    ruleType: 'IP-CIDR',
    payload: '198.51.100.0/24',
    params: ['no-resolve'],
    truncated: false,
  },
]

const manyDomainEntries: RuleProviderRuleEntry[] = Array.from(
  { length: 90 },
  (_, index) => ({
    index: index + 1,
    payload: `+.rule-${String(index + 1).padStart(3, '0')}.example.net`,
    truncated: false,
  }),
)

const ruleProviderContentCommand: RpcDescribeResponse['commands'][number] = {
  name: 'clash_api_get_rule_provider_content',
  permission: { resource: 'proxy', access: 'read' },
  effect: 'query',
  sensitive: true,
  allowed: true,
}

const ownerSnapshot: RpcDescribeResponse = {
  ...DEFAULT_TEST_CAPABILITIES,
  commands: [ruleProviderContentCommand],
}

function serveRuleProviderPage(
  query: RuleProviderContentQuery,
): RuleProviderContentPage {
  const offset = query.offset ?? 0
  const limit = query.limit ?? 200
  const needle = query.search?.trim().toLowerCase() ?? ''

  if (query.name === 'classical-set') {
    const filtered = needle
      ? classicalEntries.filter(
          (item) =>
            item.payload.toLowerCase().includes(needle) ||
            (item.ruleType?.toLowerCase().includes(needle) ?? false) ||
            (item.params?.some((p) => p.toLowerCase().includes(needle)) ??
              false),
        )
      : classicalEntries

    return {
      status: 'ready',
      source: 'file',
      behavior: 'Classical',
      format: 'YamlRule',
      totalRules: classicalEntries.length,
      matchedRules: filtered.length,
      offset,
      limit,
      entries: filtered.slice(offset, offset + limit),
    }
  }

  if (query.name === 'paged-mrs') {
    const filtered = needle
      ? manyDomainEntries.filter((item) =>
          item.payload.toLowerCase().includes(needle),
        )
      : manyDomainEntries

    return {
      status: 'ready',
      source: 'file',
      behavior: 'Domain',
      format: 'MrsRule',
      totalRules: filtered === manyDomainEntries ? 90 : filtered.length,
      matchedRules: filtered.length,
      offset,
      limit,
      entries: filtered.slice(offset, offset + limit),
    }
  }

  if (query.name === 'unsupported-mrs-v2') {
    return {
      status: 'unsupported_format',
      source: 'file',
      behavior: 'Domain',
      format: 'MrsRule',
      totalRules: 0,
      matchedRules: 0,
      offset: 0,
      limit,
      entries: [],
    }
  }

  if (query.name === 'unfetched-provider') {
    return {
      status: 'missing_file',
      source: 'file',
      behavior: 'Domain',
      format: 'YamlRule',
      totalRules: 0,
      matchedRules: 0,
      offset: 0,
      limit,
      entries: [],
    }
  }

  if (query.name === 'empty-inline') {
    return {
      status: 'ready',
      source: 'inline',
      behavior: 'Domain',
      format: 'YamlRule',
      totalRules: 0,
      matchedRules: 0,
      offset: 0,
      limit,
      entries: [],
    }
  }

  return {
    status: 'not_found',
    source: 'file',
    behavior: '',
    format: '',
    totalRules: 0,
    matchedRules: 0,
    offset: 0,
    limit,
    entries: [],
  }
}

async function open(
  content: React.ReactNode,
  onRpcCall?: (method: string, params: Record<string, unknown>) => void,
  capabilities: RpcDescribeResponse = ownerSnapshot,
) {
  mockIPC((_, args) => {
    const { method, params = {} } = args as {
      method: string
      params?: Record<string, unknown>
    }
    onRpcCall?.(method, params)

    if (method === 'get_proxies') return proxies
    if (method === 'clash_api_get_providers_rules') return { providers: {} }
    if (method === 'clash_api_get_providers_proxies') return {}
    if (method === 'clash_api_get_rules') return rules
    if (method === 'clash_api_get_rule_provider_content') {
      const query = params.query as RuleProviderContentQuery
      return serveRuleProviderPage(query)
    }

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
    <TestQueryProvider client={queries} capabilities={capabilities}>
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

test('retrying a failed rule provider read leaves proxy providers alone', async ({
  onTestFinished,
}) => {
  const Providers = ProvidersRoute.options.component!
  let ruleReads = 0
  let proxyReads = 0
  const { screen, cleanup } = await open(
    <ScrollArea className="h-dvh">
      <Providers />
    </ScrollArea>,
    (method) => {
      if (method === 'clash_api_get_providers_proxies') proxyReads++
      if (method === 'clash_api_get_providers_rules' && ++ruleReads === 1)
        throw new Error('unavailable')
    },
  )
  onTestFinished(cleanup)

  await expect
    .element(screen.getByText(m.providers_no_proxies_message()))
    .toBeVisible()
  const alert = screen.getByRole('alert')
  await expect
    .element(alert.getByText(m.providers_rules_load_failed()))
    .toBeVisible()
  await alert.getByRole('button', { name: m.common_retry() }).click()
  await expect
    .element(screen.getByText(m.providers_no_rules_message()))
    .toBeVisible()
  expect(ruleReads).toBe(2)
  expect(proxyReads).toBe(1)
})

test('a failed proxy read only suggests switching profiles after a successful empty retry', async ({
  onTestFinished,
}) => {
  const Proxies = ProxiesRoute.options.component!
  let reads = 0
  const { screen, cleanup } = await open(
    <div className="flex h-dvh flex-col">
      <Proxies />
    </div>,
    (method) => {
      if (method === 'get_proxies' && ++reads === 1)
        throw new Error('unavailable')
    },
  )
  onTestFinished(cleanup)

  const alert = screen.getByRole('alert')
  await expect.element(alert.getByText(m.proxies_load_failed())).toBeVisible()
  expect(
    screen.container.querySelector('[data-slot="proxies-no-proxies"]'),
  ).toBeNull()
  await alert.getByRole('button', { name: m.common_retry() }).click()
  await expect
    .element(screen.getByText(m.proxies_group_empty_message()))
    .toBeVisible()
  expect(reads).toBe(2)
})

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

test('a classical rule provider lists payloads, rule types, modifiers, copies rules, and filters by search', async ({
  onTestFinished,
}) => {
  const copied: string[] = []
  const { screen, cleanup } = await open(
    <div className="flex h-[480px] flex-col">
      <RuleSet provider="classical-set" />
    </div>,
    (method, params) => {
      if (
        method === 'write_clipboard_text' &&
        typeof params.text === 'string'
      ) {
        copied.push(params.text)
      }
    },
  )
  onTestFinished(cleanup)

  await expect.element(screen.getByText('ads.example.com')).toBeInTheDocument()
  await expect.element(screen.getByText('#1')).toBeInTheDocument()
  await expect.element(screen.getByText('DOMAIN-SUFFIX')).toBeInTheDocument()
  await expect.element(screen.getByText('198.51.100.0/24')).toBeInTheDocument()
  await expect.element(screen.getByText('IP-CIDR')).toBeInTheDocument()
  await expect.element(screen.getByText('no-resolve')).toBeInTheDocument()

  await screen
    .getByRole('button', {
      name: `${m.common_copy()} IP-CIDR,198.51.100.0/24,no-resolve`,
    })
    .click()
  expect(copied).toEqual(['IP-CIDR,198.51.100.0/24,no-resolve'])

  const searchInput = screen.getByPlaceholder(
    m.providers_rules_contents_search_placeholder(),
  )
  await searchInput.fill('198.51.100')

  await expect.element(screen.getByText('198.51.100.0/24')).toBeInTheDocument()
  await expect
    .element(
      screen.getByText(
        m.providers_rules_contents_filtered_count({ matched: 1, total: 2 }),
      ),
    )
    .toBeInTheDocument()
  await vi.waitFor(() => {
    expect(screen.container.textContent).not.toContain('ads.example.com')
  })

  await searchInput.fill('nothing-matches-this-query')
  await expect
    .element(screen.getByText(m.providers_rules_contents_search_empty()))
    .toBeInTheDocument()

  await screen
    .getByRole('status')
    .getByRole('button', { name: m.common_clear() })
    .click()
  await expect.element(screen.getByText('ads.example.com')).toBeInTheDocument()
})

test('a large rule provider virtualizes rows and loads subsequent pages on scroll in pane layout', async ({
  onTestFinished,
}) => {
  const requestedOffsets: number[] = []
  const { screen, cleanup } = await open(
    <div className="flex h-[480px] flex-col">
      <RuleSet provider="paged-mrs" pageSize={30} layout="pane" />
    </div>,
    (method, params) => {
      if (method === 'clash_api_get_rule_provider_content') {
        const query = params.query as RuleProviderContentQuery
        requestedOffsets.push(query.offset ?? 0)
      }
    },
  )
  onTestFinished(cleanup)

  await expect
    .element(screen.getByText('+.rule-001.example.net'))
    .toBeInTheDocument()
  expect(requestedOffsets).toEqual([0])
  expect(
    screen.container.querySelectorAll('[data-slot="providers-rule-entry"]')
      .length,
  ).toBeLessThan(25)

  const viewport = screen.container.querySelector(
    '[data-slot="providers-rules-scroll-area"] [data-radix-scroll-area-viewport]',
  ) as HTMLElement | null
  expect(viewport).not.toBeNull()

  viewport!.scrollTop = viewport!.scrollHeight
  viewport!.dispatchEvent(new Event('scroll'))

  await vi.waitFor(() => {
    expect(requestedOffsets).toContain(30)
  })

  expect(
    screen.container.querySelectorAll('[data-slot="providers-rule-entry"]')
      .length,
  ).toBeLessThan(25)
})

test('inline layout shares the outer scroll surface without nested scroll areas', async ({
  onTestFinished,
}) => {
  const requestedOffsets: number[] = []
  const { screen, cleanup } = await open(
    <ScrollArea
      data-slot="test-outer-scroll-area"
      className="h-[480px]"
      type="hover"
    >
      <div className="h-40">Header cards</div>

      <RuleSet provider="paged-mrs" pageSize={30} layout="inline" />
    </ScrollArea>,
    (method, params) => {
      if (method === 'clash_api_get_rule_provider_content') {
        const query = params.query as RuleProviderContentQuery
        requestedOffsets.push(query.offset ?? 0)
      }
    },
  )
  onTestFinished(cleanup)

  await expect
    .element(screen.getByText('+.rule-001.example.net'))
    .toBeInTheDocument()
  expect(
    screen.container.querySelector('[data-slot="providers-rules-scroll-area"]'),
  ).toBeNull()
  expect(
    screen.container.querySelectorAll('[data-slot="providers-rule-entry"]')
      .length,
  ).toBeLessThan(25)

  const outerViewport = screen.container.querySelector(
    '[data-slot="test-outer-scroll-area"] [data-radix-scroll-area-viewport]',
  ) as HTMLElement | null
  expect(outerViewport).not.toBeNull()

  outerViewport!.scrollTop = outerViewport!.scrollHeight
  outerViewport!.dispatchEvent(new Event('scroll'))

  await vi.waitFor(() => {
    expect(requestedOffsets).toContain(30)
  })

  expect(
    screen.container.querySelectorAll('[data-slot="providers-rule-entry"]')
      .length,
  ).toBeLessThan(25)
})

test('a rule provider surfaces explicit states for unsupported format, missing file, empty set, and restricted viewer', async ({
  onTestFinished,
}) => {
  const unsupported = await open(<RuleSet provider="unsupported-mrs-v2" />)
  onTestFinished(unsupported.cleanup)

  await expect
    .element(
      unsupported.screen.getByText(
        m.providers_rules_contents_unsupported_format({ format: 'MrsRule' }),
      ),
    )
    .toBeInTheDocument()
  await unsupported.cleanup()

  const onUpdate = vi.fn()
  const missing = await open(
    <RuleSet provider="unfetched-provider" onUpdateProvider={onUpdate} />,
  )
  onTestFinished(missing.cleanup)

  await expect
    .element(
      missing.screen.getByText(m.providers_rules_contents_missing_file()),
    )
    .toBeInTheDocument()
  await missing.screen
    .getByRole('button', { name: m.providers_update_provider() })
    .click()
  expect(onUpdate).toHaveBeenCalledTimes(1)
  await missing.cleanup()

  const empty = await open(<RuleSet provider="empty-inline" />)
  onTestFinished(empty.cleanup)

  await expect
    .element(empty.screen.getByText(m.providers_rules_contents_empty()))
    .toBeInTheDocument()
  await empty.cleanup()

  let calledWhenRestricted = false
  const restrictedSnapshot: RpcDescribeResponse = {
    ...DEFAULT_TEST_CAPABILITIES,
    principal: { kind: 'session', id: 'viewer-1' },
    role: 'viewer',
    permissions: { proxy: 'read' },
    transport: 'http',
    commands: [{ ...ruleProviderContentCommand, allowed: false }],
  }
  const restricted = await open(
    <RuleSet provider="classical-set" />,
    (method) => {
      if (method === 'clash_api_get_rule_provider_content') {
        calledWhenRestricted = true
      }
    },
    restrictedSnapshot,
  )
  onTestFinished(restricted.cleanup)

  await expect
    .element(restricted.screen.getByText(m.auth_restricted_title()))
    .toBeInTheDocument()
  expect(calledWhenRestricted).toBe(false)
})
