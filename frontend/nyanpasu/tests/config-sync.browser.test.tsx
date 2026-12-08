import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type { SyncConflict } from '@nyanpasu/rpc/types'
import SyncConflictsCard from '../src/pages/(main)/main/settings/sync/_modules/sync-conflicts-card'
import SyncStatusCard from '../src/pages/(main)/main/settings/sync/_modules/sync-status-card'

const conflict: SyncConflict = {
  id: 'app/application#theme_mode',
  item: 'app/application',
  unit: 'theme_mode',
  kind: 'modify_modify',
  local: '"dark"',
  remote: '"light"',
  resolution: null,
}

const resolve = vi.hoisted(() => vi.fn())
const enable = vi.hoisted(() => vi.fn(async () => undefined))
const syncNow = vi.hoisted(() => vi.fn(async () => undefined))
const acknowledge = vi.hoisted(() => vi.fn(async () => undefined))
const fixture = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
}))
beforeEach(() => {
  fixture.status = { availability: 'disabled', phase: 'idle' }
  fixture.settings = {
    enabled: false,
    provider: { kind: 'fs', root: 'fixture' },
  }
  enable.mockClear()
  syncNow.mockClear()
  acknowledge.mockClear()
})
vi.mock('@nyanpasu/query', () => ({
  useSync: () => ({
    conflicts: { data: [conflict] },
    resolveConflict: { isPending: false, mutateAsync: resolve },
    status: { data: fixture.status },
    settings: { data: { settings: fixture.settings } },
    enable: { isPending: false, mutateAsync: enable },
    syncNow: { isPending: false, mutateAsync: syncNow },
    disable: { isPending: false, mutateAsync: vi.fn() },
    acknowledgeVaultChange: { isPending: false, mutateAsync: acknowledge },
  }),
}))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))

test('a conflict offers only the two implemented resolutions', async () => {
  const view = await render(
    <PlatformProvider platform={{ surface: 'desktop', clientOs: 'windows' }}>
      <SyncConflictsCard />
    </PlatformProvider>,
  )

  await expect
    .element(
      view.getByRole('button', {
        name: m.settings_sync_resolution_local(),
      }),
    )
    .toBeVisible()
  await expect
    .element(
      view.getByRole('button', {
        name: m.settings_sync_resolution_remote(),
      }),
    )
    .toBeVisible()
  await expect
    .element(
      view.getByRole('button', {
        name: /keep.?both/i,
      }),
    )
    .not.toBeInTheDocument()
})

test('enabling sync for the first time asks before contacting the vault', async () => {
  enable.mockClear()
  const view = await render(
    <PlatformProvider platform={{ surface: 'desktop', clientOs: 'windows' }}>
      <SyncStatusCard />
    </PlatformProvider>,
  )
  await view.getByRole('button', { name: m.settings_sync_enable() }).click()
  expect(enable).not.toHaveBeenCalled()
  const dialog = page.getByRole('dialog', {
    name: m.settings_sync_join_title(),
  })
  await expect.element(dialog.getByRole('radiogroup')).toBeVisible()
  await expect
    .element(
      dialog.getByRole('radio', { name: /Use remote settings/, checked: true }),
    )
    .toBeVisible()
  await dialog.getByRole('radio', { name: /Keep this device/ }).click()
  await dialog.getByRole('button', { name: m.settings_sync_enable() }).click()
  await expect.poll(() => enable.mock.calls).toEqual([['prefer_local']])
})

test('mass deletion requires a separately confirmed plan', async () => {
  fixture.settings.enabled = true
  fixture.status = {
    availability: 'enabled',
    phase: 'idle',
    pending_deletions: {
      id: 'reviewed-plan',
      items: ['profiles/a.yaml', 'profiles/b.yaml'],
      total_files: 3,
    },
  }
  const view = await render(
    <PlatformProvider platform={{ surface: 'desktop', clientOs: 'windows' }}>
      <SyncStatusCard />
    </PlatformProvider>,
  )
  await view.getByRole('button', { name: 'Review deletions' }).click()
  expect(syncNow).not.toHaveBeenCalled()
  const dialog = page.getByRole('alertdialog')
  await expect.element(dialog.getByText('profiles/a.yaml')).toBeVisible()
  await expect
    .element(dialog.getByRole('button', { name: m.common_cancel() }))
    .toHaveFocus()
  await dialog.getByRole('button', { name: 'Confirm deletions' }).click()
  await expect.poll(() => syncNow.mock.calls).toEqual([['reviewed-plan']])
})

test('a changed vault notice is visible and can be acknowledged', async () => {
  fixture.settings.enabled = true
  fixture.status = {
    availability: 'enabled',
    phase: 'idle',
    vault_changed: true,
  }
  const view = await render(
    <PlatformProvider platform={{ surface: 'desktop', clientOs: 'windows' }}>
      <SyncStatusCard />
    </PlatformProvider>,
  )
  await expect
    .element(view.getByText('The remote is not the vault last synced.'))
    .toBeVisible()
  await view.getByRole('button', { name: 'Dismiss' }).click()
  await expect.poll(() => acknowledge.mock.calls.length).toBe(1)
})
