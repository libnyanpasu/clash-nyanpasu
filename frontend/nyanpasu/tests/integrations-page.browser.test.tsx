import type { ReactNode } from 'react'
import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  createTestRpc,
  rpcWrapper,
  type RpcHandler,
} from '../../query/tests/rpc-test-utils'
import { Route } from '../src/pages/(main)/main/settings/nyanpasu/integrations'
import CliSection from '../src/pages/(main)/main/settings/nyanpasu/integrations/_modules/cli-section'
import HttpSection from '../src/pages/(main)/main/settings/nyanpasu/integrations/_modules/http-section'
import { AllPermissions, withPermissions } from './all-permissions'

const dialogs = vi.hoisted(() => ({
  message: vi.fn(async () => undefined),
  copy: vi.fn(async () => undefined),
}))
vi.mock('@/utils/notification', () => ({
  ask: vi.fn(async () => true),
  message: dialogs.message,
}))
vi.mock('@/utils/clipboard', () => ({ writeClipboardText: dialogs.copy }))
vi.mock('@/components/page-title', () => ({ PageTitle: () => null }))

const installed = {
  link: '/home/u/.local/bin/nyanpasu-cli',
  target: '/Applications/Clash Nyanpasu.app/Contents/MacOS/nyanpasu-cli',
  already_linked: false,
  on_path: true,
  system_command:
    "sudo ln -sf '/Applications/Clash Nyanpasu.app/Contents/MacOS/nyanpasu-cli' /usr/local/bin/nyanpasu-cli",
}

const httpOff = {
  enabled: false,
  url: null,
  port: null,
  tls: null,
  fault: null,
}
const httpOn = {
  enabled: true,
  url: 'http://127.0.0.1:38457/',
  port: 38457,
  tls: null,
  fault: null,
}

const committed = {
  status: 'committed',
  value: null,
  commits: [],
  notifications_pending: false,
}

const http = { enabled: true, port: 38457, listen: 'local' }

const macos: PlatformInfo = { surface: 'desktop', clientOs: 'macos' }
const linux: PlatformInfo = { surface: 'desktop', clientOs: 'linux' }
const windows: PlatformInfo = { surface: 'desktop', clientOs: 'windows' }
const browser: PlatformInfo = { surface: 'browser', clientOs: 'windows' }

async function mount(
  onTestFinished: TestContext['onTestFinished'],
  ui: ReactNode,
  {
    platform = windows,
    handlers = {},
    appImage = false,
    wrapper = AllPermissions,
  }: {
    platform?: PlatformInfo
    handlers?: Record<string, RpcHandler>
    appImage?: boolean
    wrapper?: typeof AllPermissions
  } = {},
) {
  const state = { localSocket: false }
  const saved = vi.fn()
  const testRpc = createTestRpc({
    is_appimage: () => appImage,
    install_cli: () => installed,
    get_app_settings: () => ({
      remote_access: { http, local_socket: { enabled: state.localSocket } },
    }),
    get_local_socket_status: () => ({
      enabled: state.localSocket,
      endpoint: state.localSocket ? '\\\\.\\pipe\\nyanpasu-rpc' : null,
      fault: null,
    }),
    set_remote_access: (params) => {
      saved(params)
      state.localSocket = (
        params?.config as { local_socket: { enabled: boolean } }
      ).local_socket.enabled
      return committed
    },
    get_http_server_status: () => httpOn,
    list_remote_access_tokens: () => [{ id: 'a' }, { id: 'b' }],
    get_clash_info: () => ({ server: '127.0.0.1:17650' }),
    ...handlers,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const Wrapper = rpcWrapper(testRpc.rpc, client)
  // The rows link to other settings pages, which needs a router.
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <>{ui}</> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const view = await render(
    <PlatformProvider platform={platform}>
      <Wrapper>
        <RouterProvider router={router} />
      </Wrapper>
    </PlatformProvider>,
    { wrapper },
  )
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
    testRpc.rpc.dispose()
    vi.clearAllMocks()
  })

  return { view, testRpc, saved }
}

type View = Awaited<ReturnType<typeof render>>

const installButton = (view: View) =>
  view.getByRole('button', { name: m.settings_integrations_cli_install() })

const socketSwitch = (view: View) =>
  view.getByRole('switch', {
    name: m.settings_integrations_local_socket_title(),
  })

test('the macOS app links the tool and offers the system-wide command', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, <CliSection />, {
    platform: macos,
  })

  await installButton(view).click()

  await expect
    .element(
      view.getByText(
        m.settings_integrations_cli_installed({ link: installed.link }),
      ),
    )
    .toBeVisible()
  expect(testRpc.invoke).toHaveBeenCalledWith('install_cli', undefined)
  expect(installButton(view).query()).toBeNull()
  await expect.element(view.getByText(installed.system_command)).toBeVisible()
  expect(
    view.container.querySelector('[data-slot="integrations-cli-not-on-path"]'),
  ).toBeNull()

  const card = view.container.querySelector(
    '[data-slot="integrations-cli-path-card"]',
  ) as HTMLElement
  card.querySelector<HTMLButtonElement>('[data-slot="copy-button"]')!.click()
  await expect
    .poll(() => dialogs.copy.mock.calls.at(-1))
    .toEqual([installed.system_command])
})

test('a folder outside PATH is explained', async ({ onTestFinished }) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    platform: macos,
    handlers: { install_cli: () => ({ ...installed, on_path: false }) },
  })

  await installButton(view).click()

  await expect
    .element(
      view.getByText(
        m.settings_integrations_cli_not_on_path({ link: installed.link }),
      ),
    )
    .toBeVisible()
})

test('an AppImage offers the install and says the copy needs refreshing after updates', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    platform: linux,
    appImage: true,
  })

  await installButton(view).click()

  await expect
    .element(view.getByText(m.settings_integrations_cli_appimage()))
    .toBeVisible()
})

test('a refusal stays in the row and nothing claims success', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    platform: macos,
    handlers: {
      install_cli: () => {
        throw new Error('already exists and is not a link')
      },
    },
  })

  await installButton(view).click()

  await expect.element(view.getByRole('alert')).toBeVisible()
  await expect.element(installButton(view)).toBeVisible()
  expect(view.container.textContent).not.toContain(installed.link)
})

test('installers and packages already provide the tool, so nothing is offered', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    platform: linux,
  })

  await expect
    .element(view.getByText(m.settings_integrations_cli_bundled()))
    .toBeVisible()
  expect(installButton(view).query()).toBeNull()
  // The common commands are offered everywhere.
  await expect
    .element(view.getByText(m.settings_integrations_cli_quickstart_title()))
    .toBeVisible()
})

test('the connection switch writes only the local socket and keeps HTTP as it is', async ({
  onTestFinished,
}) => {
  const { view, saved } = await mount(onTestFinished, <CliSection />)
  const toggle = socketSwitch(view)

  await expect.element(toggle).toBeEnabled()
  await expect
    .element(view.getByText(m.settings_integrations_local_socket_off()))
    .toBeVisible()

  await toggle.click()

  await expect.element(toggle).toBeChecked()
  expect(saved).toHaveBeenLastCalledWith({
    config: { http, local_socket: { enabled: true } },
  })
  await expect
    .element(view.getByText(m.settings_integrations_local_socket_on()))
    .toBeVisible()

  await toggle.click()

  await expect.element(toggle).not.toBeChecked()
  expect(saved).toHaveBeenLastCalledWith({
    config: { http, local_socket: { enabled: false } },
  })
})

test('a listener that could not bind is reported while the switch stays on', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    handlers: {
      get_app_settings: () => ({
        remote_access: { http, local_socket: { enabled: true } },
      }),
      get_local_socket_status: () => ({
        enabled: true,
        endpoint: null,
        fault: 'bind_failed',
      }),
    },
  })

  await expect
    .element(view.getByText(m.settings_integrations_local_socket_fault()))
    .toBeVisible()
  await expect.element(socketSwitch(view)).toBeChecked()
})

test('a caller that may not administer remote access gets no switch', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, <CliSection />, {
    wrapper: withPermissions({ system: 'write', settings: 'read' }),
  })

  await expect
    .element(view.getByText(m.settings_integrations_cli_bundled()))
    .toBeVisible()
  expect(socketSwitch(view).query()).toBeNull()
  expect(testRpc.invoke).not.toHaveBeenCalledWith(
    'get_local_socket_status',
    expect.anything(),
  )
})

test('a running server shows its address, its tokens and a call example in a dialog', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <HttpSection />)

  await expect
    .element(
      view.getByText(
        m.settings_integrations_http_server_running({ url: httpOn.url }),
      ),
    )
    .toBeVisible()
  await expect
    .element(
      view.getByText(m.settings_integrations_http_tokens_count({ count: 2 })),
    )
    .toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_integrations_clash_api_description({
          address: '127.0.0.1:17650',
        }),
      ),
    )
    .toBeVisible()
  await expect
    .element(
      view.getByRole('link', {
        name: m.settings_integrations_clash_api_title(),
        exact: false,
      }),
    )
    .toHaveAttribute('href', '/main/settings/clash/control')
  await expect
    .element(
      view.getByRole('link', {
        name: m.settings_integrations_http_server_title(),
        exact: false,
      }),
    )
    .toHaveAttribute('href', '/main/settings/nyanpasu/remote-access')

  await view
    .getByRole('button', { name: m.settings_integrations_http_example_view() })
    .click()

  const command = [
    'curl -sS http://127.0.0.1:38457/bridge/rpc \\',
    '  -H "Authorization: Bearer $NYANPASU_TOKEN" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '{"method":"rpc_describe","params":{}}'`,
  ].join('\n')
  const dialog = view.getByRole('dialog')
  await expect
    .element(
      dialog.getByText(
        m.settings_integrations_http_example_dialog_description(),
      ),
    )
    .toBeVisible()
  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="integrations-rpc-example-command"]')
          ?.textContent,
    )
    .toBe(command)
  expect(
    document.querySelector('[data-slot="integrations-rpc-example-cacert"]'),
  ).toBeNull()

  await dialog.getByRole('button', { name: m.common_copy() }).click()
  await expect.poll(() => dialogs.copy.mock.calls.at(-1)).toEqual([command])
})

test('an HTTPS server adds the certificate authority to the example', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <HttpSection />, {
    handlers: {
      get_http_server_status: () => ({
        ...httpOn,
        url: 'https://127.0.0.1:38457/',
      }),
    },
  })

  await view
    .getByRole('button', { name: m.settings_integrations_http_example_view() })
    .click()

  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="integrations-rpc-example-command"]')
          ?.textContent,
    )
    .toContain('--cacert clash-nyanpasu-local-ca.crt')
  await expect
    .element(
      view.getByText(
        m.settings_integrations_http_example_cacert_note({
          file: 'clash-nyanpasu-local-ca.crt',
        }),
      ),
    )
    .toBeVisible()
})

test('a stopped server hides the example and says where to turn it on', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <HttpSection />, {
    handlers: {
      get_http_server_status: () => httpOff,
      list_remote_access_tokens: () => [],
    },
  })

  await expect
    .element(view.getByText(m.settings_integrations_http_server_off()))
    .toBeVisible()
  await expect
    .element(view.getByText(m.settings_integrations_http_tokens_none()))
    .toBeVisible()
  await expect
    .element(view.getByText(m.settings_integrations_http_public_api_note_off()))
    .toBeVisible()
  expect(
    view
      .getByRole('button', {
        name: m.settings_integrations_http_example_view(),
      })
      .query(),
  ).toBeNull()
})

test('the WebUI shows the server without tokens or links to the remote access page', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, <HttpSection />, {
    platform: browser,
  })

  await expect
    .element(view.getByText(m.settings_integrations_http_server_title()))
    .toBeVisible()
  expect(
    view
      .getByRole('link', {
        name: m.settings_integrations_http_server_title(),
        exact: false,
      })
      .query(),
  ).toBeNull()
  expect(
    view.getByText(m.settings_remote_access_tokens_title()).query(),
  ).toBeNull()
  expect(testRpc.invoke).not.toHaveBeenCalledWith(
    'list_remote_access_tokens',
    expect.anything(),
  )

  await view
    .getByRole('button', { name: m.settings_integrations_http_example_view() })
    .click()

  // The browser reaches the server where it loaded the page, not at the host's loopback.
  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="integrations-rpc-example-command"]')
          ?.textContent,
    )
    .toContain(`curl -sS ${window.location.origin}/bridge/rpc`)
})

test('the page shows the tool on the desktop alone', async ({
  onTestFinished,
}) => {
  const Page = Route.options.component!

  const desktop = await mount(onTestFinished, <Page />)
  await expect.element(socketSwitch(desktop.view)).toBeVisible()
  await expect
    .element(desktop.view.getByText(m.settings_integrations_http_label()))
    .toBeVisible()
  await desktop.view.unmount()

  const web = await mount(onTestFinished, <Page />, { platform: browser })
  await expect
    .element(web.view.getByText(m.settings_integrations_http_label()))
    .toBeVisible()
  expect(
    web.view.getByText(m.settings_integrations_cli_label()).query(),
  ).toBeNull()
  expect(web.testRpc.invoke).not.toHaveBeenCalledWith(
    'get_local_socket_status',
    expect.anything(),
  )
})
