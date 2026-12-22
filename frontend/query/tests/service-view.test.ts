import { describe, expect, test } from 'vitest'
import type {
  ExecutionHost,
  ServiceCompatSummary,
  ServicePhase,
  ServiceStatusSummary,
} from '@nyanpasu/rpc/types'
import {
  deriveServiceView,
  type ServiceBusyPhase,
  type ServiceViewKind,
} from '../src/hooks/use-service-view'

const makeSummary = (
  overrides: Partial<ServiceStatusSummary> = {},
): ServiceStatusSummary => ({
  name: 'nyanpasu-service',
  version: '2.0.3',
  status: 'stopped',
  server_reported: false,
  phase: 'daemon_stopped',
  compat: { kind: 'unknown' },
  restart_attempts: 0,
  ...overrides,
})

describe('deriveServiceView', () => {
  test('maps undefined summary to loading with safe defaults', () => {
    const view = deriveServiceView({
      modeEnabled: undefined,
      coreHost: undefined,
      service: undefined,
    })

    expect(view).toEqual({
      kind: 'loading',
      busy: null,
      modeEnabled: false,
      coreHost: null,
      hostSwitching: false,
      fallback: false,
      bundledVersion: null,
      serviceVersion: null,
      requiredVersion: null,
      restartAttempts: 0,
      canUninstall: false,
    })
  })

  const phaseCases: {
    phase: ServicePhase
    expectedKind: ServiceViewKind
    expectedBusy: ServiceBusyPhase | null
    uninstallableOnLocal: boolean
  }[] = [
    {
      phase: 'probing',
      expectedKind: 'loading',
      expectedBusy: null,
      uninstallableOnLocal: false,
    },
    {
      phase: 'not_installed',
      expectedKind: 'not_installed',
      expectedBusy: null,
      uninstallableOnLocal: false,
    },
    {
      phase: 'daemon_stopped',
      expectedKind: 'stopped',
      expectedBusy: null,
      uninstallableOnLocal: true,
    },
    {
      phase: 'ready',
      expectedKind: 'ready',
      expectedBusy: null,
      uninstallableOnLocal: true,
    },
    {
      phase: 'installing',
      expectedKind: 'busy',
      expectedBusy: 'installing',
      uninstallableOnLocal: false,
    },
    {
      phase: 'starting_daemon',
      expectedKind: 'busy',
      expectedBusy: 'starting_daemon',
      uninstallableOnLocal: false,
    },
    {
      phase: 'restarting',
      expectedKind: 'busy',
      expectedBusy: 'restarting',
      uninstallableOnLocal: false,
    },
    {
      phase: 'uninstalling',
      expectedKind: 'busy',
      expectedBusy: 'uninstalling',
      uninstallableOnLocal: false,
    },
    {
      phase: 'incompatible',
      expectedKind: 'incompatible',
      expectedBusy: null,
      uninstallableOnLocal: true,
    },
    {
      phase: 'exhausted',
      expectedKind: 'exhausted',
      expectedBusy: null,
      uninstallableOnLocal: true,
    },
    {
      phase: 'unknown',
      expectedKind: 'unknown',
      expectedBusy: null,
      uninstallableOnLocal: false,
    },
  ]

  const modeCases: (boolean | undefined)[] = [false, true, undefined]
  const hostCases: (ExecutionHost | undefined)[] = [
    'local',
    'service',
    undefined,
  ]

  test.each(
    phaseCases.flatMap((phaseCase) =>
      modeCases.flatMap((modeEnabled) =>
        hostCases.map((coreHost) => ({
          ...phaseCase,
          modeEnabled,
          coreHost,
        })),
      ),
    ),
  )(
    'phase=$phase mode=$modeEnabled host=$coreHost',
    ({
      phase,
      expectedKind,
      expectedBusy,
      uninstallableOnLocal,
      modeEnabled,
      coreHost,
    }) => {
      const view = deriveServiceView({
        modeEnabled,
        coreHost,
        service: makeSummary({ phase }),
      })

      expect(view.kind).toBe(expectedKind)
      expect(view.busy).toBe(expectedBusy)
      expect(view.modeEnabled).toBe(Boolean(modeEnabled))
      expect(view.coreHost).toBe(coreHost ?? null)
      expect(view.fallback).toBe(Boolean(modeEnabled) && coreHost === 'local')
      expect(view.canUninstall).toBe(
        coreHost !== 'service' && uninstallableOnLocal,
      )
    },
  )

  test('incompatible or unparsable compat takes precedence over non-busy non-probing phases', () => {
    const compatCases: ServiceCompatSummary[] = [
      {
        kind: 'incompatible',
        server_version: '1.9.0',
        required_major: 2,
        required_min: '2.0.0',
      },
      { kind: 'unparsable' },
    ]

    for (const compat of compatCases) {
      const readyView = deriveServiceView({
        modeEnabled: true,
        coreHost: 'local',
        service: makeSummary({ phase: 'ready', compat }),
      })
      expect(readyView.kind).toBe('incompatible')

      // Busy and probing still win over compat.
      const busyView = deriveServiceView({
        modeEnabled: true,
        coreHost: 'local',
        service: makeSummary({ phase: 'restarting', compat }),
      })
      expect(busyView.kind).toBe('busy')
      expect(busyView.busy).toBe('restarting')

      const probingView = deriveServiceView({
        modeEnabled: true,
        coreHost: 'local',
        service: makeSummary({ phase: 'probing', compat }),
      })
      expect(probingView.kind).toBe('loading')
    }
  })

  test('extracts bundled, service, and required versions and restart attempts', () => {
    const incompatible = deriveServiceView({
      modeEnabled: false,
      coreHost: 'local',
      service: makeSummary({
        version: '2.1.0',
        phase: 'incompatible',
        compat: {
          kind: 'incompatible',
          server_version: '1.8.2',
          required_major: 2,
          required_min: '2.0.0',
        },
        restart_attempts: 2,
      }),
    })

    expect(incompatible.bundledVersion).toBe('2.1.0')
    expect(incompatible.serviceVersion).toBe('1.8.2')
    expect(incompatible.requiredVersion).toBe('2.0.0')
    expect(incompatible.restartAttempts).toBe(2)

    const compatible = deriveServiceView({
      modeEnabled: true,
      coreHost: 'service',
      service: makeSummary({
        version: '2.1.0',
        phase: 'ready',
        compat: { kind: 'compatible', server_version: '2.1.0' },
      }),
    })

    expect(compatible.bundledVersion).toBe('2.1.0')
    expect(compatible.serviceVersion).toBe('2.1.0')
    expect(compatible.requiredVersion).toBeNull()

    const emptyBundled = deriveServiceView({
      modeEnabled: false,
      coreHost: 'local',
      service: makeSummary({
        version: '',
        phase: 'not_installed',
        compat: { kind: 'unknown' },
      }),
    })

    expect(emptyBundled.bundledVersion).toBeNull()
    expect(emptyBundled.serviceVersion).toBeNull()
    expect(emptyBundled.requiredVersion).toBeNull()
  })
})

test('a local host is not a fallback while the core is being moved', () => {
  const input = {
    modeEnabled: true,
    coreHost: 'local',
    service: undefined,
  } as const

  expect(deriveServiceView(input).fallback).toBe(true)
  expect(deriveServiceView({ ...input, hostSwitching: true }).fallback).toBe(
    false,
  )
})
