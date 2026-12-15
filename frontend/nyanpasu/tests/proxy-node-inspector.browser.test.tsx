import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { page, userEvent } from 'vitest/browser'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { ProxyNodeInspectorDialog } from '@/components/proxies/node-inspector'
import { Route as GroupRoute } from '@/pages/(main)/main/proxies/group/$name'
import { Route as ProxiesRoute } from '@/pages/(main)/main/proxies/route'
import { m } from '@/paraglide/messages'
import {
  NyanpasuQueryProvider,
  type ClashProxiesQueryProxyItem,
} from '@nyanpasu/query'
import { createRpcClient } from '@nyanpasu/rpc'
import type {
  NodeProbeEntry_Serialize,
  NodeProbeSnapshot_Serialize,
  Proxies_Serialize,
  ProxyNodeInspection_Serialize,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { mockIPC } from '@tauri-apps/api/mocks'
import { AllPermissions } from './all-permissions'
import { DEFAULT_TEST_CAPABILITIES, TestQueryProvider } from './query-provider'

vi.hoisted(() => {
  vi.stubGlobal('isTauri', true)
})

const writeClipboardMock = vi.fn(async (_text: string) => {})
vi.mock('@/utils/clipboard', () => ({
  readClipboardText: vi.fn(async () => ''),
  writeClipboardText: (text: string) => writeClipboardMock(text),
}))

const sampleProxy: ClashProxiesQueryProxyItem = {
  name: 'HK-Edge-01',
  type: 'Vless',
  alive: true,
  udp: true,
  xudp: true,
  tfo: true,
  history: [{ time: '2026-10-25T10:00:00Z', delay: 48 }],
  id: null,
  now: null,
  all: null,
  testUrl: null,
  expectedStatus: null,
  fixed: null,
  hidden: null,
  icon: null,
  emptyFallback: null,
  provider: 'MainSub',
}

const sampleInspection: ProxyNodeInspection_Serialize = {
  name: 'HK-Edge-01',
  proxyType: 'Vless',
  alive: true,
  provider: 'MainSub',
  udp: true,
  uot: false,
  xudp: true,
  tfo: true,
  mptcp: false,
  smux: true,
  dialerProxy: 'Relay-Group',
  interface: 'eth0',
  routingMark: 255,
  isGroup: false,
  groupNow: null,
  configSource: { kind: 'provider_file', provider: 'MainSub' },
  protocolSpec: {
    protocol: 'vless',
    server: '203.0.113.42',
    port: 443,
    ports: null,
    ipVersion: 'ipv4-prefer',
    udp: true,
    tfo: true,
    mptcp: null,
    dialerProxy: 'Relay-Group',
    interfaceName: 'eth0',
    routingMark: 255,
    up: '50 Mbps',
    down: '200 Mbps',
    transport: {
      network: 'ws',
      path: '/ws-edge',
      host: 'cdn.example.com',
      serviceName: null,
      mode: null,
      httpMethod: 'GET',
      earlyDataHeader: 'Sec-WebSocket-Protocol',
      maxEarlyData: 2048,
      v2rayHttpUpgrade: true,
    },
    security: {
      tls: true,
      reality: true,
      sni: 'sni.example.com',
      alpn: ['h2', 'http/1.1'],
      clientFingerprint: 'chrome',
      skipCertVerify: false,
      cipher: null,
      flow: 'xtls-rprx-vision',
      congestionController: 'bbr',
      obfs: null,
      version: null,
    },
    smux: {
      enabled: true,
      protocol: 'h2mux',
      maxConnections: 4,
      minStreams: 2,
      maxStreams: 16,
      padding: true,
    },
    extraFields: [{ key: 'packet-encoding', value: 'xudp' }],
  },
  redactedYaml: 'name: HK-Edge-01\ntype: vless\nuuid: "[REDACTED]"',
}

function setupInspectorTest({
  inspection = sampleInspection,
  probeSnapshot = { revision: 'rev-1', entries: [] },
  onRunProbe,
  proxyPermission = 'write',
}: {
  inspection?: ProxyNodeInspection_Serialize | Error
  probeSnapshot?: NodeProbeSnapshot_Serialize
  onRunProbe?: (request: unknown) => NodeProbeEntry_Serialize
  proxyPermission?: 'read' | 'write'
} = {}) {
  writeClipboardMock.mockClear()

  mockIPC(
    (command, args) => {
      const wire = args as { method: string; params: Record<string, unknown> }
      const method = command === 'call_rpc' ? wire.method : command
      const params = command === 'call_rpc' ? wire.params : args

      if (method === 'inspect_proxy_node') {
        if (inspection instanceof Error) {
          throw inspection
        }
        return inspection
      }
      if (method === 'get_proxy_node_probes') {
        return probeSnapshot
      }
      if (method === 'run_proxy_node_probe') {
        const payload = (params as { request: unknown }).request
        if (onRunProbe) {
          return onRunProbe(payload)
        }
        return {
          node: 'HK-Edge-01',
          probe: { kind: 'entry_address' },
          checkedAtMs: Date.now(),
          outcome: {
            status: 'ready',
            duration_ms: 14,
            data: {
              kind: 'entry_address',
              host: '203.0.113.42',
              port: 443,
              source: 'core_dns',
              addresses: [
                {
                  address: '203.0.113.42',
                  family: 'ipv4',
                  scope: 'public',
                  country: 'JP',
                },
              ],
            },
          },
        } satisfies NodeProbeEntry_Serialize
      }
      throw new Error(`Unexpected IPC ${method}`)
    },
    { shouldMockEvents: true },
  )

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const capabilities = {
    ...DEFAULT_TEST_CAPABILITIES,
    permissions: {
      ...DEFAULT_TEST_CAPABILITIES.permissions,
      proxy: proxyPermission,
    },
  }

  return { queryClient, capabilities }
}

test('renders overview, protocol, entry probe flow, diagnostics, YAML toggle, and address masking', async () => {
  const runProbeSpy = vi.fn((_request: unknown): NodeProbeEntry_Serialize => ({
    node: 'HK-Edge-01',
    probe: { kind: 'entry_address' },
    checkedAtMs: Date.now(),
    outcome: {
      status: 'ready',
      duration_ms: 19,
      data: {
        kind: 'entry_address',
        host: '203.0.113.42',
        port: 443,
        source: 'direct_doh',
        addresses: [
          {
            address: '203.0.113.42',
            family: 'ipv4',
            scope: 'public',
            country: 'US',
          },
        ],
      },
    },
  }))

  const { queryClient, capabilities } = setupInspectorTest({
    onRunProbe: runProbeSpy,
  })
  const onDelayTest = vi.fn(async () => {})

  await render(
    <TestQueryProvider client={queryClient} capabilities={capabilities}>
      <ProxyNodeInspectorDialog
        open
        onOpenChange={() => {}}
        nodeName="HK-Edge-01"
        proxy={sampleProxy}
        delay={48}
        history={sampleProxy.history}
        onDelayTest={onDelayTest}
      />
    </TestQueryProvider>,
  )

  await expect
    .element(page.getByText('203.0.113.42', { exact: true }))
    .toBeVisible()
  expect(document.body.textContent).toContain('/ws-edge')
  expect(document.body.textContent).toContain('sni.example.com')
  expect(document.body.textContent).toContain('h2mux')
  expect(document.body.textContent).toContain('packet-encoding')

  // Diagnostics planned slots
  expect(
    document.querySelectorAll('[data-slot="node-inspector-diagnostic-slot"]')
      .length,
  ).toBe(3)

  // Redacted YAML starts collapsed and opens on toggle
  expect(document.body.textContent).not.toContain('uuid: "[REDACTED]"')
  await userEvent.click(
    document.querySelector('[data-slot="node-inspector-yaml-toggle"]')!,
  )
  await expect.poll(() => document.body.textContent).toContain('[REDACTED]')

  // Entry network probe: idle -> run -> ready -> refresh
  await userEvent.click(
    document.querySelector('[data-slot="node-inspector-entry-run-button"]')!,
  )
  await expect
    .poll(() => runProbeSpy)
    .toHaveBeenCalledWith({
      name: 'HK-Edge-01',
      probe: { kind: 'entry_address' },
      force: false,
    })
  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="node-inspector-entry-ready"]')
          ?.textContent,
    )
    .toContain('19 ms')

  await userEvent.click(
    document.querySelector(
      '[data-slot="node-inspector-entry-refresh-button"]',
    )!,
  )
  await expect
    .poll(() => runProbeSpy)
    .toHaveBeenCalledWith({
      name: 'HK-Edge-01',
      probe: { kind: 'entry_address' },
      force: true,
    })

  // Toggle address masking: hides IP on screen, CopyButton still copies unmasked IP
  await userEvent.click(
    document.querySelector('[data-slot="node-inspector-toggle-mask-button"]')!,
  )
  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="node-inspector-protocol-endpoint"]')
          ?.textContent,
    )
    .toContain('•••.•.•••.••')

  const copyServerButton = document.querySelector<HTMLElement>(
    '[data-slot="node-inspector-protocol-endpoint"] [data-slot="copy-button"]',
  )!
  await userEvent.click(copyServerButton)
  await expect
    .poll(() => writeClipboardMock)
    .toHaveBeenCalledWith('203.0.113.42')
})

test('gates delay test and entry probe actions when caller only holds proxy:read', async () => {
  const { queryClient, capabilities } = setupInspectorTest({
    proxyPermission: 'read',
  })

  await render(
    <TestQueryProvider client={queryClient} capabilities={capabilities}>
      <ProxyNodeInspectorDialog
        open
        onOpenChange={() => {}}
        nodeName="HK-Edge-01"
        proxy={sampleProxy}
        delay={48}
        history={sampleProxy.history}
        onDelayTest={async () => {}}
      />
    </TestQueryProvider>,
  )

  await expect
    .poll(() =>
      document.querySelector('[data-slot="node-inspector-entry-run-button"]'),
    )
    .not.toBeNull()

  const probeButton = document.querySelector<HTMLButtonElement>(
    '[data-slot="node-inspector-entry-run-button"]',
  )!
  const delayButton = document.querySelector<HTMLButtonElement>(
    '[data-slot="node-inspector-delay-test-button"]',
  )!
  expect(probeButton.disabled).toBe(true)
  expect(delayButton.disabled).toBe(true)
})

test('distinguishes built-in/group empty protocol explanation and unsupported entry probe', async () => {
  const { queryClient, capabilities } = setupInspectorTest({
    inspection: {
      ...sampleInspection,
      name: 'DIRECT',
      proxyType: 'Direct',
      configSource: { kind: 'built_in_or_group' },
      protocolSpec: null,
      redactedYaml: null,
    },
    probeSnapshot: {
      revision: 'rev-1',
      entries: [
        {
          node: 'DIRECT',
          probe: { kind: 'entry_address' },
          checkedAtMs: Date.now(),
          outcome: {
            status: 'unsupported',
            reason: 'not_applicable_to_node',
          },
        },
      ],
    },
  })

  await render(
    <TestQueryProvider client={queryClient} capabilities={capabilities}>
      <ProxyNodeInspectorDialog
        open
        onOpenChange={() => {}}
        nodeName="DIRECT"
      />
    </TestQueryProvider>,
  )

  await expect
    .poll(() => document.body.textContent)
    .toContain(m.proxies_node_inspector_protocol_empty_builtin())
  expect(document.body.textContent).toContain(
    m.proxies_node_inspector_entry_unsupported(),
  )
})

test('shows failed entry probe message and inspection load error state', async () => {
  const { queryClient, capabilities } = setupInspectorTest({
    probeSnapshot: {
      revision: 'rev-1',
      entries: [
        {
          node: 'HK-Edge-01',
          probe: { kind: 'entry_address' },
          checkedAtMs: Date.now(),
          outcome: {
            status: 'failed',
            code: 'dns_failed',
            message: 'upstream DNS timed out',
          },
        },
      ],
    },
  })

  const view = await render(
    <TestQueryProvider client={queryClient} capabilities={capabilities}>
      <ProxyNodeInspectorDialog
        open
        onOpenChange={() => {}}
        nodeName="HK-Edge-01"
      />
    </TestQueryProvider>,
  )

  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="node-inspector-entry-failed"]')
          ?.textContent,
    )
    .toContain(m.proxies_node_inspector_entry_failed())
  expect(document.body.textContent).toContain('upstream DNS timed out')
  await view.unmount()

  const errSetup = setupInspectorTest({
    inspection: new Error('RPC failed'),
  })

  await render(
    <TestQueryProvider
      client={errSetup.queryClient}
      capabilities={errSetup.capabilities}
    >
      <ProxyNodeInspectorDialog
        open
        onOpenChange={() => {}}
        nodeName="HK-Edge-01"
      />
    </TestQueryProvider>,
  )

  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="node-inspector-error"]')
          ?.textContent,
    )
    .toContain(m.proxies_node_inspector_error())
})

test('proxy group page wires inspect button, context menu actions, and copy toast', async () => {
  writeClipboardMock.mockClear()

  const proxies: Proxies_Serialize = {
    global: null,
    groups: [
      {
        name: 'Alpha',
        type: 'Selector',
        all: ['HK-Edge-01'],
        now: 'HK-Edge-01',
        fixed: null,
        delayKey: '',
        expectedStatus: null,
        hidden: false,
        iconConfigured: false,
        capabilities: { select: true, clearFixed: true },
      },
    ],
    nodes: {
      'HK-Edge-01': sampleProxy,
    },
  }

  mockIPC(
    (command, args) => {
      const wire = args as { method: string; params: Record<string, unknown> }
      const method = command === 'call_rpc' ? wire.method : command

      if (method === 'get_proxies') return proxies
      if (method === 'get_app_settings') {
        return { default_latency_test: 'https://www.gstatic.com/generate_204' }
      }
      if (method === 'get_proxy_mode') {
        return { rule: true, global: false, direct: false }
      }
      if (method === 'get_storage_item') {
        return { value: null, revision: 0 }
      }
      if (method === 'get_clash_connections') {
        return []
      }
      if (method === 'inspect_proxy_node') {
        return sampleInspection
      }
      if (method === 'get_proxy_node_probes') {
        return { revision: 'rev-1', entries: [] }
      }
      throw new Error(`Unexpected IPC ${method}`)
    },
    { shouldMockEvents: true },
  )

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rpc = createRpcClient()

  const rootRoute = createRootRoute({
    component: () => (
      <AllPermissions>
        <NyanpasuQueryProvider
          rpc={rpc}
          queryClient={queryClient}
          kvPersistence="local"
          clashWsEnabled={false}
        >
          <BlockTaskProvider>
            <TooltipProvider>
              <SnackbarProvider>
                <ContextMenuProvider>
                  <ScrollArea className="h-[600px] w-[800px]">
                    <Outlet />
                  </ScrollArea>
                </ContextMenuProvider>
              </SnackbarProvider>
            </TooltipProvider>
          </BlockTaskProvider>
        </NyanpasuQueryProvider>
      </AllPermissions>
    ),
  })

  const mainRoute = createRoute({
    id: '/(main)',
    getParentRoute: () => rootRoute,
    component: Outlet,
  })
  const proxiesRoute = ProxiesRoute.update({
    id: '/main/proxies',
    path: '/main/proxies',
    getParentRoute: () => mainRoute,
    component: Outlet,
  } as never)
  const groupRoute = GroupRoute.update({
    id: '/group/$name',
    path: '/group/$name',
    getParentRoute: () => proxiesRoute,
  } as never)

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      mainRoute.addChildren([
        (proxiesRoute as unknown as typeof mainRoute).addChildren([
          groupRoute as never,
        ]),
      ]),
    ]),
    history: createMemoryHistory({
      initialEntries: ['/main/proxies/group/Alpha'],
    }),
  })

  await render(<RouterProvider router={router} />)

  await expect
    .element(page.getByText('HK-Edge-01', { exact: true }))
    .toBeVisible()

  // Right-click node -> copy node name -> toast shown
  await userEvent.click(
    page.getByText('HK-Edge-01', { exact: true }).element(),
    {
      button: 'right',
      force: true,
    },
  )
  await expect.element(page.getByRole('menu')).toBeVisible()
  await userEvent.click(
    page.getByRole('menuitem', { name: m.proxies_node_action_copy_name() }),
  )
  await expect.poll(() => writeClipboardMock).toHaveBeenCalledWith('HK-Edge-01')
  await expect
    .poll(() => document.querySelector('[data-slot="snackbar"]')?.textContent)
    .toContain(m.proxies_node_action_copied())

  // Right-click node -> inspect -> opens dialog
  await userEvent.click(
    page.getByText('HK-Edge-01', { exact: true }).element(),
    {
      button: 'right',
      force: true,
    },
  )
  await expect.element(page.getByRole('menu')).toBeVisible()
  await userEvent.click(
    page.getByRole('menuitem', { name: m.proxies_node_action_inspect() }),
  )
  await expect
    .element(page.getByText('203.0.113.42', { exact: true }))
    .toBeVisible()
})
