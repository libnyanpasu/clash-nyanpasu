import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isValidVersion, normalizeVersion } from './versions.ts'

test('normalizes and validates versions', () => {
  assert.deepStrictEqual(normalizeVersion(), undefined)
  assert.deepStrictEqual(normalizeVersion('Not Found'), undefined)
  assert.deepStrictEqual(normalizeVersion('v1.2.3'), 'v1.2.3')
  assert.deepStrictEqual(isValidVersion('v1.2.3-rc.1+build'), true)
  assert.deepStrictEqual(isValidVersion('bad/version'), false)
})
