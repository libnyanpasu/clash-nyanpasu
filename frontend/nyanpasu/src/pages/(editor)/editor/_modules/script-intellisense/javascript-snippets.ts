/* eslint-disable no-template-curly-in-string -- Monaco snippet placeholders */
import { m } from '@/paraglide/messages'

export interface JavaScriptSnippet {
  label: string
  detail: string
  /** A Monaco snippet body. */
  insertText: string
}

/** The snippets with their descriptions in the current language. */
export const getJavaScriptSnippetList = (): readonly JavaScriptSnippet[] => [
  {
    label: 'nyan-transform',
    detail: 'export default defineTransform({ … })',
    insertText: [
      "import { defineTransform } from 'nyan:sdk'",
      '',
      'export default defineTransform({',
      '\tmeta: {',
      "\t\tname: '${1:My Transform}',",
      "\t\tversion: '${2:1.0.0}',",
      '\t},',
      '\tschema: {',
      "\t\ttype: 'object',",
      '\t\tproperties: {',
      '\t\t\t${3:enabled}: {',
      "\t\t\t\ttype: 'boolean',",
      "\t\t\t\ttitle: '${4:Enable Transform}',",
      '\t\t\t\tdefault: true,',
      '\t\t\t},',
      '\t\t},',
      '\t},',
      '\ttransform(ctx) {',
      '\t\tif (!ctx.options.${3:enabled}) {',
      '\t\t\treturn ctx.config',
      '\t\t}',
      '\t\t$0',
      '\t\treturn ctx.config',
      '\t},',
      '})',
    ].join('\n'),
  },
  {
    label: 'nyan-transform-fn',
    detail: 'export default defineTransform((ctx) => …)',
    insertText: [
      "import { defineTransform } from 'nyan:sdk'",
      '',
      'export default defineTransform((ctx) => {',
      '	$0',
      '	return ctx.config',
      '})',
    ].join('\n'),
  },
  {
    label: 'nyanpasu-script',
    detail: 'export default function main(config)',
    insertText: [
      '/** @param {ClashConfig} config */',
      'export default function main(config) {',
      '\t$0',
      '\treturn config',
      '}',
    ].join('\n'),
  },
  {
    label: 'nyanpasu-script-async',
    detail: 'export default async function main(config)',
    insertText: [
      '/** @param {ClashConfig} config */',
      'export default async function main(config) {',
      '\t$0',
      '\treturn config',
      '}',
    ].join('\n'),
  },
  {
    label: 'import-sdk',
    detail: "import { defineTransform } from 'nyan:sdk'",
    insertText: "import { defineTransform } from 'nyan:sdk'",
  },
  {
    label: 'import-utils',
    detail: "import { yaml } from 'nyan:utils'",
    insertText: "import { yaml } from 'nyan:utils'",
  },
  {
    label: 'import-yaml',
    detail: "import YAML from 'nyan:yaml'",
    insertText: "import YAML from 'nyan:yaml'",
  },
  {
    label: 'import-es-toolkit',
    detail: "import { … } from 'nyan:es-toolkit'",
    insertText: "import { ${1:isEqual} } from 'nyan:es-toolkit'",
  },
  {
    label: 'import-dedent',
    detail: "import dedent from 'nyan:dedent'",
    insertText: "import dedent from 'nyan:dedent'",
  },
  {
    label: 'import-js-base64',
    detail: "import { Base64 } from 'nyan:js-base64'",
    insertText: "import { Base64 } from 'nyan:js-base64'",
  },
  {
    label: 'yaml-template',
    detail: 'yaml`…` template literal',
    insertText: 'yaml`\n\t$0\n`',
  },
  {
    label: 'for-proxies',
    detail: m.editor_js_snippet_for_proxies(),
    insertText: [
      'for (const proxy of config.proxies ?? []) {',
      '\t$0',
      '}',
    ].join('\n'),
  },
  {
    label: 'filter-proxies',
    detail: m.editor_js_snippet_filter_proxies(),
    insertText: [
      'config.proxies = (config.proxies ?? []).filter((proxy) => ${1:true})',
    ].join('\n'),
  },
  {
    label: 'prepend-rule',
    detail: m.editor_js_snippet_prepend_rule(),
    insertText: [
      "config.rules = ['${1:DOMAIN-SUFFIX,example.com,DIRECT}', ...(config.rules ?? [])]",
    ].join('\n'),
  },
]

/**
 * The snippets to offer at the end of `linePrefix`: none after a `.` (a
 * member access) or inside a line comment.
 */
export function getJavaScriptSnippets(linePrefix: string) {
  if (/\.\s*[\w$]*$/.test(linePrefix) || /\/\/|^\s*\*|\/\*/.test(linePrefix)) {
    return []
  }
  return getJavaScriptSnippetList()
}
