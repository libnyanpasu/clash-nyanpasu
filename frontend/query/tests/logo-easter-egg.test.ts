import { expect, test } from 'vitest'
import { untilTomorrow } from '../src/ipc/use-logo-easter-egg'

test('the look is asked again just after the local midnight', () => {
  const evening = new Date(2027, 11, 23, 23, 30, 0, 0)

  expect(untilTomorrow(evening)).toBe(30 * 60 * 1000 + 1000)
})

test('a day that just began waits for the whole day', () => {
  const midnight = new Date(2027, 11, 24, 0, 0, 0, 0)

  expect(untilTomorrow(midnight)).toBe(24 * 60 * 60 * 1000 + 1000)
})
