import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { collectDeclarations, declarationCandidates } from './dts-closure.ts'

async function withPackage(
  files: Record<string, string>,
  run: (directory: string) => Promise<void>,
) {
  const directory = await mkdtemp(join(tmpdir(), 'nyan-dts-'))
  try {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(directory, path, '..'), { recursive: true })
      await writeFile(join(directory, path), content)
    }
    await run(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('candidates map a runtime extension to its declaration file', () => {
  assert.deepEqual(
    declarationCandidates('dist/index.d.ts', './a/b.js').slice(0, 2),
    ['dist/a/b.d.ts', 'dist/a/b.d.mts'],
  )
  assert.ok(
    declarationCandidates('dist/index.d.ts', './a').includes(
      'dist/a/index.d.ts',
    ),
  )
})

test('collects the files an entry reaches, and nothing else', async () => {
  await withPackage(
    {
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1.2.3',
        types: './dist/index.d.ts',
      }),
      'dist/index.d.ts':
        "export * from './a/index.js'\nexport type { B } from './b.js'",
      'dist/a/index.d.ts':
        "import type { B } from '../b.js'\nexport declare const a: B",
      'dist/b.d.ts': 'export type B = string',
      'dist/unused.d.ts': 'export type Unused = never',
    },
    async (directory) => {
      const declarations = await collectDeclarations(directory)

      assert.deepEqual(Object.keys(declarations), [
        'demo/package.json',
        'demo/dist/a/index.d.ts',
        'demo/dist/b.d.ts',
        'demo/dist/index.d.ts',
      ])
      assert.deepEqual(JSON.parse(declarations['demo/package.json']), {
        name: 'demo',
        version: '1.2.3',
        types: 'dist/index.d.ts',
      })
    },
  )
})

test('finds the entry in the export map when the manifest has no types field', async () => {
  await withPackage(
    {
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1.0.0',
        exports: { '.': { import: { types: './index.d.mts' } } },
      }),
      'index.d.mts': 'export declare const x: number',
    },
    async (directory) => {
      assert.ok('demo/index.d.mts' in (await collectDeclarations(directory)))
    },
  )
})

test('ignores imports that only appear in comments', async () => {
  await withPackage(
    {
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1',
        types: 'index.d.ts',
      }),
      'index.d.ts':
        "/**\n * const fs = await import('node:fs')\n */\n// import x from 'other'\nexport declare const a: 1",
    },
    async (directory) => {
      await collectDeclarations(directory)
    },
  )
})

test('rejects a dependency on another package', async () => {
  await withPackage(
    {
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1',
        types: 'index.d.ts',
      }),
      'index.d.ts': "import type { X } from 'other'\nexport declare const a: X",
    },
    async (directory) => {
      await assert.rejects(
        collectDeclarations(directory),
        /bare specifier 'other'/,
      )
    },
  )
})

test('rejects a relative import it cannot resolve', async () => {
  await withPackage(
    {
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1',
        types: 'index.d.ts',
      }),
      'index.d.ts': "export * from './missing.js'",
    },
    async (directory) => {
      await assert.rejects(collectDeclarations(directory), /cannot resolve/)
    },
  )
})
