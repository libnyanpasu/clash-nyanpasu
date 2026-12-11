/**
 * Podman command building and the container handle used by the OpenWrt E2E checks.
 */

import { runCommand } from '../../shared/command.ts'
import type { OpenWrtPackageFormat } from '../matrix.ts'

/** Repository packages installed from the feed (not part of the tested set). */
export const E2E_RUNTIME_DEPS = ['curl', 'ip-full', 'conntrack'] as const
/** Kernel modules `nyanpasu-tproxy` depends on; the container shares the host kernel. */
export const E2E_KMOD_DEPS = [
  'kmod-nft-tproxy',
  'kmod-nft-socket',
  'kmod-tun',
] as const

/** Tested packages in dependency order (`nyanpasu` first, `nyanpasu-tproxy` last). */
export const E2E_PACKAGE_NAMES = [
  'nyanpasu',
  'nyanpasu-webui',
  'luci-app-nyanpasu',
  'nyanpasu-tproxy',
] as const

/** Single-quotes `value` for a POSIX shell. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function containerName(release: string, pid: number): string {
  return `nyanpasu-e2e-${release.replace(/\./g, '')}-${pid}`
}

export function buildRunArgs(name: string, image: string): string[] {
  return [
    'run',
    '-d',
    '--name',
    name,
    '--cap-add',
    'NET_ADMIN,NET_RAW',
    image,
    '/sbin/init',
  ]
}

export function buildExecArgs(
  name: string,
  script: string,
  user?: string,
): string[] {
  return [
    'exec',
    '-i',
    ...(user ? ['--user', user] : []),
    name,
    'sh',
    '-c',
    script,
  ]
}

/** Picks the package file for each tested package out of a directory listing. */
export function selectPackageFiles(
  listing: readonly string[],
  format: OpenWrtPackageFormat,
): Record<(typeof E2E_PACKAGE_NAMES)[number], string> {
  const result = {} as Record<(typeof E2E_PACKAGE_NAMES)[number], string>
  for (const name of E2E_PACKAGE_NAMES) {
    // `nyanpasu` is a prefix of the other names: require a version separator after it.
    const pattern =
      format === 'ipk'
        ? new RegExp(`^${name}_[0-9].*\\.ipk$`)
        : new RegExp(`^${name}-[0-9].*\\.apk$`)
    const match = listing.find((file) => pattern.test(file))
    if (!match) {
      throw new Error(`no ${name} .${format} package in the packages directory`)
    }
    result[name] = match
  }
  return result
}

export function updateIndexCommand(format: OpenWrtPackageFormat): string {
  return format === 'ipk' ? 'opkg update' : 'apk update'
}

export function installFeedCommand(
  format: OpenWrtPackageFormat,
  packages: readonly string[],
): string {
  const list = packages.join(' ')
  return format === 'ipk' ? `opkg install ${list}` : `apk add ${list}`
}

export function installLocalCommand(
  format: OpenWrtPackageFormat,
  files: readonly string[],
): string {
  const list = files.join(' ')
  return format === 'ipk'
    ? `opkg install ${list}`
    : `apk add --allow-untrusted ${list}`
}

/** Reinstalls the same package files over the installed ones (a same-version upgrade). */
export function installReinstallCommand(
  format: OpenWrtPackageFormat,
  files: readonly string[],
): string {
  const list = files.join(' ')
  return format === 'ipk'
    ? `opkg install --force-reinstall ${list}`
    : `apk add --allow-untrusted --force-overwrite ${list}`
}

export function removeCommand(
  format: OpenWrtPackageFormat,
  packages: readonly string[],
): string {
  const list = packages.join(' ')
  return format === 'ipk' ? `opkg remove ${list}` : `apk del ${list}`
}

export function isInstalledCommand(
  format: OpenWrtPackageFormat,
  name: string,
): string {
  return format === 'ipk'
    ? `opkg list-installed | grep -q '^${name} - '`
    : `apk info -e ${name}`
}

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
  /** stdout then stderr, trimmed; what a failure message quotes. */
  output: string
}

export interface ExecOptions {
  input?: string
  timeoutMs?: number
  /** `podman exec --user` value, such as `650:650`; defaults to root. */
  user?: string
}

export interface Podman {
  /** Runs `podman <args>` on the host. */
  host(args: readonly string[], options?: ExecOptions): Promise<ExecResult>
}

export const hostPodman: Podman = {
  async host(args, options = {}) {
    const result = await runCommand('podman', {
      args,
      input: options.input,
      signal: AbortSignal.timeout(options.timeoutMs ?? 600_000),
    })
    const stdout = result.stdout.toString('utf8')
    const stderr = result.stderr.toString('utf8')
    return {
      code: result.code,
      stdout,
      stderr,
      output: `${stdout}${stderr}`.trim(),
    }
  },
}

/** One running OpenWrt container. */
export class Container {
  readonly name: string
  private readonly podman: Podman

  constructor(name: string, podman: Podman = hostPodman) {
    this.name = name
    this.podman = podman
  }

  /** Runs a shell script (`sh -c`) in the container; never throws on a non-zero exit. */
  exec(script: string, options?: ExecOptions): Promise<ExecResult> {
    return this.podman.host(
      buildExecArgs(this.name, script, options?.user),
      options,
    )
  }

  /** Like `exec` but fails with the script output on a non-zero exit. */
  async sh(script: string, options?: ExecOptions): Promise<string> {
    const result = await this.exec(script, options)
    if (result.code !== 0) {
      throw new Error(
        `\`${firstLine(script)}\` exited ${result.code}: ${tail(result.output)}`,
      )
    }
    return result.stdout.trim()
  }

  async copyIn(hostPath: string, containerPath: string): Promise<void> {
    const result = await this.podman.host([
      'cp',
      hostPath,
      `${this.name}:${containerPath}`,
    ])
    if (result.code !== 0) {
      throw new Error(`podman cp ${hostPath} failed: ${result.output}`)
    }
  }

  async restart(): Promise<void> {
    const result = await this.podman.host(['restart', '-t', '5', this.name])
    if (result.code !== 0)
      throw new Error(`podman restart failed: ${result.output}`)
  }

  async remove(): Promise<void> {
    await this.podman.host(['rm', '-f', '-t', '2', this.name])
  }
}

function firstLine(script: string): string {
  const line = script.trim().split('\n')[0] ?? ''
  return line.length > 100 ? `${line.slice(0, 100)}...` : line
}

function tail(text: string, lines = 12): string {
  return text.split('\n').slice(-lines).join('\n')
}
