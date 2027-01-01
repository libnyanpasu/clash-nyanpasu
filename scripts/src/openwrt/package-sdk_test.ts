import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RetryError } from '../shared/retry.ts'
import { OPENWRT_SDK_MATRIX } from './matrix.ts'
import { fetchSnapshotSha256Sums } from './package-sdk.ts'

const snapshot = OPENWRT_SDK_MATRIX.find(
  (sdk) => sdk.sdkChannel === 'snapshot',
)!
const skipDelay = async () => {}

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
