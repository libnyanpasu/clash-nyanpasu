import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { m } from '@/paraglide/messages'
import { byteUnitLabel } from '@/utils/information-unit'
import CoreLogStorageConfig from '../src/pages/(main)/main/settings/nyanpasu/logs/_modules/core-log-storage-config'
import LogFileConfig from '../src/pages/(main)/main/settings/nyanpasu/logs/_modules/log-file-config'

const save = vi.hoisted(() => vi.fn())
vi.mock('@nyanpasu/query', () => ({
  useSetting: (key: string) => {
    const defaults: Record<string, unknown> = {
      max_log_files: 7,
      max_log_file_size: 10,
      core_logs: {
        shard_size_mib: 16,
        max_size_mib: 64,
        compression: 'trained',
      },
    }
    const [value, setValue] = useState(defaults[key])

    return {
      value,
      isPending: false,
      upsert: (next: unknown) => {
        save(key, next)
        setValue(next)
      },
    }
  },
}))

test('an arbitrary shard raises the minimum, preserves compression and disables smaller budgets', async () => {
  save.mockClear()
  await render(
    <ToastProvider>
      <CoreLogStorageConfig />
    </ToastProvider>,
  )

  const shard = page.getByRole('combobox', {
    name: m.settings_clash_settings_core_log_shard_size_label(),
  })
  const budget = page.getByRole('combobox', {
    name: m.settings_clash_settings_core_log_max_size_label(),
  })
  const unit = byteUnitLabel('MiB')
  await shard.fill('45')
  await userEvent.keyboard('{Enter}')
  await expect.element(budget).toHaveValue('90')
  expect(save).toHaveBeenCalledWith('core_logs', {
    shard_size_mib: 45,
    max_size_mib: 90,
    compression: 'trained',
  })
  await expect
    .element(page.getByText(m.settings_logs_min_budget({ min: '90 ' + unit })))
    .toBeVisible()

  await budget.click()
  await expect
    .element(page.getByRole('option', { name: /^64 / }))
    .toBeDisabled()
  await budget.fill('89')
  await userEvent.keyboard('{Enter}')
  await expect.element(budget).toHaveAttribute('aria-invalid', 'true')
  expect(save).toHaveBeenCalledTimes(1)
  await budget.fill('4096')
  await userEvent.keyboard('{Enter}')
  expect(save).toHaveBeenLastCalledWith('core_logs', {
    shard_size_mib: 45,
    max_size_mib: 4096,
    compression: 'trained',
  })
  await shard.fill('256')
  await userEvent.keyboard('{Enter}')
  expect(save).toHaveBeenLastCalledWith('core_logs', {
    shard_size_mib: 256,
    max_size_mib: 4096,
    compression: 'trained',
  })
})

test('app log limits save the widened maxima and restore invalid drafts with a toast', async () => {
  save.mockClear()
  await render(
    <ToastProvider>
      <LogFileConfig />
    </ToastProvider>,
  )
  const files = page.getByRole('combobox', {
    name: m.settings_nyanpasu_max_log_files_label(),
  })
  const size = page.getByRole('combobox', {
    name: m.settings_nyanpasu_max_log_file_size_label(),
  })
  await files.fill('365')
  await userEvent.keyboard('{Tab}')
  await size.fill('1024')
  await userEvent.keyboard('{Enter}')
  await files.fill('366')
  await userEvent.keyboard('{Tab}')
  await expect.element(files).toHaveValue('365')
  await expect
    .element(
      page.getByText(
        m.settings_logs_reverted({
          value: '365',
          reason: m.settings_logs_range_error({ min: 1, max: '365' }),
        }),
      ),
    )
    .toBeVisible()
  await size.fill('0')
  await userEvent.keyboard('{Enter}')
  await expect.element(size).toHaveAttribute('aria-invalid', 'true')
  expect(save.mock.calls).toEqual([
    ['max_log_files', 365],
    ['max_log_file_size', 1024],
  ])
})
