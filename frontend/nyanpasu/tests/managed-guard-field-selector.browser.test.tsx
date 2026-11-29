import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import ManagedGuardFieldSelector from '../src/pages/(main)/main/settings/clash/_modules/managed-guard-field-selector'

const backend = vi.hoisted(() => ({
  upsert: vi.fn(),
  message: vi.fn(),
}))
vi.mock('@nyanpasu/query', () => ({
  useClashSettings: () => ({
    query: {
      data: {
        overrides: { ipv6: { kind: 'managed', value: false } },
      },
    },
  }),
  useClashConfig: () => ({ upsert: { mutateAsync: backend.upsert } }),
}))
vi.mock('@/utils/notification', () => ({ message: backend.message }))

test('shows that ipv6 is forced off and hands it to the profile', async ({
  onTestFinished,
}) => {
  backend.upsert.mockResolvedValue(undefined)
  const view = await render(<ManagedGuardFieldSelector field="ipv6" />)
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  const trigger = view.getByRole('button', {
    name: new RegExp(m.settings_clash_settings_ipv6_label()),
  })
  await expect
    .poll(() => trigger.element().textContent)
    .toContain(m.settings_clash_settings_managed_guard_field_disabled())

  await trigger.click()
  await view
    .getByRole('menuitemcheckbox', {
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
    .getByRole('button', {
      name: new RegExp(m.settings_clash_settings_ipv6_label()),
    })
    .click()
  await view
    .getByRole('menuitemcheckbox', {
      name: m.settings_clash_settings_managed_guard_field_enabled(),
    })
    .click()

  await expect.poll(() => backend.message.mock.calls.length).toBe(1)
  expect(backend.message.mock.lastCall?.[1]).toMatchObject({
    kind: 'error',
    error,
  })
})
