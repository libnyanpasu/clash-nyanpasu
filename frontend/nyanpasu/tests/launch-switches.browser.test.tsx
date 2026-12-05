import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import AutoLaunchSwitch from '../src/pages/(main)/main/settings/system/service/_modules/auto-launch-switch'
import SilentLaunchSwitch from '../src/pages/(main)/main/settings/system/service/_modules/slient-launch-switch'

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  message: vi.fn(),
}))

vi.mock('@nyanpasu/query', () => ({
  useSystemSetting: () => ({
    value: false,
    upsert: mocks.upsert,
    isPending: false,
  }),
  useSetting: () => ({ value: false, upsert: mocks.upsert, isPending: false }),
}))

vi.mock('@/utils/notification', () => ({ message: mocks.message }))

beforeEach(() => {
  mocks.upsert.mockReset()
  mocks.upsert.mockRejectedValue(new Error('registry write denied'))
  mocks.message.mockReset()
})

test.each([
  [
    'start on system startup',
    AutoLaunchSwitch,
    'Could not change the startup setting',
  ],
  [
    'start in background',
    SilentLaunchSwitch,
    'Could not change the background start setting',
  ],
])(
  'a failed %s change reports a localized title',
  async (_, LaunchSwitch, title) => {
    const view = await render(<LaunchSwitch />)

    await page.getByRole('switch').click()

    await expect.poll(() => mocks.message.mock.calls.length).toBe(1)
    expect(mocks.upsert).toHaveBeenCalledWith(true)
    expect(mocks.message).toHaveBeenCalledWith(
      'registry write denied',
      expect.objectContaining({ title, kind: 'error' }),
    )

    await view.unmount()
  },
)
