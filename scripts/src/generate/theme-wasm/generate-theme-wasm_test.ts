import assert from 'node:assert'
import { test } from 'node:test'
import { wasmBindgenVersion } from './generate-theme-wasm.ts'

test('the CLI takes the version of the wasm-bindgen library alone', () => {
  const lock = [
    '[[package]]',
    'name = "wasm-bindgen-macro"',
    'version = "0.2.1"',
    '',
    '[[package]]',
    'name = "wasm-bindgen"',
    'version = "0.2.130"',
  ]

  for (const newline of ['\n', '\r\n']) {
    assert.strictEqual(wasmBindgenVersion(lock.join(newline)), '0.2.130')
  }
  assert.throws(() => wasmBindgenVersion(''), /names no wasm-bindgen version/)
})
