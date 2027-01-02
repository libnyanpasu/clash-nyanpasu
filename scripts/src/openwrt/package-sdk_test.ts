import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RetryError } from '../shared/retry.ts'
import { OPENWRT_SDK_MATRIX, openWrtSdkMirrorUrls } from './matrix.ts'
import {
  downloadOpenWrtSdk,
  fetchSnapshotSha256Sums,
  resolveSdkOverride,
} from './package-sdk.ts'

const release2512 = OPENWRT_SDK_MATRIX.find(
  (sdk) => sdk.release === '25.12' && sdk.subarch === 'x86_64',
)!
const snapshot = OPENWRT_SDK_MATRIX.find(
  (sdk) => sdk.sdkChannel === 'snapshot',
)!
const skipDelay = async () => {}

function makeResult(code: number, httpCode: string) {
  return {
    code,
    success: code === 0,
    stdout: Buffer.from(httpCode),
    stderr: Buffer.alloc(0),
  }
}

test('snapshot checksums recover from network, HTTP/2 and transient HTTP errors', async () => {
  let calls = 0
  const sums = await fetchSnapshotSha256Sums(
    snapshot,
    async (url, options) => {
      assert.equal(url, `${snapshot.sdkSnapshotBaseUrl}/sha256sums`)
      calls++
      if (calls === 1) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('connection reset'))
            },
          }),
        )
      }
      if (calls === 2) {
        throw new TypeError('fetch failed', { cause: { http2ErrorCode: 1 } })
      }
      if (calls === 3) return new Response(null, { status: 429 })
      if (calls === 4) return new Response(null, { status: 503 })
      assert.ok(options?.dispatcher)
      return new Response('checksums')
    },
    skipDelay,
  )

  assert.equal(sums, 'checksums')
  assert.equal(calls, 5)
})

test('snapshot checksum retries stop after five attempts', async () => {
  let calls = 0
  await assert.rejects(
    fetchSnapshotSha256Sums(
      snapshot,
      async () => {
        calls++
        return new Response(null, { status: 502 })
      },
      skipDelay,
    ),
    RetryError,
  )
  assert.equal(calls, 5)
})

test('a missing snapshot checksum file fails immediately', async () => {
  let calls = 0
  await assert.rejects(
    fetchSnapshotSha256Sums(
      snapshot,
      async () => {
        calls++
        return new Response(null, { status: 404 })
      },
      skipDelay,
    ),
    /HTTP 404/,
  )
  assert.equal(calls, 1)
})

test('downloadOpenWrtSdk reuses a verified cached archive without calling curl', async () => {
  let curlCalls = 0
  if (release2512.sdkChannel !== 'release') {
    throw new Error('Expected release SDK target')
  }
  const source = await downloadOpenWrtSdk(
    release2512,
    { url: release2512.sdkUrl, sha256: release2512.sdkSha256 },
    '/tmp/test-sdk.tar.zst',
    {
      fileExists: async () => true,
      sha256File: async () => release2512.sdkSha256,
      ensureParentDir: async () => {},
      runCurl: async () => {
        curlCalls++
        return makeResult(0, '200')
      },
      delay: skipDelay,
    },
  )

  assert.equal(source, 'cached')
  assert.equal(curlCalls, 0)
})

test('downloadOpenWrtSdk discards corrupt cache, clears partial bytes on mirror switch, and verifies SHA-256', async () => {
  if (release2512.sdkChannel !== 'release') {
    throw new Error('Expected release SDK target')
  }
  const mirrorUrls = openWrtSdkMirrorUrls(release2512)
  assert.ok(mirrorUrls.length >= 2)

  const removed: string[] = []
  const attempts: string[] = []
  let shaCalls = 0
  const source = await downloadOpenWrtSdk(
    release2512,
    { url: release2512.sdkUrl, sha256: release2512.sdkSha256 },
    '/tmp/test-sdk.tar.zst',
    {
      fileExists: async () => true,
      removeFile: async (filePath) => {
        removed.push(filePath)
      },
      ensureParentDir: async () => {},
      sha256File: async () => {
        shaCalls++
        // Call 1: corrupt cached archive. Call 2: bad archive from mirror 0. Call 3: good archive from mirror 1.
        return shaCalls === 3 ? release2512.sdkSha256 : '0'.repeat(64)
      },
      runCurl: async (args) => {
        const url = args.at(-3)!
        attempts.push(url)
        if (url === release2512.sdkUrl) {
          return attempts.length === 2
            ? makeResult(33, '416')
            : makeResult(28, '206')
        }
        return makeResult(0, '200')
      },
      delay: skipDelay,
    },
  )

  assert.equal(source, 'downloaded')
  assert.deepStrictEqual(attempts, [
    release2512.sdkUrl,
    release2512.sdkUrl,
    release2512.sdkUrl,
    mirrorUrls[0],
    mirrorUrls[1],
  ])
  // Corrupt cache (1) + HTTP 416 reset (1) + switch to mirror 0 (1) + bad SHA from mirror 0 (1) + switch to mirror 1 (1).
  assert.equal(removed.length, 5)
})

test('downloadOpenWrtSdk fails after exhausting every candidate URL', async () => {
  if (release2512.sdkChannel !== 'release') {
    throw new Error('Expected release SDK target')
  }
  const mirrors = openWrtSdkMirrorUrls(release2512)
  const attempts: string[] = []
  await assert.rejects(
    downloadOpenWrtSdk(
      release2512,
      { url: release2512.sdkUrl, sha256: release2512.sdkSha256 },
      '/tmp/test-sdk.tar.zst',
      {
        fileExists: async () => false,
        removeFile: async () => {},
        ensureParentDir: async () => {},
        sha256File: async () => release2512.sdkSha256,
        runCurl: async (args) => {
          attempts.push(args.at(-3)!)
          return makeResult(28, '000')
        },
        delay: skipDelay,
      },
    ),
    /Failed to download OpenWrt SDK 25\.12\/x86_64/,
  )
  assert.equal(attempts.length, (1 + mirrors.length) * 3)
})

test('resolveSdkOverride rejects mismatched pinned release overrides and accepts snapshot pairs', () => {
  if (release2512.sdkChannel !== 'release') {
    throw new Error('Expected release SDK target')
  }
  assert.deepStrictEqual(
    resolveSdkOverride(
      release2512,
      release2512.sdkUrl,
      release2512.sdkSha256.toUpperCase(),
    ),
    { url: release2512.sdkUrl, sha256: release2512.sdkSha256 },
  )
  assert.throws(() =>
    resolveSdkOverride(
      release2512,
      'https://example.invalid/sdk.tar.zst',
      release2512.sdkSha256,
    ),
  )
  assert.throws(() =>
    resolveSdkOverride(release2512, release2512.sdkUrl, undefined),
  )
  assert.deepStrictEqual(
    resolveSdkOverride(
      snapshot,
      'https://downloads.openwrt.org/snapshots/targets/x86/64/sdk.tar.zst',
      'A'.repeat(64),
    ),
    {
      url: 'https://downloads.openwrt.org/snapshots/targets/x86/64/sdk.tar.zst',
      sha256: 'a'.repeat(64),
    },
  )
})
