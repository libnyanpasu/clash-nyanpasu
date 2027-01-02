import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type { ServiceView } from '@nyanpasu/query'
import { RpcFailure } from '@nyanpasu/rpc'
import { ServiceOperationProvider } from '../src/pages/(main)/main/settings/system/service/_modules/service-operation-context'
import SystemServiceCard from '../src/pages/(main)/main/settings/system/service/_modules/system-service-card'
import { AllPermissions, withPermissions } from './all-permissions'

const mocks = vi.hoisted(() => ({
  view: {
    kind: 'not_installed',
    busy: null,
    modeEnabled: false,
    coreHost: 'local',
    fallback: false,
    bundledVersion: '2.0.3',
    serviceVersion: null,
    mismatch: null,
    restartAttempts: 0,
    canUninstall: false,
  } as ServiceView,
  mutateAsync: vi.fn(),
  serviceModeMutate: vi.fn(),
  message: vi.fn(),
  restartSidecar: vi.fn(),
}))

vi.mock('@nyanpasu/query', () => ({
  useServiceView: () => mocks.view,
  useServiceMode: () => ({
    value: mocks.view.modeEnabled,
    mutate: mocks.serviceModeMutate,
    isPending: false,
  }),
  useSystemService: () => ({
    query: { data: undefined },
    upsert: { mutateAsync: mocks.mutateAsync, isPending: false },
  }),
  useServicePrompt: (operation: string) => ({
    data: 'sudo ./nyanpasu-service ' + operation,
  }),
  useCoreDir: () => ({ data: '/opt/clash-nyanpasu' }),
}))

vi.mock('@/services/rpc', () => ({
  rpc: { restartSidecar: mocks.restartSidecar },
  commands: {},
}))

vi.mock('@/utils/notification', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/notification')>()),
  message: mocks.message,
}))

const makeView = (overrides: Partial<ServiceView> = {}): ServiceView => ({
  kind: 'not_installed',
  busy: null,
  modeEnabled: false,
  coreHost: 'local',
  fallback: false,
  bundledVersion: '2.0.3',
  serviceVersion: null,
  mismatch: null,
  restartAttempts: 0,
  canUninstall: false,
  ...overrides,
})

const renderCard = async (options?: {
  view?: Partial<ServiceView>
  platform?: PlatformInfo
  readOnly?: boolean
}) => {
  mocks.view = makeView(options?.view)
  const platform: PlatformInfo = options?.platform ?? {
    surface: 'desktop',
    clientOs: 'linux',
  }
  const PermissionWrapper = options?.readOnly
    ? withPermissions({ system: 'read' })
    : AllPermissions

  return await render(
    <PlatformProvider
      platform={platform}
      bridge={platform.surface === 'desktop' ? 'tauri' : 'none'}
      window={null}
    >
      <PermissionWrapper>
        <ServiceOperationProvider>
          <SystemServiceCard />
        </ServiceOperationProvider>
      </PermissionWrapper>
    </PlatformProvider>,
  )
}

beforeEach(() => {
  mocks.mutateAsync.mockReset()
  mocks.mutateAsync.mockResolvedValue(undefined)
  mocks.serviceModeMutate.mockReset()
  mocks.message.mockReset()
  mocks.restartSidecar.mockReset()
})

describe('SystemServiceCard', () => {
  test('renders loading skeletons without actions menu or primary button', async ({
    onTestFinished,
  }) => {
    const view = await renderCard({ view: { kind: 'loading' } })
    onTestFinished(() => view.unmount())

    expect(
      view.container.querySelector('[data-slot="system-service-status-badge"]'),
    ).toBeTruthy()
    expect(
      view.container.querySelector(
        '[data-slot="system-service-primary-action"]',
      ),
    ).toBeNull()
    expect(
      view.container.querySelector('[data-slot="system-service-actions-menu"]'),
    ).toBeNull()
  })

  test('renders screenshot state (not_installed + modeEnabled + local) without legacy English fields', async ({
    onTestFinished,
  }) => {
    const view = await renderCard({
      view: {
        kind: 'not_installed',
        modeEnabled: true,
        coreHost: 'local',
        fallback: true,
      },
    })
    onTestFinished(() => view.unmount())

    const text = view.container.textContent ?? ''
    expect(text).toContain('Not installed')
    expect(text).toContain(
      'Service mode is on, but the service is not installed, so the core runs locally.',
    )
    expect(text).toContain('Bundled v2.0.3')
    expect(text).toContain('Core runs locally')
    expect(text).not.toContain('Service Name:')
    expect(text).not.toContain('Server Version:')
    expect(text).not.toContain('Service Status:')

    const badge = view.container.querySelector(
      '[data-slot="system-service-status-badge"]',
    )
    expect(badge?.getAttribute('data-variant')).toBe('tertiary')

    const primary = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="system-service-primary-action"]',
    )!
    expect(primary.textContent).toContain('Install service')

    await page.elementLocator(primary).click()
    expect(mocks.mutateAsync).toHaveBeenCalledWith('install')
    expect(mocks.restartSidecar).not.toHaveBeenCalled()
  })

  test('renders stopped, exhausted, and ready fallback primary actions and calls matching commands', async ({
    onTestFinished,
  }) => {
    const cases: {
      name: string
      view: Partial<ServiceView>
      badge: string
      button: string
      expectedCommand: string
    }[] = [
      {
        name: 'stopped',
        view: {
          kind: 'stopped',
          modeEnabled: false,
          coreHost: 'local',
          fallback: false,
          canUninstall: true,
        },
        badge: 'Stopped',
        button: 'Start service',
        expectedCommand: 'start',
      },
      {
        name: 'exhausted',
        view: {
          kind: 'exhausted',
          modeEnabled: true,
          coreHost: 'local',
          fallback: true,
          restartAttempts: 3,
          canUninstall: true,
        },
        badge: 'Auto-restart paused',
        button: 'Start again',
        expectedCommand: 'start',
      },
      {
        name: 'ready fallback',
        view: {
          kind: 'ready',
          modeEnabled: true,
          coreHost: 'local',
          fallback: true,
          serviceVersion: '2.0.3',
          canUninstall: true,
        },
        badge: 'Running',
        button: 'Restart service',
        expectedCommand: 'restart',
      },
    ]

    for (const item of cases) {
      mocks.mutateAsync.mockClear()
      const rendered = await renderCard({ view: item.view })
      expect(rendered.container.textContent).toContain(item.badge)

      const primary = rendered.container.querySelector<HTMLButtonElement>(
        '[data-slot="system-service-primary-action"]',
      )!
      expect(primary.textContent).toContain(item.button)

      await page.elementLocator(primary).click()
      expect(mocks.mutateAsync).toHaveBeenCalledWith(item.expectedCommand)
      expect(mocks.restartSidecar).not.toHaveBeenCalled()

      await rendered.unmount()
    }

    onTestFinished(() => {})
  })

  test('disables uninstall with reason when service hosts the core, and allows stop directly', async ({
    onTestFinished,
  }) => {
    const view = await renderCard({
      view: {
        kind: 'ready',
        modeEnabled: true,
        coreHost: 'service',
        fallback: false,
        serviceVersion: '2.0.3',
        canUninstall: false,
      },
    })
    onTestFinished(() => view.unmount())

    expect(
      view.container.querySelector(
        '[data-slot="system-service-primary-action"]',
      ),
    ).toBeNull()
    expect(view.container.textContent).toContain('The service runs the core.')
    expect(view.container.textContent).toContain('Service v2.0.3')
    expect(view.container.textContent).toContain('Core runs in the service')

    await page
      .elementLocator(
        view.container.querySelector(
          '[data-slot="system-service-actions-menu"]',
        )!,
      )
      .click()

    const uninstallItem = page.getByRole('menuitem', {
      name: /Uninstall service/,
    })
    await expect.element(uninstallItem).toHaveAttribute('data-disabled', '')
    expect(uninstallItem.element().textContent).toContain(
      'Turn off service mode first',
    )

    await page.getByRole('menuitem', { name: 'Stop service' }).click()
    expect(mocks.mutateAsync).toHaveBeenCalledWith('stop')
  })

  test('confirms before uninstalling when allowed', async ({
    onTestFinished,
  }) => {
    const view = await renderCard({
      view: {
        kind: 'stopped',
        modeEnabled: false,
        coreHost: 'local',
        fallback: false,
        canUninstall: true,
      },
    })
    onTestFinished(() => view.unmount())

    await page
      .elementLocator(
        view.container.querySelector(
          '[data-slot="system-service-actions-menu"]',
        )!,
      )
      .click()

    await page.getByRole('menuitem', { name: 'Uninstall service' }).click()
    await expect
      .element(page.getByText('Uninstall the system service?'))
      .toBeVisible()

    expect(mocks.mutateAsync).not.toHaveBeenCalled()

    await page.getByRole('button', { name: 'Uninstall service' }).click()
    expect(mocks.mutateAsync).toHaveBeenCalledWith('uninstall')
  })

  test.for(['unknown', 'incompatible'] as const)(
    'hides empty manual commands for %s without a valid bundle',
    async (kind, { onTestFinished }) => {
      const view = await renderCard({
        view: {
          kind,
          mismatch: kind === 'incompatible' ? 'invalid_bundle' : null,
        },
      })
      onTestFinished(() => view.unmount())
      await page
        .elementLocator(
          view.container.querySelector(
            '[data-slot="system-service-actions-menu"]',
          )!,
        )
        .click()
      await expect.element(page.getByRole('menu')).toBeVisible()
      expect(
        page.getByRole('menuitem', { name: 'Manual commands' }).query(),
      ).toBeNull()
    },
  )

  test('opens the manual commands from the menu', async ({
    onTestFinished,
  }) => {
    const view = await renderCard({ view: { kind: 'not_installed' } })
    onTestFinished(() => view.unmount())

    await page
      .elementLocator(
        view.container.querySelector(
          '[data-slot="system-service-actions-menu"]',
        )!,
      )
      .click()

    await page.getByRole('menuitem', { name: 'Manual commands' }).click()
    await expect
      .element(page.getByRole('heading', { name: 'Manual commands' }))
      .toBeVisible()
    await expect
      .poll(() => document.querySelector('[role="dialog"]')?.textContent)
      .toContain('sudo ./nyanpasu-service install')
  })

  test('updates an incompatible service and reports a failed update', async ({
    onTestFinished,
  }) => {
    mocks.mutateAsync.mockRejectedValueOnce(new Error('update exited 1'))

    const view = await renderCard({
      view: {
        kind: 'incompatible',
        serviceVersion: '1.9.0',
        mismatch: 'version',
        canUninstall: true,
      },
    })
    onTestFinished(() => view.unmount())

    const primary = () =>
      view.container.querySelector<HTMLButtonElement>(
        '[data-slot="system-service-primary-action"]',
      )!

    expect(primary().textContent).toContain('Update service')
    await page.elementLocator(primary()).click()
    expect(mocks.mutateAsync).toHaveBeenCalledWith('update')
    expect(mocks.restartSidecar).not.toHaveBeenCalled()

    const notice = () =>
      view.container.querySelector('[data-slot="system-service-notice"]')
    await expect.poll(notice).toBeTruthy()
    expect(notice()!.textContent).toContain('The update did not finish')
    expect(notice()!.textContent).toContain('update exited 1')
  })

  test.for([
    { mismatch: 'policy' as const, message: 'The core policies differ.' },
    { mismatch: 'build' as const, message: 'The service builds differ.' },
  ])(
    'shows the $mismatch mismatch even with the same version',
    async ({ mismatch, message }, { onTestFinished }) => {
      const view = await renderCard({
        view: {
          kind: 'incompatible',
          mismatch,
          serviceVersion: '3.0.0-rc.4',
          bundledVersion: '3.0.0-rc.4',
          canUninstall: true,
        },
      })
      onTestFinished(() => view.unmount())
      expect(view.container.textContent).toContain(
        'Running v3.0.0-rc.4. Bundled v3.0.0-rc.4. ' + message,
      )
      await page
        .elementLocator(
          view.container.querySelector(
            '[data-slot="system-service-actions-menu"]',
          )!,
        )
        .click()
      await expect
        .element(page.getByRole('menuitem', { name: 'Stop service' }))
        .toBeVisible()
      await expect
        .element(page.getByRole('menuitem', { name: 'Uninstall service' }))
        .toBeVisible()
    },
  )

  test('renders incompatible (versioned & unparsable), busy, and unknown states', async ({
    onTestFinished,
  }) => {
    const incompatible = await renderCard({
      view: {
        kind: 'incompatible',
        modeEnabled: true,
        coreHost: 'local',
        fallback: true,
        serviceVersion: '1.9.0',
        mismatch: 'version',
        canUninstall: true,
      },
    })
    expect(incompatible.container.textContent).toContain('Update required')
    expect(incompatible.container.textContent).toContain(
      'Running v1.9.0. Bundled v2.0.3. The versions must match.',
    )
    await incompatible.unmount()

    const unparsable = await renderCard({
      view: {
        kind: 'incompatible',
        modeEnabled: false,
        coreHost: 'local',
        fallback: false,
        serviceVersion: null,
        mismatch: null,
        canUninstall: true,
      },
    })
    expect(unparsable.container.textContent).toContain(
      'The installed service reported a version that cannot be read.',
    )
    await unparsable.unmount()

    const busy = await renderCard({
      view: {
        kind: 'busy',
        busy: 'installing',
        modeEnabled: false,
        coreHost: 'local',
        fallback: false,
        canUninstall: false,
      },
    })
    expect(busy.container.textContent).toContain('Installing')
    expect(
      busy.container.querySelector<HTMLButtonElement>(
        '[data-slot="system-service-primary-action"]',
      )?.disabled,
    ).toBe(true)
    expect(
      busy.container.querySelector<HTMLButtonElement>(
        '[data-slot="system-service-actions-menu"]',
      )?.disabled,
    ).toBe(true)
    await busy.unmount()

    const unknown = await renderCard({
      view: {
        kind: 'unknown',
        modeEnabled: false,
        coreHost: 'local',
        fallback: false,
        canUninstall: false,
      },
    })
    expect(unknown.container.textContent).toContain('Status unknown')
    expect(
      unknown.container.querySelector(
        '[data-slot="system-service-primary-action"]',
      ),
    ).toBeNull()
    await unknown.unmount()

    onTestFinished(() => {})
  })

  test('shows inline error alert with manual commands link on failure without toast', async ({
    onTestFinished,
  }) => {
    mocks.mutateAsync.mockRejectedValueOnce(new Error('UAC canceled'))

    const view = await renderCard({
      view: {
        kind: 'not_installed',
        modeEnabled: false,
        coreHost: 'local',
        fallback: false,
      },
    })
    onTestFinished(() => view.unmount())

    const primary = () =>
      view.container.querySelector<HTMLButtonElement>(
        '[data-slot="system-service-primary-action"]',
      )!

    await page.elementLocator(primary()).click()

    const notice = () =>
      view.container.querySelector('[data-slot="system-service-notice"]')

    await expect.poll(notice).toBeTruthy()
    expect(notice()!.textContent).toContain('Installation did not finish')
    expect(notice()!.textContent).toContain('UAC canceled')
    expect(page.getByRole('button', { name: 'Details' }).query()).toBeNull()
    expect(mocks.message).not.toHaveBeenCalled()
    expect(primary().textContent).toContain('Retry')

    await page.getByRole('button', { name: 'Use manual commands' }).click()
    await expect
      .element(page.getByRole('heading', { name: 'Manual commands' }))
      .toBeVisible()
    await page.getByRole('button', { name: 'Close' }).click()

    // Retrying calls the same operation and clears the error on success.
    mocks.mutateAsync.mockResolvedValueOnce(undefined)
    await page.elementLocator(primary()).click()
    await expect.poll(notice).toBeNull()
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2)
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith('install')
  })

  test('opens error details for a structured service RPC failure without showing backend_unavailable', async ({
    onTestFinished,
  }) => {
    const rawMessage =
      'service start failed: the service start command failed, exit code: Some(1), signal: None'
    mocks.mutateAsync.mockRejectedValueOnce(
      new RpcFailure('start_service', {
        kind: 'application_error',
        message: rawMessage,
        code: 'start_service',
        retryable: true,
        operation_id: null,
        domain_error: {
          kind: {
            domain: 'runtime',
            error: {
              kind: 'start_service',
              failure: {
                kind: 'backend_unavailable',
                message: rawMessage,
                retryable: true,
                operation_id: null,
              },
            },
          },
          message: rawMessage,
          detail: rawMessage,
        },
      }),
    )

    const view = await renderCard({ view: { kind: 'stopped' } })
    onTestFinished(() => view.unmount())

    await page
      .elementLocator(
        view.container.querySelector(
          '[data-slot="system-service-primary-action"]',
        )!,
      )
      .click()

    const notice = () =>
      view.container.querySelector('[data-slot="system-service-notice"]')
    await expect.poll(notice).toBeTruthy()
    expect(notice()!.textContent).toContain(
      'Could not start the system service',
    )
    expect(notice()!.textContent).not.toContain(
      'the core or the service cannot be reached',
    )

    await page.getByRole('button', { name: 'Details' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog).toBeVisible()
    expect(dialog.element().textContent).toContain('exit code: Some(1)')
    expect(
      page.getByRole('button', { name: 'Copy error details' }).query(),
    ).not.toBeNull()
    await page.getByRole('button', { name: 'Close' }).click()
  })

  test('offers the command of the operation that failed', async ({
    onTestFinished,
  }) => {
    mocks.mutateAsync.mockRejectedValueOnce(new Error('restart exited 1'))

    const view = await renderCard({
      view: { kind: 'ready', canUninstall: true },
    })
    onTestFinished(() => view.unmount())

    await page
      .elementLocator(
        view.container.querySelector(
          '[data-slot="system-service-actions-menu"]',
        )!,
      )
      .click()
    await page.getByRole('menuitem', { name: 'Restart service' }).click()

    await page.getByRole('button', { name: 'Use manual commands' }).click()
    await expect
      .poll(() => page.getByRole('dialog').element().textContent)
      .toContain('sudo ./nyanpasu-service restart')
  })

  test.for([
    { clientOs: 'linux' as const, offered: true },
    { clientOs: 'windows' as const, offered: true },
  ])(
    'offers the update command on $clientOs: $offered',
    async ({ clientOs, offered }, { onTestFinished }) => {
      mocks.mutateAsync.mockRejectedValueOnce(new Error('update exited 1'))

      const view = await renderCard({
        view: { kind: 'incompatible' },
        platform: { surface: 'desktop', clientOs },
      })
      onTestFinished(() => view.unmount())

      await page
        .elementLocator(
          view.container.querySelector(
            '[data-slot="system-service-primary-action"]',
          )!,
        )
        .click()
      await expect
        .poll(
          () =>
            view.container.querySelector('[data-slot="system-service-notice"]')
              ?.textContent,
        )
        .toContain('update exited 1')

      const link = page.getByRole('button', { name: 'Use manual commands' })
      expect(link.query() !== null).toBe(offered)
      await link.click()
      await expect
        .poll(() => document.querySelector('[role="dialog"]')?.textContent)
        .toContain('nyanpasu-service update')
    },
  )

  test('hides primary action and write menu items on browser surface', async ({
    onTestFinished,
  }) => {
    const view = await renderCard({
      view: {
        kind: 'ready',
        modeEnabled: false,
        coreHost: 'local',
        fallback: false,
        serviceVersion: '2.0.3',
        canUninstall: true,
      },
      platform: { surface: 'browser', clientOs: 'linux' },
    })
    onTestFinished(() => view.unmount())

    expect(view.container.textContent).toContain(
      'The service can only be managed in the desktop app.',
    )
    expect(
      view.container.querySelector(
        '[data-slot="system-service-primary-action"]',
      ),
    ).toBeNull()

    await page
      .elementLocator(
        view.container.querySelector(
          '[data-slot="system-service-actions-menu"]',
        )!,
      )
      .click()

    await expect
      .element(page.getByRole('menuitem', { name: 'Service Detail' }))
      .toBeVisible()
    expect(
      document.querySelectorAll('[data-slot="dropdown-menu-item"]').length,
    ).toBe(1)
  })

  test('disables primary action and write menu items for read-only callers while keeping detail accessible', async ({
    onTestFinished,
  }) => {
    const view = await renderCard({
      view: {
        kind: 'stopped',
        modeEnabled: false,
        coreHost: 'local',
        fallback: false,
        canUninstall: true,
      },
      readOnly: true,
    })
    onTestFinished(() => view.unmount())

    const primary = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="system-service-primary-action"]',
    )!
    expect(primary.matches(':disabled')).toBe(true)

    await page
      .elementLocator(
        view.container.querySelector(
          '[data-slot="system-service-actions-menu"]',
        )!,
      )
      .click()

    const detail = page.getByRole('menuitem', { name: 'Service Detail' })
    const uninstall = page.getByRole('menuitem', { name: 'Uninstall service' })
    await expect.element(detail).not.toHaveAttribute('data-disabled')
    await expect.element(uninstall).toHaveAttribute('data-disabled', '')
  })

  test('does not overflow horizontally at 1280px or 360px widths', async ({
    onTestFinished,
  }) => {
    await page.viewport(1280, 720)
    const view = await renderCard({
      view: {
        kind: 'not_installed',
        modeEnabled: true,
        coreHost: 'local',
        fallback: true,
      },
    })
    onTestFinished(async () => {
      await view.unmount()
      await page.viewport(414, 896)
    })

    const card = view.container.querySelector<HTMLElement>(
      '[data-slot="system-service-card"]',
    )!
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)

    await page.viewport(360, 720)
    await expect.poll(() => card.scrollWidth <= card.clientWidth).toBe(true)

    const badge = card.querySelector<HTMLElement>(
      '[data-slot="system-service-status-badge"]',
    )!
    const primary = card.querySelector<HTMLElement>(
      '[data-slot="system-service-primary-action"]',
    )!
    expect(badge.getBoundingClientRect().width).toBeGreaterThan(0)
    expect(primary.getBoundingClientRect().width).toBeGreaterThan(0)
  })
})
