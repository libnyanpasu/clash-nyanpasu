import { useEffect } from 'react'
import { expect, onTestFinished, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import {
  AppWindow,
  CssEditorWindow,
  DnsHostsEditorWindow,
  EditorWindow,
  FirstRunWindow,
  MainWindow,
  ProfileEditorWindow,
  TrayMenuWindow,
  useAppWindowKind,
  useMatchesAppWindow,
} from '@/components/window/app-window'
import type { WindowAdapter } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'

const platform = { surface: 'desktop', clientOs: 'linux' } as const

const createWindow = (label: string): WindowAdapter => ({
  label: () => label,
  close: vi.fn().mockResolvedValue(undefined),
  show: vi.fn().mockResolvedValue(undefined),
  minimize: vi.fn().mockResolvedValue(undefined),
  maximize: vi.fn().mockResolvedValue(undefined),
  isAlwaysOnTop: vi.fn().mockResolvedValue(false),
  setAlwaysOnTop: vi.fn().mockResolvedValue(undefined),
  isMaximized: vi.fn().mockResolvedValue(false),
  isFullscreen: vi.fn().mockResolvedValue(false),
  toggleMaximize: vi.fn().mockResolvedValue(undefined),
  isMinimized: vi.fn().mockResolvedValue(false),
  theme: vi.fn().mockResolvedValue(null),
  setTheme: vi.fn().mockResolvedValue(undefined),
  onCloseRequested: vi.fn().mockResolvedValue(() => {}),
  onThemeChanged: vi.fn().mockResolvedValue(() => {}),
})

function MountProbe({
  name,
  onMount,
}: {
  name: string
  onMount: (name: string) => void
}) {
  useEffect(() => {
    onMount(name)
  }, [name, onMount])

  return <span>{name}</span>
}

test('window hooks classify and match explicit adapters', async ({
  onTestFinished,
}) => {
  const Probe = () => {
    const kind = useAppWindowKind()
    return (
      <span>
        {kind ?? 'null'}:{String(useMatchesAppWindow('editor'))}:
        {String(useMatchesAppWindow('editor-profile'))}:
        {String(useMatchesAppWindow(['main', 'editor-css']))}
      </span>
    )
  }

  const view = await render(
    <PlatformProvider
      platform={platform}
      bridge="tauri"
      window={createWindow('editor-profile-abc')}
    >
      <Probe />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  await expect
    .element(page.getByText('editor-profile:true:true:false'))
    .toBeInTheDocument()
})

test('window hooks and gates treat an explicit null adapter as unavailable', async ({
  onTestFinished,
}) => {
  const Probe = () => {
    const kind = useAppWindowKind()
    return (
      <>
        <span>
          {kind ?? 'null'}:{String(useMatchesAppWindow('main'))}:
          {String(useMatchesAppWindow(['main', 'editor']))}
        </span>
        <MainWindow fallback={<span>main-fallback</span>}>
          <span>main-content</span>
        </MainWindow>
      </>
    )
  }

  const view = await render(
    <PlatformProvider platform={platform} bridge="tauri" window={null}>
      <Probe />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  await expect.element(page.getByText('null:false:false')).toBeInTheDocument()
  await expect.element(page.getByText('main-fallback')).toBeVisible()
  await expect.element(page.getByText('main-content')).not.toBeInTheDocument()
})

const gateCases: readonly {
  label: string | null
  visible: readonly string[]
}[] = [
  { label: 'main', visible: ['main'] },
  { label: 'first-run', visible: ['first-run'] },
  { label: 'tray-menu', visible: ['tray-menu'] },
  { label: 'editor', visible: ['editor'] },
  {
    label: 'editor-profile-profile-1',
    visible: ['editor', 'editor-profile'],
  },
  {
    label: 'editor-css-styles-1',
    visible: ['editor', 'editor-css'],
  },
  {
    label: 'editor-dns-hosts',
    visible: ['editor', 'editor-dns-hosts'],
  },
  { label: 'something-else', visible: [] },
  { label: null, visible: [] },
]

test.each(gateCases)(
  'window gates mount only matching children for %j',
  async ({ label, visible }) => {
    const mounted = vi.fn()
    const window = label === null ? null : createWindow(label)
    const renderGate = (name: string) => (
      <MountProbe name={name} onMount={mounted} />
    )

    const view = await render(
      <PlatformProvider platform={platform} bridge="tauri" window={window}>
        <MainWindow>{renderGate('main')}</MainWindow>
        <FirstRunWindow>{renderGate('first-run')}</FirstRunWindow>
        <TrayMenuWindow>{renderGate('tray-menu')}</TrayMenuWindow>
        <EditorWindow>{renderGate('editor')}</EditorWindow>
        <ProfileEditorWindow>
          {renderGate('editor-profile')}
        </ProfileEditorWindow>
        <CssEditorWindow>{renderGate('editor-css')}</CssEditorWindow>
        <DnsHostsEditorWindow>
          {renderGate('editor-dns-hosts')}
        </DnsHostsEditorWindow>
        <AppWindow when="main" fallback={<span>generic-fallback</span>}>
          {renderGate('generic-main')}
        </AppWindow>
      </PlatformProvider>,
    )
    onTestFinished(() => view.unmount())

    for (const name of visible) {
      await expect.element(page.getByText(name)).toBeInTheDocument()
    }
    const expectedMounted = visible.includes('main')
      ? [...visible, 'generic-main'].sort()
      : [...visible].sort()
    expect(mounted.mock.calls.map(([name]) => name).sort()).toEqual(
      expectedMounted,
    )
    if (visible.includes('main')) {
      await expect
        .element(page.getByText('generic-fallback'))
        .not.toBeInTheDocument()
    } else {
      await expect.element(page.getByText('generic-fallback')).toBeVisible()
    }
  },
)

test('AppWindow renders fallback for a mismatched kind and children for an OR condition', async ({
  onTestFinished,
}) => {
  const mismatched = await render(
    <PlatformProvider
      platform={platform}
      bridge="tauri"
      window={createWindow('first-run')}
    >
      <AppWindow when={['main', 'tray-menu']} fallback={<span>fallback</span>}>
        <span>children</span>
      </AppWindow>
    </PlatformProvider>,
  )
  onTestFinished(() => mismatched.unmount())
  await expect.element(page.getByText('fallback')).toBeVisible()
  await expect.element(page.getByText('children')).not.toBeInTheDocument()
  await mismatched.unmount()

  const matched = await render(
    <PlatformProvider
      platform={platform}
      bridge="tauri"
      window={createWindow('tray-menu')}
    >
      <AppWindow when={['main', 'tray-menu']} fallback={<span>fallback</span>}>
        <span>children</span>
      </AppWindow>
    </PlatformProvider>,
  )
  onTestFinished(() => matched.unmount())
  await expect.element(page.getByText('children')).toBeVisible()
  await expect.element(page.getByText('fallback')).not.toBeInTheDocument()
})

test('a mismatched gate does not mount its excluded children', async ({
  onTestFinished,
}) => {
  const mounted = vi.fn()
  const view = await render(
    <PlatformProvider
      platform={platform}
      bridge="tauri"
      window={createWindow('main')}
    >
      <EditorWindow>
        <MountProbe name="excluded" onMount={mounted} />
      </EditorWindow>
      <span>ready</span>
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  await expect.element(page.getByText('ready')).toBeVisible()
  expect(mounted).not.toHaveBeenCalled()
  await expect.element(page.getByText('excluded')).not.toBeInTheDocument()
})
