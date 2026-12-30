import { createContext, useContext } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import ReleaseChannelPreference from '../src/pages/(main)/main/settings/about/updates/_modules/release-channel-preference'
import UpdatePreferencesSection from '../src/pages/(main)/main/settings/about/updates/_modules/update-preferences-section'

const defaultPreferences = {
  autoCheck: true,
  autoDownload: false,
  loaded: true,
  autoCheckPending: false,
  autoDownloadPending: false,
}

// The real useSetting subscribes inside the controls, below a memoized parent.
const PreferencesContext = createContext(defaultPreferences)

function preferences(overrides: Partial<typeof defaultPreferences> = {}) {
  return (
    <PreferencesContext value={{ ...defaultPreferences, ...overrides }}>
      <UpdatePreferencesSection />
    </PreferencesContext>
  )
}

const state = vi.hoisted(() => ({
  channel: 'stable',
  installedChannel: 'stable',
  mutationPending: false,
  isBusy: false,
  supported: true,
  offeredVersion: undefined as string | undefined,
  upsert: vi.fn(),
  changeChannel: vi.fn(),
}))

beforeEach(() => {
  state.channel = 'stable'
  state.installedChannel = 'stable'
  state.mutationPending = false
  state.isBusy = false
  state.supported = true
  state.offeredVersion = undefined
  vi.clearAllMocks()
})

vi.mock('@nyanpasu/query', () => ({
  useSetting: (key: string) => {
    const settings = useContext(PreferencesContext)
    const isAutoCheck = key === 'enable_auto_check_update'
    const value = isAutoCheck ? settings.autoCheck : settings.autoDownload

    return {
      value: settings.loaded ? value : undefined,
      isPending: isAutoCheck
        ? settings.autoCheckPending
        : settings.autoDownloadPending,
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
  useNyanpasuUpdate: () => ({
    currentVersion: '2.1.0-alpha+abc1234',
    hasNewVersion: state.offeredVersion !== undefined,
    isBusy: state.isBusy,
    snapshot: {
      supported: state.supported,
      release: state.offeredVersion && { version: state.offeredVersion },
    },
  }),
}))
vi.mock('@/utils', () => ({ formatError: String }))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
}))

// An option's accessible name is its channel followed by the summary.
function option(view: Awaited<ReturnType<typeof render>>, channel: string) {
  return view.getByRole('option', { name: new RegExp(`^${channel}`) })
}

test('automatic downloads default off and require automatic checks', async ({
  onTestFinished,
}) => {
  const view = await render(preferences())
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

  await view.rerender(preferences({ autoCheck: false }))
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
  const view = await render(preferences({ loaded: false }))
  onTestFinished(async () => view.unmount())

  const autoCheck = view.getByRole('switch', {
    name: m.settings_label_about_auto_check_updates(),
  })
  const autoDownload = view.getByRole('switch', {
    name: m.settings_about_auto_download_label(),
  })
  await expect.element(autoCheck).toBeDisabled()
  await expect.element(autoDownload).toBeDisabled()

  await view.rerender(preferences({ autoCheckPending: true }))
  await expect.element(autoCheck).toBeDisabled()
  await expect.element(autoDownload).toBeDisabled()

  await view.rerender(preferences({ autoDownloadPending: true }))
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

  expect(
    view.container.querySelector(
      '[data-slot="about-release-channel-preference"]',
    ),
  ).not.toBeNull()
  const channel = view.getByRole('combobox', {
    name: m.release_channel_label(),
  })
  await expect
    .element(channel.getByText(m.release_channel_stable(), { exact: true }))
    .toBeVisible()

  await channel.click()
  await expect
    .element(view.getByText(m.release_channel_nightly_summary()))
    .toBeVisible()
  await option(view, m.release_channel_beta()).click()
  expect(state.changeChannel).toHaveBeenCalledWith('beta')
})

test('the stable notice only shows while a beta build is installed', async ({
  onTestFinished,
}) => {
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  const notice = view.getByText(m.release_channel_stable_notice())
  await expect.element(notice).not.toBeInTheDocument()

  state.installedChannel = 'beta'
  await view.rerender(<ReleaseChannelPreference key="beta-build" />)
  await expect.element(notice).toBeVisible()
})

test('nightly installations confirm before choosing where to leave for', async ({
  onTestFinished,
}) => {
  state.channel = 'nightly'
  state.installedChannel = 'nightly'
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  await expect
    .element(view.getByText(m.release_channel_nightly_exit_hint()))
    .toBeVisible()
  const channel = view.getByRole('combobox', {
    name: m.release_channel_label(),
  })
  const beta = { channel: m.release_channel_beta() }
  const dialog = view.getByRole('alertdialog')

  await channel.click()
  await option(view, m.release_channel_beta()).click()
  await expect.element(dialog).toBeVisible()
  await view.getByRole('button', { name: m.common_cancel() }).click()
  await expect.element(dialog).not.toBeInTheDocument()
  expect(state.changeChannel).not.toHaveBeenCalled()

  await channel.click()
  await option(view, m.release_channel_beta()).click()
  await view
    .getByRole('button', { name: m.release_channel_exit_confirm(beta) })
    .click()
  expect(state.changeChannel).toHaveBeenCalledExactlyOnceWith('beta')
})

test('a nightly installation waiting to leave shows what it waits for', async ({
  onTestFinished,
}) => {
  state.channel = 'beta'
  state.installedChannel = 'nightly'
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  const waiting = view.getByText(
    m.release_channel_nightly_waiting_notice({
      channel: m.release_channel_beta(),
      version: '2.1.0',
    }),
  )
  await expect.element(waiting).toBeVisible()

  // The mocked hooks cannot notify the component, so a new key re-reads them.
  // A nightly of the same version is not the awaited release.
  state.offeredVersion = '2.1.0-alpha+def5678'
  await view.rerender(<ReleaseChannelPreference key="nightly-offer" />)
  await expect.element(waiting).toBeVisible()

  state.offeredVersion = '2.1.0-beta.1'
  await view.rerender(<ReleaseChannelPreference key="release-offer" />)
  await expect
    .element(view.getByText(m.release_channel_nightly_leaving_notice()))
    .toBeVisible()

  // Changing the choice does not ask again.
  await view.getByRole('combobox', { name: m.release_channel_label() }).click()
  await option(view, m.release_channel_nightly()).click()
  expect(state.changeChannel).toHaveBeenCalledExactlyOnceWith('nightly')
})

test('nightly installations the updater cannot replace keep their channel', async ({
  onTestFinished,
}) => {
  state.channel = 'nightly'
  state.installedChannel = 'nightly'
  state.supported = false
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  await expect
    .element(view.getByText(m.release_channel_nightly_source_notice()))
    .toBeVisible()
  await view.getByRole('combobox', { name: m.release_channel_label() }).click()

  for (const name of [m.release_channel_stable(), m.release_channel_beta()]) {
    await expect
      .element(option(view, name))
      .toHaveAttribute('aria-disabled', 'true')
  }
  await expect
    .element(option(view, m.release_channel_nightly()))
    .not.toHaveAttribute('aria-disabled', 'true')
  expect(state.changeChannel).not.toHaveBeenCalled()
})

test('channel selection disables while updates are busy or the mutation is pending', async ({
  onTestFinished,
}) => {
  state.isBusy = true
  const view = await render(<ReleaseChannelPreference />)
  onTestFinished(async () => view.unmount())

  const channel = view.getByRole('combobox', {
    name: m.release_channel_label(),
  })
  await expect.element(channel).toBeDisabled()

  state.isBusy = false
  state.mutationPending = true
  await view.rerender(<ReleaseChannelPreference key="pending" />)
  await expect.element(channel).toBeDisabled()
  expect(state.changeChannel).not.toHaveBeenCalled()
})
