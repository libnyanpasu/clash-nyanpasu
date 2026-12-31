import { createHash } from 'node:crypto'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import * as path from 'node:path'
import { z } from 'zod'
import { sha256File } from '../prepare/download.ts'
import { prepareInstaller } from '../prepare/installer.ts'
import { normalizeArch } from '../prepare/platform.ts'
import { resolveVCRedist } from '../prepare/vc-redist.ts'
import { CliUsageError, defineCommand } from '../shared/cli.ts'
import { execInherit, execText } from '../shared/command.ts'
import { pathExists } from '../shared/path-exists.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { collectUpdaterPlatforms } from '../updater/updater-platforms.ts'
import { signCoreCompat } from './sign-core-compat.ts'
import { signFile } from './sign-nightly-updater.ts'

const bundleType = z.enum(['standard', 'fixed-webview', 'both'])
type Variant = Exclude<z.infer<typeof bundleType>, 'both'>

export async function writeTestFeed(artifacts: string, version: string) {
  const assets = await Promise.all(
    (await readdir(artifacts)).map(async (name) => ({
      name,
      browser_download_url: name,
      digest: name.endsWith('.nsis.zip')
        ? `sha256:${await sha256File(path.join(artifacts, name))}`
        : undefined,
    })),
  )
  const platforms = await collectUpdaterPlatforms(
    assets,
    (name) => readFile(path.join(artifacts, name), 'utf8'),
    version,
    'nightly',
  )
  for (const platform of Object.values(platforms)) {
    platform.url = `https://updates.test/${encodeURIComponent(platform.url)}`
  }
  await writeFile(
    path.join(artifacts, 'update-nightly.json'),
    JSON.stringify({
      name: `v${version}`,
      pub_date: new Date().toISOString(),
      platforms,
    }),
  )
}

// The isolated client embeds this endpoint using its compile-time Rust values.
// A public Nightly client must never become an isolated test update.
export function verifyTestClient(
  exe: Buffer,
  target: string,
  version: string,
  commit: string,
  sha256: string,
) {
  const pe = exe.length >= 64 ? exe.readUInt32LE(0x3c) : 0
  if (
    pe < 64 ||
    pe + 6 > exe.length ||
    exe.readUInt16LE(0) !== 0x5a4d ||
    exe.readUInt32LE(pe) !== 0x4550 ||
    exe.readUInt16LE(pe + 4) !==
      (target === 'x86_64-pc-windows-msvc' ? 0x8664 : 0xaa64)
  ) {
    throw new Error(`Expected a Windows PE executable for ${target}`)
  }
  const endpoint = `https://updates.test/update-nightly.json?app=${version}&commit=${commit}&target=${target}`
  if (!exe.includes(endpoint)) {
    throw new Error(
      `Expected isolated test client ${version} (${target}, ${commit})`,
    )
  }
  if (createHash('sha256').update(exe).digest('hex') !== sha256.toLowerCase()) {
    throw new Error('Application SHA-256 differs from the compiled test client')
  }
}

export async function stageCandidates(
  output: string,
  pack: (stage: string, artifacts: string) => Promise<void>,
) {
  if (await pathExists(output))
    throw new Error(`Candidate output already exists: ${output}`)
  const parent = path.dirname(output)
  await mkdir(parent, { recursive: true })
  const stage = await mkdtemp(path.join(parent, 'pack-'))
  try {
    const artifacts = path.join(stage, 'artifacts')
    await mkdir(artifacts)
    await pack(stage, artifacts)
    // Expose both variants, archives and signatures in a single rename.
    await rename(artifacts, output)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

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
    'app-sha256': {
      type: 'string',
      description:
        'SHA-256 recorded immediately after compiling the isolated test client (required for --signed-updater)',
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
      throw new CliUsageError('Both --arch and --app-dir are required')
    }
    const arch = normalizeArch(options.arch)
    const appDir = path.resolve(options['app-dir'])
    if (arch !== 'x64' && arch !== 'arm64')
      throw new CliUsageError('Expected --arch x86_64 or aarch64')
    const choice = bundleType.safeParse(options['bundle-type'])
    if (!choice.success)
      throw new CliUsageError(
        'Expected --bundle-type standard, fixed-webview or both',
      )
    const selected = choice.data
    const variants: Variant[] =
      selected === 'both' ? ['standard', 'fixed-webview'] : [selected]
    const updater = options['signed-updater']
    if (updater && !env.TAURI_SIGNING_PRIVATE_KEY) {
      throw new CliUsageError(
        'TAURI_SIGNING_PRIVATE_KEY is required for --signed-updater',
      )
    }
    const digest = options['app-sha256']
    if (updater && (!digest || !/^[a-f0-9]{64}$/i.test(digest)))
      throw new CliUsageError('--signed-updater requires --app-sha256')

    const tauri = path.join(WORKSPACE_ROOT, 'backend/tauri')
    const nightly = JSON.parse(
      await readFile(path.join(tauri, 'tauri.nightly.conf.json'), 'utf8'),
    )
    const { version } = JSON.parse(
      await readFile(path.join(WORKSPACE_ROOT, 'package.json'), 'utf8'),
    )
    const commit = await execText('git', {
      args: ['rev-parse', 'HEAD'],
      cwd: WORKSPACE_ROOT,
    })
    if (
      !/^\d+\.\d+\.\d+$/.test(nightly.version) ||
      version !== `${nightly.version}-alpha+${commit.slice(0, 7)}`
    ) {
      throw new Error(
        'Run pnpm run ops release prepare-nightly --nsis before building',
      )
    }

    const tools = await prepareInstaller(WORKSPACE_ROOT, arch)
    const output = path.join(
      tauri,
      'tmp',
      updater ? 'installer-updaters' : 'installer-candidates',
      version,
      arch,
    )
    await stageCandidates(output, async (stage, artifacts) => {
      const temp = path.join(stage, 'tmp')
      await mkdir(temp)
      // Work on a private copy even if Tauri left the Cargo binary name in place.
      const main = `${nightly.mainBinaryName}.exe`
      const source = path.join(appDir, main)
      await copyFile(
        (await pathExists(source))
          ? source
          : path.join(appDir, 'clash-nyanpasu.exe'),
        path.join(stage, main),
      )
      if (updater && digest) {
        verifyTestClient(
          await readFile(path.join(stage, main)),
          tools.target,
          version,
          commit,
          digest,
        )
      }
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
          env: { TEMP: temp, TMP: temp, TMPDIR: temp },
        })
        const extension = updater ? 'nsis.zip' : 'exe'
        const name = `${nightly.productName}_${nightly.version}_${arch}-setup.${extension}`
        const destination = candidateName(
          nightly.productName,
          version,
          arch,
          variant,
          updater,
        )
        const file = path.join(artifacts, destination)
        await rename(path.join(out, name), file)
        if (updater) {
          // Sign the final archive name and bytes, never the public NSIS tree.
          const context = { cwd: WORKSPACE_ROOT, env }
          await signFile(file, version, context)
          await signCoreCompat([file], version, ['nightly'], context)
        }
      }
      if (updater) await writeTestFeed(artifacts, version)
    })
    stdout(output)
  },
})
