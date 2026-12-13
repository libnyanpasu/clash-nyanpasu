import { readFile } from 'node:fs/promises'
import * as path from 'node:path'
import { parseArgs } from 'node:util'
import figlet from 'figlet'
import { runCommand } from '../shared/command.ts'
import { colorize, consola } from '../shared/logger.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { createBinaryResolvers } from './binaries.ts'
import { prepareCliSidecarAndCompletions, type CliBuildProfile } from './cli.ts'
import { getEnableLoopbackInfo } from './enable-loopback.ts'
import { normalizeArch, normalizePlatform } from './platform.ts'
import {
  formatProgressSize,
  formatResolveInfo,
  formatSpeed,
  ProgressRenderer,
} from './progress.ts'
import {
  resolveEnableLoopback,
  resolveEnableLoopbackBootstrapper,
  resolveResource,
  resolveSidecar,
  resolveWintun,
} from './resources.ts'
import type { DownloadProgress, ResolveInfo, VersionManifest } from './types.ts'
import { resolveVCRedist } from './vc-redist.ts'
import { normalizeVersion } from './versions.ts'

interface CheckArgs {
  force?: boolean
  arch?: string
  'sidecar-host'?: string
  'cli-profile'?: string
}

interface Task {
  name: string
  version?: string
  func: (
    onProgress?: (progress: DownloadProgress) => void,
  ) => Promise<ResolveInfo>
  retry: number
  winOnly?: boolean
}

async function runTask(
  queue: Task[],
  progress: ProgressRenderer,
): Promise<void> {
  const task = queue.shift()
  if (!task) return

  for (let attempt = 0; attempt < task.retry; attempt++) {
    try {
      progress.update(
        task.name,
        'Pulling',
        task.version ? { version: task.version } : {},
      )
      const info = await task.func((download) => {
        progress.update(task.name, 'Pulling', {
          version: normalizeVersion(download.version) ?? task.version,
          size: formatProgressSize(download.downloaded, download.total),
          speed: formatSpeed(download.speed),
        })
      })
      progress.update(task.name, 'Done', formatResolveInfo(info))
      break
    } catch (err) {
      if (attempt === task.retry - 1) {
        progress.update(task.name, 'Failed')
        progress.finish()
        consola.fatal(`task::${task.name} failed`, err)
        process.exit(1)
      }
      progress.update(task.name, 'Retrying', {
        note: `${attempt + 1}/${task.retry}`,
        version: task.version,
      })
    }
  }

  return runTask(queue, progress)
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
    },
    strict: false,
  }).values as CheckArgs,
): Promise<void> {
  const force = args.force
  const arch = args.arch ?? normalizeArch(process.arch)
  const platform = normalizePlatform(process.platform)
  const debug = process.env['LOG_LEVEL'] !== undefined
  const debugLog = (message: string) => {
    if (debug) consola.debug(message)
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

  const versionManifest = JSON.parse(
    await readFile(path.join(WORKSPACE_ROOT, 'manifest/version.json'), 'utf8'),
  ) as VersionManifest
  const binary = createBinaryResolvers({
    versionManifest,
    sidecarHost,
    platform,
    arch,
    workspaceRoot: WORKSPACE_ROOT,
    debugLog,
  })
  const resourceContext = {
    resourcesDir: path.join(WORKSPACE_ROOT, 'backend/tauri/resources'),
    sidecarDir: path.join(WORKSPACE_ROOT, 'backend/tauri/sidecar'),
    tempRoot: path.join(WORKSPACE_ROOT, 'node_modules/.verge'),
    platform,
    arch,
    debugLog,
  }
  const tasks: Task[] = [
    {
      name: 'mihomo',
      version: versionManifest.latest.mihomo,
      func: (onProgress) =>
        resolveSidecar(resourceContext, binary.mihomo(), { force, onProgress }),
      retry: 5,
    },
    {
      name: 'mihomo-alpha',
      func: (onProgress) =>
        resolveSidecar(resourceContext, binary.mihomoAlpha(), {
          force,
          onProgress,
        }),
      retry: 5,
    },
    {
      name: 'clash-rs',
      version: versionManifest.latest.clash_rs,
      func: (onProgress) =>
        resolveSidecar(resourceContext, binary.clashRs(), {
          force,
          onProgress,
        }),
      retry: 5,
    },
    {
      name: 'clash-rs-alpha',
      func: (onProgress) =>
        resolveSidecar(resourceContext, binary.clashRsAlpha(), {
          force,
          onProgress,
        }),
      retry: 5,
    },
    {
      name: 'meow',
      version: versionManifest.latest.meow,
      func: (onProgress) =>
        resolveSidecar(resourceContext, binary.meow(), { force, onProgress }),
      retry: 5,
    },
    {
      name: 'meow-alpha',
      version: versionManifest.latest.meow_alpha,
      func: (onProgress) =>
        resolveSidecar(resourceContext, binary.meowAlpha(), {
          force,
          onProgress,
        }),
      retry: 5,
    },
    {
      name: 'wintun',
      func: (onProgress) =>
        resolveWintun(resourceContext, force ?? false, onProgress),
      retry: 5,
      winOnly: true,
    },
    {
      name: 'vc-redist',
      func: (onProgress) =>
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
    },
    {
      name: 'nyanpasu-service',
      func: (onProgress) =>
        resolveSidecar(resourceContext, binary.nyanpasuService(), {
          force,
          onProgress,
        }),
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
      name: 'mmdb',
      func: (onProgress) =>
        resolveResource(
          resourceContext,
          {
            file: 'Country.mmdb',
            downloadURL:
              'https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/country.mmdb',
          },
          { force, onProgress },
        ),
      retry: 5,
    },
    {
      name: 'geoip',
      func: (onProgress) =>
        resolveResource(
          resourceContext,
          {
            file: 'geoip.dat',
            downloadURL:
              'https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geoip.dat',
          },
          { force, onProgress },
        ),
      retry: 5,
    },
    {
      name: 'geosite',
      func: (onProgress) =>
        resolveResource(
          resourceContext,
          {
            file: 'geosite.dat',
            downloadURL:
              'https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geosite.dat',
          },
          { force, onProgress },
        ),
      retry: 5,
    },
    {
      name: 'enableLoopback',
      func: (onProgress) =>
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
      func: (onProgress) =>
        resolveEnableLoopbackBootstrapper(
          resourceContext,
          getEnableLoopbackInfo(WORKSPACE_ROOT, arch),
          { force, onProgress },
        ),
      retry: 5,
      winOnly: true,
    },
  ]

  const activeTasks = tasks.filter(
    (task) => !task.winOnly || platform === 'win32',
  )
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
