import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { OPS_GROUPS, opsRouter } from './cli.ts'

test('every delegated script entry in opsRouter points to an existing file', () => {
  for (const group of OPS_GROUPS) {
    for (const entry of group.commands) {
      if (entry.kind === 'script') {
        assert.equal(
          existsSync(entry.scriptPath),
          true,
          `Missing script for "ops ${group.name} ${entry.name}": ${entry.scriptPath}`,
        )
      }
    }
  }
})

test('opsRouter renders root and group help cleanly', async () => {
  const root: string[] = []
  await opsRouter.execute({ argv: ['--help'], stdout: (l) => root.push(l) })
  const rootText = root.join('\n')
  for (const group of [
    'dev',
    'test',
    'check',
    'gen',
    'release',
    'storage',
    'bench',
    'openwrt',
    'legacy',
  ]) {
    assert.match(rootText, new RegExp(`\\b${group}\\b`))
  }

  const testHelp: string[] = []
  await opsRouter.execute({
    argv: ['test', '--help'],
    stdout: (l) => testHelp.push(l),
  })
  const testText = testHelp.join('\n')
  assert.match(testText, /\ball\b/)
  assert.match(testText, /\brelease\b/)
  assert.match(testText, /release\/windows-bundle/)

  const storage: string[] = []
  await opsRouter.execute({
    argv: ['storage', '--help'],
    stdout: (l) => storage.push(l),
  })
  assert.match(storage.join('\n'), /preflight/)
  assert.match(storage.join('\n'), /sourceforge-upload/)
  assert.match(storage.join('\n'), /telegram-publish/)
})
