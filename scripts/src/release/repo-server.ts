/** Access to the package repository server shared by the Linux and OpenWrt publishers. */

import { writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { CliUsageError } from '../shared/cli.ts'
import { runCommand, type CommandOutput } from '../shared/command.ts'

export const DEFAULT_BASE_URL = 'https://repo.nyanpasu.org'
export const DEFAULT_SSH_PORT = '2222'
export const DEFAULT_SSH_USER = 'repo'

export function assertSafeFilename(name: string): string {
  if (
    !name ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('..') ||
    name.startsWith('.')
  ) {
    throw new Error(`Unsafe package filename: "${name}"`)
  }
  return name
}

export function sanitizeVersionDir(version: string): string {
  if (
    !/^[0-9A-Za-z._+~-]+$/.test(version) ||
    version === '.' ||
    version === '..'
  ) {
    throw new Error(`Unsafe version directory name: "${version}"`)
  }
  return version
}

export function parsePositiveInt(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10)
  if (!Number.isInteger(value) || value < 1 || `${value}` !== raw.trim()) {
    throw new CliUsageError(
      `Invalid ${flag} "${raw}": expected a positive integer`,
    )
  }
  return value
}

/** Reads a published file, returning `undefined` when it does not exist yet. */
export async function fetchOptionalBytes(
  url: string,
): Promise<Uint8Array | undefined> {
  const separator = url.includes('?') ? '&' : '?'
  const response = await fetch(`${url}${separator}_=${Date.now()}`, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(30_000),
  })
  if (response.status === 404) {
    await response.body?.cancel()
    return undefined
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`GET ${url} failed: HTTP ${response.status}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

export interface RepoServerOptions {
  /** Receives the key and `known_hosts` files; the caller removes it. */
  workDir: string
  host: string
  port: string
  user: string
  privateKey: string
  knownHosts: string
}

export interface RepoServer {
  /** Runs an sftp batch; prefix a command with `-` to tolerate its failure. */
  sftp(commands: readonly string[]): Promise<CommandOutput>
  rsync(
    localPath: string,
    remotePath: string,
    extraArgs?: readonly string[],
  ): Promise<void>
}

export async function openRepoServer(
  options: RepoServerOptions,
): Promise<RepoServer> {
  const keyFile = path.join(options.workDir, 'deploy_key')
  const knownHostsFile = path.join(options.workDir, 'known_hosts')
  await writeFile(
    keyFile,
    options.privateKey.endsWith('\n')
      ? options.privateKey
      : `${options.privateKey}\n`,
    { mode: 0o600 },
  )
  await writeFile(
    knownHostsFile,
    options.knownHosts.endsWith('\n')
      ? options.knownHosts
      : `${options.knownHosts}\n`,
    { mode: 0o600 },
  )

  const sshOptions = [
    '-i',
    keyFile,
    '-o',
    `UserKnownHostsFile=${knownHostsFile}`,
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'IdentitiesOnly=yes',
    '-o',
    'BatchMode=yes',
  ]
  const sshCmd = ['ssh', '-p', options.port, ...sshOptions].join(' ')
  const userHost = `${options.user}@${options.host}`

  return {
    sftp(commands) {
      return runCommand('sftp', {
        args: ['-P', options.port, ...sshOptions, '-b', '-', userHost],
        input: `${commands.join('\n')}\n`,
        stdout: 'piped',
        stderr: 'piped',
      })
    },
    async rsync(localPath, remotePath, extraArgs = []) {
      const res = await runCommand('rsync', {
        args: [
          '-rtv',
          '--chmod=D755,F644',
          ...extraArgs,
          '-e',
          sshCmd,
          localPath,
          `${userHost}:${remotePath}`,
        ],
        stdout: 'inherit',
        stderr: 'inherit',
      })
      if (!res.success) {
        throw new Error(
          `rsync failed for ${localPath} -> ${remotePath} (exit ${res.code})`,
        )
      }
    },
  }
}
