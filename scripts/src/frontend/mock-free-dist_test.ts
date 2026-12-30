import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  MOCK_BUILD_MARKER,
  mockFreeDistCommand,
  scanProductionDist,
} from './mock-free-dist.ts'

async function withTempDir(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'nyanpasu-mock-free-dist-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('passes on a clean production dist with zero mock markers and zero WASM files', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'assets'), { recursive: true })
    await writeFile(join(dir, 'index.html'), '<!doctype html>')
    await writeFile(join(dir, 'assets/index-abc.js'), 'console.log("prod")')

    const lines: string[] = []
    await mockFreeDistCommand.execute({
      argv: ['--dist', dir],
      stdout: (line) => lines.push(line),
    })
    assert.equal(lines.length, 1)
    assert.match(lines[0], /Production dist check passed/)
  })
})

test('rejects production bundles containing MOCK_BUILD_MARKER', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'assets'), { recursive: true })
    await writeFile(
      join(dir, 'assets/leaked.mjs'),
      `const marker = "${MOCK_BUILD_MARKER}";`,
    )

    const result = await scanProductionDist(dir)
    assert.deepEqual(result.markerViolations, ['assets/leaked.mjs'])

    await assert.rejects(
      () => mockFreeDistCommand.execute({ argv: ['--dist', dir] }),
      /Mock backend marker/,
    )
  })
})

test('rejects production dist containing .wasm or .wasm.gz assets', async () => {
  await withTempDir(async (dir) => {
    await mkdir(join(dir, 'assets'), { recursive: true })
    await writeFile(join(dir, 'assets/index.js'), 'export default 1;')
    await writeFile(
      join(dir, 'assets/nyanpasu_theme_wasm_bg.wasm'),
      new Uint8Array([0, 97, 115, 109]),
    )

    await assert.rejects(
      () => mockFreeDistCommand.execute({ argv: ['--dist', dir] }),
      /WebAssembly assets leaked/,
    )
  })
})

test('fails closed when dist directory is missing or contains no JS bundles', async () => {
  await withTempDir(async (dir) => {
    await assert.rejects(
      () =>
        mockFreeDistCommand.execute({ argv: ['--dist', join(dir, 'missing')] }),
      /not found/,
    )

    await writeFile(join(dir, 'index.html'), '<!doctype html>')
    await assert.rejects(
      () => mockFreeDistCommand.execute({ argv: ['--dist', dir] }),
      /No JavaScript bundles found/,
    )
  })
})
