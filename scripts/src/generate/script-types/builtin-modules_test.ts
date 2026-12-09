import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { WORKSPACE_ROOT } from '../../shared/repo-paths.ts'
import { findVersionMismatches, readBuiltinModules } from './builtin-modules.ts'

const SOURCE = `
static BUILTIN_MODULES: phf::Map<&str, &[u8]> = phf_map! {
    // Remote resources
    "es-toolkit" => include_url_bytes_with_brotli!("https://fastly.jsdelivr.net/npm/es-toolkit@1.39.10/+esm"),
    "scoped" => include_url_bytes_with_brotli!("https://fastly.jsdelivr.net/npm/@a/b@2.0.0/+esm"),
};`

test('reads the packages and versions the engine embeds', async () => {
  assert.deepEqual(await readBuiltinModules(SOURCE), [
    { specifier: 'es-toolkit', package: 'es-toolkit', version: '1.39.10' },
    { specifier: 'scoped', package: '@a/b', version: '2.0.0' },
  ])
})

test('reports a type package that drifted from the embedded version', async () => {
  const modules = await readBuiltinModules(SOURCE)

  assert.deepEqual(
    findVersionMismatches(modules, {
      'nyan-builtin-es-toolkit': 'npm:es-toolkit@1.39.10',
      'nyan-builtin-scoped': 'npm:@a/b@1.0.0',
    }),
    [
      'nyan:scoped embeds @a/b@2.0.0, but nyan-builtin-scoped is npm:@a/b@1.0.0 (expected npm:@a/b@2.0.0)',
    ],
  )
  assert.equal(findVersionMismatches(modules, {}).length, 2)
})

test('the repository pins every builtin module at the embedded version', async () => {
  const manifest = JSON.parse(
    await readFile(join(WORKSPACE_ROOT, 'scripts/package.json'), 'utf8'),
  ) as { devDependencies: Record<string, string> }

  assert.deepEqual(
    findVersionMismatches(await readBuiltinModules(), manifest.devDependencies),
    [],
  )
})
