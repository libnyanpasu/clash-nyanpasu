/**
 * Pure completion and hover logic for the Lua script editor. No Monaco import,
 * so the behaviour can be unit-tested in Node. `register.ts` maps these plain
 * results to Monaco items.
 */

import { m } from '@/paraglide/messages'
import { resolveConfigPath, type ConfigKey } from './config-schema'
import {
  getConsoleMethods,
  getCtxProperties,
  getLuaGlobals,
  getLuaSnippets,
  getOrderedMapFunctions,
  getStorageMethods,
  type LuaMemberDoc,
} from './docs'
import { LUA_STDLIB_GLOBALS, LUA_STDLIB_NAMESPACES } from './stdlib'

/** The kinds of completion the editor offers, mirroring Monaco's item kinds. */
export type LuaCompletionKind = 'variable' | 'function' | 'property' | 'snippet'

/** A plain completion item, independent of Monaco. */
export interface LuaCompletion {
  label: string
  kind: LuaCompletionKind
  detail?: string
  documentation: string
  insertText: string
  isSnippet: boolean
  /**
   * 0-based char offset in the line prefix where the replacement starts.
   * Omitted means: replace the current word, ending at the cursor.
   */
  replaceFrom?: number
}

/** A plain hover result. Columns are 1-based like Monaco. */
export interface LuaHover {
  contents: string
  startColumn: number
  endColumn: number
}

const IDENTIFIER_SAFE = '^[A-Za-z_][A-Za-z0-9_]*$'
const IDENTIFIER_SAFE_RE = new RegExp(IDENTIFIER_SAFE)
const TRAILING_WORD_RE = /[A-Za-z_][A-Za-z0-9_]*$/

/** Wraps a signature in a fenced Lua block followed by the prose. */
const luaMarkdown = (signature: string, description: string): string =>
  '```lua\n' + signature + '\n```\n\n' + description

/** The Lua access expression for a key below `parent`, bracketed when it is not an identifier. */
const configAccess = (key: string, parent = 'config'): string =>
  IDENTIFIER_SAFE_RE.test(key) ? `${parent}.${key}` : `${parent}["${key}"]`

/**
 * An access path from `config` or `ctx.config`: property steps (`.tun`,
 * `["proxy-groups"]`) and array element steps (`[1]`, `[i]`).
 */
const CONFIG_ROOT = String.raw`(ctx\.config|config)`
const CONFIG_CHAIN = String.raw`${CONFIG_ROOT}((?:\.[A-Za-z_][A-Za-z0-9_]*|\s*\[\s*(?:"[^"]*"|'[^']*'|\d+|[A-Za-z_][A-Za-z0-9_]*)\s*\])*)`
const CONFIG_STEP =
  /\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*(?:"([^"]*)"|'([^']*)'|(\d+)|([A-Za-z_][A-Za-z0-9_]*))\s*\]/g
/** Not the tail of another expression such as `x.config` (while allowing `ctx.config`). */
const NOT_AFTER_WORD = String.raw`(?<![A-Za-z0-9_.\]])`

interface ConfigStep {
  /** The property name, or undefined for an array element. */
  readonly key: string | undefined
  /** Offsets in the line of the step's text. */
  readonly start: number
  readonly end: number
}

/** The steps of the chain text that follows `config`/`ctx.config` at `offset` in the line. */
const parseConfigSteps = (chain: string, offset: number): ConfigStep[] =>
  [...chain.matchAll(CONFIG_STEP)].map((step) => ({
    key: step[1] ?? step[2] ?? step[3],
    start: offset + step.index,
    end: offset + step.index + step[0].length,
  }))

/** The keys the value at the end of `steps` can have; none when unknown. */
const keysAt = (steps: readonly ConfigStep[]): readonly ConfigKey[] =>
  resolveConfigPath(steps.map((step) => step.key)).keys

/** Turns a documented member into a completion item. */
const toCompletion = (doc: LuaMemberDoc): LuaCompletion => {
  const isSnippet = doc.kind === 'snippet'

  return {
    label: doc.name,
    kind: doc.kind,
    detail: isSnippet ? undefined : doc.signature.split('\n')[0],
    documentation: isSnippet
      ? doc.description
      : luaMarkdown(doc.signature, doc.description),
    insertText: doc.insertText,
    isSnippet: doc.isSnippet,
  }
}

const completionForConfigKey = (
  entry: ConfigKey,
  parent = 'config',
): LuaCompletion => ({
  label: entry.key,
  kind: 'property',
  detail: m.editor_lua_config_key_detail(),
  documentation: luaMarkdown(
    configAccess(entry.key, parent),
    entry.description,
  ),
  insertText: entry.key,
  isSnippet: false,
})

interface StringState {
  readonly quote: string
  readonly start: number
}

interface LineState {
  readonly inComment: boolean
  readonly string: StringState | null
}

/**
 * Scans the line before the cursor for comment and string-literal state. Used
 * to suppress completions inside plain comments and strings.
 */
const scanLine = (linePrefix: string): LineState => {
  let string: StringState | null = null

  for (let i = 0; i < linePrefix.length; i++) {
    const char = linePrefix[i]

    if (string) {
      if (char === '\\') {
        i++
      } else if (char === string.quote) {
        string = null
      }
      continue
    }

    if (char === '-' && linePrefix[i + 1] === '-') {
      return { inComment: true, string: null }
    }

    if (char === '"' || char === "'") {
      string = { quote: char, start: i }
    }
  }

  return { inComment: false, string }
}

/** The keys offered after the access path that precedes `[` ending `text`. */
const bracketTarget = (text: string) => {
  const match = new RegExp(`${NOT_AFTER_WORD}${CONFIG_CHAIN}\\s*\\[\\s*$`).exec(
    text,
  )
  if (!match) {
    return undefined
  }
  const root = match[1]
  const stepsText = match[2]
  const keys = keysAt(parseConfigSteps(stepsText, match.index + root.length))
  return keys.length > 0
    ? { keys, parent: `${root}${stepsText}`.trim() }
    : undefined
}

const configKeyCompletions = (
  keys: readonly ConfigKey[],
  parent: string,
): LuaCompletion[] => keys.map((key) => completionForConfigKey(key, parent))

/**
 * Keys after `config.`, `ctx.config.`, or `ctx.config.tun.`. Identifier-safe
 * keys insert as a bare word; keys that need brackets (e.g. `proxy-groups`)
 * insert `["key"]` and replace the dot, because `config.proxy-groups` is not valid Lua.
 */
const configDotCompletions = (linePrefix: string): LuaCompletion[] => {
  const match = new RegExp(
    `${NOT_AFTER_WORD}${CONFIG_CHAIN}\\.([A-Za-z0-9_-]*)$`,
  ).exec(linePrefix)
  if (!match) {
    return []
  }

  const root = match[1]
  const stepsText = match[2]
  const keys = keysAt(parseConfigSteps(stepsText, match.index + root.length))
  const parent = `${root}${stepsText}`.trim()
  const dotOffset = match.index + parent.length
  const contentStart = dotOffset + 1

  return keys.map((key) => {
    if (IDENTIFIER_SAFE_RE.test(key.key)) {
      return {
        ...completionForConfigKey(key, parent),
        replaceFrom: contentStart,
      }
    }

    return {
      ...completionForConfigKey(key, parent),
      insertText: `["${key.key}"]`,
      replaceFrom: dotOffset,
    }
  })
}

/**
 * Keys after `config[` / `ctx.config[` / `config["` / `config['`, or the same
 * below a path such as `ctx.config.dns[`.
 */
const configBracketCompletions = (
  linePrefix: string,
  state: LineState,
): LuaCompletion[] => {
  if (state.string) {
    const target = bracketTarget(linePrefix.slice(0, state.string.start))
    if (!target) {
      return []
    }

    const contentStart = state.string.start + 1
    const quote = state.string.quote

    return configKeyCompletions(target.keys, target.parent).map((item) => ({
      ...item,
      insertText: `${item.label}${quote}`,
      replaceFrom: contentStart,
    }))
  }

  const match = /([A-Za-z0-9_-]*)$/.exec(linePrefix)!
  const target = bracketTarget(linePrefix.slice(0, match.index))
  if (!target) {
    return []
  }

  return configKeyCompletions(target.keys, target.parent).map((item) => ({
    ...item,
    insertText: `"${item.label}"`,
    replaceFrom: match.index,
  }))
}

/**
 * Completions for the text before the cursor on the current line. Returns the
 * config keys, the ctx/storage/OrderedMap/console members, or the globals and
 * snippets depending on context, and nothing inside comments or plain strings.
 */
export const getLuaCompletions = (linePrefix: string): LuaCompletion[] => {
  const state = scanLine(linePrefix)
  if (state.inComment) {
    return []
  }

  if (state.string) {
    return configBracketCompletions(linePrefix, state)
  }

  const configDot = configDotCompletions(linePrefix)
  if (configDot.length > 0) {
    return configDot
  }

  const configBracket = configBracketCompletions(linePrefix, state)
  if (configBracket.length > 0) {
    return configBracket
  }

  const storageDot =
    /(?:^|[^A-Za-z0-9_.])(?:(?:ctx|nyan)\.)?storage\.[A-Za-z0-9_]*$/.test(
      linePrefix,
    )
  if (storageDot) {
    return getStorageMethods().map(toCompletion)
  }

  const ctxDot = /(?:^|[^A-Za-z0-9_.])ctx\.[A-Za-z0-9_]*$/.test(linePrefix)
  if (ctxDot) {
    return getCtxProperties().map(toCompletion)
  }

  const orderedMapDot = /(?:^|[^A-Za-z0-9_.])OrderedMap\.[A-Za-z0-9_]*$/.test(
    linePrefix,
  )
  if (orderedMapDot) {
    return getOrderedMapFunctions().map(toCompletion)
  }

  const consoleDot = /(?:^|[^A-Za-z0-9_.])console\.[A-Za-z0-9_]*$/.test(
    linePrefix,
  )
  if (consoleDot) {
    return getConsoleMethods().map(toCompletion)
  }

  const library = /(?:^|[^A-Za-z0-9_.])([a-z0-9_]+)\.[A-Za-z0-9_]*$/.exec(
    linePrefix,
  )?.[1]
  if (library && Object.hasOwn(LUA_STDLIB_NAMESPACES, library)) {
    return LUA_STDLIB_NAMESPACES[library].map(toCompletion)
  }

  const word = TRAILING_WORD_RE.exec(linePrefix)?.[0] ?? ''
  const wordStart = linePrefix.length - word.length
  const previous = wordStart > 0 ? linePrefix[wordStart - 1] : ''

  if (
    previous === '.' ||
    previous === ':' ||
    previous === '"' ||
    previous === "'" ||
    previous === ']'
  ) {
    return []
  }

  const globals = getLuaGlobals()
  const stdlibGlobals = LUA_STDLIB_GLOBALS.filter(
    (doc) => !globals.some((global) => global.name === doc.name),
  )

  return [...globals, ...stdlibGlobals, ...getLuaSnippets()].map(toCompletion)
}

interface Candidate {
  readonly start: number
  readonly end: number
  readonly hover: string
}

const hoverFromDoc = (doc: LuaMemberDoc): string =>
  luaMarkdown(doc.signature, doc.description)

const findDoc = (
  docs: readonly LuaMemberDoc[],
  name: string,
): LuaMemberDoc | undefined => docs.find((doc) => doc.name === name)

/** Markdown for a dotted token like `ctx.storage`, `storage.get`, `OrderedMap.fn` or `console.fn`. */
const dottedHover = (namespace: string, member: string): string | null => {
  if (namespace === 'ctx') {
    const doc = findDoc(getCtxProperties(), member)
    return doc ? hoverFromDoc(doc) : null
  }

  if (namespace === 'storage') {
    const doc = findDoc(getStorageMethods(), member)
    return doc ? hoverFromDoc(doc) : null
  }

  if (namespace === 'OrderedMap') {
    const doc = findDoc(getOrderedMapFunctions(), member)
    return doc ? hoverFromDoc(doc) : null
  }

  if (namespace === 'console') {
    const doc = findDoc(getConsoleMethods(), member)
    return doc ? hoverFromDoc(doc) : null
  }

  if (Object.hasOwn(LUA_STDLIB_NAMESPACES, namespace)) {
    const doc = findDoc(LUA_STDLIB_NAMESPACES[namespace], member)
    return doc ? hoverFromDoc(doc) : null
  }

  return null
}

const globalHover = (name: string): string | null => {
  const doc =
    findDoc(getLuaGlobals(), name) ?? findDoc(LUA_STDLIB_GLOBALS, name)
  return doc ? hoverFromDoc(doc) : null
}

const DOTTED_RE = /\b[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+\b/g
// Not after a dot, so `proxy.type` is not the `type` function.
const GLOBAL_RE = /(?<![A-Za-z0-9_.])[A-Za-z_][A-Za-z0-9_]*(?![A-Za-z0-9_])/g

/** All hoverable tokens on the line with their 0-based half-open spans. */
const collectCandidates = (line: string): Candidate[] => {
  const candidates: Candidate[] = []

  // Every step of a `config` or `ctx.config` path documents its own key first
  // so `ctx.config.dns` shows the Clash `dns` schema description rather than
  // stopping at `ctx.config`.
  const chainRe = new RegExp(`${NOT_AFTER_WORD}${CONFIG_CHAIN}`, 'g')
  for (const match of line.matchAll(chainRe)) {
    const start = match.index ?? 0
    const root = match[1]
    const stepsText = match[2]
    const steps = parseConfigSteps(stepsText, start + root.length)
    const { nodes } = resolveConfigPath(steps.map((step) => step.key))

    for (const [position, step] of steps.entries()) {
      const node = nodes[position]
      if (step.key !== undefined && !node) {
        break
      }
      if (node) {
        candidates.push({
          start: position === 0 ? start : step.start,
          end: step.end,
          hover: luaMarkdown(
            line.slice(start, step.end).replace(/\s+/g, ''),
            node.description,
          ),
        })
      }
    }
  }

  for (const match of line.matchAll(DOTTED_RE)) {
    const text = match[0]
    const lineStart = match.index ?? 0
    const parts = text.split('.')
    let offset = lineStart

    for (let i = 0; i < parts.length - 1; i++) {
      const hover = dottedHover(parts[i], parts[i + 1])
      if (hover) {
        const end = offset + parts[i].length + 1 + parts[i + 1].length
        const start =
          Object.hasOwn(LUA_STDLIB_NAMESPACES, parts[i]) ||
          (i > 0 && parts[i] === 'storage')
            ? offset + parts[i].length + 1
            : offset
        candidates.push({ start, end, hover })
      }
      offset += parts[i].length + 1
    }
  }

  return candidates
}

/**
 * Hover documentation for the dotted identifier or `config["key"]` /
 * `ctx.config["key"]` under the cursor. `column` is 1-based like Monaco.
 * Returns null when nothing is known.
 */
export const getLuaHover = (line: string, column: number): LuaHover | null => {
  const offset = column - 1
  const candidates = collectCandidates(line)
  const covering = candidates.find(
    (candidate) => candidate.start <= offset && offset < candidate.end,
  )

  if (covering) {
    return {
      contents: covering.hover,
      startColumn: covering.start + 1,
      endColumn: covering.end + 1,
    }
  }

  for (const match of line.matchAll(GLOBAL_RE)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    if (start <= offset && offset < end) {
      const hover = globalHover(match[0])
      if (hover) {
        return { contents: hover, startColumn: start + 1, endColumn: end + 1 }
      }
    }
  }

  return null
}
