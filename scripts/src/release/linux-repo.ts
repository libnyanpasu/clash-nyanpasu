import { createHash } from 'node:crypto'
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { gzipSync } from 'node:zlib'
import { Octokit } from 'octokit'
import semver from 'semver'
import { z } from 'zod'
import { CliUsageError, defineCommand, runCliCommand } from '../shared/cli.ts'
import { execText, runCommand } from '../shared/command.ts'
import { consola } from '../shared/logger.ts'

export type LinuxRepoChannel = 'stable' | 'beta' | 'nightly'
export type AptArch = 'amd64' | 'arm64'
export type RpmArch = 'x86_64' | 'aarch64'

export const DEFAULT_SOURCE_REPO = 'libnyanpasu/clash-nyanpasu'
export const DEFAULT_BASE_URL = 'https://repo.nyanpasu.org'
export const DEFAULT_SSH_PORT = '2222'
export const DEFAULT_SSH_USER = 'repo'
export const DEFAULT_NIGHTLY_KEEP = 3

const APT_ARCHES: readonly AptArch[] = ['amd64', 'arm64']
const RPM_ARCHES: readonly RpmArch[] = ['x86_64', 'aarch64']
const POOL_REL_DIR = (channel: LinuxRepoChannel) =>
  `pool/${channel}/main/c/clash-nyanpasu`

const STABLE_DEB_RE = /^Clash\.Nyanpasu_(\d+\.\d+\.\d+)_(amd64|arm64)\.deb$/
const BETA_DEB_RE =
  /^Clash\.Nyanpasu_(\d+\.\d+\.\d+-[0-9A-Za-z.-]+)_(amd64|arm64)\.deb$/
const NIGHTLY_DEB_RE =
  /^Clash\.Nyanpasu_(\d+\.\d+\.\d+\+alpha\.[0-9a-f]+)_(amd64|arm64)\.deb$/i

const STABLE_RPM_RE =
  /^Clash\.Nyanpasu-(\d+\.\d+\.\d+)-1\.(x86_64|aarch64)\.rpm$/
const BETA_RPM_RE =
  /^Clash\.Nyanpasu-(\d+\.\d+\.\d+)-0\.([0-9A-Za-z.-]+)\.(x86_64|aarch64)\.rpm$/
const NIGHTLY_RPM_RE =
  /^Clash\.Nyanpasu-(\d+\.\d+\.\d+\+alpha\.[0-9a-f]+)-1\.(x86_64|aarch64)\.rpm$/i

export interface ReleaseAssetLike {
  name: string
  browser_download_url: string
}

export interface SelectedLinuxAssets {
  channel: LinuxRepoChannel
  version: string
  deb: Record<AptArch, ReleaseAssetLike>
  rpm: Record<RpmArch, ReleaseAssetLike>
}

export interface ChannelVersionEntry {
  version: string
  publishedAt: string
  deb: Record<AptArch, string>
  rpm: Record<RpmArch, string>
}

export interface ChannelHistory {
  channel: LinuxRepoChannel
  updatedAt: string
  versions: ChannelVersionEntry[]
}

export interface AptStanza {
  package: string
  architecture: string
  version: string
  filename: string
  raw: string
}

export function parseLinuxRepoChannel(
  value: string | undefined,
): LinuxRepoChannel {
  if (value === 'stable' || value === 'beta' || value === 'nightly') {
    return value
  }
  throw new CliUsageError(
    `Invalid --channel "${value ?? ''}": expected "stable", "beta", or "nightly"`,
  )
}

export function selectLinuxAssets(
  channel: LinuxRepoChannel,
  assets: readonly ReleaseAssetLike[],
): SelectedLinuxAssets {
  const deb: Partial<
    Record<AptArch, { asset: ReleaseAssetLike; version: string }>
  > = {}
  const rpm: Partial<
    Record<RpmArch, { asset: ReleaseAssetLike; version: string }>
  > = {}

  for (const asset of assets) {
    if (asset.name.endsWith('.deb')) {
      const match = matchDebAsset(channel, asset.name)
      if (match) deb[match.arch] = { asset, version: match.version }
    } else if (asset.name.endsWith('.rpm')) {
      const match = matchRpmAsset(channel, asset.name)
      if (match) rpm[match.arch] = { asset, version: match.version }
    }
  }

  for (const arch of APT_ARCHES) {
    if (!deb[arch]) {
      throw new Error(
        `Missing Linux ${arch} .deb asset for channel "${channel}"`,
      )
    }
  }
  for (const arch of RPM_ARCHES) {
    if (!rpm[arch]) {
      throw new Error(
        `Missing Linux ${arch} .rpm asset for channel "${channel}"`,
      )
    }
  }

  const version = deb.amd64!.version
  if (
    deb.arm64!.version !== version ||
    rpm.x86_64!.version !== version ||
    rpm.aarch64!.version !== version
  ) {
    throw new Error(
      `Mismatched Linux package versions: deb(amd64=${deb.amd64!.version}, arm64=${deb.arm64!.version}), rpm(x86_64=${rpm.x86_64!.version}, aarch64=${rpm.aarch64!.version})`,
    )
  }

  return {
    channel,
    version,
    deb: { amd64: deb.amd64!.asset, arm64: deb.arm64!.asset },
    rpm: { x86_64: rpm.x86_64!.asset, aarch64: rpm.aarch64!.asset },
  }
}

function matchDebAsset(
  channel: LinuxRepoChannel,
  name: string,
): { version: string; arch: AptArch } | undefined {
  if (channel === 'stable') {
    const match = STABLE_DEB_RE.exec(name)
    if (!match || !semver.valid(match[1])) return undefined
    return { version: match[1], arch: match[2] as AptArch }
  }
  if (channel === 'beta') {
    const match = BETA_DEB_RE.exec(name)
    if (!match || !semver.valid(match[1])) return undefined
    return { version: match[1], arch: match[2] as AptArch }
  }
  const match = NIGHTLY_DEB_RE.exec(name)
  if (!match) return undefined
  return { version: match[1].toLowerCase(), arch: match[2] as AptArch }
}

function matchRpmAsset(
  channel: LinuxRepoChannel,
  name: string,
): { version: string; arch: RpmArch } | undefined {
  if (channel === 'stable') {
    const match = STABLE_RPM_RE.exec(name)
    if (!match || !semver.valid(match[1])) return undefined
    return { version: match[1], arch: match[2] as RpmArch }
  }
  if (channel === 'beta') {
    const match = BETA_RPM_RE.exec(name)
    if (!match) return undefined
    const version = `${match[1]}-${match[2]}`
    if (!semver.valid(version)) return undefined
    return { version, arch: match[3] as RpmArch }
  }
  const match = NIGHTLY_RPM_RE.exec(name)
  if (!match) return undefined
  return { version: match[1].toLowerCase(), arch: match[2] as RpmArch }
}

export function updateChannelHistory(
  existing: ChannelHistory | undefined,
  entry: ChannelVersionEntry,
  channel: LinuxRepoChannel,
  maxKeep: number | undefined,
): { history: ChannelHistory; pruned: ChannelVersionEntry[] } {
  const deduped = [
    entry,
    ...(existing?.versions ?? []).filter(
      (item) => item.version !== entry.version,
    ),
  ]
  const limit = maxKeep !== undefined && maxKeep > 0 ? maxKeep : deduped.length
  const retained = deduped.slice(0, limit)
  const pruned = deduped.slice(limit)
  return {
    history: {
      channel,
      updatedAt: entry.publishedAt,
      versions: retained,
    },
    pruned,
  }
}

export function parseAptStanzas(content: string): AptStanza[] {
  const blocks = content
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)

  return blocks.map((raw) => {
    const fields = new Map<string, string>()
    for (const line of raw.split('\n')) {
      if (line.startsWith(' ') || line.startsWith('\t')) continue
      const colon = line.indexOf(':')
      if (colon <= 0) continue
      fields.set(line.slice(0, colon), line.slice(colon + 1).trim())
    }
    const pkg = fields.get('Package') ?? ''
    const architecture = fields.get('Architecture') ?? ''
    const version = fields.get('Version') ?? ''
    const filename = fields.get('Filename') ?? ''
    if (!pkg || !architecture || !version || !filename) {
      throw new Error(
        `Invalid APT Packages stanza (missing Package/Architecture/Version/Filename): ${raw.slice(0, 120)}`,
      )
    }
    return { package: pkg, architecture, version, filename, raw }
  })
}

export function mergeAptPackages(
  existingText: string,
  newText: string,
  retainedFilenames?: ReadonlySet<string>,
): string {
  const byKey = new Map<string, AptStanza>()
  for (const stanza of parseAptStanzas(existingText)) {
    byKey.set(
      `${stanza.package}\0${stanza.architecture}\0${stanza.version}`,
      stanza,
    )
  }
  for (const stanza of parseAptStanzas(newText)) {
    byKey.set(
      `${stanza.package}\0${stanza.architecture}\0${stanza.version}`,
      stanza,
    )
  }

  const merged = [...byKey.values()].filter((stanza) => {
    if (!retainedFilenames) return true
    return retainedFilenames.has(stanza.filename)
  })

  merged.sort((a, b) => {
    const pkgCmp = a.package.localeCompare(b.package)
    if (pkgCmp !== 0) return pkgCmp
    const archCmp = a.architecture.localeCompare(b.architecture)
    if (archCmp !== 0) return archCmp
    return b.version.localeCompare(a.version)
  })

  return merged.length === 0 ? '' : `${merged.map((s) => s.raw).join('\n\n')}\n`
}

export interface ReleaseFileEntry {
  relPath: string
  data: Uint8Array
}

export function renderAptRelease(
  channel: LinuxRepoChannel,
  entries: readonly ReleaseFileEntry[],
  date: Date,
): string {
  const sorted = [...entries].sort((a, b) => a.relPath.localeCompare(b.relPath))
  const digestSection = (
    label: string,
    algo: 'md5' | 'sha1' | 'sha256' | 'sha512',
  ) => {
    const lines = sorted.map((entry) => {
      const hash = createHash(algo).update(entry.data).digest('hex')
      return ` ${hash} ${entry.data.byteLength} ${entry.relPath}`
    })
    return `${label}:\n${lines.join('\n')}`
  }

  return [
    'Origin: Clash Nyanpasu',
    'Label: Clash Nyanpasu',
    `Suite: ${channel}`,
    `Codename: ${channel}`,
    `Date: ${date.toUTCString().replace('GMT', 'UTC')}`,
    `Architectures: ${APT_ARCHES.join(' ')}`,
    'Components: main',
    `Description: Clash Nyanpasu Linux packages (${channel})`,
    digestSection('MD5Sum', 'md5'),
    digestSection('SHA1', 'sha1'),
    digestSection('SHA256', 'sha256'),
    digestSection('SHA512', 'sha512'),
    '',
  ].join('\n')
}

export function renderAptArchRelease(
  channel: LinuxRepoChannel,
  arch: AptArch,
): string {
  return [
    `Archive: ${channel}`,
    'Component: main',
    'Origin: Clash Nyanpasu',
    'Label: Clash Nyanpasu',
    `Architecture: ${arch}`,
    '',
  ].join('\n')
}

export function parseRepomdLocations(xml: string): string[] {
  const locations: string[] = []
  const re = /<location\s+href="([^"]+)"\s*\/>/g
  let match: RegExpExecArray | null
  while ((match = re.exec(xml)) !== null) {
    locations.push(match[1])
  }
  return locations
}

export function parseGpgFingerprint(colonsOutput: string): string {
  for (const line of colonsOutput.split('\n')) {
    if (line.startsWith('fpr:')) {
      const fields = line.split(':')
      if (fields[9]) return fields[9]
    }
  }
  throw new Error('Could not determine GPG key fingerprint from imported key')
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

function assertSafeFilename(name: string): string {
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

function encodeUrlPathSegment(segment: string): string {
  return encodeURIComponent(segment)
}

async function fetchOptionalBytes(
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

async function downloadAsset(url: string, destPath: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Failed to download ${url}: HTTP ${response.status}`)
  }
  await mkdir(path.dirname(destPath), { recursive: true })
  await writeFile(destPath, new Uint8Array(await response.arrayBuffer()))
}

async function readOptionalFile(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    if (isEnoent(error)) return ''
    throw error
  }
}

async function readOptionalHistory(
  baseUrl: string,
  stateDir: string | undefined,
  channel: LinuxRepoChannel,
): Promise<ChannelHistory | undefined> {
  if (stateDir) {
    const raw = await readOptionalFile(
      path.join(stateDir, 'meta', `${channel}.json`),
    )
    if (!raw) return undefined
    return JSON.parse(raw) as ChannelHistory
  }
  const bytes = await fetchOptionalBytes(`${baseUrl}/meta/${channel}.json`)
  if (!bytes) return undefined
  return JSON.parse(Buffer.from(bytes).toString('utf8')) as ChannelHistory
}

async function readOptionalAptPackages(
  baseUrl: string,
  stateDir: string | undefined,
  channel: LinuxRepoChannel,
  arch: AptArch,
): Promise<string> {
  const rel = `apt/dists/${channel}/main/binary-${arch}/Packages`
  if (stateDir) {
    return await readOptionalFile(path.join(stateDir, rel))
  }
  const bytes = await fetchOptionalBytes(`${baseUrl}/${rel}`)
  return bytes ? Buffer.from(bytes).toString('utf8') : ''
}

async function fetchRpmVersionRepodata(
  baseUrl: string,
  stateDir: string | undefined,
  channel: LinuxRepoChannel,
  arch: RpmArch,
  version: string,
  destRepoDir: string,
): Promise<boolean> {
  const safeVersion = sanitizeVersionDir(version)
  const relBase = `meta/rpm/${channel}/${arch}/${safeVersion}/repodata`
  const destRepodata = path.join(destRepoDir, 'repodata')

  if (stateDir) {
    const srcRepodata = path.join(stateDir, relBase)
    let files: string[]
    try {
      files = await readdir(srcRepodata)
    } catch (error) {
      if (isEnoent(error)) return false
      throw error
    }
    await mkdir(destRepodata, { recursive: true })
    for (const file of files) {
      await copyFile(
        path.join(srcRepodata, file),
        path.join(destRepodata, file),
      )
    }
    return true
  }

  const encodedVersion = encodeUrlPathSegment(safeVersion)
  const remoteBase = `${baseUrl}/meta/rpm/${channel}/${arch}/${encodedVersion}/repodata`
  const repomdBytes = await fetchOptionalBytes(`${remoteBase}/repomd.xml`)
  if (!repomdBytes) return false

  const repomdXml = Buffer.from(repomdBytes).toString('utf8')
  await mkdir(destRepodata, { recursive: true })
  await writeFile(path.join(destRepodata, 'repomd.xml'), repomdBytes)

  for (const href of parseRepomdLocations(repomdXml)) {
    const fileName = path.basename(href)
    if (!fileName || fileName.includes('..')) {
      throw new Error(`Unsafe repodata href "${href}"`)
    }
    const bytes = await fetchOptionalBytes(
      `${remoteBase}/${encodeUrlPathSegment(fileName)}`,
    )
    if (!bytes) {
      throw new Error(`Missing repodata file ${remoteBase}/${fileName}`)
    }
    await writeFile(path.join(destRepodata, fileName), bytes)
  }
  return true
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  )
}

interface GpgContext {
  homeDir: string
  fingerprint: string
  passphraseFile?: string
}

async function setupGpg(
  workDir: string,
  privateKeyArmored: string,
  passphrase: string | undefined,
): Promise<GpgContext> {
  const homeDir = path.join(workDir, 'gnupg')
  await mkdir(homeDir, { recursive: true, mode: 0o700 })
  await chmod(homeDir, 0o700)

  let passphraseFile: string | undefined
  if (passphrase && passphrase.length > 0) {
    passphraseFile = path.join(workDir, 'gpg-passphrase')
    await writeFile(passphraseFile, passphrase, { mode: 0o600 })
  }

  const baseEnv = { GNUPGHOME: homeDir }
  const importRes = await runCommand('gpg', {
    args: ['--batch', '--import'],
    env: baseEnv,
    input: privateKeyArmored,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!importRes.success) {
    throw new Error(`gpg --import failed: ${importRes.stderr.toString('utf8')}`)
  }

  const listOut = await execText('gpg', {
    args: ['--batch', '--with-colons', '--list-secret-keys'],
    env: baseEnv,
  })
  const fingerprint = parseGpgFingerprint(listOut)
  return { homeDir, fingerprint, passphraseFile }
}

function gpgCommonArgs(gpg: GpgContext): string[] {
  const args = [
    '--batch',
    '--yes',
    '--pinentry-mode',
    'loopback',
    '--digest-algo',
    'SHA256',
    '--local-user',
    gpg.fingerprint,
  ]
  if (gpg.passphraseFile) {
    args.push('--passphrase-file', gpg.passphraseFile)
  }
  return args
}

async function exportPublicKeys(
  gpg: GpgContext,
  gpgDir: string,
): Promise<void> {
  await mkdir(gpgDir, { recursive: true })
  const env = { GNUPGHOME: gpg.homeDir }

  const binRes = await runCommand('gpg', {
    args: ['--batch', '--yes', '--export', gpg.fingerprint],
    env,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!binRes.success || binRes.stdout.byteLength === 0) {
    throw new Error(`gpg --export failed: ${binRes.stderr.toString('utf8')}`)
  }
  await writeFile(path.join(gpgDir, 'nyanpasu.gpg'), binRes.stdout)

  const ascRes = await runCommand('gpg', {
    args: ['--batch', '--yes', '--armor', '--export', gpg.fingerprint],
    env,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!ascRes.success || ascRes.stdout.byteLength === 0) {
    throw new Error(
      `gpg --armor --export failed: ${ascRes.stderr.toString('utf8')}`,
    )
  }
  await writeFile(path.join(gpgDir, 'nyanpasu.asc'), ascRes.stdout)
}

async function signAptRelease(
  gpg: GpgContext,
  releaseDir: string,
): Promise<void> {
  const env = { GNUPGHOME: gpg.homeDir }
  const releaseFile = path.join(releaseDir, 'Release')

  const sigRes = await runCommand('gpg', {
    args: [
      ...gpgCommonArgs(gpg),
      '--armor',
      '--detach-sign',
      '--output',
      path.join(releaseDir, 'Release.gpg'),
      releaseFile,
    ],
    env,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!sigRes.success) {
    throw new Error(
      `gpg detach-sign Release failed: ${sigRes.stderr.toString('utf8')}`,
    )
  }

  const clearRes = await runCommand('gpg', {
    args: [
      ...gpgCommonArgs(gpg),
      '--clearsign',
      '--output',
      path.join(releaseDir, 'InRelease'),
      releaseFile,
    ],
    env,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!clearRes.success) {
    throw new Error(
      `gpg clearsign Release failed: ${clearRes.stderr.toString('utf8')}`,
    )
  }
}

async function signRpmFile(gpg: GpgContext, rpmPath: string): Promise<void> {
  const extraArgs = [
    '--batch',
    '--yes',
    '--pinentry-mode',
    'loopback',
    '--digest-algo',
    'SHA256',
    ...(gpg.passphraseFile ? ['--passphrase-file', gpg.passphraseFile] : []),
  ].join(' ')

  const res = await runCommand('rpmsign', {
    args: [
      '--define',
      '%__gpg /usr/bin/gpg',
      '--define',
      `%_gpg_name ${gpg.fingerprint}`,
      '--define',
      `%__gpg_sign_cmd %{__gpg} --no-verbose --no-armor ${extraArgs} --no-secmem-warning -u "%{_gpg_name}" -sbo %{__signature_filename} %{__plaintext_filename}`,
      '--addsign',
      rpmPath,
    ],
    env: { GNUPGHOME: gpg.homeDir },
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!res.success) {
    throw new Error(
      `rpm --addsign ${path.basename(rpmPath)} failed: ${res.stderr.toString('utf8')}${res.stdout.toString('utf8')}`,
    )
  }
}

async function signRepomd(gpg: GpgContext, repodataDir: string): Promise<void> {
  const res = await runCommand('gpg', {
    args: [
      ...gpgCommonArgs(gpg),
      '--armor',
      '--detach-sign',
      '--output',
      path.join(repodataDir, 'repomd.xml.asc'),
      path.join(repodataDir, 'repomd.xml'),
    ],
    env: { GNUPGHOME: gpg.homeDir },
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!res.success) {
    throw new Error(
      `gpg detach-sign repomd.xml failed: ${res.stderr.toString('utf8')}`,
    )
  }
}

async function buildAptRepo(options: {
  stageDir: string
  workDir: string
  baseUrl: string
  stateDir: string | undefined
  channel: LinuxRepoChannel
  selected: SelectedLinuxAssets
  history: ChannelHistory
  debSources: Record<AptArch, string>
  gpg: GpgContext
  now: Date
}): Promise<void> {
  const {
    stageDir,
    workDir,
    baseUrl,
    stateDir,
    channel,
    selected,
    history,
    debSources,
    gpg,
    now,
  } = options

  const poolRel = POOL_REL_DIR(channel)
  const aptRoot = path.join(stageDir, 'apt')
  const poolAbs = path.join(aptRoot, poolRel)
  await mkdir(poolAbs, { recursive: true })

  const releaseEntries: ReleaseFileEntry[] = []

  for (const arch of APT_ARCHES) {
    const fileName = assertSafeFilename(selected.deb[arch].name)
    await copyFile(debSources[arch], path.join(poolAbs, fileName))

    // Scan only the new package so existing historical .deb binaries are never re-downloaded.
    const scanRoot = path.join(workDir, `apt-scan-${arch}`)
    const scanPool = path.join(scanRoot, poolRel)
    await mkdir(scanPool, { recursive: true })
    await copyFile(debSources[arch], path.join(scanPool, fileName))

    const newStanza = await execText('dpkg-scanpackages', {
      args: ['--multiversion', poolRel],
      cwd: scanRoot,
    })

    const existingPackages = await readOptionalAptPackages(
      baseUrl,
      stateDir,
      channel,
      arch,
    )
    const retainedFilenames =
      channel === 'nightly'
        ? new Set(history.versions.map((v) => `${poolRel}/${v.deb[arch]}`))
        : undefined
    const mergedPackages = mergeAptPackages(
      existingPackages,
      newStanza,
      retainedFilenames,
    )

    const binaryDir = path.join(
      aptRoot,
      'dists',
      channel,
      'main',
      `binary-${arch}`,
    )
    await mkdir(binaryDir, { recursive: true })

    const packagesBytes = Buffer.from(mergedPackages, 'utf8')
    const packagesGzBytes = gzipSync(packagesBytes)
    const archReleaseBytes = Buffer.from(
      renderAptArchRelease(channel, arch),
      'utf8',
    )

    await writeFile(path.join(binaryDir, 'Packages'), packagesBytes)
    await writeFile(path.join(binaryDir, 'Packages.gz'), packagesGzBytes)
    await writeFile(path.join(binaryDir, 'Release'), archReleaseBytes)

    releaseEntries.push(
      { relPath: `main/binary-${arch}/Packages`, data: packagesBytes },
      { relPath: `main/binary-${arch}/Packages.gz`, data: packagesGzBytes },
      { relPath: `main/binary-${arch}/Release`, data: archReleaseBytes },
    )
  }

  const releaseDir = path.join(aptRoot, 'dists', channel)
  await writeFile(
    path.join(releaseDir, 'Release'),
    renderAptRelease(channel, releaseEntries, now),
    'utf8',
  )
  await signAptRelease(gpg, releaseDir)
}

async function buildRpmRepo(options: {
  stageDir: string
  workDir: string
  baseUrl: string
  stateDir: string | undefined
  channel: LinuxRepoChannel
  selected: SelectedLinuxAssets
  history: ChannelHistory
  rpmSources: Record<RpmArch, string>
  gpg: GpgContext
}): Promise<void> {
  const {
    stageDir,
    workDir,
    baseUrl,
    stateDir,
    channel,
    selected,
    history,
    rpmSources,
    gpg,
  } = options

  const safeVersion = sanitizeVersionDir(selected.version)

  for (const arch of RPM_ARCHES) {
    const fileName = assertSafeFilename(selected.rpm[arch].name)
    const archStageDir = path.join(stageDir, 'rpm', channel, arch)
    await mkdir(archStageDir, { recursive: true })

    const stagedRpm = path.join(archStageDir, fileName)
    await copyFile(rpmSources[arch], stagedRpm)
    await signRpmFile(gpg, stagedRpm)

    // Create per-version repodata with flat href="<filename>.rpm" so mergerepo_c
    // never needs to re-download historical RPM binaries.
    const versionRepoDir = path.join(workDir, `rpm-ver-${arch}`)
    await mkdir(versionRepoDir, { recursive: true })
    await copyFile(stagedRpm, path.join(versionRepoDir, fileName))

    const createRes = await runCommand('createrepo_c', {
      args: ['--no-database', versionRepoDir],
      stdout: 'piped',
      stderr: 'piped',
    })
    if (!createRes.success) {
      throw new Error(
        `createrepo_c failed for ${arch}: ${createRes.stderr.toString('utf8')}`,
      )
    }

    const metaVersionRepodata = path.join(
      stageDir,
      'meta',
      'rpm',
      channel,
      arch,
      safeVersion,
      'repodata',
    )
    await mkdir(metaVersionRepodata, { recursive: true })
    for (const file of await readdir(path.join(versionRepoDir, 'repodata'))) {
      await copyFile(
        path.join(versionRepoDir, 'repodata', file),
        path.join(metaVersionRepodata, file),
      )
    }

    const repoArgs: string[] = ['--repo', versionRepoDir]
    for (const item of history.versions) {
      if (item.version === selected.version) continue
      const prevDir = path.join(
        workDir,
        `rpm-prev-${arch}-${sanitizeVersionDir(item.version)}`,
      )
      const fetched = await fetchRpmVersionRepodata(
        baseUrl,
        stateDir,
        channel,
        arch,
        item.version,
        prevDir,
      )
      if (fetched) {
        repoArgs.push('--repo', prevDir)
      } else {
        consola.warn(
          `Previous RPM repodata missing for ${channel}/${arch}/${item.version}; skipping.`,
        )
      }
    }

    if (repoArgs.length === 2) {
      const targetRepodata = path.join(archStageDir, 'repodata')
      await mkdir(targetRepodata, { recursive: true })
      for (const file of await readdir(path.join(versionRepoDir, 'repodata'))) {
        await copyFile(
          path.join(versionRepoDir, 'repodata', file),
          path.join(targetRepodata, file),
        )
      }
    } else {
      const mergeOut = path.join(workDir, `rpm-merged-${arch}`)
      await mkdir(mergeOut, { recursive: true })
      const mergeRes = await runCommand('mergerepo_c', {
        args: [
          '--all',
          '--no-database',
          '--omit-baseurl',
          '--outputdir',
          mergeOut,
          ...repoArgs,
        ],
        stdout: 'piped',
        stderr: 'piped',
      })
      if (!mergeRes.success) {
        throw new Error(
          `mergerepo_c failed for ${arch}: ${mergeRes.stderr.toString('utf8')}`,
        )
      }
      const targetRepodata = path.join(archStageDir, 'repodata')
      await mkdir(targetRepodata, { recursive: true })
      for (const file of await readdir(path.join(mergeOut, 'repodata'))) {
        await copyFile(
          path.join(mergeOut, 'repodata', file),
          path.join(targetRepodata, file),
        )
      }
    }

    await signRepomd(gpg, path.join(archStageDir, 'repodata'))
  }
}

async function resolvePackageFiles(
  selected: SelectedLinuxAssets,
  assetsDir: string | undefined,
  workDir: string,
): Promise<{
  debSources: Record<AptArch, string>
  rpmSources: Record<RpmArch, string>
}> {
  const fetchOrFind = async (asset: ReleaseAssetLike): Promise<string> => {
    const fileName = assertSafeFilename(asset.name)
    if (assetsDir) {
      const localPath = path.join(assetsDir, fileName)
      return localPath
    }
    const destPath = path.join(workDir, 'downloads', fileName)
    consola.info(`Downloading ${fileName}...`)
    await downloadAsset(asset.browser_download_url, destPath)
    return destPath
  }

  return {
    debSources: {
      amd64: await fetchOrFind(selected.deb.amd64),
      arm64: await fetchOrFind(selected.deb.arm64),
    },
    rpmSources: {
      x86_64: await fetchOrFind(selected.rpm.x86_64),
      aarch64: await fetchOrFind(selected.rpm.aarch64),
    },
  }
}

async function rsyncToServer(options: {
  sshCmd: string
  userHost: string
  localPath: string
  remotePath: string
  extraArgs?: readonly string[]
}): Promise<void> {
  const res = await runCommand('rsync', {
    args: [
      '-rtv',
      '--chmod=D755,F644',
      ...(options.extraArgs ?? []),
      '-e',
      options.sshCmd,
      options.localPath,
      `${options.userHost}:${options.remotePath}`,
    ],
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (!res.success) {
    throw new Error(
      `rsync failed for ${options.localPath} -> ${options.remotePath} (exit ${res.code})`,
    )
  }
}

async function publishStagedRepo(options: {
  stageDir: string
  workDir: string
  channel: LinuxRepoChannel
  pruned: readonly ChannelVersionEntry[]
  sshHost: string
  sshPort: string
  sshUser: string
  sshKey: string
  sshKnownHosts: string
}): Promise<void> {
  const {
    stageDir,
    workDir,
    channel,
    pruned,
    sshHost,
    sshPort,
    sshUser,
    sshKnownHosts,
  } = options
  const keyFile = path.join(workDir, 'deploy_key')
  const knownHostsFile = path.join(workDir, 'known_hosts')
  await writeFile(
    keyFile,
    options.sshKey.endsWith('\n') ? options.sshKey : `${options.sshKey}\n`,
    {
      mode: 0o600,
    },
  )
  await writeFile(
    knownHostsFile,
    sshKnownHosts.endsWith('\n') ? sshKnownHosts : `${sshKnownHosts}\n`,
    { mode: 0o600 },
  )

  const sshCmd = [
    'ssh',
    '-p',
    sshPort,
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
  ].join(' ')
  const userHost = `${sshUser}@${sshHost}`

  // Ensure parent directories exist (sftp mkdir fails gracefully if present).
  const dirs = [
    'gpg',
    'meta',
    'meta/rpm',
    `meta/rpm/${channel}`,
    ...RPM_ARCHES.map((arch) => `meta/rpm/${channel}/${arch}`),
    'apt',
    'apt/pool',
    `apt/pool/${channel}`,
    `apt/pool/${channel}/main`,
    `apt/pool/${channel}/main/c`,
    `apt/pool/${channel}/main/c/clash-nyanpasu`,
    'apt/dists',
    `apt/dists/${channel}`,
    'rpm',
    `rpm/${channel}`,
    ...RPM_ARCHES.map((arch) => `rpm/${channel}/${arch}`),
  ]
  const sftpBatch = dirs.map((d) => `-mkdir ${d}`).join('\n') + '\n'
  const sftpRes = await runCommand('sftp', {
    args: [
      '-P',
      sshPort,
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
      '-b',
      '-',
      userHost,
    ],
    input: sftpBatch,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!sftpRes.success) {
    throw new Error(
      `sftp directory preparation failed: ${sftpRes.stderr.toString('utf8')}`,
    )
  }

  // Phase 1: upload public GPG keys and new immutable package files first.
  await rsyncToServer({
    sshCmd,
    userHost,
    localPath: `${path.join(stageDir, 'gpg')}/`,
    remotePath: '/gpg/',
  })
  await rsyncToServer({
    sshCmd,
    userHost,
    localPath: `${path.join(stageDir, 'apt', POOL_REL_DIR(channel))}/`,
    remotePath: `/apt/${POOL_REL_DIR(channel)}/`,
  })
  for (const arch of RPM_ARCHES) {
    await rsyncToServer({
      sshCmd,
      userHost,
      localPath: `${path.join(stageDir, 'rpm', channel, arch)}/`,
      remotePath: `/rpm/${channel}/${arch}/`,
      extraArgs: ['--exclude=repodata/'],
    })
  }

  // Phase 2: upload per-version RPM metadata and atomically switch live indexes.
  for (const arch of RPM_ARCHES) {
    await rsyncToServer({
      sshCmd,
      userHost,
      localPath: `${path.join(stageDir, 'meta', 'rpm', channel, arch)}/`,
      remotePath: `/meta/rpm/${channel}/${arch}/`,
    })
    await rsyncToServer({
      sshCmd,
      userHost,
      localPath: `${path.join(stageDir, 'rpm', channel, arch, 'repodata')}/`,
      remotePath: `/rpm/${channel}/${arch}/repodata/`,
      extraArgs: ['--delay-updates', '--delete-after'],
    })
  }
  await rsyncToServer({
    sshCmd,
    userHost,
    localPath: `${path.join(stageDir, 'apt', 'dists', channel)}/`,
    remotePath: `/apt/dists/${channel}/`,
    extraArgs: ['--delay-updates', '--delete-after'],
  })
  await rsyncToServer({
    sshCmd,
    userHost,
    localPath: path.join(stageDir, 'meta', `${channel}.json`),
    remotePath: `/meta/${channel}.json`,
  })

  // Phase 3: prune obsolete nightly binaries only after live metadata has switched.
  if (pruned.length > 0) {
    const rmCommands: string[] = []
    for (const item of pruned) {
      for (const arch of APT_ARCHES) {
        rmCommands.push(
          `-rm apt/${POOL_REL_DIR(channel)}/${assertSafeFilename(item.deb[arch])}`,
        )
      }
      for (const arch of RPM_ARCHES) {
        rmCommands.push(
          `-rm rpm/${channel}/${arch}/${assertSafeFilename(item.rpm[arch])}`,
        )
        const metaDir = `meta/rpm/${channel}/${arch}/${sanitizeVersionDir(item.version)}`
        rmCommands.push(`-rm ${metaDir}/repodata/*`)
        rmCommands.push(`-rmdir ${metaDir}/repodata`)
        rmCommands.push(`-rmdir ${metaDir}`)
      }
    }
    const pruneRes = await runCommand('sftp', {
      args: [
        '-P',
        sshPort,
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
        '-b',
        '-',
        userHost,
      ],
      input: `${rmCommands.join('\n')}\n`,
      stdout: 'piped',
      stderr: 'piped',
    })
    if (!pruneRes.success) {
      consola.warn(
        `Pruning obsolete ${channel} files reported warnings: ${pruneRes.stderr.toString('utf8')}`,
      )
    }
  }
}

async function listAssetsFromDir(dir: string): Promise<ReleaseAssetLike[]> {
  const names = await readdir(dir)
  return names
    .filter((name) => name.endsWith('.deb') || name.endsWith('.rpm'))
    .map((name) => ({
      name,
      browser_download_url: `file://${path.join(dir, name)}`,
    }))
}

function parseRepoSlug(slug: string): { owner: string; repo: string } {
  const parts = slug.split('/')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new CliUsageError(`Expected owner/repo slug, got "${slug}"`)
  }
  return { owner: parts[0], repo: parts[1] }
}

function parsePositiveInt(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10)
  if (!Number.isInteger(value) || value < 1 || `${value}` !== raw.trim()) {
    throw new CliUsageError(
      `Invalid ${flag} "${raw}": expected a positive integer`,
    )
  }
  return value
}

const envSchema = z.object({
  GITHUB_TOKEN: z.string().optional(),
  GITHUB_REPOSITORY: z.string().optional(),
  RELEASE_TAG: z.string().optional(),
  LINUX_REPO_SSH_HOST: z.string().optional(),
  LINUX_REPO_SSH_PORT: z.string().optional(),
  LINUX_REPO_SSH_USER: z.string().optional(),
  LINUX_REPO_SSH_KEY: z.string().optional(),
  LINUX_REPO_SSH_KNOWN_HOSTS: z.string().optional(),
  LINUX_REPO_GPG_KEY: z.string().optional(),
  LINUX_REPO_GPG_KEY_PASSPHRASE: z.string().optional(),
})

export const linuxRepoCommand = defineCommand({
  name: 'pnpm run ops release linux-repo',
  summary:
    'Build, GPG-sign, and optionally publish APT and RPM repository metadata to repo.nyanpasu.org',
  options: {
    channel: {
      type: 'string',
      description: 'Release channel: stable, beta, or nightly',
      placeholder: 'stable|beta|nightly',
    },
    tag: {
      type: 'string',
      description:
        'GitHub release tag (defaults to pre-release for nightly; required otherwise unless --assets-dir is given)',
    },
    'source-repo': {
      type: 'string',
      description: 'Source GitHub repository (owner/repo)',
      placeholder: DEFAULT_SOURCE_REPO,
    },
    'base-url': {
      type: 'string',
      default: DEFAULT_BASE_URL,
      description: 'Public repository base URL used to fetch existing metadata',
    },
    'assets-dir': {
      type: 'string',
      description:
        'Read .deb and .rpm packages from a local directory instead of GitHub Releases',
    },
    'state-dir': {
      type: 'string',
      description:
        'Read existing meta/ and apt/dists/ state from a local directory instead of --base-url',
    },
    'output-dir': {
      type: 'string',
      description:
        'Write the staged gpg/, apt/, rpm/, and meta/ tree to this directory',
    },
    'nightly-keep': {
      type: 'string',
      default: String(DEFAULT_NIGHTLY_KEEP),
      description: 'Number of versions to retain on the nightly channel',
    },
    publish: {
      type: 'boolean',
      default: false,
      description:
        'Synchronize staged artifacts and atomically switch metadata over SSH/rsync',
    },
    'skip-if-unconfigured': {
      type: 'boolean',
      default: false,
      description: 'Exit successfully when required GPG/SSH secrets are absent',
    },
  },
  env: envSchema,
  envDocs: [
    {
      name: 'GITHUB_TOKEN',
      description: 'Optional token for reading the GitHub release',
    },
    {
      name: 'LINUX_REPO_GPG_KEY',
      description: 'Armored GPG private key for signing packages and metadata',
    },
    {
      name: 'LINUX_REPO_GPG_KEY_PASSPHRASE',
      description: 'Optional passphrase for LINUX_REPO_GPG_KEY',
    },
    {
      name: 'LINUX_REPO_SSH_HOST',
      description: 'Target SSH host (e.g., 203.88.119.195)',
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
    const channel = parseLinuxRepoChannel(options.channel)
    const nightlyKeep = parsePositiveInt(
      options['nightly-keep'],
      '--nightly-keep',
    )
    const baseUrl = options['base-url'].replace(/\/+$/, '')

    const missingSecrets: string[] = []
    if (!env.LINUX_REPO_GPG_KEY) missingSecrets.push('LINUX_REPO_GPG_KEY')
    if (options.publish) {
      if (!env.LINUX_REPO_SSH_HOST) missingSecrets.push('LINUX_REPO_SSH_HOST')
      if (!env.LINUX_REPO_SSH_KEY) missingSecrets.push('LINUX_REPO_SSH_KEY')
      if (!env.LINUX_REPO_SSH_KNOWN_HOSTS)
        missingSecrets.push('LINUX_REPO_SSH_KNOWN_HOSTS')
    }
    if (missingSecrets.length > 0) {
      if (options['skip-if-unconfigured']) {
        consola.warn(
          `Linux repo secrets not configured (${missingSecrets.join(', ')}); skipping.`,
        )
        return
      }
      throw new CliUsageError(
        `Missing required environment variables: ${missingSecrets.join(', ')}`,
      )
    }

    let assets: ReleaseAssetLike[]
    if (options['assets-dir']) {
      assets = await listAssetsFromDir(options['assets-dir'])
    } else {
      const tag =
        options.tag ??
        env.RELEASE_TAG ??
        (channel === 'nightly' ? 'pre-release' : undefined)
      if (!tag) {
        throw new CliUsageError(
          '--tag, RELEASE_TAG, or --assets-dir is required',
        )
      }
      const sourceRepo =
        options['source-repo'] ?? env.GITHUB_REPOSITORY ?? DEFAULT_SOURCE_REPO
      const { owner, repo } = parseRepoSlug(sourceRepo)
      const octokit = new Octokit({ auth: env.GITHUB_TOKEN || undefined })
      const { data: release } = await octokit.rest.repos.getReleaseByTag({
        owner,
        repo,
        tag,
      })
      if (release.draft) {
        consola.info(`Skipping Linux repo update: release ${tag} is a draft`)
        return
      }
      if (channel === 'stable' && release.prerelease) {
        consola.info(
          `Skipping stable Linux repo update: release ${tag} is a prerelease`,
        )
        return
      }
      if (channel === 'beta' && !release.prerelease) {
        consola.info(
          `Skipping beta Linux repo update: release ${tag} is not a prerelease`,
        )
        return
      }
      assets = release.assets
    }

    const selected = selectLinuxAssets(channel, assets)
    const now = new Date()
    const existingHistory = await readOptionalHistory(
      baseUrl,
      options['state-dir'],
      channel,
    )
    const { history, pruned } = updateChannelHistory(
      existingHistory,
      {
        version: selected.version,
        publishedAt: now.toISOString(),
        deb: {
          amd64: selected.deb.amd64.name,
          arm64: selected.deb.arm64.name,
        },
        rpm: {
          x86_64: selected.rpm.x86_64.name,
          aarch64: selected.rpm.aarch64.name,
        },
      },
      channel,
      channel === 'nightly' ? nightlyKeep : undefined,
    )

    const workDir = await mkdtemp(path.join(tmpdir(), 'nyanpasu-linux-repo-'))
    const stageDir = options['output-dir']
      ? path.resolve(options['output-dir'])
      : path.join(workDir, 'stage')

    try {
      await mkdir(stageDir, { recursive: true })
      const gpg = await setupGpg(
        workDir,
        env.LINUX_REPO_GPG_KEY!,
        env.LINUX_REPO_GPG_KEY_PASSPHRASE,
      )
      await exportPublicKeys(gpg, path.join(stageDir, 'gpg'))

      const { debSources, rpmSources } = await resolvePackageFiles(
        selected,
        options['assets-dir'],
        workDir,
      )

      await buildAptRepo({
        stageDir,
        workDir,
        baseUrl,
        stateDir: options['state-dir'],
        channel,
        selected,
        history,
        debSources,
        gpg,
        now,
      })

      await buildRpmRepo({
        stageDir,
        workDir,
        baseUrl,
        stateDir: options['state-dir'],
        channel,
        selected,
        history,
        rpmSources,
        gpg,
      })

      const metaDir = path.join(stageDir, 'meta')
      await mkdir(metaDir, { recursive: true })
      await writeFile(
        path.join(metaDir, `${channel}.json`),
        `${JSON.stringify(history, null, 2)}\n`,
        'utf8',
      )

      if (options.publish) {
        await publishStagedRepo({
          stageDir,
          workDir,
          channel,
          pruned,
          sshHost: env.LINUX_REPO_SSH_HOST!,
          sshPort: env.LINUX_REPO_SSH_PORT || DEFAULT_SSH_PORT,
          sshUser: env.LINUX_REPO_SSH_USER || DEFAULT_SSH_USER,
          sshKey: env.LINUX_REPO_SSH_KEY!,
          sshKnownHosts: env.LINUX_REPO_SSH_KNOWN_HOSTS!,
        })
        consola.success(
          `Published ${channel} Linux repo (${selected.version}) to ${env.LINUX_REPO_SSH_HOST}`,
        )
      } else {
        consola.success(
          `Staged ${channel} Linux repo (${selected.version}) in ${stageDir}`,
        )
      }

      if (pruned.length > 0) {
        consola.info(
          `Pruned ${pruned.length} obsolete ${channel} version(s): ${pruned.map((p) => p.version).join(', ')}`,
        )
      }
    } finally {
      await rm(workDir, { recursive: true, force: true })
    }
  },
})

if (import.meta.main) {
  await runCliCommand(linuxRepoCommand)
}
