import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import {
  findMockFiles,
  MOCK_BUILD_MARKER,
  readScripts,
} from './mock-free-dist.ts'

describe('mock-free application build', () => {
  it('names only the scripts that contain the mock marker', () => {
    assert.deepEqual(
      findMockFiles([
        { name: 'index.js', content: 'render()' },
        { name: 'chunk.js', content: `warn("[${MOCK_BUILD_MARKER}] x")` },
      ]),
      ['chunk.js'],
    )
  })

  it('reads nested scripts and skips other assets', async () => {
    const dist = await mkdtemp(path.join(tmpdir(), 'mock-free-dist-'))
    try {
      await mkdir(path.join(dist, 'assets'))
      await writeFile(path.join(dist, 'assets', 'a.js'), 'a')
      await writeFile(path.join(dist, 'index.html'), MOCK_BUILD_MARKER)
      const scripts = await readScripts(dist)
      assert.deepEqual(
        scripts.map((script) => script.name.replaceAll('\\', '/')),
        ['assets/a.js'],
      )
    } finally {
      await rm(dist, { recursive: true, force: true })
    }
  })
})
