import { describe, expect, test } from 'vitest'
import {
  getLuaCompletions,
  getLuaHover,
  type LuaCompletion,
} from '../src/pages/(editor)/editor/_modules/script-intellisense/lua/analysis'
import { getConfigKeys } from '../src/pages/(editor)/editor/_modules/script-intellisense/lua/config-schema'
import { m } from '../src/paraglide/messages'
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime'

const configKeys = getConfigKeys()
const keys = configKeys.map((entry) => entry.key)
const safeKey = keys.find((key) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
const bracketKey = keys.find((key) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))

const byLabel = (items: LuaCompletion[]) =>
  new Map(items.map((item) => [item.label, item]))

const labels = (items: LuaCompletion[]) => items.map((item) => item.label)

describe('config completions', () => {
  test('lists every config key after config.', () => {
    const items = getLuaCompletions('config.')

    expect(items).toHaveLength(keys.length)
    expect(labels(items)).toEqual(expect.arrayContaining(keys))
    expect(items.every((item) => item.kind === 'property')).toBe(true)
  })

  test('inserts an identifier-safe key as a bare word', () => {
    expect(safeKey).toBeDefined()
    const item = byLabel(getLuaCompletions('config.')).get(safeKey!)

    expect(item?.insertText).toBe(safeKey)
    expect(item?.replaceFrom).toBe('config.'.length)
  })

  test('inserts a hyphenated key with brackets and replaces the dot', () => {
    expect(bracketKey).toBeDefined()
    const item = byLabel(getLuaCompletions('config.')).get(bracketKey!)

    expect(item?.insertText).toBe(`["${bracketKey}"]`)
    expect(item?.replaceFrom).toBe('config'.length)
  })

  test('keeps the dot replacement while a partial word is typed', () => {
    const item = byLabel(getLuaCompletions('config.prox')).get(bracketKey!)

    expect(item?.replaceFrom).toBe('config'.length)
    expect(item?.insertText).toBe(`["${bracketKey}"]`)
  })

  test('replaces a partial word that contains a hyphen', () => {
    const items = getLuaCompletions('config.proxy-g')

    expect(items).toHaveLength(keys.length)
    const item = byLabel(items).get(bracketKey!)
    expect(item?.insertText).toBe(`["${bracketKey}"]`)
    expect(item?.replaceFrom).toBe('config'.length)
  })
})

describe('config bracket completions', () => {
  test('quotes the key when no opening quote was typed', () => {
    const items = getLuaCompletions('config[')

    expect(items).toHaveLength(keys.length)
    const item = byLabel(items).get(safeKey!)
    expect(item?.insertText).toBe(`"${safeKey}"`)
    expect(item?.replaceFrom).toBe('config['.length)
  })

  test('closes the existing double quote when one was typed', () => {
    const item = byLabel(getLuaCompletions('config["')).get(bracketKey!)

    expect(item?.insertText).toBe(`${bracketKey}"`)
    expect(item?.replaceFrom).toBe('config["'.length)
  })

  test('closes the existing single quote when one was typed', () => {
    const item = byLabel(getLuaCompletions("config['")).get(safeKey!)

    expect(item?.insertText).toBe(`${safeKey}'`)
    expect(item?.replaceFrom).toBe("config['".length)
  })

  test('keeps the replacement start while a partial key is typed', () => {
    const item = byLabel(getLuaCompletions('config["prox')).get(safeKey!)

    expect(item?.insertText).toBe(`${safeKey}"`)
    expect(item?.replaceFrom).toBe('config["'.length)
  })
})

describe('OrderedMap completions', () => {
  test('offers the eight functions as snippets', () => {
    const items = getLuaCompletions('OrderedMap.')

    expect(items).toHaveLength(8)
    expect(labels(items)).toEqual(
      expect.arrayContaining([
        'new',
        'is',
        'insert',
        'move',
        'remove',
        'index_of',
        'keys',
        'values',
      ]),
    )
  })

  test('describes insert with its signature and snippet body', () => {
    const item = byLabel(getLuaCompletions('OrderedMap.')).get('insert')

    expect(item?.kind).toBe('function')
    expect(item?.isSnippet).toBe(true)
    expect(item?.detail).toBe('OrderedMap.insert(map, position, key, value)')
    expect(item?.insertText).toBe(
      `insert(\${1:map}, \${2:position}, \${3:key}, \${4:value})`,
    )
    expect(item?.documentation).toContain('Returns nothing')
  })
})

describe('console completions', () => {
  test('offers every console method', () => {
    const items = getLuaCompletions('console.')

    expect(labels(items)).toEqual(
      expect.arrayContaining([
        'log',
        'info',
        'warn',
        'error',
        'debug',
        'trace',
        'assert',
        'count',
        'countReset',
        'time',
        'timeLog',
        'timeEnd',
        'group',
        'groupCollapsed',
        'groupEnd',
      ]),
    )
  })

  test('inserts methods as snippets', () => {
    const items = byLabel(getLuaCompletions('console.'))

    expect(items.get('warn')?.insertText).toBe(`warn(\${1})`)
    expect(items.get('assert')?.insertText).toBe(
      `assert(\${1:condition}, \${2:message})`,
    )
    expect(items.get('warn')?.isSnippet).toBe(true)
  })
})

describe('plain identifier completions', () => {
  test('offers the globals and snippets', () => {
    const items = getLuaCompletions('')

    expect(labels(items)).toEqual(
      expect.arrayContaining([
        'config',
        'OrderedMap',
        'console',
        'print',
        'nyanpasu-script',
        'for-proxies',
        'filter-proxies',
        'add-rule',
        'ordered-map-insert',
        'for-pairs',
      ]),
    )
  })

  test('marks globals as variables and the skeleton as a snippet', () => {
    const items = byLabel(getLuaCompletions(''))

    expect(items.get('config')?.kind).toBe('variable')
    expect(items.get('config')?.isSnippet).toBe(false)

    const script = items.get('nyanpasu-script')
    expect(script?.isSnippet).toBe(true)
    expect(script?.insertText).toContain('return config')
  })

  test('offers globals after an operator and a partial word', () => {
    expect(labels(getLuaCompletions('local x = '))).toEqual(
      expect.arrayContaining(['config', 'console']),
    )
    expect(labels(getLuaCompletions('con'))).toEqual(
      expect.arrayContaining(['config', 'console']),
    )
  })
})

describe('suppressed completions', () => {
  test('returns nothing inside an empty comment', () => {
    expect(getLuaCompletions('-- config.')).toEqual([])
    expect(getLuaCompletions('local x = 1 -- config.')).toEqual([])
  })

  test('returns nothing inside a plain string literal', () => {
    expect(getLuaCompletions('local s = "config.')).toEqual([])
    expect(getLuaCompletions("local s = 'console.")).toEqual([])
    expect(getLuaCompletions('local s = "hello')).toEqual([])
  })

  test('returns nothing after a completed string member access', () => {
    expect(getLuaCompletions('local s = "a.b"')).toEqual([])
  })
})

describe('hover', () => {
  test('documents a dotted config key and its range', () => {
    const hover = getLuaHover('config.proxies', 1)

    expect(hover).not.toBeNull()
    expect(hover?.contents).toContain('```lua')
    expect(hover?.contents).toContain('config.proxies')
    expect(hover?.contents).toContain(
      configKeys.find((entry) => entry.key === 'proxies')?.description,
    )
    expect(hover?.startColumn).toBe(1)
    expect(hover?.endColumn).toBe('config.proxies'.length + 1)
  })

  test('documents the member the cursor sits on', () => {
    const onNamespace = getLuaHover('config.proxies', 1)
    const onMember = getLuaHover('config.proxies', 9)

    expect(onMember?.contents).toBe(onNamespace?.contents)
  })

  test('documents OrderedMap.insert from either side of the dot', () => {
    const line = 'OrderedMap.insert(map, 1, "k", {})'

    expect(getLuaHover(line, 1)?.contents).toContain(
      'OrderedMap.insert(map, position, key, value)',
    )
    expect(getLuaHover(line, 12)?.contents).toContain(
      'OrderedMap.insert(map, position, key, value)',
    )
  })

  test('documents console.warn', () => {
    const hover = getLuaHover('console.warn("hi")', 1)

    expect(hover?.contents).toContain('console.warn(...args)')
  })

  test('documents the config global', () => {
    const hover = getLuaHover('return config', 8)

    expect(hover?.contents).toContain('```lua\nconfig\n```')
    expect(hover?.contents).toContain('Clash config mapping')
  })

  test('documents a bracketed config key', () => {
    const line = 'config["proxy-groups"]'
    const hover = getLuaHover(line, 9)

    expect(hover?.contents).toContain('config["proxy-groups"]')
    expect(hover?.contents).toContain(
      configKeys.find((entry) => entry.key === 'proxy-groups')?.description,
    )
  })

  test('documents the first member of a nested chain', () => {
    expect(safeKey).toBeDefined()
    const hover = getLuaHover(`config.${safeKey}.enable = true`, 1)

    expect(hover?.contents).toContain(`config.${safeKey}`)
  })

  test('documents print', () => {
    const hover = getLuaHover('print("x")', 2)

    expect(hover?.contents).toContain('print(...)')
  })

  test('returns null for unknown identifiers', () => {
    expect(getLuaHover('local value = 1', 7)).toBeNull()
    expect(getLuaHover('mystery.format("%d", 1)', 2)).toBeNull()
  })
})

describe('standard library', () => {
  test('offers the base functions and library tables as globals', () => {
    expect(labels(getLuaCompletions(''))).toEqual(
      expect.arrayContaining(['pairs', 'ipairs', 'type', 'table', 'string']),
    )
  })

  test('lists the members of a library after its dot', () => {
    expect(labels(getLuaCompletions('table.'))).toEqual(
      expect.arrayContaining(['insert', 'remove', 'unpack', 'concat']),
    )
    expect(labels(getLuaCompletions('local s = string.f'))).toEqual(
      expect.arrayContaining(['find', 'format']),
    )
    expect(labels(getLuaCompletions('math.'))).toEqual(
      expect.arrayContaining(['floor', 'pi']),
    )
  })

  test('inserts a function with its parameters as tab stops', () => {
    const item = byLabel(getLuaCompletions('table.')).get('insert')

    expect(item?.isSnippet).toBe(true)
    // eslint-disable-next-line no-template-curly-in-string -- snippet tab stops
    expect(item?.insertText).toBe('insert(${1:list}, ${2:pos}, ${3:value})')
  })

  test('documents a library table and its members on hover', () => {
    const line = 'local a, b = table.unpack(pair)'

    expect(getLuaHover(line, line.indexOf('table') + 2)?.contents).toContain(
      'generic functions for table manipulation',
    )
    const member = getLuaHover(line, line.indexOf('unpack') + 2)
    expect(member?.contents).toContain('table.unpack(list, i, j?)')
    expect(member?.contents).toContain('list[i], list[i+1]')
  })

  test('documents a base function but not a same-named field', () => {
    const line = 'if type(x) == "string" and proxy.type == "ss" then'

    expect(getLuaHover(line, line.indexOf('type') + 1)?.contents).toContain(
      'type(v)',
    )
    expect(getLuaHover(line, line.indexOf('proxy.type') + 8)).toBeNull()
  })
})

describe('nested config paths', () => {
  test('lists the keys of an object value after its dot', () => {
    const items = getLuaCompletions('config.tun.')

    expect(labels(items)).toEqual(
      expect.arrayContaining(['enable', 'stack', 'auto-route']),
    )
    expect(byLabel(items).get('enable')?.replaceFrom).toBe('config.tun.'.length)
    expect(byLabel(items).get('auto-route')?.insertText).toBe('["auto-route"]')
    expect(byLabel(items).get('auto-route')?.replaceFrom).toBe(
      'config.tun'.length,
    )
  })

  test('lists the keys of a bracketed or indexed value', () => {
    expect(labels(getLuaCompletions('config["dns"].'))).toEqual(
      expect.arrayContaining(['enable', 'nameserver']),
    )
    expect(labels(getLuaCompletions('config.dns["'))).toEqual(
      expect.arrayContaining(['enable', 'nameserver']),
    )
    expect(labels(getLuaCompletions('config.proxies[1].'))).toEqual(
      expect.arrayContaining(['name', 'type', 'server']),
    )
    expect(
      labels(getLuaCompletions('local g = config["proxy-groups"][i].')),
    ).toEqual(expect.arrayContaining(['name', 'type', 'proxies']))
  })

  test('offers nothing below an unknown or scalar path', () => {
    expect(getLuaCompletions('config.nope.')).toEqual([])
    expect(getLuaCompletions('config.port.')).toEqual([])
    expect(getLuaCompletions('other.config.tun.')).toEqual([])
  })

  test('documents the key under the cursor at any depth', () => {
    const line = 'config.tun.stack = "mixed"'
    const onStack = getLuaHover(line, line.indexOf('stack') + 2)

    expect(onStack?.contents).toContain('config.tun.stack')
    expect(onStack?.startColumn).toBe('config.tun'.length + 1)
    expect(getLuaHover(line, 3)?.contents).toContain('config.tun')
    expect(getLuaHover(line, 3)?.contents).not.toContain('config.tun.stack')
  })
})

describe('documentation language', () => {
  test('follows the application language', () => {
    const original = getLocale

    try {
      overwriteGetLocale(() => 'zh-cn')
      const hover = getLuaHover('OrderedMap.keys(map)', 4)

      expect(hover?.contents).toContain(
        m.editor_lua_ordered_map_keys({}, { locale: 'zh-cn' }),
      )
      expect(hover?.contents).not.toContain(
        m.editor_lua_ordered_map_keys({}, { locale: 'en' }),
      )
    } finally {
      overwriteGetLocale(original)
    }
  })
})

describe('unified ctx and storage completions', () => {
  test('offers ctx and storage in global completions', () => {
    expect(labels(getLuaCompletions(''))).toEqual(
      expect.arrayContaining([
        'ctx',
        'config',
        'storage',
        'OrderedMap',
        'console',
      ]),
    )
  })

  test('lists config, storage, and options after ctx.', () => {
    expect(labels(getLuaCompletions('ctx.'))).toEqual([
      'config',
      'storage',
      'options',
    ])
  })

  test('completes Clash config keys and auto-brackets hyphenated keys below ctx.config', () => {
    const items = getLuaCompletions('ctx.config.')
    expect(items).toHaveLength(keys.length)
    const item = byLabel(items).get(bracketKey!)
    expect(item?.insertText).toBe(`["${bracketKey}"]`)
    expect(item?.replaceFrom).toBe('ctx.config'.length)

    const nested = getLuaCompletions('ctx.config.dns.')
    expect(labels(nested)).toEqual(
      expect.arrayContaining(['enable', 'nameserver']),
    )
  })

  test('completes storage methods on storage., ctx.storage., and nyan.storage.', () => {
    for (const prefix of ['storage.', 'ctx.storage.', 'nyan.storage.']) {
      expect(labels(getLuaCompletions(prefix))).toEqual([
        'get',
        'has',
        'keys',
        'set',
        'delete',
        'clear',
      ])
    }
  })

  test('documents ctx, ctx.config paths, and ctx.storage.get on hover', () => {
    expect(getLuaHover('return ctx', 8)?.contents).toContain(
      'ctx: { config, storage, options }',
    )
    expect(getLuaHover('ctx.config.proxies', 12)?.contents).toContain(
      'ctx.config.proxies',
    )
    expect(getLuaHover('ctx.storage.get("k")', 14)?.contents).toContain(
      'storage.get(key, options?)',
    )
  })
})
