import { beforeAll, describe, expect, test } from 'vitest'
import {
  createJavaScriptCompilerOptions,
  getJavaScriptExtraLibs,
  JAVASCRIPT_DIAGNOSTICS_OPTIONS,
} from '../src/pages/(editor)/editor/_modules/script-intellisense/javascript'
import {
  getJavaScriptSnippetList,
  getJavaScriptSnippets,
} from '../src/pages/(editor)/editor/_modules/script-intellisense/javascript-snippets'

/** The slice of Monaco's bundled TypeScript services this test uses. */
interface TypeScriptServices {
  ScriptTarget: { ES2020: number }
  createLanguageService: (host: object) => LanguageService
}

interface LanguageService {
  getCompletionsAtPosition: (
    file: string,
    position: number,
    options: undefined,
  ) => { entries: { name: string }[] } | undefined
  getQuickInfoAtPosition: (
    file: string,
    position: number,
  ) =>
    | { displayParts?: { text: string }[]; documentation?: { text: string }[] }
    | undefined
  getSyntacticDiagnostics: (file: string) => { messageText: unknown }[]
  getSemanticDiagnostics: (file: string) => { messageText: unknown }[]
}

const SERVICES =
  'monaco-editor/languages/features/typescript/lib/typescriptServices'
const LIBS = 'monaco-editor/languages/features/typescript/lib/lib'
const FILE = 'file:///profile.js'

let services: TypeScriptServices
let libFileMap: Record<string, string>

beforeAll(async () => {
  services = (await import(/* @vite-ignore */ SERVICES)) as TypeScriptServices
  libFileMap = (
    (await import(/* @vite-ignore */ LIBS)) as {
      libFileMap: Record<string, string>
    }
  ).libFileMap
})

/**
 * A language service over `source` that serves files like Monaco's
 * TypeScript worker: its bundled lib files, the registered extra libs (all of
 * them root files) and the edited model.
 */
const openService = (source: string) => {
  const extraLibs = new Map(
    getJavaScriptExtraLibs().map((lib) => [lib.filePath, lib.content]),
  )
  // Like the worker, a bare lib name such as `es2020` is `lib.es2020.d.ts`.
  const readFile = (path: string) =>
    path === FILE
      ? source
      : (libFileMap[path] ??
        libFileMap[`lib.${path}.d.ts`] ??
        extraLibs.get(path))
  return services.createLanguageService({
    getCompilationSettings: () =>
      createJavaScriptCompilerOptions({
        ScriptTarget: services.ScriptTarget,
        // Monaco's enum, which its register module (not loadable in Node) owns.
        ModuleResolutionKind: { Classic: 1, NodeJs: 2 },
      } as unknown as Parameters<typeof createJavaScriptCompilerOptions>[0]),
    getScriptFileNames: () => [FILE, ...extraLibs.keys()],
    getScriptVersion: () => '1',
    getScriptSnapshot: (path: string) => {
      const text = readFile(path)
      return text === undefined
        ? undefined
        : {
            getText: (start: number, end: number) => text.substring(start, end),
            getLength: () => text.length,
            getChangeRange: () => undefined,
          }
    },
    getScriptKind: () => 1,
    getCurrentDirectory: () => '',
    getDefaultLibFileName: () => 'lib.es2020.full.d.ts',
    readFile,
    fileExists: (path: string) => readFile(path) !== undefined,
  })
}

/** Opens `source` with a `|` marking the position to query. */
const openAtMarker = (source: string) => {
  const position = source.indexOf('|')
  return {
    service: openService(source.replace('|', '')),
    position,
  }
}

const completionNames = (source: string) => {
  const { service, position } = openAtMarker(source)
  return (
    service
      .getCompletionsAtPosition(FILE, position, undefined)
      ?.entries.map((entry) => entry.name) ?? []
  )
}

const hoverText = (source: string) => {
  const { service, position } = openAtMarker(source)
  const info = service.getQuickInfoAtPosition(FILE, position)
  return [...(info?.displayParts ?? []), ...(info?.documentation ?? [])]
    .map((part) => part.text)
    .join('')
}

const diagnosticMessages = (
  kind: 'getSyntacticDiagnostics' | 'getSemanticDiagnostics',
  source: string,
) =>
  openService(source)
    [kind](FILE)
    .map((diagnostic) => String(diagnostic.messageText))

describe('Boa runtime globals', () => {
  test('suggests the Web APIs Boa registers', () => {
    const names = completionNames('export default function main(config) { | }')

    for (const name of [
      'console',
      'URL',
      'TextEncoder',
      'TextDecoder',
      'atob',
      'btoa',
      'structuredClone',
      'JSON',
      'Promise',
    ]) {
      expect(names).toContain(name)
    }
  })

  test('does not suggest browser-only globals Boa lacks', () => {
    const names = completionNames('export default function main(config) { | }')

    for (const name of [
      'window',
      'document',
      'fetch',
      'setTimeout',
      'setInterval',
      'localStorage',
      'URLSearchParams',
    ]) {
      expect(names).not.toContain(name)
    }
  })

  test('declares the console methods the runtime implements', () => {
    const names = completionNames('console.|')

    expect(names).toEqual(
      expect.arrayContaining([
        'log',
        'info',
        'warn',
        'error',
        'debug',
        'table',
      ]),
    )
  })
})

describe('nyan: modules', () => {
  const imports = [
    "import { defineTransform } from 'nyan:sdk'",
    "import { yaml } from 'nyan:utils'",
    "import YAML, { parse } from 'nyan:yaml'",
    "import { isEqual, chunk } from 'nyan:es-toolkit'",
    "import dedent from 'nyan:dedent'",
    "import { Base64 } from 'nyan:js-base64'",
  ].join('\n')

  test('resolve every builtin module without type errors', () => {
    const source = `${imports}
export default defineTransform({
  transform(config) {
    const doc = yaml\`a: 1\`
    const text = YAML.stringify(parse('a: 1'))
    void { doc, text, same: isEqual(1, 1), c: chunk([1, 2], 1), d: dedent('x'), b: Base64.encode('x') }
    return config
  },
})`

    expect(diagnosticMessages('getSemanticDiagnostics', source)).toEqual([])
  })

  test('document the engine-local nyan:utils yaml template and nyan:sdk defineTransform', () => {
    expect(hoverText("import { ya|ml } from 'nyan:utils'")).toContain(
      'function yaml',
    )
    expect(hoverText("import { define|Transform } from 'nyan:sdk'")).toContain(
      'function defineTransform',
    )
  })

  test('complete the pinned package APIs', () => {
    expect(completionNames(`${imports}\nYAML.|`)).toEqual(
      expect.arrayContaining(['parse', 'stringify']),
    )
    expect(completionNames(`${imports}\nBase64.|`)).toContain('encode')
    expect(completionNames("import { | } from 'nyan:es-toolkit'")).toEqual(
      expect.arrayContaining(['chunk', 'isEqual', 'groupBy']),
    )
    expect(completionNames("import { | } from 'nyan:sdk'")).toContain(
      'defineTransform',
    )
  })

  test('suggest the module specifiers', () => {
    expect(completionNames("import x from 'nyan:|'")).toEqual(
      expect.arrayContaining([
        'nyan:sdk',
        'nyan:utils',
        'nyan:yaml',
        'nyan:es-toolkit',
        'nyan:dedent',
        'nyan:js-base64',
      ]),
    )
  })
})

describe('defineTransform typed JSON Schema and single-ctx inference', () => {
  const declarativeScript = (body: string) =>
    [
      '// @ts-check',
      "import { defineTransform } from 'nyan:sdk'",
      '',
      'export default defineTransform({',
      '  meta: {',
      "    name: 'Smart Routing',",
      "    version: '1.2.0',",
      '  },',
      '  schema: {',
      "    $schema: 'https://json-schema.org/draft/2020-12/schema',",
      "    type: 'object',",
      "    required: ['regions'],",
      '    properties: {',
      '      enableIpv6: {',
      "        type: 'boolean',",
      "        title: 'Enable IPv6',",
      '        default: true,',
      '      },',
      '      mode: {',
      "        type: 'string',",
      "        title: 'Routing Mode',",
      "        default: 'balanced',",
      '        oneOf: [',
      "          { const: 'balanced', title: 'Balanced', description: 'Default' },",
      "          { const: 'strict', title: 'Strict' },",
      '        ],',
      '      },',
      '      apiKey: {',
      "        type: 'string',",
      "        title: 'API Key',",
      "        format: 'password',",
      '      },',
      '      timeoutSec: {',
      "        type: 'integer',",
      "        title: 'Timeout',",
      '        default: 10,',
      '        minimum: 1,',
      '        maximum: 60,',
      '      },',
      '      regions: {',
      "        type: 'array',",
      "        title: 'Regions',",
      '        uniqueItems: true,',
      '        items: {',
      "          type: 'string',",
      '          oneOf: [',
      "            { const: 'hk', title: 'Hong Kong' },",
      "            { const: 'jp', title: 'Japan' },",
      '          ],',
      '        },',
      '      },',
      '      bypassDomains: {',
      "        type: 'array',",
      "        title: 'Bypass Domains',",
      "        default: ['+.lan'],",
      '        maxItems: 16,',
      "        items: { type: 'string' },",
      '      },',
      '    },',
      '  },',
      '  uiSchema: {',
      "    type: 'VerticalLayout',",
      '    elements: [',
      '      {',
      "        type: 'Group',",
      "        label: 'General',",
      '        elements: [',
      "          { type: 'Control', scope: '#/properties/enableIpv6' },",
      '          {',
      "            type: 'Control',",
      "            scope: '#/properties/mode',",
      '            rule: {',
      "              effect: 'SHOW',",
      '              condition: {',
      "                scope: '#/properties/enableIpv6',",
      '                schema: { const: true },',
      '              },',
      '            },',
      '          },',
      '        ],',
      '      },',
      '    ],',
      '  },',
      '  transform(ctx) {',
      body,
      '    return ctx.config',
      '  },',
      '})',
    ].join('\n')

  test('completes ctx members, ctx.config Clash keys, and declared ctx.options keys', () => {
    expect(completionNames(declarativeScript('    ctx.|'))).toEqual(
      expect.arrayContaining(['config', 'storage', 'options', 'meta']),
    )
    expect(completionNames(declarativeScript('    ctx.config.|'))).toEqual(
      expect.arrayContaining(['proxies', 'rules', 'dns', 'tun', 'ipv6']),
    )
    expect(completionNames(declarativeScript('    ctx.options.|'))).toEqual(
      expect.arrayContaining([
        'enableIpv6',
        'mode',
        'apiKey',
        'timeoutSec',
        'regions',
        'bypassDomains',
      ]),
    )
  })

  test('narrows primitive and literal union option types on ctx.options from JSON Schema', () => {
    expect(
      hoverText(declarativeScript('    ctx.options.enable|Ipv6')),
    ).toContain('enableIpv6: boolean')
    expect(hoverText(declarativeScript('    ctx.options.mo|de'))).toContain(
      'mode: "balanced" | "strict"',
    )
    expect(hoverText(declarativeScript('    ctx.options.api|Key'))).toContain(
      'apiKey?: string',
    )
    expect(
      hoverText(declarativeScript('    ctx.options.timeout|Sec')),
    ).toContain('timeoutSec: number')
    expect(hoverText(declarativeScript('    ctx.options.reg|ions'))).toContain(
      'regions: readonly ("hk" | "jp")[]',
    )
    expect(
      hoverText(declarativeScript('    ctx.options.bypass|Domains')),
    ).toContain('bypassDomains: readonly string[]')

    expect(
      completionNames(
        declarativeScript("    if (ctx.options.mode === '|') {}"),
      ),
    ).toEqual(expect.arrayContaining(['balanced', 'strict']))
  })

  test('passes semantic check with zero errors on single-ctx and rejects 2-parameter transform(config, ctx)', () => {
    const validSource = declarativeScript(
      [
        '    ctx.config.ipv6 = ctx.options.enableIpv6',
        "    if (ctx.options.mode === 'strict' && ctx.options.apiKey) {",
        "      ctx.storage.set('lastRegion', ctx.options.regions[0])",
        '    }',
      ].join('\n'),
    )
    expect(diagnosticMessages('getSemanticDiagnostics', validSource)).toEqual(
      [],
    )

    const twoArgMistake = [
      '// @ts-check',
      "import { defineTransform } from 'nyan:sdk'",
      'export default defineTransform({',
      '  transform(config, ctx) {',
      '    void ctx.options',
      '    return config',
      '  },',
      '})',
    ].join('\n')
    expect(
      diagnosticMessages('getSemanticDiagnostics', twoArgMistake).length,
    ).toBeGreaterThan(0)
  })

  test('supports defineTransform((ctx) => ...) function shorthand and rejects 2-arg function shorthand', () => {
    const shorthandCompletion = [
      "import { defineTransform } from 'nyan:sdk'",
      'export default defineTransform((ctx) => {',
      '  ctx.config.|',
      '  return ctx.config',
      '})',
    ].join('\n')
    expect(completionNames(shorthandCompletion)).toEqual(
      expect.arrayContaining(['proxies', 'rules', 'dns', 'tun', 'ipv6']),
    )

    const validShorthand = [
      '// @ts-check',
      "import { defineTransform } from 'nyan:sdk'",
      'export default defineTransform((ctx) => {',
      "  const prefix = ctx.storage.get('prefix')",
      '  void prefix',
      '  ctx.config.ipv6 = false',
      '  return ctx.config',
      '})',
    ].join('\n')
    expect(
      diagnosticMessages('getSemanticDiagnostics', validShorthand),
    ).toEqual([])

    const badTwoArgShorthand = [
      '// @ts-check',
      "import { defineTransform } from 'nyan:sdk'",
      'export default defineTransform((config, ctx) => {',
      '  void ctx',
      '  return config',
      '})',
    ].join('\n')
    expect(
      diagnosticMessages('getSemanticDiagnostics', badTwoArgShorthand).length,
    ).toBeGreaterThan(0)
  })

  test('exposes global ctx (ctx.config, ctx.storage, ctx.options) in plain JS scripts aligned with Lua', () => {
    const plainGlobalCtx = [
      'export default () => {',
      '  ctx.|',
      '  return ctx.config',
      '}',
    ].join('\n')
    expect(completionNames(plainGlobalCtx)).toEqual(
      expect.arrayContaining(['config', 'storage', 'options', 'meta']),
    )

    const plainGlobalConfig = [
      'export default () => {',
      '  ctx.config.|',
      '  return ctx.config',
      '}',
    ].join('\n')
    expect(completionNames(plainGlobalConfig)).toEqual(
      expect.arrayContaining(['proxies', 'rules', 'dns', 'tun']),
    )

    const checkedGlobalCtx = [
      '// @ts-check',
      'export default () => {',
      "  const cached = ctx.storage.get('key', { scope: 'profile' })",
      '  void cached',
      '  ctx.config.ipv6 = true',
      '  return ctx.config',
      '}',
    ].join('\n')
    expect(
      diagnosticMessages('getSemanticDiagnostics', checkedGlobalCtx),
    ).toEqual([])
  })

  test('exposes config, storage, options, and meta on legacy @type {config} scripts', () => {
    const legacy = [
      '/** @type {config} */',
      'export default function (profile, ctx) {',
      '  ctx?.|',
      '  return profile',
      '}',
    ].join('\n')
    expect(completionNames(legacy)).toEqual(
      expect.arrayContaining(['config', 'storage', 'options', 'meta']),
    )
  })
})

describe('ClashConfig', () => {
  const main = (body: string) =>
    `/** @param {ClashConfig} config */\nexport default function main(config) {\n${body}\n}`

  test('completes the top-level Clash keys', () => {
    expect(completionNames(main('  config.|'))).toEqual(
      expect.arrayContaining(['proxies', 'rules', 'dns', 'tun', 'port']),
    )
  })

  test('completes hyphenated keys through element access', () => {
    expect(completionNames(main("  config['|']"))).toEqual(
      expect.arrayContaining(['proxy-groups', 'mixed-port', 'rule-providers']),
    )
  })

  test('completes nested keys and documents them on hover', () => {
    expect(completionNames(main('  config.dns.|'))).toEqual(
      expect.arrayContaining(['enable', 'nameserver', 'ipv6']),
    )
    expect(hoverText(main('  config.d|ns'))).toMatch(/dns/i)
  })

  test('narrows proxies by their type', () => {
    expect(
      completionNames(main("  config.proxies.push({ type: 'ss', | })")),
    ).toEqual(expect.arrayContaining(['name', 'server', 'port', 'cipher']))
  })
})

describe('diagnostics policy', () => {
  test('keeps semantic validation off so type gaps never block saving', () => {
    expect(JAVASCRIPT_DIAGNOSTICS_OPTIONS).toEqual({
      noSyntaxValidation: false,
      noSemanticValidation: true,
    })
  })

  test('would flag browser globals under // @ts-check without it', () => {
    const source = `// @ts-check
export default function main(config) { document.title = "x"; return config }`

    expect(diagnosticMessages('getSemanticDiagnostics', source)).toEqual([
      "Cannot find name 'document'. Do you need to change your target library? Try changing the 'lib' compiler option to include 'dom'.",
    ])
    expect(diagnosticMessages('getSyntacticDiagnostics', source)).toEqual([])
  })

  test('still reports syntax errors', () => {
    expect(
      diagnosticMessages(
        'getSyntacticDiagnostics',
        'export default function main(config) { return config',
      ).length,
    ).toBeGreaterThan(0)
  })
})

describe('snippets', () => {
  test('offers the defineTransform and legacy script skeletons', () => {
    const transformSnippet = getJavaScriptSnippetList().find(
      (snippet) => snippet.label === 'nyan-transform',
    )
    expect(transformSnippet?.insertText).toContain(
      "import { defineTransform } from 'nyan:sdk'",
    )
    expect(transformSnippet?.insertText).toContain(
      'export default defineTransform({',
    )

    const skeleton = getJavaScriptSnippetList().find(
      (snippet) => snippet.label === 'nyanpasu-script',
    )
    expect(skeleton?.insertText).toContain('@param {ClashConfig} config')
    expect(skeleton?.insertText).toContain(
      'export default function main(config)',
    )
  })

  test('offers import templates for every builtin module', () => {
    const imports = getJavaScriptSnippetList().map(
      (snippet) => snippet.insertText,
    )

    for (const specifier of [
      'nyan:sdk',
      'nyan:utils',
      'nyan:yaml',
      'nyan:es-toolkit',
      'nyan:dedent',
      'nyan:js-base64',
    ]) {
      expect(imports.some((text) => text.includes(`'${specifier}'`))).toBe(true)
    }
  })

  test('stays quiet after a member access and inside comments', () => {
    expect(getJavaScriptSnippets('const a = ')).not.toEqual([])
    expect(getJavaScriptSnippets('config.pro')).toEqual([])
    expect(getJavaScriptSnippets('  // note')).toEqual([])
    expect(getJavaScriptSnippets(' * @param')).toEqual([])
  })
})
