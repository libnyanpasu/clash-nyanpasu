// Builds `nyanpasu-theme-wasm` into the gitignored `frontend/theme/wasm/`, the
// form of the theme generator that pages with no backend and frontend tests
// load.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineCommand, runCliCommand } from '../../shared/cli.ts'
import { execInherit, execText } from '../../shared/command.ts'
import { WORKSPACE_ROOT } from '../../shared/repo-paths.ts'

const CRATE = 'nyanpasu-theme-wasm'
const TARGET = 'wasm32-unknown-unknown'
const OUT_DIR = 'frontend/theme/wasm'
const MANIFEST = ['--manifest-path', 'backend/Cargo.toml']

/** The `wasm-bindgen` version the `Cargo.lock` text `lock` pins. */
export function wasmBindgenVersion(lock: string) {
  const version = /name = "wasm-bindgen"\r?\nversion = "([^"]+)"/.exec(lock)

  if (!version) {
    throw new Error('backend/Cargo.lock names no wasm-bindgen version')
  }

  return version[1]
}

/** The `wasm-bindgen` CLI of `version`, installed for this checkout. */
async function wasmBindgen(version: string, targetDirectory: string) {
  // CI caches this directory; see `.github/workflows/ci.yml`.
  const root = join(WORKSPACE_ROOT, 'node_modules/.cache/wasm-bindgen', version)
  const binary = join(
    root,
    'bin',
    process.platform === 'win32' ? 'wasm-bindgen.exe' : 'wasm-bindgen',
  )

  if (!existsSync(binary)) {
    await execInherit('cargo', {
      cwd: WORKSPACE_ROOT,
      args: [
        'install',
        'wasm-bindgen-cli',
        '--version',
        version,
        '--locked',
        '--root',
        root,
        // The default is under the temporary directory, which is memory-backed
        // and small on many Linux systems.
        '--target-dir',
        join(targetDirectory, 'wasm-bindgen-cli'),
      ],
    })
  }

  return binary
}

export const generateThemeWasmCommand = defineCommand({
  name: 'pnpm run ops gen theme-wasm',
  summary: 'Build the theme generator as WebAssembly',
  async run() {
    const metadata = await execText('cargo', {
      cwd: WORKSPACE_ROOT,
      args: ['metadata', '--no-deps', '--format-version', '1', ...MANIFEST],
    })
    const { target_directory: targetDirectory } = JSON.parse(metadata) as {
      target_directory: string
    }
    // The CLI must be the version of the library the module links.
    const lock = await readFile(
      join(WORKSPACE_ROOT, 'backend/Cargo.lock'),
      'utf8',
    )
    const bindgen = await wasmBindgen(wasmBindgenVersion(lock), targetDirectory)

    await execInherit('cargo', {
      cwd: WORKSPACE_ROOT,
      args: [
        'build',
        '-p',
        CRATE,
        '--target',
        TARGET,
        '--release',
        ...MANIFEST,
      ],
    })
    await execInherit(bindgen, {
      cwd: WORKSPACE_ROOT,
      args: [
        join(
          targetDirectory,
          TARGET,
          'release',
          `${CRATE.replaceAll('-', '_')}.wasm`,
        ),
        '--target',
        'web',
        '--out-dir',
        OUT_DIR,
      ],
    })
  },
})

if (import.meta.main) {
  await runCliCommand(generateThemeWasmCommand)
}
