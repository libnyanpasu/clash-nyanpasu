import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { ActivityProvider } from '@/components/activity/activity-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { Route as ProvidersIndexRoute } from '@/pages/(main)/main/providers/index'
import { InfoCard as ProxyInfoCard } from '@/pages/(main)/main/providers/proxies/_modules/info-card'
import { InfoCard as RuleInfoCard } from '@/pages/(main)/main/providers/rules/_modules/info-card'
import { m } from '@/paraglide/messages'
import { getLocale, setLocale } from '@/paraglide/runtime'
import {
  type ClashProxiesProviderQueryItem,
  type ClashRulesProviderQueryItem,
} from '@nyanpasu/query'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { createTestRpc, rpcWrapper } from '../../query/tests/rpc-test-utils'

const PROXY_PROVIDER: ClashProxiesProviderQueryItem = {
  name: 'large-proxy-provider',
  type: 'Proxy',
  vehicleType: 'HTTP',
  updatedAt: null,
  subscriptionInfo: null,
  proxyCount: 1234,
}

const RULE_PROVIDER: ClashRulesProviderQueryItem = {
  name: 'large-rule-provider',
  type: 'Rule',
  vehicleType: 'HTTP',
  behavior: 'domain',
  format: 'yaml',
  updatedAt: null,
  ruleCount: 5678,
}

function useLocale(
  locale: 'en' | 'ru',
  onTestFinished: (fn: () => void) => void,
) {
  const previousLocale = getLocale()
  setLocale(locale, { reload: false })
  onTestFinished(() => {
    setLocale(previousLocale, { reload: false })
  })
}

function createProvidersRouter() {
  const rootRoute = createRootRoute({ component: Outlet })

  const providersIndexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/providers',
    component: ProvidersIndexRoute.options.component,
  })

  return createRouter({
    routeTree: rootRoute.addChildren([providersIndexRoute]),
    history: createMemoryHistory({ initialEntries: ['/main/providers'] }),
  })
}

test.for([
  { locale: 'en' as const, proxies: '1,234', rules: '5,678' },
  {
    locale: 'ru' as const,
    proxies: (1234).toLocaleString('ru'),
    rules: (5678).toLocaleString('ru'),
  },
])(
  'formats provider entry counts consistently on the Providers page ($locale)',
  async ({ locale, proxies, rules }, { onTestFinished }) => {
    useLocale(locale, onTestFinished)

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      },
    })
    const testRpc = createTestRpc({
      clash_api_get_providers_proxies: async () => ({
        [PROXY_PROVIDER.name]: PROXY_PROVIDER,
      }),
      clash_api_get_providers_rules: async () => ({
        providers: {
          [RULE_PROVIDER.name]: RULE_PROVIDER,
        },
      }),
    })
    const Wrapper = rpcWrapper(testRpc.rpc, client)
    const router = createProvidersRouter()

    const view = await render(
      <Wrapper>
        <ActivityProvider>
          <BlockTaskProvider>
            <ScrollArea className="h-[600px]">
              <RouterProvider router={router} />
            </ScrollArea>
          </BlockTaskProvider>
        </ActivityProvider>
      </Wrapper>,
    )

    onTestFinished(async () => {
      await view.unmount()
      await client.cancelQueries()
      client.clear()
      testRpc.rpc.dispose()
    })

    await expect
      .element(
        view.getByText(
          m.providers_proxies_proxy_count_label({ count: proxies }),
        ),
      )
      .toBeVisible()
    await expect
      .element(
        view.getByText(m.providers_rules_rule_count_label({ count: rules })),
      )
      .toBeVisible()
  },
)

test.for([
  { locale: 'en' as const, proxies: '1,234', rules: '5,678' },
  {
    locale: 'ru' as const,
    proxies: (1234).toLocaleString('ru'),
    rules: (5678).toLocaleString('ru'),
  },
])(
  'formats provider entry counts consistently on provider detail cards ($locale)',
  async ({ locale, proxies, rules }, { onTestFinished }) => {
    useLocale(locale, onTestFinished)

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      },
    })
    const testRpc = createTestRpc({})
    const Wrapper = rpcWrapper(testRpc.rpc, client)

    const view = await render(
      <Wrapper>
        <BlockTaskProvider>
          <ProxyInfoCard data={PROXY_PROVIDER} />
          <RuleInfoCard data={RULE_PROVIDER} />
        </BlockTaskProvider>
      </Wrapper>,
    )

    onTestFinished(async () => {
      await view.unmount()
      await client.cancelQueries()
      client.clear()
      testRpc.rpc.dispose()
    })

    await expect
      .element(
        view.getByText(
          m.providers_proxies_proxy_count_label({ count: proxies }),
        ),
      )
      .toBeVisible()
    await expect.element(view.getByText(rules)).toBeVisible()
  },
)
