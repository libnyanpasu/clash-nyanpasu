import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** A documented item of the Lua standard library. */
export interface LuaStdlibDoc {
  /** `insert` for `table.insert`, `table` for the library itself. */
  name: string
  /** The library the item belongs to; absent for globals and libraries. */
  namespace?: string
  kind: 'function' | 'constant' | 'library'
  /** Call forms, one per overload: `table.insert(list, pos, value)`. */
  signatures: string[]
  /** Markdown, from the Lua reference manual text `lua-types` carries. */
  description: string
}

/**
 * The declaration files of `lua-types` that make up Lua 5.4 (`5.4.d.ts`
 * references them) without the `io`, `debug`, `package` and metatable parts,
 * which scripts do not use.
 */
export const LUA_TYPES_5_4_FILES = [
  'core/global.d.ts',
  'core/table.d.ts',
  'core/string.d.ts',
  'core/math.d.ts',
  'core/os.d.ts',
  'core/coroutine.d.ts',
  'special/5.2-plus.d.ts',
  'special/5.2-plus-or-jit.d.ts',
  'special/5.3-plus.d.ts',
  'special/5.4-only.d.ts',
  'version-specific-functions/utf8-decode/utf8-offset-5.3-5.4.d.ts',
]

/** Globals that load or run files, or are not part of the script's world. */
const EXCLUDED_GLOBALS = new Set([
  '_ENV',
  'dofile',
  'load',
  'loadfile',
  'module',
])

/** The `os` members that are about time; the rest reach the machine. */
const OS_MEMBERS = new Set(['clock', 'date', 'difftime', 'time'])

/** `string.dump` serialises code, which a script has no use for. */
const EXCLUDED_MEMBERS = new Set(['string.dump'])

const LIBRARIES = new Set([
  'coroutine',
  'math',
  'os',
  'string',
  'table',
  'utf8',
])

/** The text of the doc comment as Markdown paragraphs, without its tags. */
const readDocComment = (lines: string[]) => {
  const paragraphs: string[][] = [[]]
  for (const line of lines) {
    const text = line.replace(/^\s*\*? ?/, '').trimEnd()
    if (text.startsWith('@')) {
      continue
    }
    if (text === '') {
      paragraphs.push([])
    } else {
      paragraphs.at(-1)!.push(text)
    }
  }
  return paragraphs
    .filter((paragraph) => paragraph.length > 0)
    .map((paragraph) => paragraph.join(' '))
    .join('\n\n')
}

/** The index of the bracket that closes the one at `from`, or -1 when it does not. */
const findClosing = (text: string, from: number) => {
  let depth = 0
  for (let index = from; index < text.length; index++) {
    const char = text[index]
    if ('([{<'.includes(char)) {
      depth++
    } else if (')]}>'.includes(char) && text[index - 1] !== '=') {
      depth--
      if (depth === 0) {
        return index
      }
    }
  }
  return -1
}

/** Where the parameter list of `function name<...>(...)` starts and ends. */
const findParameterList = (declaration: string, name: string) => {
  let cursor =
    declaration.indexOf(name, declaration.indexOf('function')) + name.length
  if (declaration[cursor] === '<') {
    cursor = findClosing(declaration, cursor) + 1
  }
  return declaration[cursor] === '('
    ? { open: cursor, close: findClosing(declaration, cursor) }
    : { open: -1, close: -1 }
}

/** `list: T[], pos?: number, ...rest: any[]` → `list, pos?, ...`. */
const readParameters = (declaration: string, name: string) => {
  const { open, close } = findParameterList(declaration, name)
  const body = open < 0 || close < 0 ? '' : declaration.slice(open + 1, close)

  const parameters: string[] = []
  let depth = 0
  let current = ''
  for (const [position, char] of [...body].entries()) {
    if ('([{<'.includes(char)) {
      depth++
    } else if (')]}>'.includes(char) && body[position - 1] !== '=') {
      depth--
    }
    if (char === ',' && depth === 0) {
      parameters.push(current)
      current = ''
    } else {
      current += char
    }
  }
  parameters.push(current)

  return parameters
    .map((parameter) => parameter.trim())
    .filter(Boolean)
    .map((parameter) => {
      const match = /^(\.\.\.)?([A-Za-z_][A-Za-z0-9_]*)(\?)?\s*:/.exec(
        parameter,
      )
      if (!match) {
        return undefined
      }
      return match[1] ? '...' : `${match[2]}${match[3] ?? ''}`
    })
    .filter((parameter): parameter is string => parameter !== undefined)
}

/**
 * Reads the functions, constants and libraries of `lua-types` declaration
 * files. The files are regular: a doc comment, then `function name(...)` or
 * `const name`, inside `declare namespace library { ... }` for libraries.
 */
export function parseLuaDeclarations(sources: string[]): LuaStdlibDoc[] {
  const docs = new Map<string, LuaStdlibDoc>()

  const add = (doc: LuaStdlibDoc) => {
    const id = `${doc.namespace ?? ''}.${doc.name}`
    const known = docs.get(id)
    if (!known) {
      docs.set(id, doc)
      return
    }
    known.description ||= doc.description
    for (const signature of doc.signatures) {
      if (!known.signatures.includes(signature)) {
        known.signatures.push(signature)
      }
    }
  }

  // The doc comment sits on the first overload only; an overload we skip
  // (the TypeScript-only `this` form) must not take it away from the next.
  const skippedDescriptions = new Map<string, string>()

  for (const source of sources) {
    const lines = source.split('\n')
    let namespace: string | undefined
    let comment: string[] | undefined
    let description = ''

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]

      if (comment) {
        if (line.includes('*/')) {
          description = readDocComment(comment)
          comment = undefined
        } else {
          comment.push(line)
        }
        continue
      }
      if (/^\s*\/\*\*/.test(line)) {
        if (line.includes('*/')) {
          description = readDocComment([
            line.replace(/^\s*\/\*\*|\*\/\s*$/g, ''),
          ])
        } else {
          comment = []
        }
        continue
      }

      const library = /^declare namespace (\w+) \{/.exec(line)
      if (library) {
        namespace = library[1]
        if (LIBRARIES.has(namespace)) {
          add({
            name: namespace,
            kind: 'library',
            signatures: [],
            description,
          })
        }
        description = ''
        continue
      }
      if (line.startsWith('}')) {
        namespace = undefined
        continue
      }

      const inLibrary = namespace !== undefined
      const declaration = inLibrary
        ? /^ {4}(?:function|const) (\w+)/.exec(line)
        : /^declare (?:function|const) (\w+)/.exec(line)
      if (!declaration) {
        if (line.trim() !== '' && !line.trim().startsWith('//')) {
          // A declaration continues over several lines, or is not one we read.
          if (!/^\s|^\)|^declare|^\/\/\//.test(line)) {
            description = ''
          }
        }
        continue
      }

      const name = declaration[1]
      const isFunction = /(?:declare |^ {4})function /.test(line)
      const qualified = namespace ? `${namespace}.${name}` : name
      const owner = namespace ?? ''
      const excluded =
        EXCLUDED_GLOBALS.has(name) && !inLibrary
          ? true
          : EXCLUDED_MEMBERS.has(qualified) ||
            (owner === 'os' && !OS_MEMBERS.has(name)) ||
            (inLibrary && !LIBRARIES.has(owner)) ||
            name.startsWith('Lua')

      let text = line
      if (isFunction) {
        // The parameter list may span lines; read until it balances.
        while (
          findParameterList(text, name).close < 0 &&
          index + 1 < lines.length
        ) {
          text += `\n${lines[++index]}`
        }
      }

      // `lua-types` types `this` for TypeScript callers; Lua has no such argument.
      const parameters = isFunction ? readParameters(text, name) : []
      if (!excluded && parameters.includes('context')) {
        skippedDescriptions.set(qualified, description)
      } else if (!excluded) {
        add({
          name,
          namespace,
          kind: isFunction ? 'function' : 'constant',
          signatures: isFunction
            ? [`${qualified}(${parameters.join(', ')})`]
            : [],
          description: description || skippedDescriptions.get(qualified) || '',
        })
      }
      description = ''
    }
  }

  return [...docs.values()]
}

/** Reads the Lua 5.4 documentation from an installed `lua-types` package. */
export async function readLuaStdlib(packageDirectory: string) {
  const sources = await Promise.all(
    LUA_TYPES_5_4_FILES.map((file) =>
      readFile(join(packageDirectory, file), 'utf8'),
    ),
  )
  return parseLuaDeclarations(sources)
}
