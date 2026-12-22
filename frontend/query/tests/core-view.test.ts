import { describe, expect, test } from 'vitest'
import type { CoreStatusSummary } from '@nyanpasu/rpc/types'
import {
  deriveCoreView,
  resolveTunInactive,
  type CoreNetworkAtRisk,
  type CoreViewKind,
} from '../src/hooks/use-core-view'
import type { ServiceView } from '../src/hooks/use-service-view'

const makeService = (overrides: Partial<ServiceView> = {}): ServiceView => ({
  kind: 'ready',
  busy: null,
  modeEnabled: false,
  coreHost: 'local',
  fallback: false,
  bundledVersion: '2.0.3',
  serviceVersion: '2.0.3',
  requiredVersion: null,
  restartAttempts: 0,
  hostSwitching: false,
  canUninstall: true,
  ...overrides,
})

const makeSummary = (
  overrides: Partial<CoreStatusSummary> = {},
): CoreStatusSummary => ({
  controller: 'NamedPipe',
  host: 'local',
  connectivity: { kind: 'connected' },
  generation: 1,
  state: { Running: { epoch: 1 } },
  state_changed_at: 1_700_000_000_000,
  revision: { epoch: 1, generation: 1 },
  healthy: true,
  ...overrides,
})

describe('deriveCoreView', () => {
  const cases: {
    name: string
    summary: CoreStatusSummary | undefined
    summaryError?: unknown
    service?: ServiceView
    systemProxyOn?: boolean
    tunOn?: boolean
    tunInactive?: boolean | null
    expectedKind: CoreViewKind
    expectedHost?: 'local' | 'service' | null
    expectedHandingOffTo?: 'local' | 'service' | null
    expectedController?: CoreStatusSummary['controller']
    expectedAttempt?: number | null
    expectedHasStopReason?: boolean
    expectedRunningSince?: number | null
    expectedNetworkAtRisk?: CoreNetworkAtRisk | null
    expectedTunInactive?: boolean | null
  }[] = [
    {
      name: 'undefined summary without error -> loading',
      summary: undefined,
      expectedKind: 'loading',
      expectedHost: null,
      expectedController: null,
      expectedRunningSince: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'query error without summary -> unreadable',
      summary: undefined,
      summaryError: new Error('rpc failed'),
      systemProxyOn: true,
      expectedKind: 'unreadable',
      expectedHost: null,
      expectedController: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'query error overrides stale running summary -> unreadable',
      summary: makeSummary(),
      summaryError: new Error('timeout'),
      expectedKind: 'unreadable',
      expectedHost: 'local',
      expectedController: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'degraded connectivity overrides Running -> host_unreachable',
      summary: makeSummary({
        host: 'service',
        connectivity: { kind: 'degraded', desired: 'service' },
        state: { Running: { epoch: 2 } },
        healthy: true,
      }),
      systemProxyOn: true,
      expectedKind: 'host_unreachable',
      expectedHost: 'service',
      expectedController: null,
      expectedRunningSince: null,
      expectedNetworkAtRisk: 'system_proxy',
    },
    {
      name: 'handing_off overrides state -> handing_off',
      summary: makeSummary({
        host: 'local',
        connectivity: { kind: 'handing_off', from: 'local', to: 'service' },
        state: { Running: { epoch: 1 } },
      }),
      systemProxyOn: true,
      expectedKind: 'handing_off',
      expectedHost: 'local',
      expectedHandingOffTo: 'service',
      expectedController: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'null state -> unknown',
      summary: makeSummary({ state: null }),
      expectedKind: 'unknown',
      expectedController: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Starting -> starting',
      summary: makeSummary({ state: { Starting: { epoch: 2 } } }),
      systemProxyOn: true,
      expectedKind: 'starting',
      expectedController: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Switching -> switching',
      summary: makeSummary({ state: { Switching: { from: 1, to: 2 } } }),
      tunOn: true,
      expectedKind: 'switching',
      expectedController: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Restarting preserves attempt and sets networkAtRisk',
      summary: makeSummary({
        host: 'service',
        state: { Restarting: { epoch: 3, attempt: 2 } },
      }),
      tunOn: true,
      expectedKind: 'restarting',
      expectedHost: 'service',
      expectedAttempt: 2,
      expectedController: null,
      expectedNetworkAtRisk: 'tun',
    },
    {
      name: 'Stopping -> stopping',
      summary: makeSummary({ state: { Stopping: { epoch: 1 } } }),
      systemProxyOn: true,
      expectedKind: 'stopping',
      expectedController: null,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Stopped with has_reason=false -> stopped',
      summary: makeSummary({
        state: { Stopped: { has_reason: false, reason_kind: null } },
      }),
      expectedKind: 'stopped',
      expectedHasStopReason: false,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Stopped by user -> stopped with hasStopReason',
      summary: makeSummary({
        state: { Stopped: { has_reason: true, reason_kind: 'user' } },
      }),
      systemProxyOn: true,
      expectedKind: 'stopped',
      expectedHasStopReason: true,
      expectedNetworkAtRisk: 'system_proxy',
    },
    {
      name: 'Stopped after clean exit -> stopped with hasStopReason',
      summary: makeSummary({
        state: { Stopped: { has_reason: true, reason_kind: 'finished' } },
      }),
      expectedKind: 'stopped',
      expectedHasStopReason: true,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Stopped with error reason_kind -> stopped_error',
      summary: makeSummary({
        state: { Stopped: { has_reason: true, reason_kind: 'error' } },
      }),
      systemProxyOn: true,
      expectedKind: 'stopped_error',
      expectedHasStopReason: true,
      expectedNetworkAtRisk: 'system_proxy',
    },
    {
      name: 'Stopped without reason_kind falls back to stopped',
      summary: makeSummary({
        state: { Stopped: { has_reason: true, reason_kind: null } },
      }),
      expectedKind: 'stopped',
      expectedHasStopReason: true,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Running + healthy=false overrides fallback -> unresponsive',
      summary: makeSummary({
        host: 'local',
        controller: 'UnixSocket',
        state: { Running: { epoch: 1 } },
        healthy: false,
      }),
      service: makeService({
        kind: 'incompatible',
        modeEnabled: true,
        coreHost: 'local',
        fallback: true,
      }),
      systemProxyOn: true,
      tunOn: true,
      expectedKind: 'unresponsive',
      expectedController: 'UnixSocket',
      expectedRunningSince: null,
      expectedNetworkAtRisk: 'tun',
    },
    {
      name: 'Running + healthy=true + service fallback -> fallback with uptime',
      summary: makeSummary({
        host: 'local',
        controller: 'NamedPipe',
        state: { Running: { epoch: 1 } },
        state_changed_at: 1_700_000_000_000,
        healthy: true,
      }),
      service: makeService({
        kind: 'incompatible',
        modeEnabled: true,
        coreHost: 'local',
        fallback: true,
        serviceVersion: '1.9.0',
        requiredVersion: '2.0.3',
      }),
      systemProxyOn: true,
      expectedKind: 'fallback',
      expectedController: 'NamedPipe',
      expectedRunningSince: 1_700_000_000_000,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Running + fallback while service is still loading stays running',
      summary: makeSummary({ host: 'local', healthy: true }),
      service: makeService({
        kind: 'loading',
        modeEnabled: true,
        coreHost: 'local',
        fallback: true,
      }),
      expectedKind: 'running',
      expectedRunningSince: 1_700_000_000_000,
    },
    {
      name: 'Running + healthy=null -> running',
      summary: makeSummary({
        host: 'service',
        controller: 'Http',
        state: { Running: { epoch: 1 } },
        state_changed_at: 1_700_000_000_000,
        healthy: null,
      }),
      service: makeService({ modeEnabled: true, coreHost: 'service' }),
      systemProxyOn: true,
      expectedKind: 'running',
      expectedHost: 'service',
      expectedController: 'Http',
      expectedRunningSince: 1_700_000_000_000,
      expectedNetworkAtRisk: null,
    },
    {
      name: 'Running + TUN on + listener failed -> tunInactive',
      summary: makeSummary(),
      tunOn: true,
      tunInactive: true,
      expectedKind: 'running',
      expectedTunInactive: true,
    },
    {
      name: 'Running + TUN on + listener not settled -> unsettled',
      summary: makeSummary(),
      tunOn: true,
      tunInactive: null,
      expectedKind: 'running',
      expectedTunInactive: null,
    },
    {
      name: 'Running + TUN off + listener off -> not tunInactive',
      summary: makeSummary(),
      tunOn: false,
      tunInactive: true,
      expectedKind: 'running',
      expectedTunInactive: false,
    },
    {
      name: 'Unresponsive + TUN on + listener failed -> unsettled',
      summary: makeSummary({ healthy: false }),
      tunOn: true,
      tunInactive: true,
      expectedKind: 'unresponsive',
      expectedTunInactive: null,
    },
    {
      name: 'Stopped + TUN on + listener failed -> not tunInactive',
      summary: makeSummary({
        state: { Stopped: { has_reason: false, reason_kind: null } },
      }),
      tunOn: true,
      tunInactive: true,
      expectedKind: 'stopped',
      expectedTunInactive: false,
    },
    {
      name: 'Running with state_changed_at=0 omits runningSince',
      summary: makeSummary({ state_changed_at: 0 }),
      expectedKind: 'running',
      expectedRunningSince: null,
    },
    {
      name: 'Running with shut_down connectivity clears controller',
      summary: makeSummary({ connectivity: { kind: 'shut_down' } }),
      expectedKind: 'running',
      expectedController: null,
    },
  ]

  test.each(cases)(
    '$name',
    ({
      summary,
      summaryError = null,
      service = makeService(),
      systemProxyOn = false,
      tunOn = false,
      tunInactive = null,
      expectedKind,
      expectedHost,
      expectedHandingOffTo,
      expectedController,
      expectedAttempt,
      expectedHasStopReason,
      expectedRunningSince,
      expectedNetworkAtRisk,
      expectedTunInactive,
    }) => {
      const view = deriveCoreView({
        summary,
        summaryError,
        service,
        systemProxyOn,
        tunOn,
        tunInactive,
      })

      expect(view.kind).toBe(expectedKind)
      if (expectedHost !== undefined) {
        expect(view.host).toBe(expectedHost)
      }
      if (expectedHandingOffTo !== undefined) {
        expect(view.handingOffTo).toBe(expectedHandingOffTo)
      }
      if (expectedController !== undefined) {
        expect(view.controller).toBe(expectedController)
      }
      if (expectedAttempt !== undefined) {
        expect(view.restartAttempt).toBe(expectedAttempt)
      }
      if (expectedHasStopReason !== undefined) {
        expect(view.hasStopReason).toBe(expectedHasStopReason)
      }
      if (expectedRunningSince !== undefined) {
        expect(view.runningSince).toBe(expectedRunningSince)
      }
      if (expectedNetworkAtRisk !== undefined) {
        expect(view.networkAtRisk).toBe(expectedNetworkAtRisk)
      }
      if (expectedTunInactive !== undefined) {
        expect(view.tunInactive).toBe(expectedTunInactive)
      }
    },
  )
})

test.each([
  { name: 'never read', listening: undefined, readAt: 0, expected: null },
  {
    name: 'read before the settings changed',
    listening: false,
    readAt: 9_999,
    expected: null,
  },
  {
    name: 'off while the listener may still start',
    listening: false,
    readAt: 12_999,
    expected: null,
  },
  {
    name: 'still off after the grace period',
    listening: false,
    readAt: 13_000,
    expected: true,
  },
  { name: 'running', listening: true, readAt: 10_000, expected: false },
  { name: 'not reported', listening: null, readAt: 10_000, expected: false },
])('resolveTunInactive: $name', ({ listening, readAt, expected }) => {
  expect(
    resolveTunInactive({ listening, readAt, settingsReadAt: 10_000 }),
  ).toBe(expected)
})
