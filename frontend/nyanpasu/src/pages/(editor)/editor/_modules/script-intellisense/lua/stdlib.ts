/**
 * Documentation of the Lua 5.4 standard library available to scripts (the
 * runtime opens mlua's `ALL_SAFE` set). Pure data like `docs.ts`; `io`, `os`
 * file access and `debug` are left out because scripts should not use them.
 */

import type { LuaMemberDoc } from './docs'

/** `[name, parameters, returns, description]` of one library function. */
type FunctionEntry = readonly [
  name: string,
  parameters: string,
  returns: string,
  description: string,
]

const snippetArguments = (parameters: string) =>
  parameters
    .split(',')
    .map((parameter) => parameter.trim().replace(/\?$/, ''))
    .filter((parameter) => parameter && parameter !== '...')
    .map((parameter, index) => `\${${index + 1}:${parameter}}`)
    .join(', ')

const toFunctionDoc = (
  namespace: string | undefined,
  [name, parameters, returns, description]: FunctionEntry,
): LuaMemberDoc => {
  const qualified = namespace ? `${namespace}.${name}` : name

  return {
    name,
    signature: `${qualified}(${parameters})${returns ? ` -> ${returns}` : ''}`,
    description,
    insertText: `${name}(${snippetArguments(parameters)})`,
    kind: 'function',
    isSnippet: true,
  }
}

const toNamespaceDoc = (name: string, description: string): LuaMemberDoc => ({
  name,
  signature: name,
  description,
  insertText: name,
  kind: 'variable',
  isSnippet: false,
})

const BASE_FUNCTIONS: readonly FunctionEntry[] = [
  [
    'assert',
    'v, message?',
    'v, ...',
    'Raises an error when `v` is false or nil, otherwise returns all its arguments.',
  ],
  [
    'error',
    'message, level?',
    '',
    'Raises an error with `message`; `level` picks the stack frame the position is taken from.',
  ],
  [
    'getmetatable',
    'object',
    'table | nil',
    "Returns the object's metatable, or its `__metatable` field when set.",
  ],
  [
    'ipairs',
    't',
    'iterator, t, 0',
    'Iterates the array part of `t` as `index, value` pairs, stopping at the first nil.',
  ],
  [
    'next',
    'table, index?',
    'key, value',
    'Returns the entry after `index` in `table`, or nil at the end. Use `pairs` for loops.',
  ],
  [
    'pairs',
    't',
    'iterator, t, nil',
    'Iterates every key/value pair of `t`. An OrderedMap yields its keys in insertion order.',
  ],
  [
    'pcall',
    'f, ...',
    'boolean, ...',
    'Calls `f` in protected mode: returns `true` and its results, or `false` and the error.',
  ],
  [
    'rawequal',
    'v1, v2',
    'boolean',
    'Compares two values for primitive equality, without `__eq`.',
  ],
  [
    'rawget',
    'table, index',
    'value',
    'Gets `table[index]` without invoking `__index`.',
  ],
  [
    'rawlen',
    'v',
    'integer',
    'Returns the length of a table or string, without invoking `__len`.',
  ],
  [
    'rawset',
    'table, index, value',
    'table',
    'Sets `table[index] = value` without invoking `__newindex`.',
  ],
  [
    'select',
    'n, ...',
    '...',
    'With a number `n`, returns the arguments after the nth; with `"#"`, returns how many were passed.',
  ],
  [
    'setmetatable',
    'table, metatable',
    'table',
    'Sets the metatable of `table`; pass nil to remove it.',
  ],
  [
    'tonumber',
    'e, base?',
    'number | nil',
    'Converts `e` to a number, or returns nil when it is not numeric. `base` (2-36) parses an integer string.',
  ],
  [
    'tostring',
    'v',
    'string',
    'Converts `v` to a string, using its `__tostring` metamethod when it has one.',
  ],
  [
    'type',
    'v',
    'string',
    'Returns the type name of `v`: `"nil"`, `"number"`, `"string"`, `"boolean"`, `"table"`, `"function"`, `"thread"` or `"userdata"`.',
  ],
  [
    'xpcall',
    'f, msgh, ...',
    'boolean, ...',
    'Like `pcall`, but calls `msgh` with the error to build the returned error value (e.g. a traceback).',
  ],
]

const TABLE_FUNCTIONS: readonly FunctionEntry[] = [
  [
    'concat',
    'list, sep?, i?, j?',
    'string',
    'Joins `list[i]..list[j]` (default the whole array) into a string separated by `sep`. Elements must be strings or numbers.',
  ],
  [
    'insert',
    'list, pos, value',
    '',
    'Inserts `value` at `pos`, shifting later elements up. Call `table.insert(list, value)` to append.',
  ],
  [
    'move',
    'a1, f, e, t, a2?',
    'table',
    'Copies `a1[f..e]` to `a2[t..]` (default `a2 = a1`) and returns the destination table.',
  ],
  [
    'pack',
    '...',
    'table',
    'Returns a table of all arguments with the count in field `n`.',
  ],
  [
    'remove',
    'list, pos?',
    'value',
    'Removes and returns the element at `pos` (default the last), shifting later elements down.',
  ],
  [
    'sort',
    'list, comp?',
    '',
    'Sorts `list` in place. `comp(a, b)` returns true when `a` goes before `b`; it must be a strict order. The sort is not stable.',
  ],
  [
    'unpack',
    'list, i?, j?',
    '...',
    'Returns `list[i], ..., list[j]` (default `1` to `#list`) as separate values, e.g. `local a, b = table.unpack(pair)`.',
  ],
]

const STRING_FUNCTIONS: readonly FunctionEntry[] = [
  [
    'byte',
    's, i?, j?',
    'integer, ...',
    'Returns the byte codes of `s[i..j]` (default the first byte).',
  ],
  ['char', '...', 'string', 'Builds a string from byte codes.'],
  [
    'find',
    's, pattern, init?, plain?',
    'start, end, ...captures',
    'Finds the first match of the Lua `pattern` in `s`. With `plain = true` it searches for the literal text.',
  ],
  [
    'format',
    'formatstring, ...',
    'string',
    'C-style formatting: `%d`, `%s`, `%q`, `%f`, `%x`, `%g`, `%%` and friends.',
  ],
  [
    'gmatch',
    's, pattern, init?',
    'iterator',
    'Returns an iterator over every match (or capture set) of `pattern` in `s`.',
  ],
  [
    'gsub',
    's, pattern, repl, n?',
    'string, count',
    'Replaces matches of `pattern` with `repl` (a string, table or function), at most `n` times. Also returns the number of replacements.',
  ],
  ['len', 's', 'integer', 'Returns the length of `s` in bytes.'],
  ['lower', 's', 'string', 'Returns `s` in lower case.'],
  [
    'match',
    's, pattern, init?',
    '...captures',
    'Returns the captures of the first match of `pattern` in `s` (the whole match without captures), or nil.',
  ],
  ['rep', 's, n, sep?', 'string', 'Repeats `s` `n` times separated by `sep`.'],
  ['reverse', 's', 'string', 'Reverses the bytes of `s`.'],
  [
    'sub',
    's, i, j?',
    'string',
    'Returns `s[i..j]`, 1-based and inclusive; negative indices count from the end.',
  ],
  ['upper', 's', 'string', 'Returns `s` in upper case.'],
]

const MATH_FUNCTIONS: readonly FunctionEntry[] = [
  ['abs', 'x', 'number', 'Returns the absolute value of `x`.'],
  ['ceil', 'x', 'integer', 'Returns the smallest integer not less than `x`.'],
  [
    'floor',
    'x',
    'integer',
    'Returns the largest integer not greater than `x`.',
  ],
  [
    'fmod',
    'x, y',
    'number',
    'Returns the remainder of `x / y`, rounded towards zero.',
  ],
  ['max', 'x, ...', 'number', 'Returns the greatest argument.'],
  ['min', 'x, ...', 'number', 'Returns the least argument.'],
  [
    'modf',
    'x',
    'integer, fraction',
    'Returns the integral and fractional parts of `x`.',
  ],
  [
    'random',
    'm?, n?',
    'number',
    'Returns a pseudo-random float in [0, 1), or an integer in `[1, m]` / `[m, n]`.',
  ],
  ['randomseed', 'x?, y?', '', 'Seeds the pseudo-random generator.'],
  ['sqrt', 'x', 'number', 'Returns the square root of `x`.'],
  [
    'tointeger',
    'x',
    'integer | nil',
    'Returns `x` as an integer when it has an exact integer value, else nil.',
  ],
  [
    'type',
    'x',
    '"integer" | "float" | nil',
    'Returns `"integer"`, `"float"`, or nil when `x` is not a number.',
  ],
  ['ult', 'm, n', 'boolean', 'Compares two integers as unsigned.'],
  ['exp', 'x', 'number', 'Returns e raised to `x`.'],
  [
    'log',
    'x, base?',
    'number',
    'Returns the logarithm of `x` in `base` (default e).',
  ],
  ['sin', 'x', 'number', 'Sine of `x` in radians.'],
  ['cos', 'x', 'number', 'Cosine of `x` in radians.'],
  ['tan', 'x', 'number', 'Tangent of `x` in radians.'],
  ['asin', 'x', 'number', 'Arc sine, in radians.'],
  ['acos', 'x', 'number', 'Arc cosine, in radians.'],
  ['atan', 'y, x?', 'number', 'Arc tangent of `y / x`, in radians.'],
]

const MATH_CONSTANTS: readonly LuaMemberDoc[] = [
  ['pi', 'The value of pi.'],
  ['huge', 'A float larger than any other numeric value (infinity).'],
  ['maxinteger', 'The largest integer.'],
  ['mininteger', 'The smallest integer.'],
].map(([name, description]) => ({
  name,
  signature: `math.${name}`,
  description,
  insertText: name,
  kind: 'property' as const,
  isSnippet: false,
}))

const UTF8_FUNCTIONS: readonly FunctionEntry[] = [
  ['char', '...', 'string', 'Builds a UTF-8 string from code points.'],
  [
    'codepoint',
    's, i?, j?',
    'integer, ...',
    'Returns the code points of the characters of `s` starting between byte positions `i` and `j`.',
  ],
  ['codes', 's', 'iterator', 'Iterates `position, codepoint` pairs of `s`.'],
  [
    'len',
    's, i?, j?',
    'integer | nil',
    'Returns the number of UTF-8 characters in `s`, or nil and the position of the first invalid byte.',
  ],
  [
    'offset',
    's, n, i?',
    'integer | nil',
    'Returns the byte position where the `n`th character starts.',
  ],
]

const OS_FUNCTIONS: readonly FunctionEntry[] = [
  [
    'clock',
    '',
    'number',
    'Returns the CPU time used by the program, in seconds.',
  ],
  [
    'date',
    'format?, time?',
    'string | table',
    'Formats `time` (default now) according to `format`; `"*t"` returns a table.',
  ],
  ['difftime', 't2, t1', 'number', 'Returns the seconds from `t1` to `t2`.'],
  [
    'getenv',
    'name',
    'string | nil',
    'Returns the value of the environment variable, or nil.',
  ],
  [
    'time',
    'table?',
    'integer',
    'Returns the current time, or the time of a table with `year`, `month`, `day` fields.',
  ],
]

const COROUTINE_FUNCTIONS: readonly FunctionEntry[] = [
  ['create', 'f', 'thread', 'Creates a coroutine running `f`.'],
  [
    'isyieldable',
    '',
    'boolean',
    'Returns true when the running coroutine can yield.',
  ],
  [
    'resume',
    'co, ...',
    'boolean, ...',
    'Starts or continues `co`, passing the arguments.',
  ],
  [
    'running',
    '',
    'thread, boolean',
    'Returns the running coroutine and whether it is the main one.',
  ],
  [
    'status',
    'co',
    'string',
    'Returns `"running"`, `"suspended"`, `"normal"` or `"dead"`.',
  ],
  [
    'wrap',
    'f',
    'function',
    'Creates a coroutine and returns a function that resumes it.',
  ],
  [
    'yield',
    '...',
    '...',
    'Suspends the running coroutine, passing the arguments to `resume`.',
  ],
]

/** Members reached through a library table: `table.`, `string.`, `math.`, ... */
export const LUA_STDLIB_NAMESPACES: Readonly<
  Record<string, readonly LuaMemberDoc[]>
> = {
  table: TABLE_FUNCTIONS.map((entry) => toFunctionDoc('table', entry)),
  string: STRING_FUNCTIONS.map((entry) => toFunctionDoc('string', entry)),
  math: [
    ...MATH_FUNCTIONS.map((entry) => toFunctionDoc('math', entry)),
    ...MATH_CONSTANTS,
  ],
  utf8: UTF8_FUNCTIONS.map((entry) => toFunctionDoc('utf8', entry)),
  os: OS_FUNCTIONS.map((entry) => toFunctionDoc('os', entry)),
  coroutine: COROUTINE_FUNCTIONS.map((entry) =>
    toFunctionDoc('coroutine', entry),
  ),
}

/** Identifiers valid on their own: the base functions and the library tables. */
export const LUA_STDLIB_GLOBALS: readonly LuaMemberDoc[] = [
  ...BASE_FUNCTIONS.map((entry) => toFunctionDoc(undefined, entry)),
  toNamespaceDoc(
    'table',
    'Helpers for arrays: `insert`, `remove`, `concat`, `sort`, `unpack`, `pack`, `move`.',
  ),
  toNamespaceDoc(
    'string',
    'String helpers and Lua patterns: `find`, `match`, `gsub`, `format`, `sub`, ...',
  ),
  toNamespaceDoc('math', 'Mathematical functions and constants.'),
  toNamespaceDoc('utf8', 'Helpers for UTF-8 encoded strings.'),
  toNamespaceDoc(
    'os',
    'Time and environment helpers: `time`, `date`, `clock`, ...',
  ),
  toNamespaceDoc('coroutine', 'Cooperative multitasking with coroutines.'),
  toNamespaceDoc('_G', 'The table of all global variables.'),
  toNamespaceDoc('_VERSION', 'The Lua version string, `"Lua 5.4"`.'),
]
