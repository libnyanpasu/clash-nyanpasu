import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import type { downloadFile } from './download.ts'
import {
  FIXED_WEBVIEW_LATEST_RELEASE_URL,
  fixedWebviewAssetName,
  fixedWebviewFolderName,
  parseFixedWebviewRelease,
  resolveFixedWebview,
} from './fixed-webview.ts'

const BYTES = new TextEncoder().encode('abc')
const HASH = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

function makeReleasePayload(
  version: string,
  arch: string,
  digest: string | null = `sha256:${HASH}`,
) {
  const assetName = fixedWebviewAssetName(arch)
  return {
    tag_name: version,
    assets: [
      {
        name: assetName,
        browser_download_url: `https://github.com/libnyanpasu/webview2-runtime-archive/releases/download/${version}/${assetName}`,
        ...(digest === null ? {} : { digest }),
      },
    ],
  }
}

function fakeFetch(payload: unknown, status = 200): typeof fetch {
  return async (input) => {
    assert.strictEqual(String(input), FIXED_WEBVIEW_LATEST_RELEASE_URL)
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

test('parseFixedWebviewRelease validates tag, asset, URL, and sha256 digest', () => {
  const parsed = parseFixedWebviewRelease(
    makeReleasePayload('159.0.4402.78', 'x64'),
    'x64',
  )
  assert.deepStrictEqual(parsed, {
    version: '159.0.4402.78',
    assetName: 'Microsoft.WebView2.FixedVersionRuntime.x64.cab',
    downloadURL:
      'https://github.com/libnyanpasu/webview2-runtime-archive/releases/download/159.0.4402.78/Microsoft.WebView2.FixedVersionRuntime.x64.cab',
    sha256: HASH,
  })

  assert.throws(
    () =>
      parseFixedWebviewRelease(
        makeReleasePayload('159.0.4402.78', 'ia32'),
        'ia32',
      ),
    { message: /unsupported fixed WebView2 arch ia32/ },
  )
  assert.throws(
    () => parseFixedWebviewRelease(makeReleasePayload('../bad', 'x64'), 'x64'),
    { message: /invalid WebView2 release tag/ },
  )
  assert.throws(
    () =>
      parseFixedWebviewRelease(
        makeReleasePayload('159.0.4402.78', 'arm64'),
        'x64',
      ),
    { message: /missing Microsoft\.WebView2\.FixedVersionRuntime\.x64\.cab/ },
  )
  assert.throws(
    () =>
      parseFixedWebviewRelease(
        makeReleasePayload('159.0.4402.78', 'x64', null),
        'x64',
      ),
    { message: /missing sha256 digest/ },
  )
  assert.throws(
    () =>
      parseFixedWebviewRelease(
        makeReleasePayload('159.0.4402.78', 'x64', 'sha256:not-hex'),
        'x64',
      ),
    { message: /invalid sha256 digest/ },
  )
})

test('resolveFixedWebview downloads, verifies, extracts, caches, and updates safely', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nyanpasu-fixed-webview-'))
  const context = {
    outputDir: path.join(root, 'WebView2'),
    tempRoot: path.join(root, 'temp'),
    stampPath: path.join(root, 'tmp', 'fixed-webview.version'),
    arch: 'x64',
  }

  let version = '159.0.4402.72'
  let corrupt = false
  let omitExe = false
  let downloads = 0

  const download: typeof downloadFile = async (_url, destination) => {
    downloads++
    await writeFile(destination, corrupt ? new Uint8Array([0]) : BYTES)
    return { size: BYTES.byteLength, speed: 1 }
  }
  const extract = async (_cabPath: string, extractDir: string) => {
    const runtimeDir = path.join(
      extractDir,
      fixedWebviewFolderName(version, context.arch),
    )
    await mkdir(runtimeDir, { recursive: true })
    if (!omitExe) {
      await writeFile(path.join(runtimeDir, 'msedgewebview2.exe'), version)
    }
  }
  const deps = () => ({
    fetch: fakeFetch(makeReleasePayload(version, context.arch)),
    download,
    extract,
  })

  try {
    const first = await resolveFixedWebview(context, undefined, deps())
    assert.strictEqual(first.cached, false)
    assert.strictEqual(first.version, '159.0.4402.72')
    assert.strictEqual(
      await readFile(
        path.join(context.outputDir, 'msedgewebview2.exe'),
        'utf8',
      ),
      '159.0.4402.72',
    )
    assert.strictEqual(
      (await readFile(context.stampPath, 'utf8')).trim(),
      '159.0.4402.72/x64',
    )
    assert.deepStrictEqual(await readdir(context.tempRoot), [])

    // Matching stamp + intact runtime reuses the cached directory.
    const cached = await resolveFixedWebview(context, undefined, deps())
    assert.strictEqual(cached.cached, true)
    assert.strictEqual(downloads, 1)

    // Corrupt download rejects without replacing the existing runtime.
    version = '159.0.4402.78'
    corrupt = true
    await assert.rejects(
      () => resolveFixedWebview(context, undefined, deps()),
      { message: /SHA-256 mismatch/ },
    )
    assert.strictEqual(
      await readFile(
        path.join(context.outputDir, 'msedgewebview2.exe'),
        'utf8',
      ),
      '159.0.4402.72',
    )
    assert.deepStrictEqual(await readdir(context.tempRoot), [])

    // Incomplete extraction rejects without replacing the existing runtime.
    corrupt = false
    omitExe = true
    await assert.rejects(
      () => resolveFixedWebview(context, undefined, deps()),
      { message: /runtime incomplete/ },
    )
    assert.strictEqual(
      await readFile(
        path.join(context.outputDir, 'msedgewebview2.exe'),
        'utf8',
      ),
      '159.0.4402.72',
    )

    // A newer valid release replaces the runtime and updates the stamp.
    omitExe = false
    const updated = await resolveFixedWebview(context, undefined, deps())
    assert.strictEqual(updated.cached, false)
    assert.strictEqual(updated.version, '159.0.4402.78')
    assert.strictEqual(
      await readFile(
        path.join(context.outputDir, 'msedgewebview2.exe'),
        'utf8',
      ),
      '159.0.4402.78',
    )
    assert.strictEqual(
      (await readFile(context.stampPath, 'utf8')).trim(),
      '159.0.4402.78/x64',
    )

    // Removing msedgewebview2.exe invalidates the cache.
    await rm(path.join(context.outputDir, 'msedgewebview2.exe'))
    const repaired = await resolveFixedWebview(context, undefined, deps())
    assert.strictEqual(repaired.cached, false)
    assert.strictEqual(
      await readFile(
        path.join(context.outputDir, 'msedgewebview2.exe'),
        'utf8',
      ),
      '159.0.4402.78',
    )
    assert.deepStrictEqual(await readdir(context.tempRoot), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('resolveFixedWebview surfaces non-OK GitHub API responses', async () => {
  await assert.rejects(
    () =>
      resolveFixedWebview(
        {
          outputDir: 'x',
          tempRoot: 'y',
          stampPath: 'z',
          arch: 'x64',
        },
        undefined,
        { fetch: fakeFetch({}, 403) },
      ),
    { message: /failed to fetch latest WebView2 release:.*\(403\)/ },
  )
})
