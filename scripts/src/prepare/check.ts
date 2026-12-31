import * as path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import figlet from 'figlet'
import { runCommand } from '../shared/command.ts'
import { colorize, consola } from '../shared/logger.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { getNyanpasuServiceInfo } from './binaries.ts'
import { prepareCliSidecarAndCompletions, type CliBuildProfile } from './cli.ts'
import { getEnableLoopbackInfo } from './enable-loopback.ts'
import { resolveFixedWebview } from './fixed-webview.ts'
import { prepareInstaller } from './installer.ts'
import { mapArch, normalizeArch, normalizePlatform } from './platform.ts'
import {
  formatProgressSize,
  formatResolveInfo,
  formatSpeed,
  ProgressRenderer,
} from './progress.ts'
import {
  resolveEnableLoopback,
  resolveEnableLoopbackBootstrapper,
  resolveSidecar,
  resolveWintun,
} from './resources.ts'
import type { DownloadProgress, ResolveInfo } from './types.ts'
import { resolveVCRedist } from './vc-redist.ts'
import { normalizeVersion } from './versions.ts'

interface CheckArgs {
  force?: boolean
  arch?: string
  'sidecar-host'?: string
  'cli-profile'?: string
  nsis?: boolean
  only?: string
}

export interface TaskRunContext {
  onProgress?: (progress: DownloadProgress) => void
}

export interface Task {
  name: string
  version?: string
  func: (context: TaskRunContext) => Promise<ResolveInfo>
  retry: number
  winOnly?: boolean
  nsisOnly?: boolean
  explicitOnly?: boolean
}

export interface RunTaskOptions {
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  onFatal?: (taskName: string, err: unknown) => never
}

const RETRY_BASE_DELAY_MS = 2000
const RETRY_MAX_DELAY_MS = 30_000

export function computeRetryDelayMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  const cap = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** attempt)
  return Math.round(cap * (0.5 + random() * 0.5))
}

interface ManifestTask {
  name: string
  resource: string
  output: string
}

export function manifestTasks(
  dirs: { sidecarDir: string; resourcesDir: string },
  sidecarHost: string,
): ManifestTask[] {
  const suffix = sidecarHost.includes('windows') ? '.exe' : ''
  const cores = ['mihomo', 'clash-rs', 'meow']
  return [
    ...cores.map((name) => ({
      name,
      resource: name,
      output: path.join(dirs.sidecarDir, `${name}-${sidecarHost}${suffix}`),
    })),
    {
      name: 'mmdb',
      resource: 'country_mmdb',
      output: path.join(dirs.resourcesDir, 'Country.mmdb'),
    },
    {
      name: 'geoip',
      resource: 'geoip',
      output: path.join(dirs.resourcesDir, 'geoip.dat'),
    },
    {
      name: 'geosite',
      resource: 'geosite',
      output: path.join(dirs.resourcesDir, 'geosite.dat'),
    },
  ]
}

export function manifestCommand(
  tasks: readonly (Task | ManifestTask)[],
  rustHost: string,
  platform: string,
  arch: string,
  force = false,
): string[] | undefined {
  const assets = tasks.filter((task) => 'resource' in task)
  if (!assets.length) return undefined
  return [
    'run',
    '--locked',
    '--manifest-path',
    'backend/Cargo.toml',
    '--target',
    rustHost,
    '-p',
    'nyanpasu-updater',
    '--features',
    'prepare-cli',
    '--bin',
    'nyanpasu-manifest-prepare',
    '--',
    '--platform',
    mapArch(platform, arch),
    '--cache',
    path.join(WORKSPACE_ROOT, 'backend/tauri/tmp/manifest/catalog.json'),
    ...(force ? ['--force'] : []),
    ...assets.flatMap(({ resource, output }) => [
      '--asset',
      `${resource}=${output}`,
    ]),
  ]
}

export function filterTasks<
  T extends Pick<Task, 'name' | 'winOnly' | 'nsisOnly' | 'explicitOnly'>,
>(
  tasks: readonly T[],
  options: {
    platform: string
    nsis?: boolean
    only?: string
  },
): T[] {
  let active = tasks.filter(
    (task) => !task.winOnly || options.platform === 'win32',
  )
  if (options.only) {
    const requested = new Set(
      options.only
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
    )
    const knownNames = new Set(tasks.map((task) => task.name))
    const unknown = [...requested].filter((name) => !knownNames.has(name))
    if (unknown.length > 0) {
      throw new Error(
        `unknown --only task(s): ${unknown.join(', ')} (available: ${[...knownNames].join(', ')})`,
      )
    }
    active = active.filter((task) => requested.has(task.name))
  } else {
    active = active.filter(
      (task) => (!task.nsisOnly || Boolean(options.nsis)) && !task.explicitOnly,
    )
  }
  return active
}

export async function runTask(
  queue: Task[],
  progress: ProgressRenderer,
  options: RunTaskOptions = {},
): Promise<void> {
  const sleep = options.sleep ?? ((ms: number) => delay(ms))
  const random = options.random ?? Math.random
  const onFatal =
    options.onFatal ??
    ((taskName: string, err: unknown): never => {
      consola.fatal(`task::${taskName} failed`, err)
      process.exit(1)
    })

  const task = queue.shift()
  if (!task) return

  for (let attempt = 0; attempt < task.retry; attempt++) {
    const isLastAttempt = attempt === task.retry - 1
    try {
      progress.update(
        task.name,
        'Pulling',
        task.version ? { version: task.version } : {},
      )
      const info = await task.func({
        onProgress: (download) => {
          progress.update(task.name, 'Pulling', {
            version: normalizeVersion(download.version) ?? task.version,
            size: formatProgressSize(download.downloaded, download.total),
            speed: formatSpeed(download.speed),
          })
        },
      })
      progress.update(task.name, 'Done', formatResolveInfo(info))
      break
    } catch (err) {
      if (isLastAttempt) {
        progress.update(task.name, 'Failed')
        progress.finish()
        onFatal(task.name, err)
      }
      const waitMs = computeRetryDelayMs(attempt, random)
      progress.update(task.name, 'Retrying', {
        note: `${attempt + 1}/${task.retry} (${(waitMs / 1000).toFixed(1)}s)`,
        version: task.version,
      })
      await sleep(waitMs)
    }
  }

  return runTask(queue, progress, options)
}

async function resolveRustHost(): Promise<string | undefined> {
  const { stdout } = await runCommand('rustc', { args: ['-vV'] })
  const output = stdout.toString('utf8')
  return output.match(/host: (.+)/)?.[1]?.trim()
}

async function main(
  args = parseArgs({
    options: {
      force: { type: 'boolean' },
      arch: { type: 'string' },
      'sidecar-host': { type: 'string' },
      'cli-profile': { type: 'string' },
      nsis: { type: 'boolean' },
      only: { type: 'string' },
    },
    strict: false,
  }).values as CheckArgs,
): Promise<void> {
  const force = args.force
  const arch = normalizeArch(args.arch ?? process.arch)
  const platform = normalizePlatform(process.platform)
  const debug = process.env['LOG_LEVEL'] !== undefined
  const debugLog = (message: string) => {
    if (debug) consola.debug(message)
  }

  // Packaging prebuilt Windows inputs also works on hosts without rustc.
  const installer: Task = {
    name: 'nyanpasu-installer',
    func: ({ onProgress }) =>
      prepareInstaller(WORKSPACE_ROOT, arch, { force, onProgress }),
    retry: 3,
    explicitOnly: true,
  }
  if (args.only?.trim() === installer.name) {
    return runDownloads([installer], debug)
  }
  const rustHost = await resolveRustHost()
  const sidecarHost = args['sidecar-host'] ?? rustHost
  if (!sidecarHost || !rustHost) {
    consola.fatal(colorize`{red.bold SIDECAR_HOST} not found`)
    process.exit(1)
  }
  const cliProfile: CliBuildProfile =
    args['cli-profile'] === 'dev' ? 'dev' : 'release'

  debugLog(colorize`sidecar-host {yellow ${sidecarHost}}`)
  debugLog(colorize`platform {yellow ${platform}}`)
  debugLog(colorize`arch {yellow ${arch}}`)

  const resourceContext = {
    resourcesDir: path.join(WORKSPACE_ROOT, 'backend/tauri/resources'),
    sidecarDir: path.join(WORKSPACE_ROOT, 'backend/tauri/sidecar'),
    tempRoot: path.join(WORKSPACE_ROOT, 'node_modules/.verge'),
    platform,
    arch,
    debugLog,
  }
  const tasks: (Task | ManifestTask)[] = [
    ...manifestTasks(resourceContext, sidecarHost),
    {
      name: 'wintun',
      func: ({ onProgress }) =>
        resolveWintun(resourceContext, force ?? false, onProgress),
      retry: 5,
      winOnly: true,
    },
    {
      name: 'vc-redist',
      func: ({ onProgress }) =>
        resolveVCRedist(
          {
            outputDir: path.join(WORKSPACE_ROOT, 'backend/tauri/tmp/vc-redist'),
            tempRoot: resourceContext.tempRoot,
            arch,
          },
          { force, onProgress },
        ),
      retry: 5,
      winOnly: true,
      nsisOnly: true,
    },
    {
      name: 'fixed-webview',
      func: ({ onProgress }) =>
        resolveFixedWebview(
          {
            outputDir: path.join(WORKSPACE_ROOT, 'backend/tauri/WebView2'),
            tempRoot: resourceContext.tempRoot,
            stampPath: path.join(
              WORKSPACE_ROOT,
              'backend/tauri/tmp/fixed-webview.version',
            ),
            arch,
          },
          { force, onProgress },
        ),
      retry: 5,
      winOnly: true,
      explicitOnly: true,
    },
    installer,
    {
      name: 'nyanpasu-service',
      func: ({ onProgress }) =>
        resolveSidecar(
          resourceContext,
          getNyanpasuServiceInfo(WORKSPACE_ROOT, sidecarHost, debugLog),
          {
            force,
            onProgress,
          },
        ),
      retry: 5,
    },
    {
      name: 'nyanpasu-cli',
      func: () =>
        prepareCliSidecarAndCompletions({
          workspaceRoot: WORKSPACE_ROOT,
          sidecarDir: resourceContext.sidecarDir,
          completionsDir: path.join(
            WORKSPACE_ROOT,
            'backend/tauri/completions',
          ),
          sidecarHost,
          rustHost,
          profile: cliProfile,
          prebuiltBinaryPath:
            process.env['NYANPASU_PREPARE_CLI_BIN'] || undefined,
          platform: process.platform,
          debugLog,
        }),
      retry: 1,
    },
    {
      name: 'enableLoopback',
      func: ({ onProgress }) =>
        resolveEnableLoopback(
          resourceContext,
          getEnableLoopbackInfo(WORKSPACE_ROOT, arch),
          { force, onProgress },
        ),
      retry: 5,
      winOnly: true,
    },
    {
      name: 'enableLoopbackBootstrapper',
      func: ({ onProgress }) =>
        resolveEnableLoopbackBootstrapper(
          resourceContext,
          getEnableLoopbackInfo(WORKSPACE_ROOT, arch),
          { force, onProgress },
        ),
      retry: 5,
      winOnly: true,
    },
  ]

  const selected = filterTasks(tasks, {
    platform,
    nsis: args.nsis,
    only: args.only,
  })
  const command = manifestCommand(selected, rustHost, platform, arch, force)
  if (command) {
    if (
      process.env['CI'] &&
      sidecarHost === rustHost &&
      arch === normalizeArch(process.arch)
    ) {
      command.push('--probe')
    }
    const result = await runCommand('cargo', {
      args: command,
      cwd: WORKSPACE_ROOT,
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (!result.success) throw new Error('Signed resource preparation failed')
  }
  const activeTasks = selected.filter((task) => 'func' in task)
  await runDownloads(activeTasks, debug)
}

async function runDownloads(activeTasks: Task[], debug: boolean) {
  if (!activeTasks.length) return
  const progress = new ProgressRenderer(
    activeTasks.map((task) => task.name),
    consola,
    process.stdout.isTTY && !process.env['CI'] && !debug,
    (text) => process.stdout.write(text),
  )
  progress.start()

  const concurrency = Math.ceil(navigator.hardwareConcurrency / 2) || 2
  const queue = [...activeTasks]
  await Promise.all(
    Array.from({ length: concurrency }, () => runTask(queue, progress)),
  )
  progress.finish()

  console.log(figlet.textSync('Clash Nyanpasu', { whitespaceBreak: true }))
  consola.success('all resources download finished\n')
  consola.log('  next command:\n')
  consola.log('    pnpm dev - development')
  consola.log('    pnpm dev:diff - deadlock development (recommend)')
}

if (import.meta.main) await main()
