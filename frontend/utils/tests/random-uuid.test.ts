import { afterEach, expect, test, vi } from 'vitest'
import { randomUuid } from '../src'

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

afterEach(() => vi.unstubAllGlobals())

test('uses crypto.randomUUID when the context is secure', () => {
  const randomUUID = vi.fn(() => '11111111-2222-4333-8444-555555555555')
  vi.stubGlobal('crypto', { randomUUID })

  expect(randomUuid()).toBe('11111111-2222-4333-8444-555555555555')
  expect(randomUUID).toHaveBeenCalledOnce()
})

test('formats getRandomValues bytes as an RFC 4122 v4 UUID without randomUUID', () => {
  const getRandomValues = vi.fn((bytes: Uint8Array) => {
    bytes.fill(0xff)
    return bytes
  })
  vi.stubGlobal('crypto', { getRandomValues })

  expect(randomUuid()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
  expect(getRandomValues).toHaveBeenCalledOnce()
})

test('sets the version and variant bits for every byte pattern', () => {
  vi.stubGlobal('crypto', {
    getRandomValues: (bytes: Uint8Array) => {
      bytes.fill(0)
      return bytes
    },
  })

  expect(randomUuid()).toBe('00000000-0000-4000-8000-000000000000')
})

test('falls back to Math.random with the same format when crypto is missing', () => {
  vi.stubGlobal('crypto', undefined)

  const ids = new Set(Array.from({ length: 50 }, randomUuid))

  expect(ids.size).toBe(50)
  for (const id of ids) expect(id).toMatch(UUID_V4)
})
