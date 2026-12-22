/**
 * Builds and publishes the signed nightly `apk` feed for OpenWrt 25.12 and later.
 *
 * Each release/subarch is its own repository. Every build keeps a small index
 * fragment on the server, so the live index is merged from fragments without
 * downloading older packages again.
 */

import { createPublicKey } from 'node:crypto'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { z } from 'zod'
import { OPENWRT_SDK_MATRIX, type OpenWrtSdkTarget } from '../openwrt/matrix.ts'
import { CliUsageError, defineCommand, runCliCommand } from '../shared/cli.ts'
import { runCommand } from '../shared/command.ts'
import { consola } from '../shared/logger.ts'
import {
  assertSafeFilename,
  DEFAULT_BASE_URL,
  DEFAULT_SSH_PORT,
  DEFAULT_SSH_USER,
  fetchOptionalBytes,
  openRepoServer,
  parsePositiveInt,
  sanitizeVersionDir,
  type RepoServer,
} from './repo-server.ts'

export const DEFAULT_NIGHTLY_KEEP = 3

const FEED_DIR = 'openwrt/nightly'
const META_DIR = 'meta/openwrt/nightly'
const KEY_DIR = 'openwrt/keys'
const PUBLIC_KEY_NAME = 'nyanpasu.pem'
const INDEX_NAME = 'packages.adb'
const HISTORY_NAME = 'history.json'

export interface FeedVersion {
  version: string
  files: string[]
}

export interface FeedHistory {
  versions: FeedVersion[]
}

interface StagedTarget {
  /** `<release>/<subarch>`, relative to the feed and metadata roots. */
  id: string
  version: string
  removedFiles: string[]
  removedVersions: string[]
}

export function selectApkTargets(): OpenWrtSdkTarget[] {
  return OPENWRT_SDK_MATRIX.filter((target) => target.packageFormat === 'apk')
}

/** The build version, taken from the `nyanpasu` daemon package file name. */
export function parsePackageVersion(files: readonly string[]): string {
  for (const file of files) {
    const match = /^nyanpasu-(\d.*)\.apk$/.exec(file)
    if (match) return sanitizeVersionDir(match[1])
  }
  throw new Error(`No nyanpasu-<version>.apk among: ${files.join(', ')}`)
}

export function updateFeedHistory(
  existing: FeedHistory | undefined,
  entry: FeedVersion,
  keep: number,
): {
  history: FeedHistory
  removedFiles: string[]
  removedVersions: string[]
} {
  const previous = existing?.versions ?? []
  const versions = [
    entry,
    ...previous.filter((item) => item.version !== entry.version),
  ].slice(0, keep)
  const retainedFiles = new Set(versions.flatMap((item) => item.files))
  const retainedVersions = new Set(versions.map((item) => item.version))
  return {
    history: { versions },
    removedFiles: [...new Set(previous.flatMap((item) => item.files))].filter(
      (file) => !retainedFiles.has(file),
    ),
    removedVersions: previous
      .map((item) => item.version)
      .filter((version) => !retainedVersions.has(version)),
  }
}

/**
 * Merges `apk adbdump` outputs into one `apk adbgen` input. Pass the newest dump
 * first: it wins when two builds share a package name and version.
 */
export function mergeIndexDumps(dumps: readonly string[]): string {
  const packages = new Map<string, string>()
  let schema: string | undefined
  for (const dump of dumps) {
    const lines = dump.split('\n')
    schema ??= lines.find((line) => line.startsWith('#%SCHEMA:'))
    const start = lines.findIndex((line) => line.startsWith('packages:'))
    if (start < 0) {
      throw new Error('apk index dump has no "packages" section')
    }
    const rest = lines.slice(start + 1)
    const end = rest.findIndex((line) => /^\S/.test(line))
    const section = rest.slice(0, end < 0 ? rest.length : end).join('\n')
    for (const block of section.split(/^(?= {2}- )/m)) {
      const name = /^ {2}- name: (.+)$/m.exec(block)?.[1]
      const version = /^ {4}version: (.+)$/m.exec(block)?.[1]
      if (!name || !version) {
        throw new Error(
          `apk index entry lacks a name or version: ${block.slice(0, 120)}`,
        )
      }
      const key = `${name}\0${version}`
      if (!packages.has(key)) packages.set(key, block.trimEnd())
    }
  }
  if (!schema) throw new Error('apk index dump has no schema header')
  return `${[
    schema,
    `packages: # ${packages.size} items`,
    ...packages.values(),
  ].join('\n')}\n`
}

async function runApk(
  apk: string,
  args: readonly string[],
  cwd?: string,
): Promise<Buffer> {
  const res = await runCommand(apk, {
    args,
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!res.success) {
    throw new Error(
      `apk ${args[0]} failed (exit ${res.code}): ${res.stderr.toString('utf8')}`,
    )
  }
  return res.stdout
}

async function listPackages(dir: string): Promise<string[] | undefined> {
  try {
    const names = await readdir(dir)
    return names
      .filter((name) => name.endsWith('.apk'))
      .map(assertSafeFilename)
      .sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function stageTarget(options: {
  id: string
  sourceDir: string
  files: string[]
  stageDir: string
  workDir: string
  baseUrl: string
  keep: number
  apk: string
  signKeyFile: string
}): Promise<StagedTarget> {
  const { id, sourceDir, files, stageDir, workDir, baseUrl, apk } = options
  const version = parsePackageVersion(files)
  const feedDir = path.join(stageDir, FEED_DIR, id)
  const metaDir = path.join(stageDir, META_DIR, id)
  await mkdir(feedDir, { recursive: true })
  await mkdir(metaDir, { recursive: true })
  for (const file of files) {
    await copyFile(path.join(sourceDir, file), path.join(feedDir, file))
  }

  const fragment = path.join(metaDir, `${version}.adb`)
  await runApk(
    apk,
    ['mkndx', '--allow-untrusted', '--output', fragment, ...files],
    feedDir,
  )

  const historyBytes = await fetchOptionalBytes(
    `${baseUrl}/${META_DIR}/${id}/${HISTORY_NAME}`,
  )
  const { history, removedFiles, removedVersions } = updateFeedHistory(
    historyBytes &&
      (JSON.parse(Buffer.from(historyBytes).toString('utf8')) as FeedHistory),
    { version, files },
    options.keep,
  )

  const fragments = [fragment]
  const previousDir = path.join(workDir, 'previous', id)
  await mkdir(previousDir, { recursive: true })
  for (const item of history.versions.slice(1)) {
    const name = `${sanitizeVersionDir(item.version)}.adb`
    const bytes = await fetchOptionalBytes(
      `${baseUrl}/${META_DIR}/${id}/${encodeURIComponent(name)}`,
    )
    if (!bytes) {
      consola.warn(`Previous index ${id}/${name} is missing; skipping.`)
      continue
    }
    const previous = path.join(previousDir, name)
    await writeFile(previous, bytes)
    fragments.push(previous)
  }

  const dumps: string[] = []
  for (const item of fragments) {
    const dump = await runApk(apk, ['adbdump', '--allow-untrusted', item])
    dumps.push(dump.toString('utf8'))
  }
  const merged = path.join(workDir, 'previous', id, 'merged.yaml')
  await writeFile(merged, mergeIndexDumps(dumps))
  const index = path.join(feedDir, INDEX_NAME)
  await writeFile(index, await runApk(apk, ['adbgen', merged]))
  await runApk(apk, [
    'adbsign',
    '--allow-untrusted',
    '--sign-key',
    options.signKeyFile,
    index,
  ])

  await writeFile(
    path.join(metaDir, HISTORY_NAME),
    `${JSON.stringify(history, null, 2)}\n`,
  )
  return { id, version, removedFiles, removedVersions }
}

/** The directory and each of its parents, outermost first. */
function parentDirs(dir: string): string[] {
  const parts = dir.split('/')
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

async function publishFeed(
  server: RepoServer,
  stageDir: string,
  targets: readonly StagedTarget[],
): Promise<void> {
  const dirs = new Set(
    [
      KEY_DIR,
      ...targets.flatMap(({ id }) => [
        `${FEED_DIR}/${id}`,
        `${META_DIR}/${id}`,
      ]),
    ].flatMap(parentDirs),
  )
  const created = await server.sftp([...dirs].map((dir) => `-mkdir ${dir}`))
  if (!created.success) {
    throw new Error(
      `sftp directory preparation failed: ${created.stderr.toString('utf8')}`,
    )
  }

  await server.rsync(`${path.join(stageDir, KEY_DIR)}/`, `/${KEY_DIR}/`)
  // Packages and fragments first, so a live index never names a missing file.
  for (const { id } of targets) {
    await server.rsync(
      `${path.join(stageDir, FEED_DIR, id)}/`,
      `/${FEED_DIR}/${id}/`,
      [`--exclude=${INDEX_NAME}`],
    )
  }
  for (const { id, version } of targets) {
    await server.rsync(
      path.join(stageDir, META_DIR, id, `${version}.adb`),
      `/${META_DIR}/${id}/`,
    )
    await server.rsync(
      path.join(stageDir, FEED_DIR, id, INDEX_NAME),
      `/${FEED_DIR}/${id}/`,
    )
    await server.rsync(
      path.join(stageDir, META_DIR, id, HISTORY_NAME),
      `/${META_DIR}/${id}/`,
    )
  }

  const removals = targets.flatMap(({ id, removedFiles, removedVersions }) => [
    ...removedFiles.map(
      (file) => `-rm ${FEED_DIR}/${id}/${assertSafeFilename(file)}`,
    ),
    ...removedVersions.map(
      (version) => `-rm ${META_DIR}/${id}/${sanitizeVersionDir(version)}.adb`,
    ),
  ])
  if (removals.length > 0) {
    const pruned = await server.sftp(removals)
    if (!pruned.success) {
      consola.warn(
        `Pruning obsolete OpenWrt files reported warnings: ${pruned.stderr.toString('utf8')}`,
      )
    }
  }
}

const envSchema = z.object({
  OPENWRT_APK_KEY: z.string().optional(),
  LINUX_REPO_SSH_HOST: z.string().optional(),
  LINUX_REPO_SSH_PORT: z.string().optional(),
  LINUX_REPO_SSH_USER: z.string().optional(),
  LINUX_REPO_SSH_KEY: z.string().optional(),
  LINUX_REPO_SSH_KNOWN_HOSTS: z.string().optional(),
})

export const openWrtRepoCommand = defineCommand({
  name: 'pnpm run ops openwrt repo',
  summary:
    'Build, sign, and optionally publish the nightly OpenWrt apk feed to repo.nyanpasu.org',
  options: {
    'packages-dir': {
      type: 'string',
      description:
        'Directory of downloaded openwrt-packages-<release>-<subarch> artifacts',
    },
    apk: {
      type: 'string',
      default: 'apk',
      description:
        'apk-tools 3 binary, for example <sdk>/staging_dir/host/bin/apk',
    },
    'base-url': {
      type: 'string',
      default: DEFAULT_BASE_URL,
      description: 'Public repository base URL used to fetch existing metadata',
    },
    'output-dir': {
      type: 'string',
      description: 'Write the staged openwrt/ and meta/ tree to this directory',
    },
    'nightly-keep': {
      type: 'string',
      default: String(DEFAULT_NIGHTLY_KEEP),
      description: 'Number of builds to retain per release and subarch',
    },
    publish: {
      type: 'boolean',
      default: false,
      description: 'Upload the staged feed over SSH/rsync',
    },
    'skip-if-unconfigured': {
      type: 'boolean',
      default: false,
      description: 'Exit successfully when required secrets are absent',
    },
  },
  env: envSchema,
  envDocs: [
    {
      name: 'OPENWRT_APK_KEY',
      description: 'PEM EC (prime256v1) private key that signs the indexes',
    },
    {
      name: 'LINUX_REPO_SSH_HOST',
      description: 'Target SSH host',
    },
    {
      name: 'LINUX_REPO_SSH_PORT',
      description: 'Target SSH port (default: 2222)',
    },
    {
      name: 'LINUX_REPO_SSH_USER',
      description: 'Target SSH user (default: repo)',
    },
    {
      name: 'LINUX_REPO_SSH_KEY',
      description: 'SSH private key authorized for SFTP/rrsync',
    },
    {
      name: 'LINUX_REPO_SSH_KNOWN_HOSTS',
      description: 'Pinned OpenSSH known_hosts entry for the target host',
    },
  ],
  async run({ options, env }) {
    const packagesDir = options['packages-dir']
    if (!packagesDir) throw new CliUsageError('--packages-dir is required')
    const keep = parsePositiveInt(options['nightly-keep'], '--nightly-keep')
    const baseUrl = options['base-url'].replace(/\/+$/, '')

    const required = [
      'OPENWRT_APK_KEY',
      ...(options.publish
        ? ([
            'LINUX_REPO_SSH_HOST',
            'LINUX_REPO_SSH_KEY',
            'LINUX_REPO_SSH_KNOWN_HOSTS',
          ] as const)
        : []),
    ] as const
    const missing = required.filter((name) => !env[name])
    if (missing.length > 0) {
      const names = missing.join(', ')
      if (options['skip-if-unconfigured']) {
        consola.warn(
          `OpenWrt feed secrets not configured (${names}); skipping.`,
        )
        return
      }
      throw new CliUsageError(`Missing environment variables: ${names}`)
    }

    const workDir = await mkdtemp(path.join(tmpdir(), 'nyanpasu-openwrt-repo-'))
    const stageDir = options['output-dir']
      ? path.resolve(options['output-dir'])
      : path.join(workDir, 'stage')

    try {
      const signKeyFile = path.join(workDir, 'apk-sign.pem')
      await writeFile(signKeyFile, env.OPENWRT_APK_KEY!, { mode: 0o600 })
      const keyDir = path.join(stageDir, KEY_DIR)
      await mkdir(keyDir, { recursive: true })
      await writeFile(
        path.join(keyDir, PUBLIC_KEY_NAME),
        createPublicKey(env.OPENWRT_APK_KEY!).export({
          type: 'spki',
          format: 'pem',
        }),
      )

      const targets: StagedTarget[] = []
      for (const target of selectApkTargets()) {
        const id = `${target.release}/${target.subarch}`
        const sourceDir = path.resolve(
          packagesDir,
          `openwrt-packages-${target.release}-${target.subarch}`,
        )
        const files = await listPackages(sourceDir)
        if (!files) {
          // Snapshot builds may fail without failing the workflow; their
          // published feed then stays as it was.
          if (target.sdkChannel === 'snapshot') {
            consola.warn(`No packages for snapshot ${id}; skipping.`)
            continue
          }
          throw new Error(`No packages for ${id} in ${sourceDir}`)
        }
        targets.push(
          await stageTarget({
            id,
            sourceDir,
            files,
            stageDir,
            workDir,
            baseUrl,
            keep,
            apk: options.apk,
            signKeyFile,
          }),
        )
      }

      if (!options.publish) {
        consola.success(`Staged the OpenWrt feed in ${stageDir}`)
        return
      }
      const server = await openRepoServer({
        workDir,
        host: env.LINUX_REPO_SSH_HOST!,
        port: env.LINUX_REPO_SSH_PORT || DEFAULT_SSH_PORT,
        user: env.LINUX_REPO_SSH_USER || DEFAULT_SSH_USER,
        privateKey: env.LINUX_REPO_SSH_KEY!,
        knownHosts: env.LINUX_REPO_SSH_KNOWN_HOSTS!,
      })
      await publishFeed(server, stageDir, targets)
      consola.success(
        `Published the OpenWrt feed for ${targets.map((t) => t.id).join(', ')}`,
      )
    } finally {
      await rm(workDir, { recursive: true, force: true })
    }
  },
})

if (import.meta.main) {
  await runCliCommand(openWrtRepoCommand)
}
