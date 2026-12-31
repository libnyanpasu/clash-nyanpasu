import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
} from 'node:fs/promises'
import * as path from 'node:path'
import { z } from 'zod'
import { prepareInstaller } from '../prepare/installer.ts'
import { normalizeArch } from '../prepare/platform.ts'
import { resolveVCRedist } from '../prepare/vc-redist.ts'
import { defineCommand } from '../shared/cli.ts'
import { execInherit } from '../shared/command.ts'
import { pathExists } from '../shared/path-exists.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { signCoreCompat } from './sign-core-compat.ts'
import { signFile } from './sign-nightly-updater.ts'

const bundleType = z.enum(['standard', 'fixed-webview', 'both'])
type Variant = Exclude<z.infer<typeof bundleType>, 'both'>

export function candidateName(
  product: string,
  version: string,
  arch: string,
  variant: Variant,
  updater: boolean,
) {
  return `${product}_${version}_candidate-${variant}-${arch}-setup.${updater ? 'nsis.zip' : 'exe'}`
}

export function packArgs(
  tools: { target: string; stub: string; bootstrapper: string },
  appDir: string,
  out: string,
  variant: Variant,
  updater: boolean,
) {
  const fixed = variant === 'fixed-webview'
  return [
    'pack',
    '--from-tauri',
    'tauri.conf.json',
    '-c',
    'tauri.windows.conf.json',
    '-c',
    'tauri.nightly.conf.json',
    '-c',
    'overrides/nyanpasu-installer.conf.json',
    '--installer-config',
    'installer.toml',
    '--target',
    tools.target,
    '--app-dir',
    appDir,
    '--stub',
    tools.stub,
    '--out',
    out,
    '--vc-redist',
    fixed && !updater ? 'embed' : 'download',
    ...(fixed
      ? ['-c', 'overrides/fixed-webview2.conf.json', '--webview2', 'fixed']
      : ['--webview2', 'embed', '--webview2-bootstrapper', tools.bootstrapper]),
    ...(updater ? ['--updater-zip'] : []),
  ]
}

export const bundleWindowsCommand = defineCommand({
  name: 'release bundle-windows',
  summary: 'Pack isolated Windows candidates from a prepared Nightly build',
  options: {
    arch: {
      type: 'string',
      description: 'Windows target architecture (x86_64 or aarch64)',
    },
    'app-dir': {
      type: 'string',
      description: 'Directory containing the compiled application',
    },
    'bundle-type': {
      type: 'string',
      default: 'standard',
      description: 'standard, fixed-webview or both',
    },
    'signed-updater': {
      type: 'boolean',
      default: false,
      description:
        'Create signed test feed archives instead of standalone installers',
    },
  },
  envDocs: [
    {
      name: 'TAURI_SIGNING_PRIVATE_KEY',
      description: 'Required for --signed-updater',
    },
    {
      name: 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
      description: 'Updater signing key password',
    },
  ],
  async run({ options, env, stdout }) {
    if (!options.arch || !options['app-dir']) {
      throw new Error('Both --arch and --app-dir are required')
    }
    const arch = normalizeArch(options.arch)
    const appDir = path.resolve(options['app-dir'])
    const selected = bundleType.parse(options['bundle-type'])
    const variants: Variant[] =
      selected === 'both' ? ['standard', 'fixed-webview'] : [selected]
    const updater = options['signed-updater']
    if (updater && !env.TAURI_SIGNING_PRIVATE_KEY) {
      throw new Error(
        'TAURI_SIGNING_PRIVATE_KEY is required for --signed-updater',
      )
    }

    const tauri = path.join(WORKSPACE_ROOT, 'backend/tauri')
    const nightly = JSON.parse(
      await readFile(path.join(tauri, 'tauri.nightly.conf.json'), 'utf8'),
    )
    const { version } = JSON.parse(
      await readFile(path.join(WORKSPACE_ROOT, 'package.json'), 'utf8'),
    )
    if (!version.startsWith(`${nightly.version}-alpha+`)) {
      throw new Error(
        'Run pnpm run ops release prepare-nightly --nsis before building',
      )
    }

    const tools = await prepareInstaller(WORKSPACE_ROOT, arch)
    const output = path.join(
      tauri,
      'tmp',
      updater ? 'installer-updaters' : 'installer-candidates',
      arch,
    )
    await mkdir(output, { recursive: true })
    const stage = await mkdtemp(path.join(tauri, 'tmp/pack-'))
    try {
      // Work on a private copy even if Tauri left the Cargo binary name in place.
      const main = `${nightly.mainBinaryName}.exe`
      const source = path.join(appDir, main)
      await copyFile(
        (await pathExists(source))
          ? source
          : path.join(appDir, 'clash-nyanpasu.exe'),
        path.join(stage, main),
      )
      if (variants.includes('fixed-webview') && !updater) {
        const outputDir = path.join(tauri, 'tmp/vc-redist')
        const { file } = await resolveVCRedist({
          outputDir,
          tempRoot: stage,
          arch,
        })
        await copyFile(path.join(outputDir, file), path.join(stage, file))
      }

      for (const variant of variants) {
        const out = path.join(stage, variant)
        await execInherit(tools.bundler, {
          cwd: tauri,
          args: packArgs(tools, stage, out, variant, updater),
          clearEnv: true,
          env: { TEMP: stage, TMP: stage, TMPDIR: stage },
        })
        const extension = updater ? 'nsis.zip' : 'exe'
        const name = `${nightly.productName}_${nightly.version}_${arch}-setup.${extension}`
        const destination = candidateName(
          nightly.productName,
          nightly.version,
          arch,
          variant,
          updater,
        )
        const file = path.join(out, destination)
        await rename(path.join(out, name), file)
        if (updater) {
          // Sign the final archive name and bytes, never the public NSIS tree.
          await signFile(file, version)
          await signCoreCompat([file], version, ['nightly'])
        }
        for (const suffix of updater
          ? ['.sig', '.core-compat.json', '']
          : ['']) {
          await rename(file + suffix, path.join(output, destination + suffix))
        }
        stdout(path.join(output, destination))
      }
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  },
})
