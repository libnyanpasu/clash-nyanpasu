import { describe, expect, test } from 'vitest'
import {
  resolveProfileCardStatus,
  TRAFFIC_TURN_BUCKETS,
  trafficTurnDuration,
  type ResolveProfileCardStatusInput,
} from '@/pages/(main)/main/profiles/_modules/profile-card-status'
import { m } from '@/paraglide/messages'
import type { CoreView, CoreViewKind } from '@nyanpasu/query'

const coreViewOf = (kind: CoreViewKind): CoreView => ({
  kind,
  host: 'local',
  handingOffTo: null,
  controller: 'UnixSocket',
  restartAttempt: null,
  hasStopReason: kind === 'stopped_error',
  runningSince: kind === 'running' ? 1_700_000_000_000 : null,
  service: {
    kind: 'ready',
    busy: null,
    modeEnabled: false,
    coreHost: 'local',
    fallback: false,
    bundledVersion: '1.0.0',
    serviceVersion: '1.0.0',
    mismatch: null,
    restartAttempts: 0,
    canUninstall: false,
  },
  networkAtRisk: null,
  tunInactive: false,
})

const baseInput = (
  overrides: Partial<ResolveProfileCardStatusInput> = {},
): ResolveProfileCardStatusInput => ({
  isActive: true,
  isActivating: false,
  isDeactivating: false,
  isUpdating: false,
  isRestartingCore: false,
  updateFailed: false,
  updateErrorText: null,
  coreView: coreViewOf('running'),
  ...overrides,
})

describe('resolveProfileCardStatus', () => {
  test('maps resting active and inactive states', () => {
    expect(resolveProfileCardStatus(baseInput())).toEqual({
      kind: 'active',
      shapeState: 'active',
      badgeVariant: 'primary',
      badgeLabel: m.profile_is_active_label(),
      errorText: null,
      showLiveTraffic: true,
    })

    expect(
      resolveProfileCardStatus(baseInput({ isActive: false, coreView: null })),
    ).toEqual({
      kind: 'idle',
      shapeState: 'idle',
      badgeVariant: 'neutral',
      badgeLabel: null,
      errorText: null,
      showLiveTraffic: false,
    })
  })

  test('maps activating, deactivating, updating, and core restarting to running', () => {
    const activating = resolveProfileCardStatus(
      baseInput({ isActive: false, isActivating: true }),
    )
    expect(activating.kind).toBe('activating')
    expect(activating.shapeState).toBe('running')
    expect(activating.badgeLabel).toBe(m.profile_card_status_activating())
    expect(activating.showLiveTraffic).toBe(false)

    const deactivating = resolveProfileCardStatus(
      baseInput({ isActive: true, isDeactivating: true }),
    )
    expect(deactivating.kind).toBe('deactivating')
    expect(deactivating.shapeState).toBe('running')
    expect(deactivating.badgeLabel).toBe(m.profile_card_status_deactivating())
    expect(deactivating.showLiveTraffic).toBe(false)

    const updating = resolveProfileCardStatus(baseInput({ isUpdating: true }))
    expect(updating.kind).toBe('updating')
    expect(updating.shapeState).toBe('running')
    expect(updating.badgeLabel).toBe(m.profile_card_status_updating())
    expect(updating.showLiveTraffic).toBe(true)

    const restarting = resolveProfileCardStatus(
      baseInput({ isRestartingCore: true }),
    )
    expect(restarting.kind).toBe('core_restarting')
    expect(restarting.shapeState).toBe('running')
    expect(restarting.showLiveTraffic).toBe(false)

    const coreStarting = resolveProfileCardStatus(
      baseInput({ coreView: coreViewOf('starting') }),
    )
    expect(coreStarting.kind).toBe('core_restarting')
    expect(coreStarting.shapeState).toBe('running')
  })

  test('maps update failure and core error states to error', () => {
    const updateErr = resolveProfileCardStatus(
      baseInput({
        updateFailed: true,
        updateErrorText: 'Connection timed out',
      }),
    )
    expect(updateErr).toEqual({
      kind: 'update_error',
      shapeState: 'error',
      badgeVariant: 'error',
      badgeLabel: m.profile_card_status_update_failed(),
      errorText: 'Connection timed out',
      showLiveTraffic: true,
    })

    const persistedUpdateErr = resolveProfileCardStatus(
      baseInput({ updateFailed: true, updateErrorText: null }),
    )
    expect(persistedUpdateErr.errorText).toBe(m.profile_card_update_failed())

    const coreStopped = resolveProfileCardStatus(
      baseInput({
        updateFailed: true,
        coreView: coreViewOf('stopped_error'),
      }),
    )
    expect(coreStopped.kind).toBe('core_error')
    expect(coreStopped.shapeState).toBe('error')
    expect(coreStopped.badgeVariant).toBe('error')
    expect(coreStopped.badgeLabel).toBe(m.profile_card_status_core_stopped())
    expect(coreStopped.errorText).toBe(m.dashboard_widget_core_issue_crashed())
    expect(coreStopped.showLiveTraffic).toBe(false)

    const coreUnresponsive = resolveProfileCardStatus(
      baseInput({ coreView: coreViewOf('unresponsive') }),
    )
    expect(coreUnresponsive.kind).toBe('core_error')
    expect(coreUnresponsive.shapeState).toBe('error')
    expect(coreUnresponsive.badgeLabel).toBe(
      m.profile_card_status_core_unresponsive(),
    )
  })

  test('stays calmly active when core view is unavailable or unreadable', () => {
    expect(resolveProfileCardStatus(baseInput({ coreView: null })).kind).toBe(
      'active',
    )
    expect(
      resolveProfileCardStatus(
        baseInput({ coreView: coreViewOf('unreadable') }),
      ).kind,
    ).toBe('active')
  })
})

describe('trafficTurnDuration', () => {
  test('maps idle traffic to 16s and high traffic to 9s on coarse log steps', () => {
    expect(trafficTurnDuration(0)).toBe(16)
    expect(trafficTurnDuration(-100)).toBe(16)
    expect(trafficTurnDuration(Number.NaN)).toBe(16)
    expect(trafficTurnDuration(512)).toBe(16)
    expect(trafficTurnDuration(1024)).toBe(16)

    const low = trafficTurnDuration(16 * 1024)
    const mid = trafficTurnDuration(256 * 1024)
    const brisk = trafficTurnDuration(2 * 1024 * 1024)
    const high = trafficTurnDuration(20 * 1024 * 1024)

    expect(high).toBe(9)
    expect(low).toBeLessThanOrEqual(16)
    expect(mid).toBeLessThanOrEqual(low)
    expect(brisk).toBeLessThanOrEqual(mid)
    expect(high).toBeLessThanOrEqual(brisk)

    for (const duration of [low, mid, brisk, high]) {
      expect(TRAFFIC_TURN_BUCKETS).toContain(duration)
    }

    // Nearby samples stay in the same coarse bucket.
    expect(trafficTurnDuration(250 * 1024)).toBe(
      trafficTurnDuration(270 * 1024),
    )
  })
})
