/**
 * Shared helpers for the OpenWrt podman E2E checks: polling, JSON access, ubus and CLI calls.
 */

import type { E2eReleaseTarget } from './options.ts'
import { Container, shellQuote, type ExecResult } from './podman.ts'
import { CheckSkipped } from './report.ts'

/** What every check receives. Checks run in order and may leave state for later ones. */
export interface E2eContext {
  target: E2eReleaseTarget
  container: Container
  /** Host directory holding this release's package files. */
  packagesDir: string
  /** Package file name per tested package. */
  packageFiles: Record<string, string>
  coreBinary: string
  /** Scratch state shared between checks. */
  state: {
    /** Failures worked around so later checks could still run. */
    workarounds: string[]
    /** `nyanpasu-netd` config written by hand because `net_reconcile` did not produce it. */
    netdConfigWrittenByHand: boolean
  }
}

export interface E2eCheck {
  name: string
  /** A failure skips every remaining check of the release. */
  critical?: boolean
  /** Returns an optional note (measurements) shown in the details. */
  run: (ctx: E2eContext) => Promise<string | void>
}

export const SOCKET_PATH = '/tmp/nyanpasu/run/rpc.sock'
export const CLI_CONFIG = '/tmp/nyanpasu/cli.toml'
export const NETD_CONFIG = '/tmp/nyanpasu/run/tproxy.json'
export const NYANPASU_USER = '650:650'
export const PROXY_PORT = 7890
export const ORIGIN_PORT = 18080

export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Polls `probe` until it returns true; throws `timed out waiting for <what>`. */
export async function waitFor(
  what: string,
  probe: () => Promise<boolean>,
  { timeoutMs = 20_000, intervalMs = 500 } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await probe()) return
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(intervalMs)
  }
}

export function parseJson<T = unknown>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`${what} is not JSON: ${text.slice(0, 200)}`)
  }
}

/** Reads `path` (dot-separated keys) out of a parsed JSON value. */
export function getPath(value: unknown, path: string): unknown {
  let current = value
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
}

/** `ubus call nyanpasu <method> <json>` as root, parsed. */
export async function ubusCall(
  ctx: E2eContext,
  method: string,
  params: unknown = {},
): Promise<Record<string, unknown>> {
  const result = await ctx.container.exec(
    `ubus call nyanpasu ${method} ${shellQuote(JSON.stringify(params))}`,
  )
  expect(
    result.code === 0,
    `ubus call nyanpasu ${method} exited ${result.code}: ${result.output.slice(0, 300)}`,
  )
  return parseJson<Record<string, unknown>>(result.stdout, `ubus ${method}`)
}

/** Runs `nyanpasu-cli call <method>` as the service user over the local socket. */
export async function cliCall(
  ctx: E2eContext,
  method: string,
  params: unknown = {},
): Promise<ExecResult> {
  return ctx.container.exec(
    `nyanpasu-cli --config ${CLI_CONFIG} --json call ${method} --params-stdin`,
    { user: NYANPASU_USER, input: JSON.stringify(params) },
  )
}

export async function pidOf(ctx: E2eContext, name: string): Promise<number[]> {
  const result = await ctx.container.exec(`pidof ${name}`)
  return result.stdout.trim().split(/\s+/).filter(Boolean).map(Number)
}

/** The first line of `/proc/<pid>/status` whose key is `key`, e.g. `Uid`. */
export async function procStatus(
  ctx: E2eContext,
  pid: number,
  key: string,
): Promise<string> {
  return ctx.container.sh(`grep '^${key}:' /proc/${pid}/status`)
}

export async function serviceRunning(ctx: E2eContext): Promise<boolean> {
  return (await pidOf(ctx, 'nyanpasu-server')).length > 0
}

export async function waitForServer(ctx: E2eContext): Promise<number> {
  await waitFor('nyanpasu-server and its socket', async () => {
    const result = await ctx.container.exec(
      `pidof nyanpasu-server >/dev/null && [ -S ${SOCKET_PATH} ]`,
    )
    return result.code === 0
  })
  const [pid] = await pidOf(ctx, 'nyanpasu-server')
  expect(pid !== undefined, 'nyanpasu-server is not running')
  return pid
}

export async function uciSet(
  ctx: E2eContext,
  options: Record<string, string>,
): Promise<void> {
  const sets = Object.entries(options)
    .map(([key, value]) => `uci set nyanpasu.main.${key}=${shellQuote(value)}`)
    .join('; ')
  await ctx.container.sh(`${sets}; uci commit nyanpasu`)
}

export async function startService(ctx: E2eContext): Promise<number> {
  await uciSet(ctx, { enabled: '1' })
  await ctx.container.sh('/etc/init.d/nyanpasu restart')
  return waitForServer(ctx)
}

export interface HttpResponse {
  status: number
  headers: Map<string, string>
  body: string
}

/** Parses `curl -si` output (one header block, then the body). */
export function parseHttpResponse(raw: string): HttpResponse {
  const separator = raw.indexOf('\r\n\r\n')
  const head = separator >= 0 ? raw.slice(0, separator) : raw
  const body = separator >= 0 ? raw.slice(separator + 4) : ''
  const [statusLine = '', ...headerLines] = head.split('\r\n')
  const headers = new Map<string, string>()
  for (const line of headerLines) {
    const colon = line.indexOf(':')
    if (colon > 0) {
      headers.set(
        line.slice(0, colon).trim().toLowerCase(),
        line.slice(colon + 1).trim(),
      )
    }
  }
  return {
    status: Number(statusLine.split(' ')[1] ?? 0),
    headers,
    body,
  }
}

/** One `curl` request inside the container, parsed. `args` is passed to curl verbatim. */
export async function curl(
  ctx: E2eContext,
  args: string,
): Promise<HttpResponse> {
  const result = await ctx.container.exec(`curl -ski --max-time 20 ${args}`)
  expect(
    result.code === 0 || result.stdout.startsWith('HTTP/'),
    `curl ${args} exited ${result.code}: ${result.output.slice(0, 200)}`,
  )
  return parseHttpResponse(result.stdout)
}

/** Skips the running check with `reason` unless `condition` holds. */
export function skipUnless(
  condition: boolean,
  reason: string,
): asserts condition {
  if (!condition) throw new CheckSkipped(reason)
}
