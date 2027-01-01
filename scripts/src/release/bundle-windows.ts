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
import { policyChannels, signCoreCompat } from './sign-core-compat.ts'
import { signFile } from './sign-nightly-updater.ts'

const bundleType = z.enum(['standard', 'fixed-webview', 'both'])
type Variant = Exclude<z.infer<typeof bundleType>, 'both'>

export async function writeTestFeed(artifacts: string, version: string) {
  const assets = await Promise.all(
    (await readdir(artifacts)).map(async (name) => ({
      name,
      browser_download_url: name,
      digest: name.endsWith('-updater.zip')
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
export function verifyWindowsClient(
  exe: Buffer,
  target: string,
  version: string,
  commit: string,
  testSha256?: string,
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
  if (!testSha256) return

  const endpoint = `https://updates.test/update-nightly.json?app=${version}&commit=${commit}&target=${target}`
  if (!exe.includes(endpoint)) {
    throw new Error(
      `Expected isolated test client ${version} (${target}, ${commit})`,
    )
  }
  if (
    createHash('sha256').update(exe).digest('hex') !== testSha256.toLowerCase()
  ) {
    throw new Error('Application SHA-256 differs from the compiled test client')
  }
}

export async function stageWindowsBundles(
  output: string,
  pack: (stage: string, artifacts: string) => Promise<void>,
) {
  if (await pathExists(output))
    throw new Error(`Windows output already exists: ${output}`)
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

export function packArgs(
  tools: { target: string; stub: string; bootstrapper: string },
  appDir: string,
  out: string,
  variant: Variant,
  updater: boolean,
  nightly: boolean,
) {
  const fixed = variant === 'fixed-webview'
  return [
    'pack',
    '--from-tauri',
    'tauri.conf.json',
    '-c',
    'tauri.windows.conf.json',
    ...(nightly ? ['-c', 'tauri.nightly.conf.json'] : []),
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
  summary:
    'Pack Windows installers and signed updates from one application build',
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
    nightly: {
      type: 'boolean',
      default: false,
      description: 'Use the prepared Nightly configuration',
    },
    'test-feed': {
      type: 'boolean',
      default: false,
      description:
        'Create an isolated Nightly test feed instead of public packages',
    },
    'app-sha256': {
      type: 'string',
      description:
        'SHA-256 recorded immediately after compiling the isolated test client (required for --test-feed)',
    },
  },
  envDocs: [
    {
      name: 'TAURI_SIGNING_PRIVATE_KEY',
      description: 'Required for signing Windows updates and core policies',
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
    const testFeed = options['test-feed']
    const nightly = options.nightly
    if (!env.TAURI_SIGNING_PRIVATE_KEY) {
      throw new CliUsageError(
        'TAURI_SIGNING_PRIVATE_KEY is required for updater signing',
      )
    }
    const digest = options['app-sha256']
    if (testFeed && (!nightly || !digest || !/^[a-f0-9]{64}$/i.test(digest)))
      throw new CliUsageError('--test-feed requires --nightly and --app-sha256')
    if (!testFeed && digest)
      throw new CliUsageError('--app-sha256 requires --test-feed')

    const tauri = path.join(WORKSPACE_ROOT, 'backend/tauri')
    const configFile = nightly ? 'tauri.nightly.conf.json' : 'tauri.conf.json'
    const config = JSON.parse(
      await readFile(path.join(tauri, configFile), 'utf8'),
    )
    const { version } = JSON.parse(
      await readFile(path.join(WORKSPACE_ROOT, 'package.json'), 'utf8'),
    )
    const commit = nightly
      ? await execText('git', {
          args: ['rev-parse', 'HEAD'],
          cwd: WORKSPACE_ROOT,
        })
      : ''
    if (version !== config.version) {
      throw new Error(
        `Expected package version ${config.version} for ${configFile}, got ${version}`,
      )
    }
    if (nightly && !version.endsWith(`-alpha+${commit.slice(0, 7)}`)) {
      throw new Error(
        `Nightly version ${version} does not match commit ${commit}`,
      )
    }

    const tools = await prepareInstaller(WORKSPACE_ROOT, arch)
    const output = path.join(
      tauri,
      'tmp',
      testFeed ? 'installer-updaters' : 'installers',
      version,
      arch,
    )
    await stageWindowsBundles(output, async (stage, artifacts) => {
      const temp = path.join(stage, 'tmp')
      await mkdir(temp)
      // Work on a private copy even if Tauri left the Cargo binary name in place.
      const main = `${config.mainBinaryName}.exe`
      const source = path.join(appDir, main)
      await copyFile(
        (await pathExists(source))
          ? source
          : path.join(appDir, 'clash-nyanpasu.exe'),
        path.join(stage, main),
      )
      verifyWindowsClient(
        await readFile(path.join(stage, main)),
        tools.target,
        version,
        commit,
        digest,
      )
      if (variants.includes('fixed-webview') && !testFeed) {
        const outputDir = path.join(tauri, 'tmp/vc-redist')
        const { file } = await resolveVCRedist({
          outputDir,
          tempRoot: stage,
          arch,
        })
        await copyFile(path.join(outputDir, file), path.join(stage, file))
      }

      const context = { cwd: WORKSPACE_ROOT, env }
      for (const variant of variants) {
        const fixed = variant === 'fixed-webview'
        const dest = testFeed ? artifacts : path.join(artifacts, variant)
        if (!testFeed) await mkdir(dest)
        const prefix = `Clash.Nyanpasu_${version}_${fixed ? 'fixed-webview-' : ''}${arch}`
        const pack = async (updater: boolean) => {
          const out = path.join(stage, variant, updater ? 'update' : 'offline')
          await execInherit(tools.bundler, {
            cwd: tauri,
            args: packArgs(tools, stage, out, variant, updater, nightly),
            clearEnv: true,
            env: { TEMP: temp, TMP: temp, TMPDIR: temp },
          })
          // rc.1 emits these private names for its v1-compatible ZIP and PE.
          return path.join(
            out,
            `${config.productName}_${version}_${arch}-setup`,
          )
        }

        // Standard setup and updater share the same PE. Only the fixed
        // standalone installer needs a second pack with an offline CRT.
        const update = await pack(true)
        if (!testFeed) {
          const setup = fixed ? await pack(false) : update
          await rename(
            `${setup}.exe`,
            path.join(dest, `${prefix}-installer.exe`),
          )
        }
        const archive = path.join(dest, `${prefix}-updater.zip`)
        await rename(`${update}.nsis.zip`, archive)
        await signFile(archive, version, context)
        await signCoreCompat(
          [archive],
          version,
          policyChannels(version, nightly),
          context,
        )
      }
      if (testFeed) await writeTestFeed(artifacts, version)
    })
    stdout(output)
  },
})
