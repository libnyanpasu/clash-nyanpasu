/**
 * The Web APIs the Boa runtime registers for scripts (`register_web_apis` in
 * `backend/nyanpasu-scripts/src/js.rs`) and its console, as a global
 * declaration file. Only pure APIs exist there: no timers, `fetch`, DOM or
 * `URLSearchParams` (`URL.searchParams` throws in boa_runtime 0.22), so none
 * is declared and the editor does not suggest them.
 */
export const BOA_GLOBALS_DTS = `
/** Writes to the profile's run log, not to a browser console. */
interface Console {
  /** Logs an error when \`condition\` is falsy; it does not throw. */
  assert(condition?: boolean, ...data: unknown[]): void
  clear(): void
  count(label?: string): void
  countReset(label?: string): void
  debug(...data: unknown[]): void
  dir(item?: unknown, options?: unknown): void
  dirxml(...data: unknown[]): void
  error(...data: unknown[]): void
  exception(...data: unknown[]): void
  group(...data: unknown[]): void
  groupCollapsed(...data: unknown[]): void
  groupEnd(): void
  info(...data: unknown[]): void
  log(...data: unknown[]): void
  table(tabularData?: unknown, properties?: string[]): void
  time(label?: string): void
  timeEnd(label?: string): void
  timeLog(label?: string, ...data: unknown[]): void
  trace(...data: unknown[]): void
  warn(...data: unknown[]): void
}

declare var console: Console

/** Decodes a Base64 string into a binary string. */
declare function atob(data: string): string

/** Encodes a binary string as Base64. */
declare function btoa(data: string): string

/** Deep-copies \`value\`. The \`transfer\` option is accepted but unused. */
declare function structuredClone<T>(
  value: T,
  options?: { transfer?: unknown[] },
): T

declare class TextEncoder {
  readonly encoding: 'utf-8'
  /** Encodes \`input\` as UTF-8. */
  encode(input?: string): Uint8Array
}

declare class TextDecoder {
  constructor(label?: string, options?: { ignoreBOM?: boolean })
  readonly encoding: string
  readonly ignoreBOM: boolean
  decode(input?: ArrayBuffer | ArrayBufferView): string
}

/** A parsed URL. \`searchParams\` is not implemented by the runtime; use \`search\`. */
declare class URL {
  constructor(url: string, base?: string)
  static canParse(url: string, base?: string): boolean
  static parse(url: string, base?: string): URL | null
  hash: string
  host: string
  hostname: string
  href: string
  readonly origin: string
  password: string
  pathname: string
  port: string
  protocol: string
  search: string
  username: string
  toJSON(): string
  toString(): string
}
`
