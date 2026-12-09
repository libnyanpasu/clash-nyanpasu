import type * as Monaco from 'monaco-editor'
import { BOA_GLOBALS_DTS } from './boa-globals'
import { BUILTIN_MODULE_DECLARATIONS } from './generated/builtin-module-declarations'
import { CLASH_CONFIG_DTS } from './generated/clash-config-types'
import { getJavaScriptSnippets } from './javascript-snippets'
import { NYAN_MODULES_DTS } from './nyan-modules'
import { SCRIPT_ENTRY_DTS } from './script-entry'

type TypeScriptApi = typeof Monaco.typescript

/**
 * Compiler options matching the Boa runtime: the ES standard library without
 * the DOM, so browser-only globals are neither suggested nor documented.
 * `NodeJs` resolution lets the `nyan:` declarations find the package
 * declarations registered under a virtual `node_modules`.
 */
export const createJavaScriptCompilerOptions = (
  typescript: Pick<TypeScriptApi, 'ScriptTarget' | 'ModuleResolutionKind'>,
): Monaco.typescript.CompilerOptions => ({
  target: typescript.ScriptTarget.ES2020,
  lib: ['es2020'],
  moduleResolution: typescript.ModuleResolutionKind.NodeJs,
  allowNonTsExtensions: true,
  allowJs: true,
})

/**
 * Syntax errors still block saving a script (`hasErrors` in the editor
 * route); type diagnostics must not. The declarations here exist for
 * completion and hover, and a script that ran before must not turn red
 * because a declaration is incomplete.
 */
export const JAVASCRIPT_DIAGNOSTICS_OPTIONS: Monaco.typescript.DiagnosticsOptions =
  {
    noSyntaxValidation: false,
    noSemanticValidation: true,
  }

const LIB_ROOT = 'file:///'

/** Every declaration file the JavaScript language service is given. */
export const getJavaScriptExtraLibs = () => [
  {
    filePath: `${LIB_ROOT}nyanpasu/boa-globals.d.ts`,
    content: BOA_GLOBALS_DTS,
  },
  {
    filePath: `${LIB_ROOT}nyanpasu/clash-config.d.ts`,
    content: CLASH_CONFIG_DTS,
  },
  {
    filePath: `${LIB_ROOT}nyanpasu/script-entry.d.ts`,
    content: SCRIPT_ENTRY_DTS,
  },
  {
    filePath: `${LIB_ROOT}nyanpasu/nyan-modules.d.ts`,
    content: NYAN_MODULES_DTS,
  },
  ...Object.entries(BUILTIN_MODULE_DECLARATIONS).map(([path, content]) => ({
    filePath: `${LIB_ROOT}node_modules/${path}`,
    content,
  })),
]

/** Configures JavaScript completion, hover and snippets for profile scripts. */
export function configureJavaScriptIntellisense(monaco: typeof Monaco) {
  const defaults = monaco.typescript.javascriptDefaults

  defaults.setCompilerOptions(
    createJavaScriptCompilerOptions(monaco.typescript),
  )
  defaults.setDiagnosticsOptions(JAVASCRIPT_DIAGNOSTICS_OPTIONS)
  defaults.setExtraLibs(getJavaScriptExtraLibs())

  monaco.languages.registerCompletionItemProvider('javascript', {
    provideCompletionItems: (model, position) => {
      const linePrefix = model
        .getLineContent(position.lineNumber)
        .slice(0, position.column - 1)
      const word = model.getWordUntilPosition(position)
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      }

      return {
        suggestions: getJavaScriptSnippets(linePrefix).map((snippet) => ({
          label: snippet.label,
          detail: snippet.detail,
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: snippet.insertText,
          insertTextRules:
            monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          range,
        })),
      }
    },
  })
}
