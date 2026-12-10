import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import ReleaseChannelPreference from '../src/pages/(main)/main/settings/about/updates/_modules/release-channel-preference'
import UpdatePreferencesSection from '../src/pages/(main)/main/settings/about/updates/_modules/update-preferences-section'

const state = vi.hoisted(() => ({
  autoCheck: true,
  autoDownload: false,
  loaded: true,
  autoCheckPending: false,
  autoDownloadPending: false,
  channel: 'stable',
  installedChannel: 'stable',
  mutationPending: false,
  isBusy: false,
  upsert: vi.fn(),
  changeChannel: vi.fn(),
}))

beforeEach(() => {
  state.autoCheck = true
  state.autoDownload = false
  state.loaded = true
  state.autoCheckPending = false
  state.autoDownloadPending = false
  state.channel = 'stable'
  state.installedChannel = 'stable'
  state.mutationPending = false
  state.isBusy = false
  vi.clearAllMocks()
})

vi.mock('@nyanpasu/query', () => ({
  useSetting: (key: string) => {
    const isAutoCheck = key === 'enable_auto_check_update'
    return {
      value: !state.loaded
        ? undefined
        : isAutoCheck
          ? state.autoCheck
          : state.autoDownload,
      isPending: isAutoCheck
        ? state.autoCheckPending
        : state.autoDownloadPending,
      upsert: state.upsert,
    }
  },
  useReleaseChannel: () => ({
    query: {
      data: { current: state.channel, installed: state.installedChannel },
    },
    mutation: {
      mutateAsync: state.changeChannel,
      isPending: state.mutationPending,
    },
  }),
}))
vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => ({ isBusy: state.isBusy }),
}))
vi.mock('@/utils', () => ({ formatError: String }))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
}))

test('automatic downloads default off and require automatic checks', async ({
  onTestFinished,
}) => {
  state.autoCheck = true
  state.autoDownload = false
  const view = await render(<UpdatePreferencesSection />)
  onTestFinished(async () => view.unmount())

  expect(
    view.container.querySelector(
      '[data-slot="about-update-preferences-section"]',
    ),
  ).not.toBeNull()
  await expect
    .element(
      view.getByRole('heading', { name: m.settings_about_preferences_title() }),
    )
    .toBeVisible()
  expect(
    view.container.querySelectorAll('[data-slot="item-switch"]'),
  ).toHaveLength(2)
  const autoCheck = view.getByRole('switch', {
    name: m.settings_label_about_auto_check_updates(),
  })
  const autoDownload = view.getByRole('switch', {
    name: m.settings_about_auto_download_label(),
  })
  await expect.element(autoCheck).toBeChecked()
  await expect.element(autoDownload).not.toBeChecked()
  await expect.element(autoDownload).toBeEnabled()

  state.autoCheck = false
  await view.rerender(<UpdatePreferencesSection />)
  await expect.element(autoDownload).toBeDisabled()
  expect(state.upsert).not.toHaveBeenCalled()
})

test('toggling preference switches saves each setting', async ({
  onTestFinished,
}) => {
  const view = await render(<UpdatePreferencesSection />)
  onTestFinished(async () => view.unmount())

  await view
    .getByRole('switch', {
      name: m.settings_label_about_auto_check_updates(),
    })
    .click()
  expect(state.upsert).toHaveBeenNthCalledWith(1, false)

  await view
    .getByRole('switch', { name: m.settings_about_auto_download_label() })
    .click()
  expect(state.upsert).toHaveBeenNthCalledWith(2, true)
})

test('preferences remain disabled until configuration is available or while saving', async ({
  onTestFinished,
}) => {
  state.loaded = false
  const view = await render(<UpdatePreferencesSection />)
  onTestFinished(async () => view.unmount())

  const autoCheck = view.getByRole('switch', {
    name: m.settings_label_about_auto_check_updates(),
  })
  const autoDownload = view.getByRole('switch', {
    name: m.settings_about_auto_download_label(),
  })
  await expect.element(autoCheck).toBeDisabled()
  await expect.element(autoDownload).toBeDisabled()

  state.loaded = true
  state.autoCheckPending = true
  await view.rerender(<UpdatePreferencesSection />)
  await expect.element(autoCheck).toBeDisabled()
  await expect.element(autoDownload).toBeDisabled()

  state.autoCheckPending = false
  state.autoDownloadPending = true
  await view.rerender(<UpdatePreferencesSection />)
  await expect.element(autoCheck).toBeEnabled()
  await expect.element(autoDownload).toBeDisabled()
  expect(state.upsert).not.toHaveBeenCalled()
})

test('release channel selects another channel through the mutation', async ({
  onTestFinished,
}) => {
  state.channel = 'stable'
  state.installedChannel = 'stable'
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  const group = view.getByRole('radiogroup', {
    name: m.release_channel_label(),
  })
  expect(
    view.container.querySelector(
      '[data-slot="about-release-channel-preference"]',
    ),
  ).not.toBeNull()
  expect(
    view.container.querySelector('[data-slot="connected-button-group"]'),
  ).not.toBeNull()
  await expect.element(group).toBeVisible()
  const stable = group.getByRole('radio', { name: m.release_channel_stable() })
  const beta = group.getByRole('radio', { name: m.release_channel_beta() })
  await expect.element(stable).toBeChecked()
  await expect.element(beta).not.toBeChecked()
  await expect
    .element(view.getByText(m.release_channel_stable_notice()))
    .toBeVisible()

  await beta.click()
  expect(state.changeChannel).toHaveBeenCalledWith('beta')

  state.changeChannel.mockReset()
  await stable.click()
  expect(state.changeChannel).not.toHaveBeenCalled()
})

test('nightly installations lock channel selection with the nightly notice', async ({
  onTestFinished,
}) => {
  state.channel = 'nightly'
  state.installedChannel = 'nightly'
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  await expect
    .element(view.getByText(m.release_channel_nightly_notice()))
    .toBeVisible()
  for (const channel of [
    m.release_channel_stable(),
    m.release_channel_beta(),
    m.release_channel_nightly(),
  ]) {
    await expect
      .element(view.getByRole('radio', { name: channel }))
      .toBeDisabled()
  }

  const betaElement = view
    .getByRole('radio', { name: m.release_channel_beta() })
    .element()
  if (!(betaElement instanceof HTMLElement)) {
    throw new Error('Beta channel control is not available')
  }
  betaElement.click()
  expect(state.changeChannel).not.toHaveBeenCalled()
})

test('channel selection disables while updates are busy or the mutation is pending', async ({
  onTestFinished,
}) => {
  state.isBusy = true
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  for (const channel of [
    m.release_channel_stable(),
    m.release_channel_beta(),
    m.release_channel_nightly(),
  ]) {
    await expect
      .element(view.getByRole('radio', { name: channel }))
      .toBeDisabled()
  }

  state.isBusy = false
  state.mutationPending = true
  await view.rerender(<ReleaseChannelPreference />)
  for (const channel of [
    m.release_channel_stable(),
    m.release_channel_beta(),
    m.release_channel_nightly(),
  ]) {
    await expect
      .element(view.getByRole('radio', { name: channel }))
      .toBeDisabled()
  }
  expect(state.changeChannel).not.toHaveBeenCalled()
})
