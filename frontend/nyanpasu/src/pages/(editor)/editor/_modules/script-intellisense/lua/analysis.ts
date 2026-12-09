/**
 * Pure completion and hover logic for the Lua script editor. No Monaco import,
 * so the behaviour can be unit-tested in Node. `register.ts` maps these plain
 * results to Monaco items.
 */

import { CLASH_CONFIG_KEYS } from '../generated/clash-config-keys'
import {
  CONSOLE_METHODS,
  LUA_GLOBALS,
  LUA_SNIPPETS,
  ORDERED_MAP_FUNCTIONS,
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

/** The Lua access expression for a config key, quoted when it is not an identifier. */
const configAccess = (key: string): string =>
  IDENTIFIER_SAFE_RE.test(key) ? `config.${key}` : `config["${key}"]`

/** Turns a documented member into a completion item. */
const toCompletion = (doc: LuaMemberDoc): LuaCompletion => {
  const isSnippet = doc.kind === 'snippet'

  return {
    label: doc.name,
    kind: doc.kind,
    detail: isSnippet ? undefined : doc.signature,
    documentation: isSnippet
      ? doc.description
      : luaMarkdown(doc.signature, doc.description),
    insertText: doc.insertText,
    isSnippet: doc.isSnippet,
  }
}

type ConfigKeyEntry = (typeof CLASH_CONFIG_KEYS)[number]

const completionForConfigKey = (entry: ConfigKeyEntry): LuaCompletion => ({
  label: entry.key,
  kind: 'property',
  detail: 'config key',
  documentation: luaMarkdown(configAccess(entry.key), entry.description),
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

/** True when the text before `index` opens `config[` (optionally spaced). */
const opensConfigBracket = (linePrefix: string, index: number): boolean =>
  /(?:^|[^A-Za-z0-9_.])config\s*\[\s*$/.test(linePrefix.slice(0, index))

const configKeyCompletions = (): LuaCompletion[] =>
  CLASH_CONFIG_KEYS.map(completionForConfigKey)

/**
 * Keys after `config.`. Identifier-safe keys insert as a bare word; keys that
 * need brackets (e.g. `proxy-groups`) insert `["key"]` and replace the dot,
 * because `config.proxy-groups` is not valid Lua.
 */
const configDotCompletions = (linePrefix: string): LuaCompletion[] => {
  const match = /config\.([A-Za-z0-9_-]*)$/.exec(linePrefix)
  if (!match) {
    return []
  }

  const before = match.index > 0 ? linePrefix[match.index - 1] : ''
  if (/[A-Za-z0-9_.]/.test(before)) {
    return []
  }

  const dotOffset = match.index + 'config'.length
  const contentStart = dotOffset + 1

  return CLASH_CONFIG_KEYS.map((key) => {
    if (IDENTIFIER_SAFE_RE.test(key.key)) {
      // Replace everything after the dot, so a partial word (even one with a
      // hyphen, which is not an identifier character) is fully replaced.
      return { ...completionForConfigKey(key), replaceFrom: contentStart }
    }

    return {
      ...completionForConfigKey(key),
      insertText: `["${key.key}"]`,
      replaceFrom: dotOffset,
    }
  })
}

/**
 * Keys after `config[` / `config["` / `config['`. When a quote was already
 * typed we insert the key plus the same closing quote; otherwise we insert a
 * fully quoted `"key"`. This is the simple choice: it assumes the editor's
 * auto-closing bracket did not already add the closing quote.
 */
const configBracketCompletions = (
  linePrefix: string,
  state: LineState,
): LuaCompletion[] => {
  if (state.string) {
    if (!opensConfigBracket(linePrefix, state.string.start)) {
      return []
    }

    const contentStart = state.string.start + 1
    const quote = state.string.quote

    return configKeyCompletions().map((item) => ({
      ...item,
      insertText: `${item.label}${quote}`,
      replaceFrom: contentStart,
    }))
  }

  const match = /config\s*\[([A-Za-z0-9_-]*)$/.exec(linePrefix)
  if (!match) {
    return []
  }

  const before = match.index > 0 ? linePrefix[match.index - 1] : ''
  if (/[A-Za-z0-9_.]/.test(before)) {
    return []
  }

  const contentStart = linePrefix.length - match[1].length

  return configKeyCompletions().map((item) => ({
    ...item,
    insertText: `"${item.label}"`,
    replaceFrom: contentStart,
  }))
}

/**
 * Completions for the text before the cursor on the current line. Returns the
 * config keys, the OrderedMap/console members, or the globals and snippets
 * depending on context, and nothing inside comments or plain strings.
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

  const orderedMapDot = /(?:^|[^A-Za-z0-9_.])OrderedMap\.[A-Za-z0-9_]*$/.test(
    linePrefix,
  )
  if (orderedMapDot) {
    return ORDERED_MAP_FUNCTIONS.map(toCompletion)
  }

  const consoleDot = /(?:^|[^A-Za-z0-9_.])console\.[A-Za-z0-9_]*$/.test(
    linePrefix,
  )
  if (consoleDot) {
    return CONSOLE_METHODS.map(toCompletion)
  }

  const library = /(?:^|[^A-Za-z0-9_.])([a-z0-9_]+)\.[A-Za-z0-9_]*$/.exec(
    linePrefix,
  )?.[1]
  if (library && library in LUA_STDLIB_NAMESPACES) {
    return LUA_STDLIB_NAMESPACES[library].map(toCompletion)
  }

  const word = TRAILING_WORD_RE.exec(linePrefix)?.[0] ?? ''
  const wordStart = linePrefix.length - word.length
  const previous = wordStart > 0 ? linePrefix[wordStart - 1] : ''

  // A dot or colon before the word is a member access, and the closing marks
  // mean we are not starting an identifier here.
  if (
    previous === '.' ||
    previous === ':' ||
    previous === '"' ||
    previous === "'" ||
    previous === ']'
  ) {
    return []
  }

  return [...LUA_GLOBALS, ...LUA_STDLIB_GLOBALS, ...LUA_SNIPPETS].map(
    toCompletion,
  )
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

/** Markdown for a dotted token like `config.key`, `OrderedMap.fn` or `console.fn`. */
const dottedHover = (namespace: string, member: string): string | null => {
  if (namespace === 'config') {
    const key = CLASH_CONFIG_KEYS.find((entry) => entry.key === member)
    return key ? luaMarkdown(configAccess(key.key), key.description) : null
  }

  if (namespace === 'OrderedMap') {
    const doc = findDoc(ORDERED_MAP_FUNCTIONS, member)
    return doc ? hoverFromDoc(doc) : null
  }

  if (namespace === 'console') {
    const doc = findDoc(CONSOLE_METHODS, member)
    return doc ? hoverFromDoc(doc) : null
  }

  if (Object.hasOwn(LUA_STDLIB_NAMESPACES, namespace)) {
    const doc = findDoc(LUA_STDLIB_NAMESPACES[namespace], member)
    return doc ? hoverFromDoc(doc) : null
  }

  return null
}

const bracketHover = (key: string): string | null => {
  const entry = CLASH_CONFIG_KEYS.find((candidate) => candidate.key === key)
  return entry ? luaMarkdown(`config["${key}"]`, entry.description) : null
}

const globalHover = (name: string): string | null => {
  const doc = findDoc(LUA_GLOBALS, name) ?? findDoc(LUA_STDLIB_GLOBALS, name)
  return doc ? hoverFromDoc(doc) : null
}

const DOTTED_RE = /\b[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+\b/g
const BRACKET_RE = /config\s*\[\s*(['"])([^'"]+)\1\s*\]/g
// Not after a dot, so `proxy.type` is not the `type` function.
const GLOBAL_RE = new RegExp(
  `(?<![A-Za-z0-9_.])(${[...LUA_GLOBALS, ...LUA_STDLIB_GLOBALS]
    .map((doc) => doc.name)
    .join('|')})(?![A-Za-z0-9_])`,
  'g',
)

/** All hoverable tokens on the line with their 0-based half-open spans. */
const collectCandidates = (line: string): Candidate[] => {
  const candidates: Candidate[] = []

  for (const match of line.matchAll(DOTTED_RE)) {
    const text = match[0]
    const lineStart = match.index ?? 0
    const parts = text.split('.')
    let offset = lineStart

    // Consider every adjacent pair, so `config.dns.enable` documents
    // `config.dns` while the cursor is on either of those two segments.
    for (let i = 0; i < parts.length - 1; i++) {
      const hover = dottedHover(parts[i], parts[i + 1])
      if (hover) {
        const end = offset + parts[i].length + 1 + parts[i + 1].length
        // A library table keeps its own hover; only the member is the pair's.
        const start = Object.hasOwn(LUA_STDLIB_NAMESPACES, parts[i])
          ? offset + parts[i].length + 1
          : offset
        candidates.push({ start, end, hover })
      }
      offset += parts[i].length + 1
    }
  }

  for (const match of line.matchAll(BRACKET_RE)) {
    const start = match.index ?? 0
    const hover = bracketHover(match[2])
    if (hover) {
      candidates.push({ start, end: start + match[0].length, hover })
    }
  }

  return candidates
}

/**
 * Hover documentation for the dotted identifier or `config["key"]` under the
 * cursor. `column` is 1-based like Monaco. Returns null when nothing is known.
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
