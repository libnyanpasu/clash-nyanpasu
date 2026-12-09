/**
 * Monaco wiring for the Lua script editor. Thin glue over the pure logic in
 * `analysis.ts`; the Monaco import is type-only so tests never load it.
 */

import type * as Monaco from 'monaco-editor'
import { getLuaCompletions, getLuaHover, type LuaCompletion } from './analysis'

const toMonacoKind = (
  monaco: typeof import('monaco-editor'),
  kind: LuaCompletion['kind'],
): Monaco.languages.CompletionItemKind => {
  const kinds = monaco.languages.CompletionItemKind

  switch (kind) {
    case 'variable':
      return kinds.Variable
    case 'function':
      return kinds.Function
    case 'property':
      return kinds.Property
    case 'snippet':
      return kinds.Snippet
  }
}

const TRAILING_WORD_RE = /[A-Za-z0-9_]*$/

/**
 * Registers the Lua completion and hover providers. Call once from the editor's
 * `beforeMount` handler with the Monaco instance.
 */
export const registerLuaIntellisense = (
  monaco: typeof import('monaco-editor'),
): void => {
  monaco.languages.registerCompletionItemProvider('lua', {
    triggerCharacters: ['.', ':', '[', '"', "'"],

    provideCompletionItems(model, position) {
      const line = model.getLineContent(position.lineNumber)
      const linePrefix = line.slice(0, position.column - 1)
      const word = TRAILING_WORD_RE.exec(linePrefix)?.[0] ?? ''
      const defaultStart = position.column - word.length

      const suggestions = getLuaCompletions(linePrefix).map((item) => {
        const startColumn =
          item.replaceFrom != null ? item.replaceFrom + 1 : defaultStart

        return {
          label: item.label,
          kind: toMonacoKind(monaco, item.kind),
          detail: item.detail,
          documentation: { value: item.documentation },
          insertText: item.insertText,
          filterText: item.label,
          insertTextRules: item.isSnippet
            ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
            : undefined,
          range: new monaco.Range(
            position.lineNumber,
            startColumn,
            position.lineNumber,
            position.column,
          ),
        }
      })

      return { suggestions }
    },
  })

  monaco.languages.registerHoverProvider('lua', {
    provideHover(model, position) {
      const line = model.getLineContent(position.lineNumber)
      const hover = getLuaHover(line, position.column)
      if (!hover) {
        return null
      }

      return {
        contents: [{ value: hover.contents }],
        range: new monaco.Range(
          position.lineNumber,
          hover.startColumn,
          position.lineNumber,
          hover.endColumn,
        ),
      }
    },
  })
}
