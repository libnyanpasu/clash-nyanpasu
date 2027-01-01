import { appendFile } from 'node:fs/promises'
import { defineCommand, runCliCommand } from '../shared/cli.ts'
import { runCommand } from '../shared/command.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

/** The parts of the repository CI checks independently. */
export type Part = 'frontend' | 'backend' | 'scripts'

export const PARTS: readonly Part[] = ['frontend', 'backend', 'scripts']

/** Git null OID sent by GitHub for initial branch pushes. */
export const ZERO_SHA = '0000000000000000000000000000000000000000'

export interface ChangeRule {
  /** Repository-relative globs; `*` stays within one path segment. */
  patterns: string[]
  /** The parts a matching file needs checked; empty needs only Prettier. */
  parts: Part[]
}

/**
 * Ordered rules: the first rule matching a changed file decides its parts.
 * A file no rule matches checks every part, so a new directory or
 * configuration file is over-checked rather than missed. Update this table
 * when moving directories, configuration or frameworks.
 */
export const CHANGE_RULES: readonly ChangeRule[] = [
  {
    // Read only by Prettier, which checks every change.
    patterns: [
      'docs/**',
      '*.md',
      'LICENSE',
      'renovate.json',
      'cliff.toml',
      'commitlint.config.js',
      '.lintstagedrc.js',
      '.editorconfig',
      '.gitignore',
      '.husky/**',
      '.vscode/**',
      '.serena/**',
      '.agents/**',
    ],
    parts: [],
  },
  {
    // Generated from the backend; its tests check their freshness.
    patterns: [
      'frontend/rpc/src/tauri-bindings.ts',
      'frontend/rpc/src/rpc-bindings.ts',
      'frontend/query/src/query-bindings.ts',
    ],
    parts: ['frontend', 'backend'],
  },
  {
    // The theme generator, which the frontend builds to WebAssembly. Both sides
    // build with the pinned toolchain and take the generator's `rev` from the
    // workspace manifest.
    patterns: [
      'backend/Cargo.toml',
      'backend/nyanpasu-theme-wasm/**',
      'rust-toolchain.toml',
    ],
    parts: ['frontend', 'backend'],
  },
  {
    // The frontend builds that WebAssembly with this script.
    patterns: ['scripts/src/generate/theme-wasm/**'],
    parts: ['frontend', 'scripts'],
  },
  {
    // The task catalog, dependency locks and lint configuration are shared
    // with the repository scripts.
    patterns: [
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'tsconfig*.json',
      '.oxlintrc.json',
      '.prettierrc.cjs',
      '.prettierignore',
    ],
    parts: ['frontend', 'scripts'],
  },
  {
    patterns: [
      'frontend/**',
      '.npmrc',
      'vitest.config.ts',
      'knip.config.ts',
      '.stylelintrc.js',
      '.stylelintignore',
    ],
    parts: ['frontend'],
  },
  {
    // Build preparation and release policy span scripts and the Rust host tool.
    patterns: [
      'core-compat.json',
      'backend/nyanpasu-updater/**',
      'scripts/src/prepare/**',
    ],
    parts: ['backend', 'scripts'],
  },
  {
    // These inputs belong to the standalone Windows packaging scripts.
    patterns: [
      'backend/tauri/installer.toml',
      'backend/tauri/overrides/nyanpasu-installer.conf.json',
    ],
    parts: ['scripts'],
  },
  {
    // Backend submodule gitlinks also change as one path; CLI tests embed `skills/` and
    // `nyanpasu-openwrt` tests verify `openwrt/` LuCI ACL definitions.
    patterns: [
      'backend/**',
      'openwrt/**',
      'skills/**',
      '.cargo/**',
      '.gitmodules',
    ],
    parts: ['backend'],
  },
  {
    patterns: ['scripts/**', 'manifest/**', 'credits/**'],
    parts: ['scripts'],
  },
]

/** Files whose changes can affect open-source license credits (Rust or npm). */
export const CREDITS_PATTERNS: readonly string[] = [
  'Cargo.toml',
  '**/Cargo.toml',
  'Cargo.lock',
  '**/Cargo.lock',
  'package.json',
  '**/package.json',
  'pnpm-lock.yaml',
  'credits/**',
]

/** Compiles a glob where `*` stays in one segment and `**` crosses segments. */
function globToRegExp(pattern: string): RegExp {
  let source = ''
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]
    if (char === '*' && pattern[i + 1] === '*') {
      i++
      if (pattern[i + 1] === '/') {
        i++
        source += '(?:.*/)?'
      } else {
        source += '.*'
      }
    } else if (char === '*') {
      source += '[^/]*'
    } else {
      source += char.replace(/[.+^${}()|[\]\\?]/g, '\\$&')
    }
  }
  return new RegExp(`^${source}$`)
}

const compiledRules = CHANGE_RULES.map((rule) => ({
  regexps: rule.patterns.map((pattern) => globToRegExp(pattern)),
  parts: rule.parts,
}))

const compiledCreditsPatterns = CREDITS_PATTERNS.map((pattern) =>
  globToRegExp(pattern),
)

export function partsOf(file: string): readonly Part[] {
  return (
    compiledRules.find((rule) =>
      rule.regexps.some((regexp) => regexp.test(file)),
    )?.parts ?? PARTS
  )
}

export function changedParts(files: Iterable<string>): Set<Part> {
  const parts = new Set<Part>()
  for (const file of files) {
    for (const part of partsOf(file)) parts.add(part)
  }
  return parts
}

export function creditsChanged(files: Iterable<string>): boolean {
  for (const file of files) {
    if (compiledCreditsPatterns.some((regexp) => regexp.test(file))) {
      return true
    }
  }
  return false
}

/**
 * Returns the changed repository-relative paths between `base` and `HEAD`,
 * or `null` when every part must be checked (missing base, initial branch
 * push all-zero SHA, unreachable force-push commit, or git diff failure).
 */
export async function resolveChangedFiles(
  cwd: string,
  base: string | undefined,
): Promise<string[] | null> {
  if (!base || base === ZERO_SHA) {
    return null
  }
  const result = await runCommand('git', {
    cwd,
    args: ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--'],
  })
  if (result.code !== 0) {
    return null
  }
  return result.stdout.toString('utf8').split('\0').filter(Boolean)
}

export const changedPartsCommand = defineCommand({
  name: 'pnpm run ops check changed-parts',
  summary: 'Report which of frontend, backend, scripts, and credits changed',
  positionals: [
    {
      name: 'base',
      description:
        'Base git ref or commit SHA (omit to mark every part changed)',
    },
  ],
  envDocs: [
    {
      name: 'GITHUB_OUTPUT',
      description:
        'Optional GitHub Actions output file to append key=value lines to',
    },
  ],
  async run({ positionals, env, stdout }) {
    const base = positionals[0]
    const files = await resolveChangedFiles(WORKSPACE_ROOT, base)
    const parts = files === null ? new Set(PARTS) : changedParts(files)
    const credits = files === null ? true : creditsChanged(files)

    const lines = [
      ...PARTS.map((part) => `${part}=${parts.has(part)}`),
      `credits=${credits}`,
    ]
    stdout(lines.join('\n'))

    const output = env['GITHUB_OUTPUT']
    if (output) {
      await appendFile(output, `${lines.join('\n')}\n`)
    }
  },
})

if (import.meta.main) {
  await runCliCommand(changedPartsCommand)
}
