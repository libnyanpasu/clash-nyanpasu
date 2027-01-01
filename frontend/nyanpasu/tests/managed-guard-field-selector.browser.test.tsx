import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import ManagedGuardFieldSelector from '../src/pages/(main)/main/settings/clash/_modules/managed-guard-field-selector'

const backend = vi.hoisted(() => ({
  upsert: vi.fn(),
  message: vi.fn(),
  overridden: [] as { key: string; profile: boolean; forced: boolean }[],
  ipv6: { kind: 'managed', value: false } as
    { kind: 'managed'; value: boolean } | { kind: 'unmanaged' },
}))
vi.mock('@nyanpasu/query', () => ({
  useClashSettings: () => ({
    query: {
      data: {
        overrides: {
          ipv6: backend.ipv6,
          'unified-delay': { kind: 'managed', value: true },
        },
      },
    },
  }),
  useClashConfig: () => ({ upsert: { mutateAsync: backend.upsert } }),
  useRuntimeOverriddenFields: () => ({ data: backend.overridden }),
}))
vi.mock('@/utils/notification', () => ({ message: backend.message }))
vi.mock('@/components/auth/capabilities', () => ({
  useCapabilities: () => ({ hasPermission: () => true }),
}))

test('shows that ipv6 is forced off and hands it to the profile', async ({
  onTestFinished,
}) => {
  backend.upsert.mockResolvedValue(undefined)
  const view = await render(<ManagedGuardFieldSelector field="ipv6" />)
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  const trigger = view.getByRole('combobox', {
    name: m.settings_clash_settings_ipv6_label(),
  })
  await expect
    .poll(() => trigger.element().textContent)
    .toContain(m.settings_clash_settings_managed_guard_field_disabled())

  await trigger.click()
  await view
    .getByRole('option', {
      name: m.settings_clash_settings_managed_guard_field_unmanaged(),
    })
    .click()

  await expect
    .poll(() => backend.upsert.mock.lastCall)
    .toEqual([{ ipv6: { kind: 'unmanaged' } }])
})

test('shows an error when saving ipv6 fails', async ({ onTestFinished }) => {
  const error = new Error('save failed')
  backend.upsert.mockRejectedValue(error)
  const view = await render(<ManagedGuardFieldSelector field="ipv6" />)
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  await view
    .getByRole('combobox', {
      name: m.settings_clash_settings_ipv6_label(),
    })
    .click()
  await view
    .getByRole('option', {
      name: m.settings_clash_settings_managed_guard_field_enabled(),
    })
    .click()

  await expect.poll(() => backend.message.mock.calls.length).toBe(1)
  expect(backend.message.mock.lastCall?.[1]).toMatchObject({
    kind: 'error',
    error,
  })
})

test('shows the profile value only while ipv6 overrides it', async ({
  onTestFinished,
}) => {
  backend.overridden = [{ key: 'ipv6', profile: true, forced: false }]
  const view = await render(
    <>
      <ManagedGuardFieldSelector field="ipv6" />
      <ManagedGuardFieldSelector field="unified-delay" />
    </>,
  )
  onTestFinished(async () => {
    await view.unmount()
    backend.overridden = []
    vi.clearAllMocks()
  })

  await expect
    .element(
      view.getByText(
        m.settings_clash_settings_managed_guard_field_profile_on(),
      ),
    )
    .toBeVisible()
  expect(
    view.container.querySelectorAll(
      '[data-slot="managed-guard-field-profile-value"]',
    ),
  ).toHaveLength(1)
})

test('shows no profile value without an override', async ({
  onTestFinished,
}) => {
  const view = await render(<ManagedGuardFieldSelector field="ipv6" />)
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  await expect
    .element(
      view.getByRole('combobox', {
        name: m.settings_clash_settings_ipv6_label(),
      }),
    )
    .toBeVisible()
  expect(
    view.container.querySelector(
      '[data-slot="managed-guard-field-profile-value"]',
    ),
  ).toBeNull()
})

test('hides a profile value the stored setting no longer forces', async ({
  onTestFinished,
}) => {
  backend.overridden = [{ key: 'ipv6', profile: true, forced: false }]
  backend.ipv6 = { kind: 'unmanaged' }
  const view = await render(<ManagedGuardFieldSelector field="ipv6" />)
  onTestFinished(async () => {
    await view.unmount()
    backend.overridden = []
    backend.ipv6 = { kind: 'managed', value: false }
    vi.clearAllMocks()
  })

  await expect
    .poll(
      () =>
        view
          .getByRole('combobox', {
            name: m.settings_clash_settings_ipv6_label(),
          })
          .element().textContent,
    )
    .toContain(m.settings_clash_settings_managed_guard_field_unmanaged())
  expect(
    view.container.querySelector(
      '[data-slot="managed-guard-field-profile-value"]',
    ),
  ).toBeNull()
})
