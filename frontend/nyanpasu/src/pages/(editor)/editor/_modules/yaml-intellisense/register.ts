import type * as Monaco from 'monaco-editor'
import {
  getOverlayCompletions,
  getOverlayHover,
  isOverlayPath,
} from './overlay-analysis'
import { createSchemaIndex, type JsonSchema } from './schema-index'

const isOverlayModel = (model: Monaco.editor.ITextModel) =>
  isOverlayPath(model.uri.path)

/**
 * Completion, hover and snippets for the Overlay directives, which only the
 * `*.merge.yaml` models get so a Clash configuration is left alone.
 */
export function registerOverlayIntellisense(
  monaco: typeof Monaco,
  clash: JsonSchema,
) {
  // The index walks the whole schema; build it when the first request needs it.
  let index: ReturnType<typeof createSchemaIndex> | undefined
  const schemaIndex = () => (index ??= createSchemaIndex(clash))

  monaco.languages.registerCompletionItemProvider('yaml', {
    triggerCharacters: ['_', '.', '-'],
    provideCompletionItems: (model, position) => {
      if (!isOverlayModel(model)) {
        return { suggestions: [] }
      }

      const linePrefix = model
        .getLineContent(position.lineNumber)
        .slice(0, position.column - 1)
      // A key is replaced as a whole: `.` and `-` are not word characters.
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: 1,
        endColumn: position.column,
      }

      return {
        suggestions: getOverlayCompletions(
          linePrefix,
          schemaIndex(),
          clash,
        ).map((completion) => ({
          label: completion.label,
          detail: completion.detail,
          documentation: { value: completion.documentation },
          kind:
            completion.kind === 'snippet'
              ? monaco.languages.CompletionItemKind.Snippet
              : monaco.languages.CompletionItemKind.Property,
          insertText: completion.insertText,
          insertTextRules: completion.isSnippet
            ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
            : undefined,
          // The YAML service completes the declared keys; keep these after them.
          sortText: `z${completion.label}`,
          range,
        })),
      }
    },
  })

  monaco.languages.registerHoverProvider('yaml', {
    provideHover: (model, position) => {
      if (!isOverlayModel(model)) {
        return null
      }

      const hover = getOverlayHover(
        model.getLineContent(position.lineNumber),
        position.column,
        schemaIndex(),
        clash,
      )

      return hover
        ? {
            contents: [{ value: hover.contents }],
            range: new monaco.Range(
              position.lineNumber,
              hover.startColumn,
              position.lineNumber,
              hover.endColumn,
            ),
          }
        : null
    },
  })
}
