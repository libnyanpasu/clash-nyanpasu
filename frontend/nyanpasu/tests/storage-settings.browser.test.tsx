import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import { Route } from '../src/pages/(main)/main/settings/nyanpasu/storage/index'

const rpc = vi.hoisted(() => ({
  openAppConfigDir: vi.fn(),
  openAppDataDir: vi.fn(),
  openCoreDir: vi.fn(),
  openLogsDir: vi.fn(),
  openBackupsDir: vi.fn(),
  createConfigBackup: vi.fn(),
}))

const showMessage = vi.hoisted(() => vi.fn())

vi.mock('@/services/rpc', () => ({ rpc }))
vi.mock('@/utils/notification', () => ({ message: showMessage }))
vi.mock('@/components/page-title', () => ({
  PageTitle: () => <h1>{m.settings_label_storage()}</h1>,
}))

const StoragePage = Route.options.component ?? (() => null)

beforeEach(() => {
  vi.clearAllMocks()
  rpc.openAppConfigDir.mockResolvedValue(null)
  rpc.openAppDataDir.mockResolvedValue(null)
  rpc.openCoreDir.mockResolvedValue(null)
  rpc.openLogsDir.mockResolvedValue(null)
  rpc.openBackupsDir.mockResolvedValue(null)
  rpc.createConfigBackup.mockResolvedValue({ name: 'backup-2026-12-02.zip' })
  showMessage.mockResolvedValue(undefined)
})

test('Storage groups directories and backups and invokes each open-directory RPC', async () => {
  const view = await render(<StoragePage />)

  await expect
    .element(view.getByText(m.settings_storage_directories_label()))
    .toBeInTheDocument()
  await expect
    .element(view.getByText(m.settings_storage_backups_label()))
    .toBeInTheDocument()

  await view
    .getByRole('button', {
      name: m.settings_debug_utils_open_config_directory(),
    })
    .click()
  await expect.poll(() => rpc.openAppConfigDir).toHaveBeenCalledTimes(1)

  await view
    .getByRole('button', {
      name: m.settings_debug_utils_open_data_directory(),
    })
    .click()
  await expect.poll(() => rpc.openAppDataDir).toHaveBeenCalledTimes(1)

  await view
    .getByRole('button', {
      name: m.settings_debug_utils_open_core_directory(),
    })
    .click()
  await expect.poll(() => rpc.openCoreDir).toHaveBeenCalledTimes(1)

  await view
    .getByRole('button', {
      name: m.settings_debug_utils_open_log_directory(),
    })
    .click()
  await expect.poll(() => rpc.openLogsDir).toHaveBeenCalledTimes(1)

  await view
    .getByRole('button', {
      name: m.settings_debug_utils_open_backup_directory(),
    })
    .click()
  await expect.poll(() => rpc.openBackupsDir).toHaveBeenCalledTimes(1)
})

test('Create Backup reports success and errors via notification message', async () => {
  const view = await render(<StoragePage />)

  await view
    .getByRole('button', { name: m.settings_debug_utils_create_backup() })
    .click()
  await expect.poll(() => rpc.createConfigBackup).toHaveBeenCalledTimes(1)
  await expect
    .poll(() => showMessage)
    .toHaveBeenCalledWith(
      m.settings_debug_utils_create_backup_success({
        name: 'backup-2026-12-02.zip',
      }),
      { kind: 'info' },
    )

  const failure = new Error('disk full')
  rpc.createConfigBackup.mockRejectedValueOnce(failure)

  await view
    .getByRole('button', { name: m.settings_debug_utils_create_backup() })
    .click()
  await expect
    .poll(() => showMessage)
    .toHaveBeenCalledWith(
      `${m.settings_debug_utils_create_backup_error()}: disk full`,
      { kind: 'error', error: failure },
    )
})
