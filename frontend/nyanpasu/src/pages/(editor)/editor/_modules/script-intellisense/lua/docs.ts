/**
 * Documentation of the script editor's own Lua API. The identifiers and call
 * forms are fixed; the prose comes from the i18n messages, read when asked for
 * so it follows the application language. No Monaco import, so the completion
 * and hover logic built on top stays unit-testable in Node.
 */

import { m } from '@/paraglide/messages'

export type LuaDocKind = 'variable' | 'function' | 'property' | 'snippet'

/** One documented symbol: its signature, prose, and optional snippet body. */
export interface LuaMemberDoc {
  readonly name: string
  readonly signature: string
  readonly description: string
  readonly insertText: string
  readonly kind: LuaDocKind
  readonly isSnippet: boolean
}

/** A documented symbol before its prose is looked up. */
type LuaMemberSpec = Omit<LuaMemberDoc, 'description'>

/** The `config` global and the other built-in globals. */
const GLOBALS: readonly LuaMemberSpec[] = [
  {
    name: 'config',
    signature: 'config',
    insertText: 'config',
    kind: 'variable',
    isSnippet: false,
  },
  {
    name: 'OrderedMap',
    signature: 'OrderedMap',
    insertText: 'OrderedMap',
    kind: 'variable',
    isSnippet: false,
  },
  {
    name: 'console',
    signature: 'console',
    insertText: 'console',
    kind: 'variable',
    isSnippet: false,
  },
  {
    name: 'print',
    signature: 'print(...)',
    insertText: `print(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
]

/** The `OrderedMap` library functions, inserted with tab-stops. */
const ORDERED_MAP_FUNCTIONS: readonly LuaMemberSpec[] = [
  {
    name: 'new',
    signature: 'OrderedMap.new(entries?)',
    insertText: `new(\${1:entries})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'is',
    signature: 'OrderedMap.is(value)',
    insertText: `is(\${1:value})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'insert',
    signature: 'OrderedMap.insert(map, position, key, value)',
    insertText: `insert(\${1:map}, \${2:position}, \${3:key}, \${4:value})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'move',
    signature: 'OrderedMap.move(map, key, position)',
    insertText: `move(\${1:map}, \${2:key}, \${3:position})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'remove',
    signature: 'OrderedMap.remove(map, key)',
    insertText: `remove(\${1:map}, \${2:key})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'index_of',
    signature: 'OrderedMap.index_of(map, key)',
    insertText: `index_of(\${1:map}, \${2:key})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'keys',
    signature: 'OrderedMap.keys(map)',
    insertText: `keys(\${1:map})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'values',
    signature: 'OrderedMap.values(map)',
    insertText: `values(\${1:map})`,
    kind: 'function',
    isSnippet: true,
  },
]

/** The `console` methods, inserted with tab-stops. */
const CONSOLE_METHODS: readonly LuaMemberSpec[] = [
  {
    name: 'log',
    signature: 'console.log(...args)',
    insertText: `log(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'info',
    signature: 'console.info(...args)',
    insertText: `info(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'warn',
    signature: 'console.warn(...args)',
    insertText: `warn(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'error',
    signature: 'console.error(...args)',
    insertText: `error(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'debug',
    signature: 'console.debug(...args)',
    insertText: `debug(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'trace',
    signature: 'console.trace(...args)',
    insertText: `trace(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'assert',
    signature: 'console.assert(condition, ...args)',
    insertText: `assert(\${1:condition}, \${2:message})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'count',
    signature: 'console.count(label?)',
    insertText: `count(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'countReset',
    signature: 'console.countReset(label?)',
    insertText: `countReset(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'time',
    signature: 'console.time(label?)',
    insertText: `time(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'timeLog',
    signature: 'console.timeLog(label?, ...args)',
    insertText: `timeLog(\${1:label}, \${2})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'timeEnd',
    signature: 'console.timeEnd(label?)',
    insertText: `timeEnd(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'group',
    signature: 'console.group(...args)',
    insertText: `group(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'groupCollapsed',
    signature: 'console.groupCollapsed(...args)',
    insertText: `groupCollapsed(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'groupEnd',
    signature: 'console.groupEnd()',
    insertText: 'groupEnd()',
    kind: 'function',
    isSnippet: true,
  },
]

/** Standalone script snippets offered in a plain identifier position. */
const SNIPPETS: readonly LuaMemberSpec[] = [
  {
    name: 'nyanpasu-script',
    signature: '-- Clash Nyanpasu config script',
    insertText:
      '-- Clash Nyanpasu config script\n' +
      '-- config is the Clash config; return the modified config\n' +
      '$0\n' +
      'return config',
    kind: 'snippet',
    isSnippet: true,
  },
  {
    name: 'for-proxies',
    signature: 'for-proxies',
    insertText:
      'for _, proxy in ipairs(config.proxies or {}) do\n' + '\t$0\n' + 'end',
    kind: 'snippet',
    isSnippet: true,
  },
  {
    name: 'filter-proxies',
    signature: 'filter-proxies',
    insertText:
      'local filtered = {}\n' +
      'for _, proxy in ipairs(config.proxies or {}) do\n' +
      `\tif \${1:condition} then\n` +
      '\t\ttable.insert(filtered, proxy)\n' +
      '\tend\n' +
      'end\n' +
      'config.proxies = filtered',
    kind: 'snippet',
    isSnippet: true,
  },
  {
    name: 'add-rule',
    signature: 'add-rule',
    insertText:
      'if not config.rules then\n' +
      '\tconfig.rules = {}\n' +
      'end\n' +
      'table.insert(config.rules, 1, "DOMAIN-SUFFIX,example.com,DIRECT")',
    kind: 'snippet',
    isSnippet: true,
  },
  {
    name: 'ordered-map-insert',
    signature: 'ordered-map-insert',
    insertText: `OrderedMap.insert(\${1:map}, \${2:position}, \${3:key}, \${4:value})`,
    kind: 'snippet',
    isSnippet: true,
  },
  {
    name: 'for-pairs',
    signature: 'for-pairs',
    insertText: `for key, value in pairs(\${1:map}) do\n` + '\t$0\n' + 'end',
    kind: 'snippet',
    isSnippet: true,
  },
]

const DESCRIPTIONS: Record<string, () => string> = {
  config: m.editor_lua_global_config,
  OrderedMap: m.editor_lua_global_ordered_map,
  console: m.editor_lua_global_console,
  print: m.editor_lua_global_print,
}

const ORDERED_MAP_DESCRIPTIONS: Record<string, () => string> = {
  new: m.editor_lua_ordered_map_new,
  is: m.editor_lua_ordered_map_is,
  insert: m.editor_lua_ordered_map_insert,
  move: m.editor_lua_ordered_map_move,
  remove: m.editor_lua_ordered_map_remove,
  index_of: m.editor_lua_ordered_map_index_of,
  keys: m.editor_lua_ordered_map_keys,
  values: m.editor_lua_ordered_map_values,
}

const CONSOLE_DESCRIPTIONS: Record<string, () => string> = {
  log: m.editor_lua_console_log,
  info: m.editor_lua_console_info,
  warn: m.editor_lua_console_warn,
  error: m.editor_lua_console_error,
  debug: m.editor_lua_console_debug,
  trace: m.editor_lua_console_trace,
  assert: m.editor_lua_console_assert,
  count: m.editor_lua_console_count,
  countReset: m.editor_lua_console_count_reset,
  time: m.editor_lua_console_time,
  timeLog: m.editor_lua_console_time_log,
  timeEnd: m.editor_lua_console_time_end,
  group: m.editor_lua_console_group,
  groupCollapsed: m.editor_lua_console_group_collapsed,
  groupEnd: m.editor_lua_console_group_end,
}

const SNIPPET_DESCRIPTIONS: Record<string, () => string> = {
  'nyanpasu-script': m.editor_lua_snippet_script,
  'for-proxies': m.editor_lua_snippet_for_proxies,
  'filter-proxies': m.editor_lua_snippet_filter_proxies,
  'add-rule': m.editor_lua_snippet_add_rule,
  'ordered-map-insert': m.editor_lua_snippet_ordered_map_insert,
  'for-pairs': m.editor_lua_snippet_for_pairs,
}

const describe = (
  specs: readonly LuaMemberSpec[],
  descriptions: Record<string, () => string>,
): LuaMemberDoc[] =>
  specs.map((spec) => ({ ...spec, description: descriptions[spec.name]() }))

/** The `config` global, `OrderedMap`, `console` and `print`. */
export const getLuaGlobals = () => describe(GLOBALS, DESCRIPTIONS)

/** The `OrderedMap` library functions, inserted with tab-stops. */
export const getOrderedMapFunctions = () =>
  describe(ORDERED_MAP_FUNCTIONS, ORDERED_MAP_DESCRIPTIONS)

/** The `console` methods, inserted with tab-stops. */
export const getConsoleMethods = () =>
  describe(CONSOLE_METHODS, CONSOLE_DESCRIPTIONS)

/** Standalone script snippets offered in a plain identifier position. */
export const getLuaSnippets = () => describe(SNIPPETS, SNIPPET_DESCRIPTIONS)
