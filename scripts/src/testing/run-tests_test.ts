import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { globby } from 'globby'
import { CliUsageError } from '../shared/cli.ts'
import { resolveTestFiles, SCRIPTS_SRC_DIR } from './run-tests.ts'
import { TEST_SUITES } from './suites.ts'

function toPosixRelative(filePath: string): string {
  return path.relative(SCRIPTS_SRC_DIR, filePath).replaceAll('\\', '/')
}

test('every glob in TEST_SUITES matches at least one existing test file', async () => {
  for (const [name, suite] of Object.entries(TEST_SUITES)) {
    for (const pattern of suite.globs) {
      const matches = await globby([pattern], {
        cwd: SCRIPTS_SRC_DIR,
        onlyFiles: true,
      })
      assert.ok(
        matches.length > 0,
        `Suite "${name}" glob "${pattern}" matched no files`,
      )
    }
  }
})

test('resolveTestFiles expands named suites without duplicates', async () => {
  const release = (await resolveTestFiles(['release'])).map(toPosixRelative)
  assert.ok(release.includes('release/windows-bundle_test.ts'))
  assert.ok(release.includes('release/linux-repo_test.ts'))
  assert.ok(release.includes('updater/release-channel_test.ts'))

  const combined = (await resolveTestFiles(['release', 'updater'])).map(
    toPosixRelative,
  )
  assert.equal(combined.length, new Set(combined).size)
  assert.ok(combined.includes('updater/updater-platforms_test.ts'))
})

test('resolveTestFiles supports directory and file shorthands', async () => {
  const dirMatches = (await resolveTestFiles(['architecture-ledger'])).map(
    toPosixRelative,
  )
  assert.ok(
    dirMatches.includes('architecture-ledger/architecture-ledger_test.ts'),
  )

  const fileMatch = (await resolveTestFiles(['release/windows-bundle'])).map(
    toPosixRelative,
  )
  assert.deepStrictEqual(fileMatch, ['release/windows-bundle_test.ts'])

  const normalized = (
    await resolveTestFiles([
      './scripts/src/release/finalize-linux-release_test.ts',
    ])
  ).map(toPosixRelative)
  assert.deepStrictEqual(normalized, ['release/finalize-linux-release_test.ts'])
})

test('resolveTestFiles rejects unknown targets and parent traversal', async () => {
  await assert.rejects(
    () => resolveTestFiles(['does-not-exist']),
    CliUsageError,
  )
  await assert.rejects(
    () => resolveTestFiles(['../package.json']),
    CliUsageError,
  )
})
