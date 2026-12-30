import '@/services/monaco'
import * as monaco from 'monaco-editor'
import { useEffect, useState } from 'react'
import { m } from '@/paraglide/messages'
import { compileCustomCss } from '@/utils/custom-css-compiler'
import { registerCssDataSlotCompletion } from '@/utils/monaco-css'
import { createMonacoTheme, monacoThemeName } from '@/utils/monaco-theme'
import MonacoEditor from '@monaco-editor/react'
import type { ResolvedThemeMode, Theme } from '@nyanpasu/theme'
import { cn } from '@nyanpasu/utils'
import { APPLY_DELAY_MS } from './constants'

const MARKER_OWNER = 'studio-less'

/** A LESS/CSS compile failure at a specific source location. */
export type CompileProblem = { message: string; line?: number; column?: number }

export type ApplyStatus =
  | { kind: 'applying' }
  | { kind: 'applied' }
  | { kind: 'invalid'; problem: CompileProblem }
  | { kind: 'failed'; message: string }

function toProblem(error: unknown): CompileProblem {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const { message, line, column } = error as {
      message: unknown
      line?: unknown
      column?: unknown
    }
    return {
      message: String(message),
      line: typeof line === 'number' ? line : undefined,
      column: typeof column === 'number' ? column : undefined,
    }
  }
  return { message: String(error) }
}

/**
 * Compiles `css` after typing pauses, then forwards valid LESS/CSS to `apply`.
 * Compile errors surface in the editor while the preview keeps its last valid styles.
 */
export function useDebouncedApply(
  css: string,
  apply: (css: string) => Promise<unknown>,
) {
  const [status, setStatus] = useState<ApplyStatus>({ kind: 'applying' })

  useEffect(() => {
    let cancelled = false
    setStatus({ kind: 'applying' })
    const timer = setTimeout(async () => {
      try {
        await compileCustomCss(css)
      } catch (error) {
        if (!cancelled) {
          setStatus({ kind: 'invalid', problem: toProblem(error) })
        }
        return
      }
      try {
        await apply(css)
        if (!cancelled) setStatus({ kind: 'applied' })
      } catch (error) {
        if (!cancelled) setStatus({ kind: 'failed', message: String(error) })
      }
    }, APPLY_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [css, apply])

  return status
}

function statusText(status: ApplyStatus) {
  switch (status.kind) {
    case 'applying':
      return m.studio_status_applying()
    case 'applied':
      return m.studio_status_applied()
    case 'invalid':
      return status.problem.line
        ? m.studio_status_invalid_at({
            line: status.problem.line,
            message: status.problem.message,
          })
        : status.problem.message
    case 'failed':
      return status.message
  }
}

export function CssEditorPane({
  value,
  onChange,
  status,
  palette,
  mode,
}: {
  value: string
  onChange: (value: string) => void
  status: ApplyStatus
  palette: Theme
  mode: ResolvedThemeMode
}) {
  const [model, setModel] = useState<monaco.editor.ITextModel | null>(null)
  const themeName = monacoThemeName(mode)

  useEffect(() => {
    monaco.editor.defineTheme(themeName, createMonacoTheme(palette, mode))
    monaco.editor.setTheme(themeName)
  }, [themeName, palette, mode])

  useEffect(() => {
    if (!model) return
    const problem = status.kind === 'invalid' ? status.problem : null
    if (!problem?.line) {
      monaco.editor.setModelMarkers(model, MARKER_OWNER, [])
      return
    }
    const line = Math.min(Math.max(1, problem.line), model.getLineCount())
    monaco.editor.setModelMarkers(model, MARKER_OWNER, [
      {
        severity: monaco.MarkerSeverity.Error,
        message: problem.message,
        startLineNumber: line,
        endLineNumber: line,
        startColumn: Math.min(
          (problem.column ?? 0) + 1,
          model.getLineMaxColumn(line),
        ),
        endColumn: model.getLineMaxColumn(line),
      },
    ])
  }, [model, status])

  const failed = status.kind === 'invalid' || status.kind === 'failed'

  return (
    <section
      className="bg-surface-container-lowest flex min-h-0 flex-1 flex-col"
      data-slot="studio-editor"
    >
      <div className="min-h-0 flex-1" data-slot="studio-editor-content">
        <MonacoEditor
          className="h-full w-full"
          language="less"
          value={value}
          theme={themeName}
          beforeMount={registerCssDataSlotCompletion}
          onMount={(editor) => setModel(editor.getModel())}
          onChange={(next) => onChange(next ?? '')}
          options={{
            minimap: { enabled: false },
            wordWrap: 'on',
            scrollBeyondLastLine: false,
            automaticLayout: true,
            quickSuggestions: { strings: true, comments: false, other: true },
          }}
        />
      </div>

      <footer
        className={cn(
          'bg-surface-container flex min-h-9 items-center px-4 text-xs',
          failed ? 'text-error' : 'text-on-surface-variant',
        )}
        data-slot="studio-editor-status"
        role="status"
      >
        <span className="truncate">{statusText(status)}</span>
      </footer>
    </section>
  )
}
