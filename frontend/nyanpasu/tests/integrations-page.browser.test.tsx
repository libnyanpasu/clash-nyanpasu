import type { ReactNode } from 'react'
import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import type { Bridge, PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { RpcFailure } from '@nyanpasu/rpc'
import type {
  AgentSkillState,
  CliPathReport,
  CoreAgentSkill,
  SkillAgent,
} from '@nyanpasu/rpc/types'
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
import AgentSection from '../src/pages/(main)/main/settings/nyanpasu/integrations/_modules/agent-section'
import CliSection from '../src/pages/(main)/main/settings/nyanpasu/integrations/_modules/cli-section'
import HttpSection from '../src/pages/(main)/main/settings/nyanpasu/integrations/_modules/http-section'
import {
  AllPermissions,
  LuciPermissions,
  withPermissions,
} from './all-permissions'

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

const SKILL = 'C:\\Program Files\\Clash Nyanpasu\\skills\\nyanpasu-cli'

const onPath: CliPathReport = {
  executable: 'C:\\Program Files\\Clash Nyanpasu\\nyanpasu-cli.exe',
  state: 'on_path',
  link: null,
  on_path: true,
  path_command: null,
  system_command: null,
}

const windowsPath =
  "[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path', 'User') + ';C:\\Program Files\\Clash Nyanpasu', 'User')"

// Neither persisted Windows PATH contains the app directory.
const windowsNotOnPath: CliPathReport = {
  ...onPath,
  state: 'not_installed',
  on_path: false,
  path_command: windowsPath,
}

const macosExecutable =
  '/Applications/Clash Nyanpasu.app/Contents/MacOS/nyanpasu-cli'
const macosLink = '/Users/u/.local/bin/nyanpasu-cli'
const systemCommand = `sudo ln -sf '${macosExecutable}' /usr/local/bin/nyanpasu-cli`

// The macOS app before the user installs the tool; the app cannot see the terminal's PATH.
const macosNotLinked: CliPathReport = {
  executable: macosExecutable,
  state: 'not_installed',
  link: macosLink,
  on_path: null,
  path_command: `export PATH='/Users/u/.local/bin':"$PATH"`,
  system_command: systemCommand,
}
const macosLinked: CliPathReport = { ...macosNotLinked, state: 'linked' }

const AGENTS: SkillAgent[] = ['claude', 'codex', 'agents']

const agentReport = (
  agent: SkillAgent,
  state: AgentSkillState,
  target: string | null = null,
) => ({
  agent,
  directory: `C:\\Users\\u\\.${agent}\\skills\\nyanpasu-cli`,
  state,
  target,
})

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
    bridge,
    handlers = {},
    appImage = false,
    wrapper = AllPermissions,
    initial = {},
    coreSkills = [],
  }: {
    platform?: PlatformInfo
    bridge?: Bridge
    handlers?: Record<string, RpcHandler>
    appImage?: boolean
    wrapper?: typeof AllPermissions
    initial?: {
      localSocket?: boolean
      cli?: CliPathReport
      agents?: ReturnType<typeof agentReport>[]
    }
    coreSkills?: CoreAgentSkill[]
  } = {},
) {
  const state = {
    localSocket: false,
    cli: windowsNotOnPath,
    agents: AGENTS.map((agent) => agentReport(agent, 'not_installed')),
    ...initial,
  }
  const saved = vi.fn()
  const testRpc = createTestRpc({
    is_appimage: () => appImage,
    get_cli_integration: () => ({
      cli: state.cli,
      skill: { skill: SKILL, digest: 'sha256:ab', agents: state.agents },
    }),
    // The CLI links the tool or the skill; the page learns the result from the next report.
    set_cli_user_path: (params) => {
      state.cli = params?.enabled
        ? { ...onPath, state: 'user_path' }
        : windowsNotOnPath
    },
    install_cli: () => {
      state.cli = { ...state.cli, state: 'linked' }
      return {}
    },
    install_agent_skill: (params) => {
      const { agent } = params as { agent: SkillAgent }
      state.agents = state.agents.map((report) =>
        report.agent === agent ? agentReport(agent, 'linked') : report,
      )
      return { agent, directory: '', outcome: 'linked' }
    },
    get_core_agent_skills: () => coreSkills,
    get_app_settings: () => ({
      core: 'mihomo',
      enable_service_mode: false,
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
    <PlatformProvider platform={platform} bridge={bridge}>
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

const cliRow = (view: View) =>
  view.container.querySelector('[data-slot="integrations-cli-tool"]')

test('a tool already on PATH shows where it is and offers nothing', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    initial: { cli: onPath },
  })

  await expect
    .element(
      view.getByText(
        m.settings_integrations_cli_on_path({ path: onPath.executable }),
      ),
    )
    .toBeVisible()
  expect(cliRow(view)!.querySelector('button')).toBeNull()
  expect(
    view.container.querySelector('[data-slot="integrations-cli-path-card"]'),
  ).toBeNull()
})

test('Windows edits only the user PATH on request and refreshes after each change', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, <CliSection />)
  const add = view.getByRole('button', {
    name: m.settings_integrations_cli_add_to_path_title(),
  })
  const remove = view.getByRole('button', {
    name: m.settings_integrations_cli_remove_path(),
  })

  await expect.element(add).toBeEnabled()
  expect(testRpc.invoke).not.toHaveBeenCalledWith(
    'set_cli_user_path',
    expect.anything(),
  )
  await add.click()
  await expect.element(remove).toBeEnabled()
  await expect
    .element(view.getByText(m.settings_integrations_cli_restart_terminal()))
    .toHaveAttribute('role', 'status')
  expect(testRpc.invoke).toHaveBeenCalledWith('set_cli_user_path', {
    enabled: true,
  })
  expect(
    view.getByText(m.settings_integrations_cli_manual_path()).query(),
  ).toBeNull()

  await remove.click()
  await expect.element(add).toBeEnabled()
  expect(testRpc.invoke).toHaveBeenCalledWith('set_cli_user_path', {
    enabled: false,
  })
})

test('Windows user PATH respects read-only access', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    wrapper: withPermissions({ system: 'read', settings: 'read' }),
  })
  await expect
    .element(
      view.getByRole('button', {
        name: m.settings_integrations_cli_add_to_path_title(),
      }),
    )
    .toBeDisabled()
})

test('Windows keeps manual setup available when automatic editing fails', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    handlers: {
      set_cli_user_path: () => {
        throw new RpcFailure('set_cli_user_path', {
          kind: 'forbidden',
          message: 'denied',
        })
      },
    },
  })
  const add = view.getByRole('button', {
    name: m.settings_integrations_cli_add_to_path_title(),
  })
  await add.click()
  await expect
    .element(view.getByRole('alert'))
    .toHaveTextContent(
      m.settings_integrations_cli_path_failed({ error: 'denied' }),
    )
  await expect.element(add).toBeEnabled()
  await expect
    .element(
      view.getByRole('button', {
        name: m.settings_integrations_cli_manual_path(),
      }),
    )
    .toBeEnabled()
})

test('Windows hides the PowerShell command until manual setup is expanded', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />)

  await expect
    .element(view.getByText(m.settings_integrations_cli_not_on_path_windows()))
    .toBeVisible()
  const manual = view.getByRole('button', {
    name: m.settings_integrations_cli_manual_path(),
  })
  await expect.element(manual).toHaveAttribute('aria-expanded', 'false')
  expect(view.getByText(windowsPath).query()).toBeNull()
  await manual.click()
  await expect.element(manual).toHaveAttribute('aria-expanded', 'true')
  await expect.element(view.getByText(windowsPath)).toBeVisible()

  const card = view.container.querySelector(
    '[data-slot="integrations-cli-path-card"]',
  ) as HTMLElement
  expect(card.textContent).toContain(windowsPath)
  card.querySelector<HTMLButtonElement>('[data-slot="copy-button"]')!.click()
  await expect.poll(() => dialogs.copy.mock.calls.at(-1)).toEqual([windowsPath])
})

test('the macOS app links the tool, then offers PATH and the system-wide command', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, <CliSection />, {
    platform: macos,
    initial: { cli: macosNotLinked },
  })

  await expect
    .element(view.getByText(m.settings_integrations_cli_not_linked()))
    .toBeVisible()
  await installButton(view).click()

  await expect
    .element(
      view.getByText(m.settings_integrations_cli_linked({ link: macosLink })),
    )
    .toBeVisible()
  expect(testRpc.invoke).toHaveBeenCalledWith('install_cli', undefined)
  expect(installButton(view).query()).toBeNull()
  await view
    .getByRole('button', { name: m.settings_integrations_cli_manual_path() })
    .click()
  // A Finder-started app cannot see the terminal's PATH, so it says so instead of warning.
  await expect
    .element(view.getByText(m.settings_integrations_cli_path_unknown()))
    .toBeVisible()
  await expect.element(view.getByText(systemCommand)).toBeVisible()

  const card = view.container.querySelector(
    '[data-slot="integrations-cli-system-card"]',
  ) as HTMLElement
  card.querySelector<HTMLButtonElement>('[data-slot="copy-button"]')!.click()
  await expect
    .poll(() => dialogs.copy.mock.calls.at(-1))
    .toEqual([systemCommand])
})

test('a link outside PATH is explained, and none is needed once it is on PATH', async ({
  onTestFinished,
}) => {
  const outside = await mount(onTestFinished, <CliSection />, {
    platform: linux,
    appImage: true,
    initial: { cli: { ...macosLinked, on_path: false } },
  })
  await outside.view
    .getByRole('button', { name: m.settings_integrations_cli_manual_path() })
    .click()
  await expect
    .element(
      outside.view.getByText(
        m.settings_integrations_cli_not_on_path({ link: macosLink }),
      ),
    )
    .toBeVisible()
  await outside.view.unmount()

  const inside = await mount(onTestFinished, <CliSection />, {
    platform: linux,
    appImage: true,
    initial: { cli: { ...macosLinked, on_path: true } },
  })
  await expect
    .element(
      inside.view.getByText(
        m.settings_integrations_cli_linked({ link: macosLink }),
      ),
    )
    .toBeVisible()
  expect(
    inside.view.container.querySelector(
      '[data-slot="integrations-cli-path-card"]',
    ),
  ).toBeNull()
})

test('a stale link offers a reinstall and a conflict offers nothing', async ({
  onTestFinished,
}) => {
  const stale = await mount(onTestFinished, <CliSection />, {
    platform: macos,
    initial: { cli: { ...macosNotLinked, state: 'stale' } },
  })
  await expect
    .element(stale.view.getByText(m.settings_integrations_cli_stale()))
    .toBeVisible()
  await stale.view
    .getByRole('button', { name: m.settings_integrations_cli_reinstall() })
    .click()
  expect(stale.testRpc.invoke).toHaveBeenCalledWith('install_cli', undefined)
  await stale.view.unmount()

  const conflict = await mount(onTestFinished, <CliSection />, {
    platform: macos,
    initial: { cli: { ...macosNotLinked, state: 'conflict' } },
  })
  await expect
    .element(
      conflict.view.getByText(
        m.settings_integrations_cli_conflict({ link: macosLink }),
      ),
    )
    .toBeVisible()
  expect(cliRow(conflict.view)!.querySelector('button')).toBeNull()
})

test('a refusal stays in the row and nothing claims success', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    platform: macos,
    initial: { cli: macosNotLinked },
    handlers: {
      install_cli: () => {
        throw new Error('already exists and is not a link')
      },
    },
  })

  await installButton(view).click()

  await expect.element(view.getByRole('alert')).toBeVisible()
  await expect
    .element(
      view.getByRole('button', { name: m.settings_integrations_cli_retry() }),
    )
    .toBeVisible()
  expect(
    view
      .getByText(m.settings_integrations_cli_linked({ link: macosLink }))
      .query(),
  ).toBeNull()
})

test('packages provide the tool, so a Linux install outside PATH offers nothing', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    platform: linux,
    initial: { cli: { ...macosNotLinked, path_command: null } },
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

test('a caller that may only read sees the install button disabled', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <CliSection />, {
    platform: macos,
    initial: { cli: macosNotLinked },
    wrapper: withPermissions({ system: 'read', settings: 'read' }),
  })

  await expect.element(installButton(view)).toBeDisabled()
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
    .element(view.getByText(m.settings_integrations_cli_not_on_path_windows()))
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
  // Plain HTTP has no revocation check, but the line breaks still need a POSIX shell.
  await expect
    .element(
      dialog.getByText(m.settings_integrations_http_example_shell_note()),
    )
    .toBeVisible()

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

test.for([
  { name: 'Windows', platform: windows, windows: true },
  { name: 'macOS', platform: macos, windows: false },
])(
  'the HTTPS example on $name fits its curl and shell',
  async ({ platform, windows: isWindows }, { onTestFinished }) => {
    const { view } = await mount(onTestFinished, <HttpSection />, {
      platform,
      handlers: {
        get_http_server_status: () => ({
          ...httpOn,
          url: 'https://127.0.0.1:38457/',
        }),
      },
    })

    await view
      .getByRole('button', {
        name: m.settings_integrations_http_example_view(),
      })
      .click()

    await expect
      .poll(
        () =>
          document.querySelector(
            '[data-slot="integrations-rpc-example-command"]',
          )?.textContent,
      )
      .toContain('--cacert clash-nyanpasu-local-ca.crt')
    const command = document.querySelector(
      '[data-slot="integrations-rpc-example-command"]',
    )?.textContent
    // Windows curl cannot check the revocation of the app's own authority.
    expect(command?.includes('  --ssl-no-revoke \\\n')).toBe(isWindows)
    expect(
      document.querySelector('[data-slot="integrations-rpc-example-shell"]')
        ?.textContent ?? null,
    ).toBe(isWindows ? m.settings_integrations_http_example_shell_note() : null)
  },
)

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
    wrapper: withPermissions({ system: 'read', settings: 'read' }),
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
  // The browser's own computer runs Windows, so it gets the shell note too.
  await expect
    .element(view.getByText(m.settings_integrations_http_example_shell_note()))
    .toBeVisible()
})

test('the desktop page writes to this computer and the WebUI only gives commands', async ({
  onTestFinished,
}) => {
  const Page = Route.options.component!

  const desktop = await mount(onTestFinished, <Page />)
  await expect.element(socketSwitch(desktop.view)).toBeVisible()
  await expect
    .element(desktop.view.getByText(m.settings_integrations_agent_label()))
    .toBeVisible()
  await expect
    .element(desktop.view.getByText(m.settings_integrations_http_label()))
    .toBeVisible()
  expect(
    desktop.view
      .getByText(m.settings_integrations_remote_connect_title())
      .query(),
  ).toBeNull()
  await desktop.view.unmount()

  const web = await mount(onTestFinished, <Page />, { platform: browser })
  await expect
    .element(web.view.getByText(m.settings_integrations_remote_connect_title()))
    .toBeVisible()
  await expect
    .element(web.view.getByText(m.settings_integrations_manual_skill_title()))
    .toBeVisible()
  await expect
    .element(web.view.getByText(m.settings_integrations_mcp_planned()))
    .toBeVisible()
  await expect
    .element(web.view.getByText(m.settings_integrations_http_label()))
    .toBeVisible()
  // Nothing that writes to the host: no switch, no install, no agent rows.
  expect(web.view.getByRole('switch').query()).toBeNull()
  for (const name of [
    m.settings_integrations_cli_install(),
    m.settings_integrations_agent_install(),
  ]) {
    expect(web.view.getByRole('button', { name }).query()).toBeNull()
  }
  for (const method of [
    'get_local_socket_status',
    'get_cli_integration',
    'get_core_agent_skills',
  ]) {
    expect(web.testRpc.invoke).not.toHaveBeenCalledWith(
      method,
      expect.anything(),
    )
  }
})

const commandOf = (view: View, slot: string) =>
  view.container.querySelector(
    `[data-slot="${slot}"] [data-slot="command-card-code"]`,
  )?.textContent

test('the WebUI connects the CLI at the page origin with the token on stdin', async ({
  onTestFinished,
}) => {
  const Page = Route.options.component!
  const { view } = await mount(onTestFinished, <Page />, { platform: browser })

  const command = [
    'nyanpasu-cli context add home \\',
    `  --url ${window.location.origin} \\`,
    '  --token-stdin',
  ].join('\n')
  await expect
    .poll(() => commandOf(view, 'integrations-remote-connect-card'))
    .toBe(command)
  expect(commandOf(view, 'integrations-manual-skill-card')).toBe(
    'nyanpasu-cli skill install --agent claude',
  )

  const card = view.container.querySelector(
    '[data-slot="integrations-remote-connect-card"]',
  ) as HTMLElement
  card.querySelector<HTMLButtonElement>('[data-slot="copy-button"]')!.click()
  await expect.poll(() => dialogs.copy.mock.calls.at(-1)).toEqual([command])
})

test('a LuCI dialog names the router server, never LuCI, and manages its tokens', async ({
  onTestFinished,
}) => {
  const Page = Route.options.component!
  const luci = (listen: string) =>
    mount(onTestFinished, <Page />, {
      platform: { ...browser, backendHost: 'openwrt' },
      bridge: 'luci',
      wrapper: LuciPermissions,
      handlers: {
        get_http_server_status: () => ({
          ...httpOn,
          url: 'https://127.0.0.1:7899/',
          port: 7899,
        }),
        get_app_settings: () => ({
          remote_access: { http: { enabled: true, port: 7899, listen } },
        }),
      },
    })

  const lan = await luci('lan')
  const origin = `https://${window.location.hostname}:7899`
  await expect
    .poll(() => commandOf(lan.view, 'integrations-remote-connect-card'))
    .toContain(`--url ${origin} `)
  await expect
    .element(
      lan.view.getByText(
        m.settings_integrations_http_server_running({ url: origin }),
      ),
    )
    .toBeVisible()
  await expect
    .element(
      lan.view.getByRole('link', {
        name: m.settings_remote_access_tokens_title(),
        exact: false,
      }),
    )
    .toHaveAttribute('href', '/main/settings/nyanpasu/remote-access')
  await lan.view.unmount()

  // Nothing outside the router reaches a server that listens locally.
  const local = await luci('local')
  await expect
    .element(local.view.getByText(m.settings_integrations_http_label()))
    .toBeVisible()
  expect(
    commandOf(local.view, 'integrations-remote-connect-card'),
  ).toBeUndefined()
})

test('over HTTPS the WebUI pins the certificate authority', async ({
  onTestFinished,
}) => {
  const Page = Route.options.component!
  const fingerprint = '3F:A1:00:9C'
  const { view } = await mount(onTestFinished, <Page />, {
    platform: browser,
    handlers: {
      get_http_server_status: () => ({
        ...httpOn,
        url: 'https://127.0.0.1:38457/',
        tls: { fingerprint, not_after_ms: 0 },
      }),
    },
  })

  await expect
    .poll(() => commandOf(view, 'integrations-remote-connect-card'))
    .toContain(`  --fingerprint ${fingerprint} \\\n  --token-stdin`)
})

const agentRow = (view: View, agent: SkillAgent) =>
  view.container.querySelector<HTMLElement>(
    `[data-slot="integrations-agent-skill"][data-agent="${agent}"]`,
  )

const STATES: {
  state: AgentSkillState
  target?: string
  description: () => string
  button?: () => string
  force?: boolean
}[] = [
  {
    state: 'not_installed',
    description: () =>
      m.settings_integrations_agent_not_installed({
        folder: '~/.codex/skills',
      }),
    button: () => m.settings_integrations_agent_install(),
    force: false,
  },
  {
    state: 'linked',
    description: () => m.settings_integrations_agent_linked(),
  },
  {
    state: 'copy_current',
    description: () => m.settings_integrations_agent_copy_current(),
  },
  {
    state: 'copy_stale',
    description: () => m.settings_integrations_agent_copy_stale(),
    button: () => m.settings_integrations_agent_refresh(),
    force: false,
  },
  {
    state: 'dangling',
    description: () => m.settings_integrations_agent_dangling(),
    button: () => m.settings_integrations_agent_repair(),
    force: false,
  },
  {
    state: 'linked_elsewhere',
    target: 'D:\\old\\skills\\nyanpasu-cli',
    description: () =>
      m.settings_integrations_agent_linked_elsewhere({
        target: 'D:\\old\\skills\\nyanpasu-cli',
      }),
    button: () => m.settings_integrations_agent_repair(),
    // Only the explicit repair replaces a link the user made to another folder.
    force: true,
  },
  {
    state: 'conflict',
    description: () =>
      m.settings_integrations_agent_conflict({
        directory: agentReport('codex', 'conflict').directory,
      }),
  },
]

test.for(STATES)(
  'an agent whose skill is $state shows its state and the one action that fixes it',
  async ({ state, target, description, button, force }, { onTestFinished }) => {
    const { view, testRpc } = await mount(onTestFinished, <AgentSection />, {
      initial: {
        agents: [
          agentReport('claude', 'linked'),
          agentReport('codex', state, target ?? null),
          agentReport('agents', 'linked'),
        ],
      },
    })

    // The other rows may share the description, so it is read from this agent's row.
    await expect
      .poll(() => agentRow(view, 'codex')?.textContent)
      .toContain(description())
    const row = agentRow(view, 'codex')!
    expect(row.textContent).toContain('Codex')

    if (!button) {
      expect(row.querySelector('button')).toBeNull()
      if (state !== 'conflict') {
        expect(
          row.querySelector(
            `[aria-label="${m.settings_integrations_agent_installed()}"]`,
          ),
        ).not.toBeNull()
      }
      return
    }

    row.querySelector('button')!.click()

    await expect
      .poll(() =>
        testRpc.invoke.mock.calls.find(
          ([name]) => name === 'install_agent_skill',
        ),
      )
      .toEqual(['install_agent_skill', { agent: 'codex', force }])
    await expect
      .poll(() => agentRow(view, 'codex')?.textContent)
      .toContain(m.settings_integrations_agent_linked())
    expect(dialogs.message).not.toHaveBeenCalled()
  },
)

test('a failed skill install stays in the row with a retry', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <AgentSection />, {
    handlers: {
      install_agent_skill: () => {
        throw new Error('the folder exists and is not a link')
      },
    },
  })

  await view
    .getByRole('button', { name: m.settings_integrations_agent_install() })
    .first()
    .click()

  await expect.element(view.getByRole('alert')).toBeVisible()
  await expect
    .element(
      view.getByRole('button', { name: m.settings_integrations_agent_retry() }),
    )
    .toBeVisible()
  expect(dialogs.message).not.toHaveBeenCalled()
})

test('a caller that may only read cannot install a skill', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <AgentSection />, {
    wrapper: withPermissions({ system: 'read', settings: 'read' }),
  })

  await expect
    .element(
      view
        .getByRole('button', { name: m.settings_integrations_agent_install() })
        .first(),
    )
    .toBeDisabled()
})

test('the section gives other agents a prompt with the bundled skill and says MCP is planned', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, <AgentSection />)

  const prompt = m.settings_integrations_agent_prompt({ path: SKILL })
  await expect.element(view.getByText(prompt)).toBeVisible()
  await expect
    .element(view.getByText(m.settings_integrations_mcp_planned()))
    .toBeVisible()

  const card = view.container.querySelector(
    '[data-slot="integrations-agent-prompt"]',
  ) as HTMLElement
  card.querySelector<HTMLButtonElement>('[data-slot="copy-button"]')!.click()
  await expect.poll(() => dialogs.copy.mock.calls.at(-1)).toEqual([prompt])
})

test('the core skill card appears only while the current core ships one', async ({
  onTestFinished,
}) => {
  const none = await mount(onTestFinished, <AgentSection />)
  await expect
    .element(none.view.getByText(m.settings_integrations_mcp_planned()))
    .toBeVisible()
  expect(
    none.view.container.querySelector('[data-slot="core-agent-skill-card"]'),
  ).toBeNull()
  await none.view.unmount()

  const meow: CoreAgentSkill = {
    name: 'meow-cli',
    dir: '/home/u/.local/share/clash-nyanpasu/cores/meow/skills/meow-cli',
    installed: true,
  }
  const shipped = await mount(onTestFinished, <AgentSection />, {
    coreSkills: [meow],
  })
  await expect
    .element(
      shipped.view.getByText(
        m.settings_integrations_core_skill_prompt({ path: meow.dir }),
      ),
    )
    .toBeVisible()
})

test('installed skills with the connection off point back to the switch', async ({
  onTestFinished,
}) => {
  const off = await mount(onTestFinished, <AgentSection />)
  await expect
    .element(off.view.getByText(m.settings_integrations_agent_connection_off()))
    .toBeVisible()
  await off.view.unmount()

  const on = await mount(onTestFinished, <AgentSection />, {
    initial: { localSocket: true },
  })
  await expect
    .element(on.view.getByText(m.settings_integrations_mcp_planned()))
    .toBeVisible()
  expect(
    on.view.getByText(m.settings_integrations_agent_connection_off()).query(),
  ).toBeNull()
})
