import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { ActivityProvider } from '@/components/activity/activity-provider'
import { FeedbackProvider } from '@/components/providers/feedback-provider'
import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useEffect } from 'react'
import {
  afterEach,
  beforeEach,
  expect,
  test,
  vi,
  type TestContext,
} from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { Route as EditorPage } from '@/pages/(editor)/editor/css/index'
import { m } from '@/paraglide/messages'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { emit } from '@tauri-apps/api/event'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

const mocks = vi.hoisted(() => {
  const disposable = () => ({ dispose: () => {} })

  return {
    saveSource: vi.fn<(id: string, source: string) => Promise<void>>(),
    instance: {
      onDidChangeCursorPosition: disposable,
      onDidChangeModelContent: disposable,
      onDidChangeModel: disposable,
      getPosition: () => null,
      getModel: () => ({
        canUndo: () => false,
        canRedo: () => false,
        getFullModelRange: () => null,
      }),
      saveViewState: () => null,
      restoreViewState: () => {},
      pushUndoStop: () => {},
      executeEdits: vi.fn(),
      setPosition: vi.fn(),
      revealLineInCenter: vi.fn(),
      focus: () => {},
    },
  }
})

vi.hoisted(() => vi.stubGlobal('isTauri', true))
vi.mock('@monaco-editor/react', () => ({
  default: function Editor({
    value,
    onChange,
    onMount,
  }: {
    value?: string
    onChange?: (value: string) => void
    onMount?: (instance: unknown) => void
  }) {
    useEffect(() => onMount?.(mocks.instance), [onMount])

    return (
      <textarea
        aria-label="source"
        value={value ?? ''}
        onChange={(event) => onChange?.(event.target.value)}
      />
    )
  },
}))
vi.mock('@/pages/(editor)/editor/_modules/use-monaco-theme', () => ({
  useMonacoTheme: () => 'test',
}))
// Monaco and its workers are not under test here.
vi.mock('@/services/monaco', () => ({}))
vi.mock('@/utils/monaco-css', () => ({
  registerCssDataSlotCompletion: () => {},
}))
vi.mock('@/hooks/use-custom-css', () => {
  const state = {
    items: [{ id: 'a', name: 'Mine', source: 'body {}' }],
  }

  return {
    default: () => ({
      state,
      isLoading: false,
      saveSource: mocks.saveSource,
    }),
  }
})
vi.mock('@/components/window/window-control', () => ({
  default: () => null,
}))
vi.mock('@/components/logo/animated-logo', () => ({ default: () => null }))

beforeEach(() => {
  vi.stubGlobal('isTauri', true)
  vi.clearAllMocks()
  mocks.saveSource.mockResolvedValue()
})
afterEach(() => vi.unstubAllGlobals())

const renderEditor = async (onTestFinished: TestContext['onTestFinished']) => {
  const guards: boolean[] = []
  const closed = vi.fn()
  mockIPC(
    (command, args) => {
      expect(command).toBe('call_rpc')
      const { method, params } = args as {
        method: string
        params: { guarded: boolean }
      }
      switch (method) {
        case 'set_window_close_guard':
          guards.push(params.guarded)
          return
        case 'close_guarded_window':
          closed()
          return
      }
      throw new Error(`Unexpected RPC ${method}`)
    },
    { shouldMockEvents: true },
  )
  mockWindows('editor-css')
  const client = new QueryClient()
  const root = createRootRoute({
    component: () => (
      <TestQueryProvider client={client}>
        <TooltipProvider>
          <SnackbarProvider>
            <ActivityProvider>
              <FeedbackProvider>
                <Outlet />
              </FeedbackProvider>
            </ActivityProvider>
          </SnackbarProvider>
        </TooltipProvider>
      </TestQueryProvider>
    ),
  })
  const editor = EditorPage.update({
    id: '/editor/css/',
    path: '/editor/css',
    getParentRoute: () => root,
  } as never)
  const router = createRouter({
    routeTree: root.addChildren([editor]),
    history: createMemoryHistory({ initialEntries: ['/editor/css?uid=a'] }),
  })
  const view = await render(<RouterProvider router={router as never} />)
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
    clearMocks()
  })

  const content = page.getByRole('textbox', { name: 'source' })
  await expect.element(content).toHaveValue('body {}')

  return { content, guards, closed }
}

/** What Tauri sends the page when the system asks to close its window. */
const requestClose = () => emit('tauri://close-requested')

const dialog = () => page.getByRole('alertdialog')

test('a clean editor leaves a close request to the shell', async ({
  onTestFinished,
}) => {
  const { guards } = await renderEditor(onTestFinished)

  await requestClose()

  await expect.element(dialog()).not.toBeInTheDocument()
  expect(guards).toEqual([])
})

test('a close request on unsaved text asks, and can be cancelled or discarded', async ({
  onTestFinished,
}) => {
  const { content, guards, closed } = await renderEditor(onTestFinished)

  await userEvent.fill(content, 'a {}')
  await expect.poll(() => guards).toEqual([true])

  await requestClose()
  await expect.element(dialog()).toBeVisible()
  // The page answers the shell, which gave the guard up to hold the request.
  await expect.poll(() => guards).toEqual([true, true])

  await page.getByRole('button', { name: m.common_cancel() }).last().click()
  await expect.element(dialog()).not.toBeInTheDocument()
  expect(closed).not.toHaveBeenCalled()

  await requestClose()
  await page.getByRole('button', { name: m.editor_close_discard() }).click()

  await expect.poll(() => closed.mock.calls.length).toBe(1)
  await expect.element(content).toHaveValue('body {}')
  await expect.poll(() => guards.at(-1)).toBe(false)
  expect(mocks.saveSource).not.toHaveBeenCalled()
})

test('saving from the question saves, then closes', async ({
  onTestFinished,
}) => {
  const { content, closed } = await renderEditor(onTestFinished)

  await userEvent.fill(content, 'a {}')
  await requestClose()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: m.common_save() })
    .click()

  await expect.poll(() => closed.mock.calls.length).toBe(1)
  expect(mocks.saveSource).toHaveBeenCalledWith('a', 'a {}')
})

test('clearing only changes the text until it is saved', async ({
  onTestFinished,
}) => {
  const { content, guards } = await renderEditor(onTestFinished)

  await page.getByRole('button', { name: m.common_clear() }).click()

  await expect.element(content).toHaveValue('')
  // Through the editor's history, so it can be undone.
  expect(mocks.instance.executeEdits).toHaveBeenCalledOnce()
  expect(mocks.saveSource).not.toHaveBeenCalled()
  await expect.poll(() => guards).toEqual([true])
})

test('a failed save stays in the window until dismissed or saved', async ({
  onTestFinished,
}) => {
  const { content, closed } = await renderEditor(onTestFinished)
  mocks.saveSource.mockRejectedValue(
    Object.assign(new Error('Unrecognised input'), { line: 3 }),
  )
  const apply = page.getByRole('button', { name: m.common_apply() })
  const alert = page.getByRole('alert')

  await userEvent.fill(content, 'a {')
  await page.getByRole('button', { name: m.common_save() }).click()

  await expect.element(page.getByText('Unrecognised input')).toBeVisible()
  expect(closed).not.toHaveBeenCalled()

  await page
    .getByRole('button', { name: m.editor_go_to_line({ line: 3 }) })
    .click()
  expect(mocks.instance.setPosition).toHaveBeenCalledWith({
    lineNumber: 3,
    column: 1,
  })

  await page.getByRole('button', { name: m.common_close() }).click()
  await expect.element(alert).not.toBeInTheDocument()

  await apply.click()
  await expect.element(alert).toBeVisible()

  mocks.saveSource.mockResolvedValue()
  await apply.click()
  await expect.element(alert).not.toBeInTheDocument()
})
