// Configures MonacoEnvironment and the @monaco-editor/react loader. Imported
// here rather than from the editor route file: route files are loaded eagerly
// by the route tree, so a side-effect import there pulls Monaco into the main
// window. Every editor component imports this module before mounting Monaco.
import '@/services/monaco'
import clashMetaSchema from 'meta-json-schema/schemas/meta-json-schema.json'
import * as monaco from 'monaco-editor'
import { configureMonacoYaml } from 'monaco-yaml'
import type { ClientOs } from '@nyanpasu/platform'
import { configureScriptIntellisense } from './script-intellisense'
import {
  createYamlSchemas,
  registerOverlayIntellisense,
  withLegacyWorkerSupport,
} from './yaml-intellisense'
import type { JsonSchema } from './yaml-intellisense/schema-index'

// The inferred JSON type marks keys optional that only some branches have.
const clash = clashMetaSchema as unknown as JsonSchema

export const getMonacoFontFamily = (clientOs: ClientOs) =>
  [
    '"Cascadia Code NF"',
    '"Cascadia Code"',
    '"Fira Code"',
    '"JetBrains Mono"',
    '"Roboto Mono"',
    '"Source Code Pro"',
    'Consolas',
    'Menlo',
    'Monaco',
    'monospace',
    ...(clientOs === 'windows' ? ['"twemoji mozilla"'] : []),
  ].join(', ')

/**
 * Replaces the whole text as one undoable edit and keeps the view where it was.
 * A new `value` prop would instead leave the cursor at the end and scroll there.
 */
export const replaceContent = (
  editor: monaco.editor.IStandaloneCodeEditor,
  text: string,
) => {
  const model = editor.getModel()
  if (!model) return

  const view = editor.saveViewState()
  editor.pushUndoStop()
  editor.executeEdits('replace-content', [
    { range: model.getFullModelRange(), text },
  ])
  editor.pushUndoStop()
  editor.restoreViewState(view)
}

let initd = false

export const beforeEditorMount = () => {
  if (initd) {
    return
  }

  configureScriptIntellisense(monaco)

  // configure yaml schema
  configureMonacoYaml(withLegacyWorkerSupport(monaco), {
    validate: true,
    enableSchemaRequest: true,
    completion: true,
    schemas: createYamlSchemas(clash),
  })
  registerOverlayIntellisense(monaco, clash)

  // Register link provider for all supported languages
  const registerLinkProvider = (language: string) => {
    monaco.languages.registerLinkProvider(language, {
      provideLinks: (model) => {
        const links = []
        // More robust URL regex pattern
        const urlRegex = /\b(?:https?:\/\/|www\.)[^\s<>"']*[^<>\s"',.!?]/gi

        for (let i = 1; i <= model.getLineCount(); i++) {
          const line = model.getLineContent(i)
          let match

          while ((match = urlRegex.exec(line)) !== null) {
            const url = match[0].startsWith('http')
              ? match[0]
              : `https://${match[0]}`
            links.push({
              range: new monaco.Range(
                i,
                match.index + 1,
                i,
                match.index + match[0].length + 1,
              ),
              url,
            })
          }
        }

        return {
          links,
          dispose: () => {},
        }
      },
    })
  }

  // Register link provider for all languages we support
  registerLinkProvider('javascript')
  registerLinkProvider('lua')
  registerLinkProvider('yaml')

  initd = true
}
