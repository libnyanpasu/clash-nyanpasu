import * as monaco from 'monaco-editor'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { beforeEditorMount } from '../src/pages/(editor)/editor/_modules/utils'

// The editor's own setup with its real workers: the YAML worker validates and
// documents against the bundled schemas.
beforeAll(() => beforeEditorMount())

const disposables: { dispose: () => void }[] = []
afterEach(() => disposables.splice(0).forEach((item) => item.dispose()))

const open = (path: string, text: string) => {
  const model = monaco.editor.createModel(text, 'yaml', monaco.Uri.parse(path))
  const container = document.createElement('div')
  container.style.cssText = 'width: 640px; height: 240px'
  document.body.append(container)
  const editor = monaco.editor.create(container, {
    model,
    hover: { delay: 0 },
  })
  disposables.push(model, editor, { dispose: () => container.remove() })
  editor.focus()
  return { model, editor }
}

const hoverAt = async (
  editor: monaco.editor.IStandaloneCodeEditor,
  lineNumber: number,
  column: number,
) => {
  editor.setPosition({ lineNumber, column })
  await editor.getAction('editor.action.showHover')?.run()
  return [...document.querySelectorAll('.monaco-hover-content')]
    .map((element) => element.textContent)
    .join('\n')
}

test('a Clash profile is validated and documented from meta-json-schema', async () => {
  const { model, editor } = open('clash-profile.clash.yaml', 'dns: 5\n')

  await expect
    .poll(() => monaco.editor.getModelMarkers({ resource: model.uri }).length, {
      timeout: 10_000,
    })
    .toBeGreaterThan(0)
  await expect
    .poll(() => hoverAt(editor, 1, 2), { timeout: 10_000 })
    .not.toBe('')
})

test('an Overlay is validated and documented with its directive text', async () => {
  // Waiting for the markers also lets the first validation finish before the
  // model is disposed, which `monaco-marker-data-provider` does not tolerate.
  const { model, editor } = open('overlay.merge.yaml', 'prepend__rules: 5\n')

  await expect
    .poll(() => monaco.editor.getModelMarkers({ resource: model.uri }).length, {
      timeout: 10_000,
    })
    .toBeGreaterThan(0)
  await expect
    .poll(() => hoverAt(editor, 1, 4), { timeout: 10_000 })
    .toContain('prepend')
})
