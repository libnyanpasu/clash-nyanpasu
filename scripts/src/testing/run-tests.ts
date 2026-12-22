import { stat } from 'node:fs/promises'
import path from 'node:path'
import { globby } from 'globby'
import { CliUsageError, defineCommand, runCliCommand } from '../shared/cli.ts'
import { execInherit } from '../shared/command.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { isTestSuiteName, TEST_SUITES } from './suites.ts'

export const SCRIPTS_SRC_DIR = path.join(WORKSPACE_ROOT, 'scripts', 'src')

function normalizeTarget(raw: string): string {
  return raw
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/^scripts\/src\//, '')
    .replace(/\/+$/, '')
}

async function pathKind(
  candidate: string,
): Promise<'dir' | 'file' | 'missing'> {
  try {
    const info = await stat(candidate)
    if (info.isDirectory()) return 'dir'
    if (info.isFile()) return 'file'
    return 'missing'
  } catch {
    return 'missing'
  }
}

/**
 * Resolve named suites, directory shorthands (e.g. `architecture-ledger`),
 * or file shorthands (e.g. `release/windows-bundle`) into sorted, deduplicated
 * absolute `*_test.ts` file paths.
 */
export async function resolveTestFiles(
  targets: readonly string[],
  scriptsSrcDir: string = SCRIPTS_SRC_DIR,
): Promise<string[]> {
  const effectiveTargets = targets.length > 0 ? targets : ['all']
  const resolved = new Set<string>()

  for (const rawTarget of effectiveTargets) {
    const target = normalizeTarget(rawTarget)
    if (!target) {
      throw new CliUsageError(formatUnknownTarget(rawTarget))
    }

    if (isTestSuiteName(target)) {
      const suite = TEST_SUITES[target]
      const matches = await globby([...suite.globs], {
        cwd: scriptsSrcDir,
        onlyFiles: true,
      })
      if (matches.length === 0) {
        throw new Error(`Test suite "${target}" matched no files`)
      }
      for (const rel of matches) {
        resolved.add(path.join(scriptsSrcDir, rel))
      }
      continue
    }

    const fullPath = path.resolve(scriptsSrcDir, target)
    const relativeToRoot = path.relative(scriptsSrcDir, fullPath)
    if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
      throw new CliUsageError(
        `Test target "${rawTarget}" escapes scripts/src/.`,
      )
    }

    const kind = await pathKind(fullPath)
    if (kind === 'dir') {
      const matches = await globby(['**/*_test.ts'], {
        cwd: fullPath,
        onlyFiles: true,
      })
      if (matches.length === 0) {
        throw new CliUsageError(
          `No *_test.ts files found in directory "${target}".`,
        )
      }
      for (const rel of matches) {
        resolved.add(path.join(fullPath, rel))
      }
      continue
    }

    if (kind === 'file' && target.endsWith('_test.ts')) {
      resolved.add(fullPath)
      continue
    }

    const shorthandPath = target.endsWith('_test.ts')
      ? fullPath
      : path.resolve(scriptsSrcDir, `${target}_test.ts`)
    if ((await pathKind(shorthandPath)) === 'file') {
      resolved.add(shorthandPath)
      continue
    }

    throw new CliUsageError(formatUnknownTarget(rawTarget))
  }

  return [...resolved].sort()
}

function formatUnknownTarget(target: string): string {
  const suites = Object.keys(TEST_SUITES).join(', ')
  return (
    `Unknown test target "${target}".\n` +
    `Use a named suite (${suites}), a directory under scripts/src/, ` +
    `or a file shorthand such as "release/windows-bundle".`
  )
}

export const runTestsCommand = defineCommand({
  name: 'pnpm run ops test',
  summary: 'Run repository script test suites, directories, or file shorthands',
  positionals: [
    {
      name: 'target',
      variadic: true,
      description:
        'Suite name (all, release, updater, manifest), directory, or file shorthand (e.g. release/windows-bundle)',
    },
  ],
  async run({ positionals }) {
    const files = await resolveTestFiles(positionals)
    await execInherit(process.execPath, {
      args: ['--test', ...files],
    })
  },
})

if (import.meta.main) {
  await runCliCommand(runTestsCommand)
}
