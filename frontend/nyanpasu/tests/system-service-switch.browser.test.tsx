import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import {
  SHELL_VPN_CONSENT_EVENT,
  SHELL_VPN_GLOBAL,
  type PlatformInfo,
} from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type { ServiceView } from '@nyanpasu/query'
import { ServiceOperationProvider } from '../src/pages/(main)/main/settings/system/service/_modules/service-operation-context'
import SystemServiceCard from '../src/pages/(main)/main/settings/system/service/_modules/system-service-card'
import SystemServiceSwitch from '../src/pages/(main)/main/settings/system/service/_modules/system-service-switch'
import { AllPermissions } from './all-permissions'

const mocks = vi.hoisted(() => ({
  view: {
    kind: 'not_installed',
    busy: null,
    modeEnabled: false,
    coreHost: 'local',
    fallback: false,
    bundledVersion: '2.0.3',
    serviceVersion: null,
    requiredVersion: null,
    restartAttempts: 0,
    hostSwitching: false,
    canUninstall: false,
  } as ServiceView,
  serviceModeValue: false,
  serviceModePending: false,
  serviceModeMutate: vi.fn(),
  upsertMutateAsync: vi.fn(),
  message: vi.fn(),
  tunValue: false,
  tunUpsert: vi.fn(),
}))

vi.mock('@nyanpasu/query', () => ({
  useServiceView: () => mocks.view,
  useClashSystemSetting: () => ({
    value: mocks.tunValue,
    upsert: mocks.tunUpsert,
  }),
  useServiceMode: () => ({
    value: mocks.serviceModeValue,
    mutate: mocks.serviceModeMutate,
    isPending: mocks.serviceModePending,
  }),
  useSystemService: () => ({
    query: { data: undefined },
    upsert: { mutateAsync: mocks.upsertMutateAsync, isPending: false },
  }),
  useServicePrompt: () => ({ data: './nyanpasu-service install' }),
  useCoreDir: () => ({ data: '/opt/clash-nyanpasu' }),
}))

vi.mock('@/services/rpc', () => ({ rpc: {}, commands: {} }))
vi.mock('@/utils/notification', () => ({ message: mocks.message }))

const makeView = (overrides: Partial<ServiceView> = {}): ServiceView => ({
  kind: 'not_installed',
  busy: null,
  modeEnabled: false,
  coreHost: 'local',
  fallback: false,
  bundledVersion: '2.0.3',
  serviceVersion: null,
  requiredVersion: null,
  restartAttempts: 0,
  hostSwitching: false,
  canUninstall: false,
  ...overrides,
})

const renderSection = async (options?: {
  view?: Partial<ServiceView>
  modeValue?: boolean
  platform?: PlatformInfo
}) => {
  const modeValue = options?.modeValue ?? options?.view?.modeEnabled ?? false
  mocks.serviceModeValue = modeValue
  mocks.serviceModePending = false
  mocks.view = makeView({
    modeEnabled: modeValue,
    ...options?.view,
  })
  const platform: PlatformInfo = options?.platform ?? {
    surface: 'desktop',
    clientOs: 'linux',
  }

  return await render(
    <PlatformProvider
      platform={platform}
      bridge={platform.surface === 'desktop' ? 'tauri' : 'none'}
      window={null}
    >
      <AllPermissions>
        <ServiceOperationProvider>
          <SystemServiceCard />
          <SystemServiceSwitch />
        </ServiceOperationProvider>
      </AllPermissions>
    </PlatformProvider>,
  )
}

beforeEach(() => {
  mocks.serviceModeMutate.mockReset()
  mocks.serviceModeMutate.mockResolvedValue(undefined)
  mocks.upsertMutateAsync.mockReset()
  mocks.message.mockReset()
  mocks.tunValue = false
  mocks.tunUpsert.mockReset()
  vi.unstubAllGlobals()
})

describe('SystemServiceSwitch', () => {
  test('never renders the fallback warning icon on the switch row', async ({
    onTestFinished,
  }) => {
    const view = await renderSection({
      view: {
        kind: 'not_installed',
        modeEnabled: true,
        coreHost: 'local',
        fallback: true,
      },
      modeValue: true,
    })
    onTestFinished(() => view.unmount())

    expect(
      view.container.querySelector('[data-slot="service-fallback-warning"]'),
    ).toBeNull()
  })

  test('confirms before installing when turning on while not installed, and respects cancel', async ({
    onTestFinished,
  }) => {
    const view = await renderSection({
      view: { kind: 'not_installed', modeEnabled: false },
      modeValue: false,
    })
    onTestFinished(() => view.unmount())

    const toggle = page.getByRole('switch')
    await toggle.click()

    await expect.element(page.getByText('Turn on service mode')).toBeVisible()
    await expect
      .element(
        page.getByText(
          'The system service will be installed and started first. The system will ask for administrator authorization.',
        ),
      )
      .toBeVisible()

    // Cancel does not call setServiceMode.
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect(mocks.serviceModeMutate).not.toHaveBeenCalled()

    // Confirm calls setServiceMode(true) exactly once.
    await toggle.click()
    await page.getByRole('button', { name: 'Install and turn on' }).click()
    expect(mocks.serviceModeMutate).toHaveBeenCalledTimes(1)
    expect(mocks.serviceModeMutate).toHaveBeenCalledWith(true)
  })

  test('confirms before starting when turning on while stopped or exhausted', async ({
    onTestFinished,
  }) => {
    for (const kind of ['stopped', 'exhausted'] as const) {
      mocks.serviceModeMutate.mockClear()
      const view = await renderSection({
        view: { kind, modeEnabled: false },
        modeValue: false,
      })

      await page.getByRole('switch').click()
      await expect
        .element(
          page.getByText(
            'The system service will be started first. The system will ask for administrator authorization.',
          ),
        )
        .toBeVisible()

      await page.getByRole('button', { name: 'Start and turn on' }).click()
      expect(mocks.serviceModeMutate).toHaveBeenCalledTimes(1)
      expect(mocks.serviceModeMutate).toHaveBeenCalledWith(true)

      await view.unmount()
    }

    onTestFinished(() => {})
  })

  test('enables directly when ready, and disables directly without confirmation', async ({
    onTestFinished,
  }) => {
    const offView = await renderSection({
      view: { kind: 'ready', modeEnabled: false },
      modeValue: false,
    })

    await page.getByRole('switch').click()
    expect(mocks.serviceModeMutate).toHaveBeenCalledTimes(1)
    expect(mocks.serviceModeMutate).toHaveBeenCalledWith(true)
    await offView.unmount()

    mocks.serviceModeMutate.mockClear()
    const onView = await renderSection({
      view: { kind: 'not_installed', modeEnabled: true, fallback: true },
      modeValue: true,
    })

    await page.getByRole('switch').click()
    expect(mocks.serviceModeMutate).toHaveBeenCalledTimes(1)
    expect(mocks.serviceModeMutate).toHaveBeenCalledWith(false)
    await onView.unmount()

    onTestFinished(() => {})
  })

  test('disables switch and renders inline explanation row for incompatible, unknown, loading, busy, and browser', async ({
    onTestFinished,
  }) => {
    const cases: {
      view: Partial<ServiceView>
      modeValue: boolean
      platform?: PlatformInfo
      expectedDisabled: boolean
      expectedText?: string
    }[] = [
      {
        view: { kind: 'loading' },
        modeValue: false,
        expectedDisabled: true,
      },
      {
        view: { kind: 'loading' },
        modeValue: true,
        expectedDisabled: true,
      },
      {
        view: { kind: 'busy', busy: 'installing' },
        modeValue: false,
        expectedDisabled: true,
      },
      {
        view: { kind: 'busy', busy: 'installing' },
        modeValue: true,
        expectedDisabled: true,
      },
      {
        view: { kind: 'incompatible' },
        modeValue: false,
        expectedDisabled: true,
        expectedText: 'Update the service first',
      },
      {
        view: { kind: 'incompatible' },
        modeValue: true,
        expectedDisabled: false,
        expectedText: 'Update the service first',
      },
      {
        view: { kind: 'unknown' },
        modeValue: false,
        expectedDisabled: true,
        expectedText: 'The service status is unknown',
      },
      {
        view: { kind: 'unknown' },
        modeValue: true,
        expectedDisabled: false,
        expectedText: 'The service status is unknown',
      },
      {
        view: { kind: 'ready' },
        modeValue: false,
        platform: { surface: 'browser', clientOs: 'linux' },
        expectedDisabled: true,
        expectedText: 'Service mode can only be changed in the desktop app.',
      },
      {
        view: { kind: 'ready' },
        modeValue: true,
        platform: { surface: 'browser', clientOs: 'linux' },
        expectedDisabled: true,
        expectedText: 'Service mode can only be changed in the desktop app.',
      },
    ]

    for (const item of cases) {
      const view = await renderSection(item)
      const switchEl = view.container.querySelector<HTMLButtonElement>(
        '[data-slot="system-service-switch-container"] [role="switch"]',
      )!

      expect(switchEl.disabled).toBe(item.expectedDisabled)
      if (item.expectedText) {
        expect(
          view.container.querySelector(
            '[data-slot="system-service-switch-container"]',
          )?.textContent,
        ).toContain(item.expectedText)
      }

      await view.unmount()
    }

    onTestFinished(() => {})
  })

  test('on mobile turning on service mode installs and starts the service', async ({
    onTestFinished,
  }) => {
    const view = await renderSection({
      view: { kind: 'not_installed' },
      platform: { surface: 'mobile', clientOs: 'unknown' },
    })
    onTestFinished(() => view.unmount())

    await page.getByRole('switch').click()
    await expect
      .element(
        page.getByText(
          m.settings_system_proxy_service_mode_enable_dialog_install_body_mobile(),
        ),
      )
      .toBeVisible()
    await page.getByRole('button', { name: 'Install and turn on' }).click()
    expect(mocks.serviceModeMutate).toHaveBeenCalledWith(true)
  })

  test.for([
    { name: 'allowed', allowed: true, tunWrites: [] },
    { name: 'refused', allowed: false, tunWrites: [[false]] },
  ])(
    'on mobile with TUN on, leaving service mode with the VPN $name',
    async ({ allowed, tunWrites }, { onTestFinished }) => {
      mocks.tunValue = true
      const prepare = vi.fn(() => false)
      vi.stubGlobal(SHELL_VPN_GLOBAL, { prepare })
      const view = await renderSection({
        view: { kind: 'ready', coreHost: 'service' },
        modeValue: true,
        platform: { surface: 'mobile', clientOs: 'unknown' },
      })
      onTestFinished(() => view.unmount())

      await page.getByRole('switch').click()
      await expect.poll(() => prepare.mock.calls.length).toBe(1)
      expect(mocks.serviceModeMutate).not.toHaveBeenCalled()

      window.dispatchEvent(
        new CustomEvent(SHELL_VPN_CONSENT_EVENT, { detail: allowed }),
      )
      await expect
        .poll(() => mocks.serviceModeMutate.mock.calls)
        .toEqual([[false]])
      expect(mocks.tunUpsert.mock.calls).toEqual(tunWrites)
      expect(mocks.message).toHaveBeenCalledTimes(tunWrites.length)
    },
  )

  test('on desktop leaving service mode never asks for the VPN', async ({
    onTestFinished,
  }) => {
    mocks.tunValue = true
    const prepare = vi.fn(() => true)
    vi.stubGlobal(SHELL_VPN_GLOBAL, { prepare })
    const view = await renderSection({
      view: { kind: 'ready', coreHost: 'service' },
      modeValue: true,
    })
    onTestFinished(() => view.unmount())

    await page.getByRole('switch').click()
    await expect
      .poll(() => mocks.serviceModeMutate.mock.calls)
      .toEqual([[false]])
    expect(prepare).not.toHaveBeenCalled()
    expect(mocks.tunUpsert).not.toHaveBeenCalled()
  })

  test('routes enable failure into the card alert without showing a toast', async ({
    onTestFinished,
  }) => {
    mocks.serviceModeMutate.mockRejectedValueOnce(new Error('Elevation denied'))

    const view = await renderSection({
      view: { kind: 'not_installed', modeEnabled: false },
      modeValue: false,
    })
    onTestFinished(() => view.unmount())

    await page.getByRole('switch').click()
    await page.getByRole('button', { name: 'Install and turn on' }).click()

    const notice = () =>
      view.container.querySelector('[data-slot="system-service-notice"]')
    await expect.poll(notice).toBeTruthy()
    expect(notice()!.textContent).toContain(
      'Service mode could not be turned on',
    )
    expect(notice()!.textContent).toContain('Elevation denied')
    expect(mocks.message).not.toHaveBeenCalled()

    const switchEl = view.container.querySelector<HTMLButtonElement>(
      '[data-slot="system-service-switch-container"] [role="switch"]',
    )!
    expect(switchEl.getAttribute('aria-checked')).toBe('false')
  })

  test('routes disable failure into the card alert', async ({
    onTestFinished,
  }) => {
    mocks.serviceModeMutate.mockRejectedValueOnce(new Error('Handoff failed'))

    const view = await renderSection({
      view: { kind: 'ready', modeEnabled: true, coreHost: 'service' },
      modeValue: true,
    })
    onTestFinished(() => view.unmount())

    await page.getByRole('switch').click()
    expect(mocks.serviceModeMutate).toHaveBeenCalledWith(false)

    const notice = () =>
      view.container.querySelector('[data-slot="system-service-notice"]')
    await expect.poll(notice).toBeTruthy()
    expect(notice()!.textContent).toContain(
      'Service mode could not be turned off',
    )
    expect(notice()!.textContent).toContain('Handoff failed')
    expect(mocks.message).not.toHaveBeenCalled()
  })
})
