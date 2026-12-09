import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLuaDeclarations } from './lua-stdlib.ts'

const CORE = `
/**
 * Library for tables. It
 * wraps over lines.
 *
 * Second paragraph.
 */
declare namespace table {
    /**
     * Inserts a value.
     * @param list the list
     */
    function insert<T>(list: T[], value: T): void;
    function insert<T>(list: T[], pos: number, value: T): void;

    /** Sorts in place. */
    function sort<T>(
        list: T[],
        comp?: (a: T, b: T) => boolean
    ): void;
}

/** Calls a function in protected mode. */
declare function pcall<This, Args extends any[], R>(
    f: (this: This, ...args: Args) => R,
    context: This,
    ...args: Args
): LuaMultiReturn<[true, R] | [false, string]>;
declare function pcall<A extends any[], R>(f: (...args: A) => R, ...args: A): R;

/** Runs a file. */
declare function dofile(filename?: string): any;

declare namespace math {
    /** The value of pi. */
    const pi: number;
}

declare namespace os {
    /** Clock time. */
    function clock(): number;
    /** Runs a command. */
    function execute(command?: string): boolean;
}
`

test('reads functions with their overloads and doc text', () => {
  const docs = parseLuaDeclarations([CORE])
  const find = (namespace: string | undefined, name: string) =>
    docs.find((doc) => doc.namespace === namespace && doc.name === name)

  assert.deepEqual(find('table', 'insert')?.signatures, [
    'table.insert(list, value)',
    'table.insert(list, pos, value)',
  ])
  assert.equal(find('table', 'insert')?.description, 'Inserts a value.')
  assert.deepEqual(find('table', 'sort')?.signatures, [
    'table.sort(list, comp?)',
  ])
})

test('joins wrapped lines and keeps paragraphs', () => {
  const docs = parseLuaDeclarations([CORE])

  assert.equal(
    docs.find((doc) => doc.name === 'table' && doc.kind === 'library')
      ?.description,
    'Library for tables. It wraps over lines.\n\nSecond paragraph.',
  )
})

test('reads constants, drops the TypeScript-only this overload, and skips file and machine access', () => {
  const docs = parseLuaDeclarations([CORE])
  const names = docs.map((doc) => `${doc.namespace ?? ''}.${doc.name}`)

  assert.equal(docs.find((doc) => doc.name === 'pi')?.kind, 'constant')
  assert.deepEqual(docs.find((doc) => doc.name === 'pcall')?.signatures, [
    'pcall(f, ...)',
  ])
  assert.equal(
    docs.find((doc) => doc.name === 'pcall')?.description,
    'Calls a function in protected mode.',
  )
  assert.ok(!names.includes('.dofile'))
  assert.ok(!names.includes('os.execute'))
  assert.ok(names.includes('os.clock'))
})

test('merges a library declared in several files', () => {
  const docs = parseLuaDeclarations([
    '/** Math. */\ndeclare namespace math {\n    /** Cosine. */\n    function cos(x: number): number;\n}',
    'declare namespace math {\n    /** Arc tangent. */\n    function atan(y: number, x?: number): number;\n}',
  ])

  assert.deepEqual(
    docs.filter((doc) => doc.namespace === 'math').map((doc) => doc.name),
    ['cos', 'atan'],
  )
  assert.equal(docs.filter((doc) => doc.name === 'math').length, 1)
})
