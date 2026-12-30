import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import { CliUsageError, defineCommand, runCliCommand } from '../shared/cli.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

export const MOCK_BUILD_MARKER = '__nyanpasu_mock__'

const DEFAULT_DIST_DIR = join(WORKSPACE_ROOT, 'backend/tauri/tmp/dist')
const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs'])

export interface MockFreeDistScanResult {
  scannedScripts: number
  markerViolations: string[]
  wasmViolations: string[]
}

async function walkFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(fullPath)))
    } else if (entry.isFile()) {
      files.push(fullPath)
    }
  }
  return files
}

function isWasmAsset(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return lower.endsWith('.wasm') || lower.endsWith('.wasm.gz')
}

export async function scanProductionDist(
  distDir: string,
): Promise<MockFreeDistScanResult> {
  const info = await stat(distDir).catch(() => null)
  if (!info || !info.isDirectory()) {
    throw new CliUsageError(
      `Production dist directory not found: ${distDir}`,
      1,
    )
  }

  const allFiles = await walkFiles(distDir)
  let scannedScripts = 0
  const markerViolations: string[] = []
  const wasmViolations: string[] = []

  for (const filePath of allFiles) {
    const rel = relative(distDir, filePath).replaceAll('\\', '/')
    if (isWasmAsset(filePath)) {
      wasmViolations.push(rel)
      continue
    }
    const ext = extname(filePath).toLowerCase()
    if (!SCRIPT_EXTENSIONS.has(ext)) continue
    scannedScripts += 1
    const contents = await readFile(filePath, 'utf8')
    if (contents.includes(MOCK_BUILD_MARKER)) {
      markerViolations.push(rel)
    }
  }

  if (scannedScripts === 0) {
    throw new CliUsageError(
      `No JavaScript bundles found in ${distDir}; build the frontend first`,
      1,
    )
  }

  return {
    scannedScripts,
    markerViolations: markerViolations.sort(),
    wasmViolations: wasmViolations.sort(),
  }
}

export const mockFreeDistCommand = defineCommand({
  name: 'pnpm run ops check mock-free-dist',
  summary:
    'Verify production frontend dist contains no mock backend marker or WASM assets',
  options: {
    dist: {
      type: 'string',
      default: DEFAULT_DIST_DIR,
      placeholder: 'dir',
      description: 'Frontend dist directory to inspect',
    },
  },
  async run({ options, stdout }) {
    const result = await scanProductionDist(options.dist)
    const problems: string[] = []
    if (result.markerViolations.length > 0) {
      problems.push(
        `Mock backend marker (${MOCK_BUILD_MARKER}) leaked into: ${result.markerViolations.join(', ')}`,
      )
    }
    if (result.wasmViolations.length > 0) {
      problems.push(
        `WebAssembly assets leaked into production dist: ${result.wasmViolations.join(', ')}`,
      )
    }
    if (problems.length > 0) {
      throw new CliUsageError(problems.join('\n'), 1)
    }
    stdout(
      `Production dist check passed (${result.scannedScripts} JS bundles scanned, 0 mock markers, 0 WASM assets).`,
    )
  },
})

if (import.meta.main) {
  await runCliCommand(mockFreeDistCommand)
}
