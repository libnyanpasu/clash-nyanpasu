import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import {
  changedParts,
  creditsChanged,
  partsOf,
  resolveChangedFiles,
  ZERO_SHA,
  type Part,
} from './changed-parts.ts'

const sorted = (parts: Iterable<Part>) => [...parts].sort()

test('files map to the parts that check them', () => {
  const cases: [string, Part[]][] = [
    ['README.md', []],
    ['docs/development/workflow.md', []],
    ['.agents/skills/m3-expressive-ui/SKILL.md', []],
    ['renovate.json', []],
    ['frontend/nyanpasu/src/main.tsx', ['frontend']],
    ['frontend/README.md', ['frontend']],
    ['package.json', ['frontend', 'scripts']],
    ['pnpm-lock.yaml', ['frontend', 'scripts']],
    ['.oxlintrc.json', ['frontend', 'scripts']],
    ['tsconfig.test.json', ['frontend', 'scripts']],
    ['frontend/rpc/package.json', ['frontend']],
    ['frontend/rpc/src/rpc-bindings.ts', ['backend', 'frontend']],
    ['frontend/query/src/query-bindings.ts', ['backend', 'frontend']],
    ['backend/Cargo.toml', ['backend', 'frontend']],
    ['backend/nyanpasu-theme-wasm/src/lib.rs', ['backend', 'frontend']],
    ['backend/tauri/src/main.rs', ['backend']],
    ['backend/tauri/installer.toml', ['scripts']],
    ['backend/tauri/overrides/nyanpasu-installer.conf.json', ['scripts']],
    ['backend/tauri/Cargo.toml', ['backend']],
    ['backend/nyanpasu-runtime', ['backend']],
    ['backend/enable-loopback', ['backend']],
    ['backend/README.md', ['backend']],
    ['openwrt/nyanpasu/Makefile', ['backend']],
    ['skills/nyanpasu-cli/SKILL.md', ['backend']],
    ['rust-toolchain.toml', ['backend', 'frontend']],
    [
      'scripts/src/generate/theme-wasm/generate-theme-wasm.ts',
      ['frontend', 'scripts'],
    ],
    ['core-compat.json', ['backend', 'scripts']],
    ['scripts/src/prepare/check.ts', ['backend', 'scripts']],
    [
      'backend/nyanpasu-updater/src/bin/nyanpasu-manifest-prepare.rs',
      ['backend', 'scripts'],
    ],
    ['scripts/src/ci/changed-parts.ts', ['scripts']],
    ['scripts/package.json', ['scripts']],
    ['manifest/version.json', ['scripts']],
    ['credits/components.toml', ['scripts']],
  ]
  for (const [file, parts] of cases) {
    assert.deepStrictEqual(sorted(partsOf(file)), sorted(parts), file)
  }
})

test('unclassified files check every part', () => {
  for (const file of [
    '.github/workflows/ci.yml',
    '.gitattributes',
    'tools/log-index-bench/src/main.rs',
  ]) {
    assert.deepStrictEqual(
      sorted(partsOf(file)),
      ['backend', 'frontend', 'scripts'],
      file,
    )
  }
})

test("a change checks the union of its files' parts", () => {
  // A grouped Tauri update touches npm manifests and the Cargo lockfile.
  assert.deepStrictEqual(
    sorted(
      changedParts([
        'package.json',
        'frontend/rpc/package.json',
        'pnpm-lock.yaml',
        'backend/Cargo.lock',
      ]),
    ),
    ['backend', 'frontend', 'scripts'],
  )
  assert.deepStrictEqual(sorted(changedParts(['README.md', 'docs/a.md'])), [])
  assert.deepStrictEqual(sorted(changedParts([])), [])
})

test('credits check runs only when Rust/npm dependency inputs or credits change', () => {
  assert.equal(creditsChanged(['backend/Cargo.lock']), true)
  assert.equal(creditsChanged(['backend/tauri/Cargo.toml']), true)
  assert.equal(creditsChanged(['pnpm-lock.yaml']), true)
  assert.equal(creditsChanged(['package.json']), true)
  assert.equal(creditsChanged(['frontend/nyanpasu/package.json']), true)
  assert.equal(creditsChanged(['credits/components.toml']), true)
  assert.equal(creditsChanged(['frontend/nyanpasu/src/main.tsx']), false)
  assert.equal(creditsChanged(['backend/tauri/src/main.rs']), false)
  assert.equal(creditsChanged(['docs/development/workflow.md']), false)
})

test('resolveChangedFiles falls back to full check on missing, zero, or unreachable base', async () => {
  assert.equal(await resolveChangedFiles(WORKSPACE_ROOT, undefined), null)
  assert.equal(await resolveChangedFiles(WORKSPACE_ROOT, ''), null)
  assert.equal(await resolveChangedFiles(WORKSPACE_ROOT, ZERO_SHA), null)
  assert.equal(
    await resolveChangedFiles(
      WORKSPACE_ROOT,
      'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    ),
    null,
  )
  const sameHead = await resolveChangedFiles(WORKSPACE_ROOT, 'HEAD')
  assert.deepStrictEqual(sameHead, [])
})
