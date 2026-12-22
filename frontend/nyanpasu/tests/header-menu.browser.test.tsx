import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { CapabilitiesProvider } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { PlatformProvider } from '@nyanpasu/platform/react'
import HeaderMenu, {
  HeaderTitleMenu,
} from '../src/pages/(main)/_modules/header-menu'
import { AllPermissions, LuciPermissions } from './all-permissions'
import { DEFAULT_TEST_CAPABILITIES } from './query-provider'

const fakes = vi.hoisted(() => ({
  setThemeMode: vi.fn(),
  executeSystemProxy: vi.fn(),
  executeTransparentProxy: vi.fn(),
  openWiki: vi.fn(),
  openIssueReport: vi.fn(),
  openRepositoryIssues: vi.fn(),
  collectLogs: vi.fn(),
}))

vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => ({ hasNewVersion: true, isReady: false }),
}))
vi.mock('@/components/providers/language-provider', () => ({
  useLanguage: () => ({ language: 'en', setLanguage: vi.fn() }),
}))
vi.mock('@/components/providers/theme-provider', () => ({
  useExperimentalThemeContext: () => ({
    themeMode: 'light',
    setThemeMode: fakes.setThemeMode,
  }),
}))
vi.mock('@/hooks/use-proxy-settings', () => ({
  useSystemProxy: () => ({
    visible: true,
    isActive: false,
    isPending: false,
    execute: fakes.executeSystemProxy,
  }),
  useTunMode: () => ({ isActive: false, isPending: false, execute: vi.fn() }),
  useTransparentProxy: () => ({
    visible: true,
    disabled: false,
    isActive: false,
    isPending: false,
    execute: fakes.executeTransparentProxy,
  }),
}))
vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useProxyMode: () => ({
    value: { global: false, direct: false, rule: true, script: false },
    upsert: vi.fn(),
  }),
  useLogoEasterEgg: () => ({ query: { data: 'christmas_hat' } }),
}))
vi.mock('@/services/rpc', () => ({ rpc: { collectLogs: fakes.collectLogs } }))
vi.mock('../src/pages/(main)/_modules/help-links', () => ({
  openWiki: fakes.openWiki,
  openIssueReport: fakes.openIssueReport,
  openRepositoryIssues: fakes.openRepositoryIssues,
}))
vi.mock('../src/pages/(main)/main/profiles/$type/index', () => ({
  Action: { ImportLocalProfile: 'import-local-profile' },
}))
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...original,
    Link: ({
      to,
      children,
      ...props
    }: React.ComponentProps<'a'> & { to: string }) => (
      <a href={to} {...props}>
        {children}
      </a>
    ),
  }
})

test('top-level arrows switch menus and Escape returns focus to the active trigger', async () => {
  await render(<HeaderMenu />, { wrapper: AllPermissions })

  const file = page.getByRole('menuitem', {
    name: m.header_file_action_title(),
  })
  const settings = page.getByRole('menuitem', {
    name: m.header_settings_action_title(),
  })

  await file.click()
  await userEvent.keyboard('{ArrowRight}')
  await expect.element(settings).toHaveAttribute('aria-expanded', 'true')
  await userEvent.keyboard('{Escape}')
  await expect.element(settings).toHaveFocus()
})

test('settings menu options call the theme and system proxy handlers', async () => {
  await render(<HeaderMenu />, { wrapper: AllPermissions })

  await page
    .getByRole('menuitem', { name: m.header_settings_action_title() })
    .click()
  await page
    .getByRole('menuitem', { name: m.header_settings_action_theme_mode() })
    .click()
  await page
    .getByRole('menuitemradio', {
      name: m.settings_user_interface_theme_mode_dark(),
    })
    .click()
  expect(fakes.setThemeMode).toHaveBeenCalledWith('dark')

  await page
    .getByRole('menuitem', { name: m.header_settings_action_title() })
    .click()
  await page
    .getByRole('menuitem', {
      name: m.header_settings_action_proxy_settings(),
    })
    .click()
  await page
    .getByRole('menuitemcheckbox', {
      name: m.settings_system_proxy_system_proxy_label(),
    })
    .click()
  expect(fakes.executeSystemProxy).toHaveBeenCalledOnce()
})

test('a router offers no system proxy or TUN switch in the settings menu', async () => {
  await render(
    <PlatformProvider
      platform={{
        surface: 'browser',
        clientOs: 'linux',
        backendHost: 'openwrt',
      }}
      bridge="luci"
    >
      <HeaderMenu />
    </PlatformProvider>,
    { wrapper: LuciPermissions },
  )

  await page
    .getByRole('menuitem', { name: m.header_settings_action_title() })
    .click()
  await page
    .getByRole('menuitem', { name: m.header_settings_action_proxy_settings() })
    .click()
  await expect
    .poll(() => document.querySelectorAll('[role="menu"]').length)
    .toBeGreaterThan(1)
  for (const name of [
    m.settings_system_proxy_system_proxy_label(),
    m.settings_system_proxy_tun_mode_label(),
  ]) {
    expect(page.getByRole('menuitemcheckbox', { name }).query()).toBeNull()
  }
})

test('the settings menu exposes transparent capture', async () => {
  await render(<HeaderMenu />, { wrapper: AllPermissions })
  await page
    .getByRole('menuitem', { name: m.header_settings_action_title() })
    .click()
  await page
    .getByRole('menuitem', { name: m.header_settings_action_proxy_settings() })
    .click()
  await page
    .getByRole('menuitemcheckbox', {
      name: m.settings_clash_transparent_proxy_label(),
    })
    .click()
  expect(fakes.executeTransparentProxy).toHaveBeenCalledOnce()
})

test('the update link stays outside the menubar and Help invokes its action', async () => {
  const view = await render(<HeaderMenu />, { wrapper: AllPermissions })

  const update = page.getByRole('link', { name: m.header_new_version() })
  await expect
    .element(update)
    .toHaveAttribute('href', '/main/settings/about/updates')
  expect(
    view.container
      .querySelector('[data-slot="menubar"]')
      ?.contains(update.element()),
  ).toBe(false)

  await page
    .getByRole('menuitem', { name: m.header_help_action_title() })
    .click()
  expect(
    document.querySelector('[data-slot="menubar-content"]')?.className,
  ).toContain('bg-transparent')
  await page
    .getByRole('menuitem', { name: m.header_help_action_wiki() })
    .click()
  expect(fakes.openWiki).toHaveBeenCalledOnce()
})

test('compact titlebar pill menu exposes file, settings submenus, help, and update link', async () => {
  vi.clearAllMocks()
  await render(<HeaderTitleMenu />, { wrapper: AllPermissions })

  const trigger = page.getByRole('button', { name: /Clash Nyanpasu/ })
  await expect
    .element(trigger)
    .toHaveAttribute('data-slot', 'dropdown-menu-pill-trigger')
  expect(
    trigger
      .element()
      .querySelector(
        '[data-slot="app-header-logo"] [data-slot="app-logo-easter-egg"]',
      ),
  ).not.toBeNull()

  await trigger.click()

  const content = document.querySelector('[data-slot="dropdown-menu-content"]')
  expect(content).not.toBeNull()
  expect(content?.className).toContain('bg-transparent')

  await expect
    .element(
      page.getByRole('menuitem', {
        name: m.header_file_action_import_local_profile(),
      }),
    )
    .toBeVisible()
  await expect
    .element(page.getByRole('menuitem', { name: m.header_new_version() }))
    .toHaveAttribute('href', '/main/settings/about/updates')

  await page
    .getByRole('menuitem', { name: m.header_settings_action_theme_mode() })
    .click()
  await page
    .getByRole('menuitemradio', {
      name: m.settings_user_interface_theme_mode_dark(),
    })
    .click()
  expect(fakes.setThemeMode).toHaveBeenCalledWith('dark')

  await trigger.click()
  await page
    .getByRole('menuitem', { name: m.header_settings_action_proxy_settings() })
    .click()
  await page
    .getByRole('menuitemcheckbox', {
      name: m.settings_system_proxy_system_proxy_label(),
    })
    .click()
  expect(fakes.executeSystemProxy).toHaveBeenCalledOnce()

  await trigger.click()
  await page
    .getByRole('menuitem', { name: m.header_help_action_wiki() })
    .click()
  expect(fakes.openWiki).toHaveBeenCalledOnce()
})

test('a LuCI dialog offers no log archive and sends issues to GitHub', async () => {
  await render(
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'linux' }}
      bridge="luci"
    >
      <HeaderMenu />
    </PlatformProvider>,
    { wrapper: AllPermissions },
  )

  await page
    .getByRole('menuitem', { name: m.header_help_action_title() })
    .click()
  await expect
    .element(page.getByRole('menuitem', { name: m.header_help_action_wiki() }))
    .toBeVisible()
  expect(
    page
      .getByRole('menuitem', { name: m.header_help_action_collect_logs() })
      .elements(),
  ).toHaveLength(0)

  await page
    .getByRole('menuitem', { name: m.header_help_action_issues() })
    .click()
  await expect.poll(() => fakes.openRepositoryIssues.mock.calls.length).toBe(1)
  expect(fakes.openIssueReport).not.toHaveBeenCalled()
})

test('a host that offers report_issue prefills the report', async () => {
  const withReportIssue = {
    ...DEFAULT_TEST_CAPABILITIES,
    commands: [
      ...DEFAULT_TEST_CAPABILITIES.commands,
      {
        name: 'report_issue',
        effect: 'mutation' as const,
        permission: { resource: 'settings' as const, access: 'read' as const },
        sensitive: false,
        allowed: true,
      },
    ],
  }
  fakes.openIssueReport.mockClear()
  fakes.openRepositoryIssues.mockClear()
  await render(<HeaderMenu />, {
    wrapper: ({ children }) => (
      <CapabilitiesProvider snapshot={withReportIssue}>
        {children}
      </CapabilitiesProvider>
    ),
  })

  await page
    .getByRole('menuitem', { name: m.header_help_action_title() })
    .click()
  await page
    .getByRole('menuitem', { name: m.header_help_action_issues() })
    .click()

  await expect.poll(() => fakes.openIssueReport.mock.calls.length).toBe(1)
  expect(fakes.openRepositoryIssues).not.toHaveBeenCalled()
})
