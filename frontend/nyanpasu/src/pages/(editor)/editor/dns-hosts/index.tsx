import type { editor } from 'monaco-editor'
import { useState } from 'react'
import { YAMLParseError } from 'yaml'
import { FloatingBoundaryProvider } from '@nyanpasu/ui/floating-boundary'
import { RequireCapability } from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { useSavedDns } from '@/hooks/use-dns-settings'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { dnsDraftFromYaml, dnsDraftToYaml } from '@/utils/dns-yaml'
import { describeError } from '@/utils/notification'
import MonacoEditor from '@monaco-editor/react'
import { useLockFn } from '@nyanpasu/hooks'
import { usePlatform } from '@nyanpasu/platform/react'
import { useClashSystemSettings } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import ActionButton from '../_modules/action-button'
import { CloseEditorDialog, useCloseEditor } from '../_modules/close-editor'
import { EditorFooter } from '../_modules/footer'
import Header from '../_modules/header'
import LoadingSkeleton from '../_modules/loading-skeleton'
import { SaveErrorAlert, type SaveFailure } from '../_modules/save-error'
import { EDITOR_SHORTCUTS, useShortcuts } from '../_modules/shortcuts'
import { EditorStatus } from '../_modules/status'
import {
  EditorToolbar,
  EditorTools,
  ShortcutTooltip,
} from '../_modules/toolbar'
import { useMonacoTheme } from '../_modules/use-monaco-theme'
import { getMonacoFontFamily } from '../_modules/utils'

export const Route = createFileRoute('/(editor)/editor/dns-hosts/')({
  component: GuardedRouteComponent,
})

function GuardedRouteComponent() {
  return (
    <RequireCapability
      permission="settings:read"
      fallback={<RestrictedContent />}
    >
      <RouteComponent />
    </RequireCapability>
  )
}

function RouteComponent() {
  const { clientOs } = usePlatform()
  const monacoTheme = useMonacoTheme()

  const [editorInstance, setEditorInstance] =
    useState<editor.IStandaloneCodeEditor | null>(null)
  const [markers, setMarkers] = useState<editor.IMarker[]>([])
  const [wordWrap, setWordWrap] = useState(true)

  const { saved } = useSavedDns()
  const { upsert } = useClashSystemSettings()

  // Opened from the saved settings once they load; later changes elsewhere
  // do not overwrite what is being typed.
  const [editorValue, setEditorValue] = useState<string | null>(null)
  // What the editor showed when it last matched the saved settings.
  const [savedValue, setSavedValue] = useState('')

  if (saved && editorValue === null) {
    const initial = dnsDraftToYaml(saved)

    setEditorValue(initial)
    setSavedValue(initial)
  }

  const isDirty = editorValue !== null && editorValue !== savedValue
  const closing = useCloseEditor(isDirty)
  const [saveFailure, setSaveFailure] = useState<SaveFailure | null>(null)

  const handleSave = useLockFn(async (close?: boolean) => {
    if (!saved || editorValue === null) {
      return
    }

    try {
      const next = dnsDraftFromYaml(editorValue, saved)

      await upsert.mutateAsync({ dns: next.dns, hosts: next.hosts })
    } catch (error) {
      setSaveFailure({
        kind: 'error',
        ...(await describeError(formatError(error), error)),
        line:
          error instanceof YAMLParseError ? error.linePos?.[0].line : undefined,
      })
      return
    }

    setSavedValue(editorValue)
    setSaveFailure(null)

    if (close) {
      await closing.handleClose()
    }
  })

  const handleDiscard = async () => {
    setEditorValue(savedValue)
    await closing.handleClose()
  }

  useShortcuts([
    [EDITOR_SHORTCUTS.apply, () => handleSave(false)],
    [EDITOR_SHORTCUTS.save, () => handleSave(true)],
    [EDITOR_SHORTCUTS.close, closing.handleRequestClose],
    [EDITOR_SHORTCUTS.wordWrap, () => setWordWrap((wordWrap) => !wordWrap)],
  ])

  const [floatingBoundary, setFloatingBoundary] =
    useState<HTMLDivElement | null>(null)

  return (
    <>
      <Header
        title={m.settings_clash_dns_yaml_title()}
        dirty={isDirty}
        beforeClose={closing.beforeClose}
        onClose={closing.handleClose}
      />

      <CloseEditorDialog
        name={m.settings_clash_dns_yaml_title()}
        open={closing.asking}
        onOpenChange={closing.handleAskingChange}
        onDiscard={handleDiscard}
        onSave={() => handleSave(true)}
      />

      <div
        ref={setFloatingBoundary}
        className="relative flex min-h-0 flex-1 flex-col"
        data-slot="app-floating-boundary"
      >
        <FloatingBoundaryProvider boundary={floatingBoundary}>
          <EditorToolbar>
            <div
              className="text-sm font-medium"
              data-slot="editor-header-language"
            >
              YAML
            </div>

            <div className="flex-1" />

            <EditorTools
              editor={editorInstance}
              wordWrap={wordWrap}
              onWordWrapChange={setWordWrap}
            />
          </EditorToolbar>

          <div className="min-h-0 flex-1" data-slot="editor-content">
            {editorValue === null ? (
              <LoadingSkeleton />
            ) : (
              <MonacoEditor
                className="h-full w-full"
                language="yaml"
                value={editorValue}
                theme={monacoTheme}
                loading={<LoadingSkeleton />}
                onMount={setEditorInstance}
                onChange={(value) => setEditorValue(value ?? '')}
                onValidate={setMarkers}
                options={{
                  minimap: { enabled: false },
                  wordWrap: wordWrap ? 'on' : 'off',
                  automaticLayout: true,
                  tabSize: 2,
                  fontFamily: getMonacoFontFamily(clientOs),
                }}
              />
            )}
          </div>

          <SaveErrorAlert
            failure={saveFailure}
            editor={editorInstance}
            onDismiss={() => setSaveFailure(null)}
          />

          <EditorFooter
            status={<EditorStatus editor={editorInstance} markers={markers} />}
          >
            <ShortcutTooltip shortcut={EDITOR_SHORTCUTS.close}>
              <ActionButton onClick={closing.handleRequestClose}>
                {m.common_cancel()}
              </ActionButton>
            </ShortcutTooltip>

            <ShortcutTooltip shortcut={EDITOR_SHORTCUTS.apply}>
              <ActionButton
                className="px-5"
                variant="flat"
                onClick={() => handleSave(false)}
              >
                {m.common_apply()}
              </ActionButton>
            </ShortcutTooltip>

            <ShortcutTooltip shortcut={EDITOR_SHORTCUTS.save}>
              <ActionButton
                className="px-5"
                variant="flat"
                onClick={() => handleSave(true)}
              >
                {m.common_save()}
              </ActionButton>
            </ShortcutTooltip>
          </EditorFooter>
        </FloatingBoundaryProvider>
      </div>
    </>
  )
}
