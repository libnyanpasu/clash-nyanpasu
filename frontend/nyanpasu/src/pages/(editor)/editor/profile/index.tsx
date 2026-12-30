import { editor } from 'monaco-editor'
import { useCallback, useState } from 'react'
import z from 'zod'
import { FloatingBoundaryProvider } from '@nyanpasu/ui/floating-boundary'
import { RequireCapability } from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { getRuntime } from '@/services/runtime'
import { formatError } from '@/utils'
import { ask, describeError } from '@/utils/notification'
import { closeEditorWindow } from '@/utils/open-editor'
import MonacoEditor from '@monaco-editor/react'
import { useLockFn } from '@nyanpasu/hooks'
import { createBrowserAdapter } from '@nyanpasu/platform'
import { usePlatform, useWindowAdapter } from '@nyanpasu/platform/react'
import { useProfileContent } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import ActionButton from '../_modules/action-button'
import Chip from '../_modules/chip'
import { EditorFooter } from '../_modules/footer'
import Header from '../_modules/header'
import { useCurrentProfile, useDraft } from '../_modules/hooks'
import LoadingSkeleton from '../_modules/loading-skeleton'
import { SaveErrorAlert, type SaveFailure } from '../_modules/save-error'
import { EDITOR_SHORTCUTS, useShortcuts } from '../_modules/shortcuts'
import { EditorStatus, findError } from '../_modules/status'
import {
  EditorToolbar,
  EditorTools,
  ShortcutTooltip,
} from '../_modules/toolbar'
import { useMonacoTheme } from '../_modules/use-monaco-theme'
import {
  beforeEditorMount,
  getMonacoFontFamily,
  replaceContent,
} from '../_modules/utils'

const LANGUAGE_LABELS: Record<string, string> = {
  yaml: 'YAML',
  javascript: 'JavaScript',
  lua: 'Lua',
}

export const Route = createFileRoute('/(editor)/editor/profile/')({
  component: GuardedRouteComponent,
  validateSearch: z.object({
    uid: z.string(),
  }),
})

function GuardedRouteComponent() {
  return (
    <RequireCapability
      permission="profile:read"
      fallback={<RestrictedContent />}
    >
      <RouteComponent />
    </RequireCapability>
  )
}

function RouteComponent() {
  const { clientOs } = usePlatform()
  const currentWindow = useWindowAdapter()
  const { uid } = Route.useSearch()

  const monacoTheme = useMonacoTheme()

  const [editorInstance, setEditorInstance] =
    useState<editor.IStandaloneCodeEditor | null>(null)
  const [markers, setMarkers] = useState<editor.IMarker[]>([])
  const [wordWrap, setWordWrap] = useState(false)

  const currentProfile = useCurrentProfile(uid)
  const readOnly = currentProfile.data?.readOnly ?? false

  const content = useProfileContent(uid)

  const [editorValue, setEditorValue] = useDraft(content.query.data)
  const isDirty =
    editorValue !== undefined &&
    content.query.data !== undefined &&
    editorValue !== content.query.data

  const [saveFailure, setSaveFailure] = useState<SaveFailure | null>(null)

  const saveTask = useBlockTask(
    `save-profile-content-${uid}`,
    async (close: boolean) => {
      if (!editorValue || readOnly) {
        return
      }

      const invalid = findError(markers)

      if (invalid) {
        setSaveFailure({
          kind: 'error',
          message: m.editor_validate_error_message(),
          line: invalid.startLineNumber,
        })

        return
      }

      try {
        await content.upsert.mutateAsync(editorValue)
      } catch (error) {
        setSaveFailure({
          kind: 'error',
          ...(await describeError(formatError(error), error)),
        })
        return
      }

      setSaveFailure(null)

      if (close) {
        await closeEditorWindow(currentWindow)
      }
    },
  )

  const handleSave = useLockFn(saveTask.execute)

  const handleBeforeClose = useLockFn(async () => {
    if (isDirty) {
      const result = await ask(m.editor_before_close_message(), {
        kind: 'warning',
      })

      if (!result) {
        return false
      }
    }

    return true
  })

  const handleCancel = useLockFn(async () => {
    const result = await handleBeforeClose()

    if (!result) {
      return
    }

    await closeEditorWindow(currentWindow)
  })

  const handleReset = useLockFn(async () => {
    const saved = content.query.data
    if (editorInstance && saved !== undefined) {
      replaceContent(editorInstance, saved)
    }
    setEditorValue(saved)
  })

  useShortcuts([
    [EDITOR_SHORTCUTS.apply, () => handleSave(false)],
    [EDITOR_SHORTCUTS.save, () => handleSave(true)],
    [EDITOR_SHORTCUTS.close, handleCancel],
    [EDITOR_SHORTCUTS.wordWrap, () => setWordWrap((wordWrap) => !wordWrap)],
  ])

  const handleEditorDidMount = useCallback(
    (editor: editor.IStandaloneCodeEditor) => {
      setEditorInstance(editor)

      // Enable URL detection and handling
      editor.onMouseDown((e) => {
        const position = e.target.position
        if (!position) return

        // Get the model
        const model = editor.getModel()
        if (!model) return

        // Get the word at the clicked position
        const wordAtPosition = model.getWordAtPosition(position)
        if (!wordAtPosition) return

        // More comprehensive URL regex pattern
        const urlRegex = /\b(?:https?:\/\/|www\.)[^\s<>"']*[^<>\s"',.!?]/gi

        // Check if the clicked word is part of a URL
        const lineContent = model.getLineContent(position.lineNumber)
        let match

        while ((match = urlRegex.exec(lineContent)) !== null) {
          const urlStart = match.index + 1
          const urlEnd = urlStart + match[0].length

          // Check if the click position is within the URL
          if (position.column >= urlStart && position.column <= urlEnd) {
            // Only handle Ctrl+Click or Cmd+Click
            if (e.event.ctrlKey || e.event.metaKey) {
              // Add protocol if missing (for www. URLs)
              const url = match[0].startsWith('http')
                ? match[0]
                : `https://${match[0]}`
              const browser = createBrowserAdapter(getRuntime())
              if (browser) {
                browser.openExternal(url)
              } else {
                rpc.openThat(url)
              }
              e.event.preventDefault()
              break
            }
          }
        }
      })
    },
    [],
  )

  const [floatingBoundary, setFloatingBoundary] =
    useState<HTMLDivElement | null>(null)

  return (
    <>
      <Header
        title={
          currentProfile.data &&
          `${currentProfile.data.name}.${currentProfile.data.extension}`
        }
        dirty={isDirty}
        beforeClose={handleBeforeClose}
        onClose={() => closeEditorWindow(currentWindow)}
      />

      <div
        ref={setFloatingBoundary}
        className="relative flex min-h-0 flex-1 flex-col"
        data-slot="app-floating-boundary"
      >
        <FloatingBoundaryProvider boundary={floatingBoundary}>
          {content.query.isLoading || currentProfile.isLoading ? (
            <LoadingSkeleton />
          ) : (
            <>
              <EditorToolbar>
                <div
                  className="text-sm font-medium"
                  data-slot="editor-header-language"
                >
                  {LANGUAGE_LABELS[currentProfile.data?.language ?? '']}
                </div>

                {readOnly && (
                  <Chip className="bg-secondary-container text-on-secondary-container">
                    {m.editor_read_only_chip()}
                  </Chip>
                )}

                <div className="flex-1" />

                <EditorTools
                  editor={editorInstance}
                  readOnly={readOnly}
                  canFormat={currentProfile.data?.language !== 'lua'}
                  wordWrap={wordWrap}
                  onWordWrapChange={setWordWrap}
                />
              </EditorToolbar>

              <div className="min-h-0 flex-1" data-slot="editor-content">
                <MonacoEditor
                  className="h-full w-full"
                  value={editorValue}
                  language={currentProfile.data?.language}
                  path={currentProfile.data?.virtualPath}
                  theme={monacoTheme}
                  beforeMount={beforeEditorMount}
                  onMount={handleEditorDidMount}
                  onChange={setEditorValue}
                  onValidate={setMarkers}
                  loading={<LoadingSkeleton />}
                  options={{
                    readOnly,
                    wordWrap: wordWrap ? 'on' : 'off',
                    mouseWheelZoom: true,
                    renderValidationDecorations: 'on',
                    tabSize: currentProfile.data?.language === 'yaml' ? 2 : 4,
                    minimap: { enabled: false },
                    // Scrolling stops at the last line, so a short view
                    // never ends up showing nothing but blank space.
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    fontLigatures: true,
                    smoothScrolling: true,
                    fontFamily: getMonacoFontFamily(clientOs),
                    quickSuggestions: {
                      strings: true,
                      comments: true,
                      other: true,
                    },
                  }}
                />
              </div>

              <SaveErrorAlert
                failure={saveFailure}
                editor={editorInstance}
                onDismiss={() => setSaveFailure(null)}
              />

              <EditorFooter
                status={
                  <EditorStatus editor={editorInstance} markers={markers} />
                }
              >
                <ActionButton disabled={!isDirty} onClick={handleReset}>
                  {m.common_reset()}
                </ActionButton>

                <ShortcutTooltip shortcut={EDITOR_SHORTCUTS.close}>
                  <ActionButton onClick={handleCancel}>
                    {m.common_cancel()}
                  </ActionButton>
                </ShortcutTooltip>

                <ShortcutTooltip shortcut={EDITOR_SHORTCUTS.apply}>
                  <ActionButton
                    className="px-5"
                    variant="flat"
                    disabled={readOnly}
                    loading={saveTask.isPending}
                    onClick={() => handleSave(false)}
                  >
                    {m.common_apply()}
                  </ActionButton>
                </ShortcutTooltip>

                <ShortcutTooltip shortcut={EDITOR_SHORTCUTS.save}>
                  <ActionButton
                    className="px-5"
                    variant="flat"
                    disabled={readOnly}
                    loading={saveTask.isPending}
                    onClick={() => handleSave(true)}
                  >
                    {m.common_save()}
                  </ActionButton>
                </ShortcutTooltip>
              </EditorFooter>
            </>
          )}
        </FloatingBoundaryProvider>
      </div>
    </>
  )
}
