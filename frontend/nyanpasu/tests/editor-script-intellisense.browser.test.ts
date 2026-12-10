import 'monaco-editor/languages/definitions/javascript/register'
import * as monaco from 'monaco-editor'
import 'monaco-editor/languages/features/typescript/register'
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { configureScriptIntellisense } from '../src/pages/(editor)/editor/_modules/script-intellisense'
import { hasErrors } from '../src/pages/(editor)/editor/_modules/status'

const models: monaco.editor.ITextModel[] = []

// The real TypeScript worker, configured like the editor does. The YAML worker
// is left out: its package imports deep Monaco paths only the app build aliases.
beforeAll(() => {
  // eslint-disable-next-line new-cap -- a Vite `?worker` import is a constructor
  self.MonacoEnvironment = { getWorker: () => new tsWorker() }
  configureScriptIntellisense(monaco)
})
afterEach(() => models.splice(0).forEach((model) => model.dispose()))

/** The JavaScript service starts when the first model of the language opens. */
const javaScriptWorker = async (uri: monaco.Uri) => {
  let worker: Awaited<ReturnType<typeof monaco.typescript.getJavaScriptWorker>>
  await expect
    .poll(async () => {
      try {
        worker = await monaco.typescript.getJavaScriptWorker()
        return true
      } catch {
        return false
      }
    })
    .toBe(true)
  return await worker!(uri)
}

const open = (path: string, language: string, text: string) => {
  const model = monaco.editor.createModel(
    text,
    language,
    monaco.Uri.parse(path),
  )
  models.push(model)
  return model
}

test('JavaScript gets the Boa globals and nyan: modules in the real worker', async () => {
  const model = open(
    'a-script.js',
    'javascript',
    [
      "import { yaml } from 'nyan:utils'",
      "import { chunk } from 'nyan:es-toolkit'",
      '/** @param {ClashConfig} config */',
      'export default function main(config) {',
      '  config.',
      '}',
      'window',
    ].join('\n'),
  )
  const worker = await javaScriptWorker(model.uri)
  const completionsAt = async (line: number, column: number) =>
    (
      (await worker.getCompletionsAtPosition(
        model.uri.toString(),
        model.getOffsetAt({ lineNumber: line, column }),
      )) as { entries: { name: string }[] } | undefined
    )?.entries.map((entry) => entry.name) ?? []

  expect(await completionsAt(5, 10)).toEqual(
    expect.arrayContaining(['proxies', 'rules', 'dns', 'tun']),
  )
  const globals = await completionsAt(7, 7)
  expect(globals).toEqual(expect.arrayContaining(['console', 'URL', 'atob']))
  expect(globals).not.toContain('window')
  expect(globals).not.toContain('document')

  const unresolved = (
    await worker.getSemanticDiagnostics(model.uri.toString())
  ).filter(({ messageText }) => /Cannot find module/.test(String(messageText)))
  expect(unresolved).toEqual([])
})

test('a legacy script with browser globals and no types still saves', async () => {
  const legacy = open(
    'legacy.js',
    'javascript',
    'export default function main(config) { document.title = "x"; return mystery(config) }',
  )
  const broken = open(
    'broken.js',
    'javascript',
    'export default function main(config) { return config',
  )

  // The broken script's syntax error shows the diagnostics have run.
  await expect
    .poll(() =>
      hasErrors(monaco.editor.getModelMarkers({ resource: broken.uri })),
    )
    .toBe(true)
  expect(
    hasErrors(monaco.editor.getModelMarkers({ resource: legacy.uri })),
  ).toBe(false)
})

test('the script template types its profile parameter', async () => {
  const model = open(
    'template.js',
    'javascript',
    [
      '/** @type {config} */',
      'export default function (profile) {',
      '  return profile.',
      '}',
    ].join('\n'),
  )
  const worker = await javaScriptWorker(model.uri)
  const uri = model.uri.toString()

  const info = (await worker.getQuickInfoAtPosition(
    uri,
    model.getOffsetAt({ lineNumber: 2, column: 26 }),
  )) as { displayParts: { text: string }[] } | undefined
  expect(info?.displayParts.map(({ text }) => text).join('')).toContain(
    'profile: ClashConfig',
  )

  const completions = (await worker.getCompletionsAtPosition(
    uri,
    model.getOffsetAt({ lineNumber: 3, column: 18 }),
  )) as { entries: { name: string }[] } | undefined
  expect(completions?.entries.map((entry) => entry.name)).toEqual(
    expect.arrayContaining(['proxies', 'rules', 'dns']),
  )
})

test('defineTransform from nyan:sdk narrows ctx.options in the real worker', async () => {
  const model = open(
    'declarative.js',
    'javascript',
    [
      "import { defineTransform } from 'nyan:sdk'",
      'export default defineTransform({',
      '  options: {',
      '    mode: {',
      "      type: 'select',",
      "      label: 'Mode',",
      "      default: 'rule',",
      '      options: [',
      "        { label: 'Rule', value: 'rule' },",
      "        { label: 'Global', value: 'global' },",
      '      ],',
      '    },',
      '  },',
      '  transform(config, ctx) {',
      '    ctx.options.mode',
      '    return config',
      '  },',
      '})',
    ].join('\n'),
  )
  const worker = await javaScriptWorker(model.uri)
  const uri = model.uri.toString()

  const info = (await worker.getQuickInfoAtPosition(
    uri,
    model.getOffsetAt({ lineNumber: 15, column: 18 }),
  )) as { displayParts: { text: string }[] } | undefined
  expect(info?.displayParts.map(({ text }) => text).join('')).toContain(
    'mode: "rule" | "global"',
  )
})
