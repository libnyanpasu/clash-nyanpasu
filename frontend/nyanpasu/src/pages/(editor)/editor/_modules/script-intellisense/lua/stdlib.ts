/**
 * The Lua 5.4 standard library as completion and hover documentation. The
 * text is generated from `lua-types` (see `pnpm run generate:script-types`),
 * so it follows the Lua reference manual rather than a copy kept here.
 */

import {
  LUA_STDLIB_DOCS,
  type LuaStdlibDoc,
} from '../generated/lua-stdlib-docs'
import type { LuaMemberDoc } from './docs'

/** `table.insert(list, pos?, ...)` → `insert(${1:list}, ${2:pos})`. */
const callSnippet = (name: string, signature: string) => {
  const parameters = signature
    .slice(signature.indexOf('(') + 1, signature.lastIndexOf(')'))
    .split(',')
    .map((parameter) => parameter.trim().replace(/\?$/, ''))
    .filter((parameter) => parameter && parameter !== '...')

  return `${name}(${parameters
    .map((parameter, index) => `\${${index + 1}:${parameter}}`)
    .join(', ')})`
}

const toMemberDoc = (doc: LuaStdlibDoc): LuaMemberDoc => {
  const qualified = doc.namespace ? `${doc.namespace}.${doc.name}` : doc.name

  if (doc.kind === 'function') {
    return {
      name: doc.name,
      signature: doc.signatures.join('\n'),
      description: doc.description,
      // The overload with the most parameters, which a snippet can delete from.
      insertText: callSnippet(
        doc.name,
        doc.signatures.reduce((longest, signature) =>
          signature.length > longest.length ? signature : longest,
        ),
      ),
      kind: 'function',
      isSnippet: true,
    }
  }

  return {
    name: doc.name,
    signature: qualified,
    description: doc.description,
    insertText: doc.name,
    kind: doc.kind === 'constant' && doc.namespace ? 'property' : 'variable',
    isSnippet: false,
  }
}

/** Members reached through a library table: `table.`, `string.`, `math.`, ... */
export const LUA_STDLIB_NAMESPACES: Readonly<
  Record<string, readonly LuaMemberDoc[]>
> = Object.fromEntries(
  LUA_STDLIB_DOCS.filter((doc) => doc.kind === 'library').map((library) => [
    library.name,
    LUA_STDLIB_DOCS.filter((doc) => doc.namespace === library.name).map(
      toMemberDoc,
    ),
  ]),
)

/** Identifiers valid on their own: the base functions and the library tables. */
export const LUA_STDLIB_GLOBALS: readonly LuaMemberDoc[] =
  LUA_STDLIB_DOCS.filter((doc) => doc.namespace === undefined).map(toMemberDoc)
