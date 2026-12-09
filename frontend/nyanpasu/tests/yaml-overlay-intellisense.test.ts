import clashMetaSchema from 'meta-json-schema/schemas/meta-json-schema.json'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'
import {
  CLASH_FILE_MATCH,
  createYamlSchemas,
  OVERLAY_FILE_MATCH,
} from '../src/pages/(editor)/editor/_modules/yaml-intellisense'
import {
  getOverlayCompletions,
  getOverlayHover,
  isOverlayPath,
} from '../src/pages/(editor)/editor/_modules/yaml-intellisense/overlay-analysis'
import {
  buildOverlaySchema,
  CLASH_SCHEMA_URI,
  EXPLICIT_PATHS,
  explicitKey,
  OVERLAY_SCHEMA_URI,
} from '../src/pages/(editor)/editor/_modules/yaml-intellisense/overlay-schema'
import { getOverlaySnippets } from '../src/pages/(editor)/editor/_modules/yaml-intellisense/overlay-snippets'
import {
  createSchemaIndex,
  resolveRef,
  type JsonSchema,
} from '../src/pages/(editor)/editor/_modules/yaml-intellisense/schema-index'
import { m } from '../src/paraglide/messages'
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime'

// The inferred JSON type marks keys optional that only some branches have.
const clash = clashMetaSchema as unknown as JsonSchema
const overlay = buildOverlaySchema(clash)
const index = createSchemaIndex(clash)

/** Every `$ref` in a schema document. */
const collectRefs = (node: unknown, refs = new Set<string>()) => {
  if (Array.isArray(node)) {
    node.forEach((item) => collectRefs(item, refs))
  } else if (typeof node === 'object' && node !== null) {
    for (const [keyword, value] of Object.entries(node)) {
      if (keyword === '$ref' && typeof value === 'string') {
        refs.add(value)
      } else {
        collectRefs(value, refs)
      }
    }
  }
  return refs
}

const property = (key: string) => overlay.properties![key]

describe('YAML schema registration', () => {
  const schemas = createYamlSchemas(clash)

  test('gives the Clash and Overlay schemas distinct URIs', () => {
    expect(schemas.map((schema) => schema.uri)).toEqual([
      CLASH_SCHEMA_URI,
      OVERLAY_SCHEMA_URI,
    ])
    expect(new Set(schemas.map((schema) => schema.uri)).size).toBe(2)
  })

  test('matches model paths with and without a directory', () => {
    expect(schemas[0].fileMatch).toEqual(CLASH_FILE_MATCH)
    expect(schemas[1].fileMatch).toEqual(OVERLAY_FILE_MATCH)
    expect(CLASH_FILE_MATCH).toEqual(['*.clash.yaml', '**/*.clash.yaml'])
    expect(OVERLAY_FILE_MATCH).toEqual(['*.merge.yaml', '**/*.merge.yaml'])
  })

  test('uses the Clash schema itself for configurations', () => {
    expect(schemas[0].schema).toBe(clash)
  })

  test('recognizes Overlay model paths', () => {
    expect(isOverlayPath('/abc123.merge.yaml')).toBe(true)
    expect(isOverlayPath('/abc123.clash.yaml')).toBe(false)
  })
})

describe('Overlay schema', () => {
  test('resolves every reference inside its own document', () => {
    for (const ref of collectRefs(overlay)) {
      expect(() => resolveRef(overlay, ref), ref).not.toThrow()
    }
  })

  test('declares the common directive keys as properties', () => {
    for (const key of [
      'prepend__rules',
      'append__rules',
      'prepend__proxies',
      'append__proxies',
      'prepend__proxy-groups',
      'append__proxy-groups',
      'prepend__dns.nameserver',
      'append__dns.nameserver',
      'prepend__dns.fallback',
      'append__dns.fallback',
      'prepend__dns.fake-ip-filter',
      'append__dns.fake-ip-filter',
      'override__dns',
      'override__tun',
      'override__proxies',
      'override__proxy-groups',
      'override__rules',
      'override__sniffer',
      'override__hosts',
      'override__dns.nameserver',
      'filter__proxies',
      'filter__proxy-groups',
      'filter__rules',
      'filter__dns.nameserver',
    ]) {
      expect(overlay.properties, key).toHaveProperty([key])
    }
  })

  test('types prepend and append values as sequences', () => {
    for (const directive of ['prepend', 'append'] as const) {
      for (const path of EXPLICIT_PATHS[directive]) {
        const value = property(explicitKey(directive, path))
        const target = value.$ref ? resolveRef(overlay, value.$ref) : value
        expect(target.type, `${directive}__${path}`).toBe('array')
      }
    }
  })

  test('points override directives at the full field schema', () => {
    expect(property('override__dns').$ref).toBe('#/definitions/dns')
    expect(property('override__tun').$ref).toBe('#/definitions/tun')
    expect(property('override__dns.nameserver').$ref).toBe(
      clash.definitions!.dns.properties!.nameserver.$ref,
    )
  })

  test('binds the filter actions to the element schema', () => {
    const [, , override, merge] = (property('filter__proxies').anyOf![0]
      .anyOf ?? []) as JsonSchema[]

    expect(override.properties!.override.anyOf).toEqual(
      (resolveRef(clash, '#/definitions/proxies').items as JsonSchema).anyOf,
    )
    expect(merge.properties!.merge.anyOf).toEqual(
      (resolveRef(clash, '#/definitions/proxies').items as JsonSchema).anyOf,
    )
    expect(property('filter__proxies').anyOf![1]).toMatchObject({
      type: 'array',
    })
  })

  test('documents the filter actions with Lua semantics', () => {
    const variants = overlay.definitions!['nyanpasu-overlay-filter']
      .anyOf as JsonSchema[]
    const when = variants[1].properties!.when
    const expr = variants[1].properties!.expr

    expect(when.markdownDescription).toContain('Lua')
    expect(when.markdownDescription).toContain('item')
    expect(expr.markdownDescription).toContain('item')
    expect(variants[3].properties!.merge.markdownDescription).toBe(
      m.editor_overlay_filter_merge_doc(),
    )
    expect(variants[4].properties!.remove.markdownDescription).toBe(
      m.editor_overlay_filter_remove_doc(),
    )
  })

  test('accepts any dotted path through type-correct patterns', () => {
    const patterns = Object.fromEntries(
      Object.entries(overlay.patternProperties!).map(([pattern, schema]) => [
        pattern.slice(1).split('__')[0],
        { regex: new RegExp(pattern), schema },
      ]),
    )

    expect(patterns.append.schema.type).toBe('array')
    expect(patterns.prepend.schema.type).toBe('array')
    expect(patterns.append.regex.test('append__rule-providers.x.y')).toBe(true)
    // A declared key is the property's, not the pattern's.
    expect(patterns.append.regex.test('append__rules')).toBe(false)
    expect(patterns.filter.regex.test('filter__listeners.0')).toBe(true)
    expect(patterns.filter.regex.test('filter__proxies')).toBe(false)
    expect(patterns.override.regex.test('override__dns.enable')).toBe(true)
    expect(patterns.override.regex.test('override__dns')).toBe(false)
  })

  test('titles append and prepend by what they do', () => {
    expect(property('prepend__rules').title).toContain(
      m.editor_overlay_prepend_title(),
    )
    expect(property('append__rules').title).toContain(
      m.editor_overlay_append_title(),
    )
  })

  test('keeps the legacy keys with a migration hint', () => {
    expect(property('prepend-rules').deprecationMessage).toContain(
      'prepend__rules',
    )
    expect(property('append-proxy-groups').deprecationMessage).toContain(
      'append__proxy-groups',
    )
  })

  test('stays permissive and keeps bare keys on the Clash schema', () => {
    expect(overlay.additionalProperties).toBe(true)
    expect(overlay.allOf).toBe(clash.allOf)
    expect(overlay.$id).toBe(OVERLAY_SCHEMA_URI)
  })
})

describe('schema index', () => {
  test('lists nested paths and tells sequences apart', () => {
    expect(index.byPath.get('dns.enable')?.sequence).toBe(false)
    expect(index.byPath.get('dns.nameserver')?.sequence).toBe(true)
    expect(index.byPath.get('dns.fake-ip-filter')?.sequence).toBe(true)
    expect(index.byPath.get('proxies')).toMatchObject({
      sequence: true,
      items: expect.any(Object),
    })
    expect(index.byPath.get('tun.stack')?.sequence).toBe(false)
  })
})

describe('overlay completion', () => {
  const complete = (prefix: string) =>
    getOverlayCompletions(prefix, index, clash)
  const labels = (prefix: string) => complete(prefix).map(({ label }) => label)

  test('completes dotted override paths the schema does not declare', () => {
    const found = complete('override__dns.')
      .filter(({ kind }) => kind === 'property')
      .map(({ label }) => label)

    expect(found).toContain('override__dns.enable')
    expect(found).toContain('override__dns.enhanced-mode')
    // Declared keys come from the YAML language service.
    expect(found).not.toContain('override__dns.nameserver')
    expect(found).not.toContain('override__dns')
  })

  test('offers only sequence paths to prepend, append and filter', () => {
    for (const directive of ['prepend', 'append', 'filter']) {
      const paths = complete(`${directive}__`)
        .filter(({ kind }) => kind === 'property')
        .map(({ label }) => label.replace(`${directive}__`, ''))

      expect(paths.length).toBeGreaterThan(0)
      for (const path of paths) {
        expect(index.byPath.get(path)?.sequence, path).toBe(true)
      }
    }
    expect(labels('prepend__')).not.toContain('prepend__dns.enable')
    // A mapping cannot be prepended to, even though a key is declared for it.
    expect(labels('prepend__')).not.toContain('prepend__rule-providers')
    expect(labels('prepend__')).toContain('prepend__iptables.bypass')
  })

  test('inserts a key template that fits the directive', () => {
    const find = (prefix: string, label: string) =>
      complete(prefix).find((completion) => completion.label === label)!

    expect(find('prepend__', 'prepend__iptables.bypass').insertText).toBe(
      'prepend__iptables.bypass:\n  - $0',
    )
    expect(find('override__', 'override__dns.enable').insertText).toBe(
      'override__dns.enable: $0',
    )
    expect(find('filter__', 'filter__iptables.bypass').insertText).toContain(
      'when:',
    )
  })

  test('documents each path from the Clash schema', () => {
    const entry = complete('override__').find(
      ({ label }) => label === 'override__dns.enable',
    )!

    expect(entry.documentation).not.toBe('')
    expect(entry.detail).toContain('dns.enable')
  })

  test('offers snippets at the start of a line only', () => {
    expect(labels('')).toContain('filter__proxies')
    expect(labels('app')).toContain('append__rules')
    expect(complete('  ')).toEqual([])
    expect(complete('- name')).toEqual([])
    expect(complete('dns: ')).toEqual([])
  })
})

describe('overlay hover', () => {
  const hover = (line: string, column = 3) =>
    getOverlayHover(line, column, index, clash)

  test('explains what the directive runs and what it targets', () => {
    const result = hover('override__dns.enable: true')!

    expect(result.contents).toContain(m.editor_overlay_override_title())
    expect(result.contents).toContain(m.editor_overlay_override_semantics())
    expect(result.contents).toContain('dns.enable')
    expect(result.startColumn).toBe(1)
    expect(result.endColumn).toBe('override__dns.enable'.length + 1)
  })

  test('states the sequence rules of prepend and append', () => {
    expect(hover('prepend__rules:')!.contents).toContain(
      m.editor_overlay_prepend_semantics(),
    )
    expect(hover('append__rules:')!.contents).toContain(
      m.editor_overlay_append_semantics(),
    )
  })

  test('states the filter predicate, actions and error behavior', () => {
    const { contents } = hover('filter__proxies:')!

    expect(contents).toContain('Lua')
    expect(contents).toContain('`item`')
    for (const action of ['expr', 'override', 'merge', 'remove']) {
      expect(contents).toContain(`\`${action}\``)
    }
    expect(contents).toContain(m.editor_overlay_filter_semantics())
  })

  test('warns when the target is not a sequence', () => {
    const notArray = m.editor_overlay_hover_not_array({ path: 'dns.enable' })

    expect(hover('prepend__dns.enable:')!.contents).toContain(notArray)
    expect(hover('override__dns.enable:')!.contents).not.toContain(notArray)
  })

  test('says so when the path is not in the Clash schema', () => {
    expect(hover('override__made.up:')!.contents).toContain(
      m.editor_overlay_hover_target_unknown({ path: 'made.up' }),
    )
  })

  test('points a legacy key at its replacement', () => {
    expect(hover('prepend-rules:')!.contents).toContain('prepend__rules')
  })

  test('matches case-insensitively like the runtime', () => {
    expect(hover('Override__DNS:')!.contents).toContain(
      m.editor_overlay_override_title(),
    )
  })

  test('ignores everything that is not a directive key', () => {
    expect(hover('dns:')).toBeNull()
    expect(hover('  override__dns:')).toBeNull()
    expect(hover('override__dns: true', 'override__dns: t'.length)).toBeNull()
  })
})

describe('overlay snippets', () => {
  test.each(getOverlaySnippets())(
    '$detail is valid YAML under its key',
    (snippet) => {
      const text = snippet.insertText
        .replaceAll(/\$\{\d+:([^}]*)\}/g, '$1')
        .replaceAll('$0', '')
      const document = parse(text) as Record<string, unknown>

      expect(Object.keys(document)).toEqual([snippet.key])
    },
  )

  test('cover the common directives', () => {
    const snippets = getOverlaySnippets()
    const keys = snippets.map(({ key }) => key)

    for (const key of [
      'prepend__rules',
      'append__rules',
      'override__dns',
      'filter__proxies',
    ]) {
      expect(keys).toContain(key)
    }
    expect(
      snippets.filter(({ key }) => key === 'filter__proxies').length,
    ).toBeGreaterThanOrEqual(4)
  })
})

describe('overlay documentation language', () => {
  test('follows the application language', () => {
    const original = getLocale
    const read = () =>
      getOverlayHover('prepend__rules:', 3, index, clash)!.contents

    try {
      overwriteGetLocale(() => 'en')
      const english = read()
      overwriteGetLocale(() => 'zh-cn')
      const chinese = read()

      expect(english).toContain(
        m.editor_overlay_prepend_semantics({}, { locale: 'en' }),
      )
      expect(chinese).toContain(
        m.editor_overlay_prepend_semantics({}, { locale: 'zh-cn' }),
      )
      expect(chinese).not.toBe(english)
    } finally {
      overwriteGetLocale(original)
    }
  })
})
