/**
 * Static documentation for the Lua script editor. Pure data: no Monaco import,
 * so the completion and hover logic built on top stays unit-testable in Node.
 */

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

/** The `config` global and the other built-in globals. */
export const LUA_GLOBALS: readonly LuaMemberDoc[] = [
  {
    name: 'config',
    signature: 'config',
    description:
      'The Clash config mapping. Every YAML mapping inside it is an OrderedMap, ' +
      'so you can read, assign and iterate its keys in insertion order, e.g. ' +
      '`config.dns.enable = true` or `config["proxy-groups"]`. Assigning nil ' +
      'removes a key. The script must return config (or another mapping) at the end.',
    insertText: 'config',
    kind: 'variable',
    isSnippet: false,
  },
  {
    name: 'OrderedMap',
    signature: 'OrderedMap',
    description:
      'Library of helpers for the insertion-ordered maps that back every YAML ' +
      'mapping in config. Positions are 1-based.',
    insertText: 'OrderedMap',
    kind: 'variable',
    isSnippet: false,
  },
  {
    name: 'console',
    signature: 'console',
    description:
      "Logger whose output appears in the profile's run log. `print` is an " +
      'alias of `console.log`.',
    insertText: 'console',
    kind: 'variable',
    isSnippet: false,
  },
  {
    name: 'print',
    signature: 'print(...)',
    description:
      "Alias of `console.log`. Logs its arguments to the profile's run log.",
    insertText: `print(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
]

/** The `OrderedMap` library functions, inserted with tab-stops. */
export const ORDERED_MAP_FUNCTIONS: readonly LuaMemberDoc[] = [
  {
    name: 'new',
    signature: 'OrderedMap.new(entries?)',
    description:
      'Creates a new OrderedMap from an optional array of `{key, value}` pairs, ' +
      'e.g. `OrderedMap.new({ {"a", 1}, {"b", 2} })`. Keys must be string, ' +
      'number or boolean, and nil values are skipped. Returns the new OrderedMap.',
    insertText: `new(\${1:entries})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'is',
    signature: 'OrderedMap.is(value)',
    description: 'Returns true when value is an OrderedMap.',
    insertText: `is(\${1:value})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'insert',
    signature: 'OrderedMap.insert(map, position, key, value)',
    description:
      'Inserts key at position (1..len+1) with value, or moves it if the key ' +
      'already exists. Errors when value is nil (use remove) or the position is ' +
      'out of range. Returns nothing.',
    insertText: `insert(\${1:map}, \${2:position}, \${3:key}, \${4:value})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'move',
    signature: 'OrderedMap.move(map, key, position)',
    description:
      'Moves an existing key to position (1..len). Errors when the key is ' +
      'missing or the position is out of range. Returns nothing.',
    insertText: `move(\${1:map}, \${2:key}, \${3:position})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'remove',
    signature: 'OrderedMap.remove(map, key)',
    description:
      'Removes key and returns the removed value, or nil when the key is absent.',
    insertText: `remove(\${1:map}, \${2:key})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'index_of',
    signature: 'OrderedMap.index_of(map, key)',
    description: 'Returns the 1-based position of key, or nil when absent.',
    insertText: `index_of(\${1:map}, \${2:key})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'keys',
    signature: 'OrderedMap.keys(map)',
    description: "Returns an array of the map's keys in order.",
    insertText: `keys(\${1:map})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'values',
    signature: 'OrderedMap.values(map)',
    description: "Returns an array of the map's values in order.",
    insertText: `values(\${1:map})`,
    kind: 'function',
    isSnippet: true,
  },
]

/** The `console` methods, inserted with tab-stops. */
export const CONSOLE_METHODS: readonly LuaMemberDoc[] = [
  {
    name: 'log',
    signature: 'console.log(...args)',
    description: "Logs its arguments to the profile's run log.",
    insertText: `log(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'info',
    signature: 'console.info(...args)',
    description: 'Logs its arguments at the info level.',
    insertText: `info(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'warn',
    signature: 'console.warn(...args)',
    description: 'Logs its arguments at the warning level.',
    insertText: `warn(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'error',
    signature: 'console.error(...args)',
    description: 'Logs its arguments at the error level.',
    insertText: `error(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'debug',
    signature: 'console.debug(...args)',
    description: 'Logs its arguments at the same level as log.',
    insertText: `debug(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'trace',
    signature: 'console.trace(...args)',
    description: 'Logs its arguments followed by a traceback.',
    insertText: `trace(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'assert',
    signature: 'console.assert(condition, ...args)',
    description:
      'Logs an error "Assertion failed: ..." when condition is falsy; it does ' +
      'not throw.',
    insertText: `assert(\${1:condition}, \${2:message})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'count',
    signature: 'console.count(label?)',
    description:
      'Increments and logs the call count for label (default "default").',
    insertText: `count(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'countReset',
    signature: 'console.countReset(label?)',
    description: 'Resets the counter for label.',
    insertText: `countReset(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'time',
    signature: 'console.time(label?)',
    description: 'Starts a timer for label.',
    insertText: `time(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'timeLog',
    signature: 'console.timeLog(label?, ...args)',
    description: 'Logs the elapsed time of the timer for label.',
    insertText: `timeLog(\${1:label}, \${2})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'timeEnd',
    signature: 'console.timeEnd(label?)',
    description: 'Stops the timer for label and logs the elapsed time.',
    insertText: `timeEnd(\${1:label})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'group',
    signature: 'console.group(...args)',
    description: 'Logs its arguments and indents subsequent output.',
    insertText: `group(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'groupCollapsed',
    signature: 'console.groupCollapsed(...args)',
    description: 'Same as group: logs its arguments and indents output.',
    insertText: `groupCollapsed(\${1})`,
    kind: 'function',
    isSnippet: true,
  },
  {
    name: 'groupEnd',
    signature: 'console.groupEnd()',
    description: 'Ends the current indentation group.',
    insertText: 'groupEnd()',
    kind: 'function',
    isSnippet: true,
  },
]

/** Standalone script snippets offered in a plain identifier position. */
export const LUA_SNIPPETS: readonly LuaMemberDoc[] = [
  {
    name: 'nyanpasu-script',
    signature: '-- Clash Nyanpasu config script',
    description:
      'A minimal script skeleton: a comment, the edit hook, then `return config`.',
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
    description: 'Iterates over each proxy in `config.proxies`.',
    insertText:
      'for _, proxy in ipairs(config.proxies or {}) do\n' + '\t$0\n' + 'end',
    kind: 'snippet',
    isSnippet: true,
  },
  {
    name: 'filter-proxies',
    signature: 'filter-proxies',
    description:
      'Builds a new array of proxies that satisfy a condition and assigns it ' +
      'to `config.proxies`.',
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
    description:
      'Prepends a routing rule, creating `config.rules` when it is nil.',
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
    description: 'Inserts or moves a key at a position in an OrderedMap.',
    insertText: `OrderedMap.insert(\${1:map}, \${2:position}, \${3:key}, \${4:value})`,
    kind: 'snippet',
    isSnippet: true,
  },
  {
    name: 'for-pairs',
    signature: 'for-pairs',
    description: 'Iterates over the key/value pairs of a table or OrderedMap.',
    insertText: `for key, value in pairs(\${1:map}) do\n` + '\t$0\n' + 'end',
    kind: 'snippet',
    isSnippet: true,
  },
]
