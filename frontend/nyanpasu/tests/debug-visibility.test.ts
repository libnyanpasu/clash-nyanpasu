import { describe, expect, test } from 'vitest'
import {
  advanceDebugUnlockTap,
  DEBUG_UNLOCK_TAP_COUNT,
  DEBUG_UNLOCK_TAP_WINDOW_MS,
  isDebugVisibleByDefault,
  type TapSequenceState,
} from '../src/pages/(main)/main/settings/_modules/debug-visibility'

describe('isDebugVisibleByDefault', () => {
  test('shows debug in dev and nightly builds', () => {
    expect(isDebugVisibleByDefault({ isDev: true, isNightly: false })).toBe(
      true,
    )
    expect(isDebugVisibleByDefault({ isDev: false, isNightly: true })).toBe(
      true,
    )
    expect(isDebugVisibleByDefault({ isDev: true, isNightly: true })).toBe(true)
  })

  test('hides debug in release builds (alpha, beta, stable)', () => {
    expect(isDebugVisibleByDefault({ isDev: false, isNightly: false })).toBe(
      false,
    )
  })
})

describe('advanceDebugUnlockTap', () => {
  test('unlocks on the 5th rapid tap and resets the sequence', () => {
    let state: TapSequenceState = { count: 0, lastTapAt: null }
    let now = 1000

    for (let tap = 1; tap < DEBUG_UNLOCK_TAP_COUNT; tap++) {
      const result = advanceDebugUnlockTap(state, now)
      expect(result.unlocked).toBe(false)
      expect(result.next.count).toBe(tap)
      state = result.next
      now += 400
    }

    const finalResult = advanceDebugUnlockTap(state, now)
    expect(finalResult.unlocked).toBe(true)
    expect(finalResult.next).toEqual({ count: 0, lastTapAt: null })
  })

  test('keeps counting on the exact window boundary and resets after it', () => {
    let state: TapSequenceState = { count: 0, lastTapAt: null }

    state = advanceDebugUnlockTap(state, 1000).next
    state = advanceDebugUnlockTap(state, 1000 + DEBUG_UNLOCK_TAP_WINDOW_MS).next
    expect(state.count).toBe(2)

    const afterTimeout = advanceDebugUnlockTap(
      state,
      1000 + DEBUG_UNLOCK_TAP_WINDOW_MS * 2 + 1,
    )
    expect(afterTimeout.unlocked).toBe(false)
    expect(afterTimeout.next.count).toBe(1)
  })
})
