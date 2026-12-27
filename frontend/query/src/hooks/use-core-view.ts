import { useMemo } from 'react'
import type {
  ControllerKind,
  CoreStatusSummary,
  ExecutionHost,
} from '@nyanpasu/rpc/types'
import { useQuery } from '@tanstack/react-query'
import { invokeQuery } from '../ipc/query-options'
import { useServiceStatus } from '../ipc/use-service-status'
import { useClashSettings, useSetting } from '../ipc/use-settings'
import { useQueryApi } from '../provider/rpc-provider'
import { useServiceModeSwitching } from './use-service-mode'
import { deriveServiceView, type ServiceView } from './use-service-view'

export type CoreViewKind =
  | 'loading'
  | 'unreadable'
  | 'host_unreachable'
  | 'handing_off'
  | 'starting'
  | 'switching'
  | 'restarting'
  | 'stopping'
  | 'stopped_error'
  | 'stopped'
  | 'unknown'
  | 'unresponsive'
  | 'fallback'
  | 'running'

export type CoreNetworkAtRisk = 'system_proxy' | 'tun'

export interface CoreView {
  kind: CoreViewKind
  host: ExecutionHost | null
  handingOffTo: ExecutionHost | null
  controller: ControllerKind | null
  restartAttempt: number | null
  hasStopReason: boolean
  runningSince: number | null
  service: ServiceView
  networkAtRisk: CoreNetworkAtRisk | null
  /**
   * TUN mode is on and the core runs, but the core reports its TUN listener
   * off: it could not create the interface, so TUN captures no traffic. `null`
   * while the listener state is not settled, such as during a restart.
   */
  tunInactive: boolean | null
}

export interface DeriveCoreViewInput {
  summary: CoreStatusSummary | undefined
  summaryError: unknown
  service: ServiceView
  systemProxyOn: boolean
  tunOn: boolean
  /** The settled listener state from `resolveTunInactive`. */
  tunInactive: boolean | null
}

const resolveNetworkAtRisk = (
  systemProxyOn: boolean,
  tunOn: boolean,
): CoreNetworkAtRisk | null => {
  if (tunOn) {
    return 'tun'
  }

  if (systemProxyOn) {
    return 'system_proxy'
  }

  return null
}

const TUN_LISTENER_POLL_INTERVAL = 5000

/** How long a starting listener may report off before it counts as failed. */
const TUN_LISTENER_GRACE_PERIOD = 3000

export interface ResolveTunInactiveInput {
  /** `tun-enabled` of the live core config; absent when not reported. */
  listening: boolean | null | undefined
  /** When the live core config was last read. */
  readAt: number
  /**
   * When the clash settings were last read. They are read again after every
   * apply, core start and restart, so an older live config may describe the
   * listener before that change.
   */
  settingsReadAt: number
}

/** Whether the listener failed, or `null` until a live read can tell. */
export function resolveTunInactive({
  listening,
  readAt,
  settingsReadAt,
}: ResolveTunInactiveInput): boolean | null {
  if (readAt === 0 || readAt < settingsReadAt) {
    return null
  }

  if (listening !== false) {
    return false
  }

  return readAt >= settingsReadAt + TUN_LISTENER_GRACE_PERIOD ? true : null
}

const resolveRunningSince = (stateChangedAt: number): number | null =>
  stateChangedAt > 0 ? stateChangedAt : null

export function deriveCoreView(input: DeriveCoreViewInput): CoreView {
  const { summary, summaryError, service, systemProxyOn, tunOn } = input

  const base: Omit<CoreView, 'kind'> = {
    host: summary?.host ?? null,
    handingOffTo: null,
    controller: null,
    restartAttempt: null,
    hasStopReason: false,
    runningSince: null,
    service,
    networkAtRisk: null,
    tunInactive: tunOn ? null : false,
  }

  if (summaryError != null) {
    return { ...base, kind: 'unreadable' }
  }

  if (!summary) {
    return { ...base, kind: 'loading' }
  }

  const networkAtRisk = resolveNetworkAtRisk(systemProxyOn, tunOn)
  const connectedController =
    summary.connectivity.kind === 'connected'
      ? (summary.controller ?? null)
      : null

  if (summary.connectivity.kind === 'degraded') {
    return {
      ...base,
      kind: 'host_unreachable',
      host: summary.connectivity.desired,
      networkAtRisk,
    }
  }

  if (summary.connectivity.kind === 'handing_off') {
    return {
      ...base,
      kind: 'handing_off',
      handingOffTo: summary.connectivity.to,
    }
  }

  const state = summary.state

  if (!state) {
    return { ...base, kind: 'unknown' }
  }

  if ('Starting' in state && state.Starting != null) {
    return { ...base, kind: 'starting' }
  }

  if ('Switching' in state && state.Switching != null) {
    return { ...base, kind: 'switching' }
  }

  if ('Restarting' in state && state.Restarting != null) {
    return {
      ...base,
      kind: 'restarting',
      restartAttempt: state.Restarting.attempt,
      networkAtRisk,
    }
  }

  if ('Stopping' in state && state.Stopping != null) {
    return { ...base, kind: 'stopping' }
  }

  if ('Stopped' in state && state.Stopped != null) {
    const kind: CoreViewKind =
      state.Stopped.reason_kind === 'error' ? 'stopped_error' : 'stopped'

    return {
      ...base,
      kind,
      hasStopReason: state.Stopped.has_reason,
      networkAtRisk,
      tunInactive: false,
    }
  }

  if ('Running' in state && state.Running != null) {
    if (summary.healthy === false) {
      return {
        ...base,
        kind: 'unresponsive',
        controller: connectedController,
        networkAtRisk,
      }
    }

    const runningSince = resolveRunningSince(summary.state_changed_at)
    const tunInactive = tunOn ? input.tunInactive : false

    if (
      service.fallback &&
      service.kind !== 'loading' &&
      summary.host === 'local'
    ) {
      return {
        ...base,
        kind: 'fallback',
        controller: connectedController,
        runningSince,
        tunInactive,
      }
    }

    return {
      ...base,
      kind: 'running',
      controller: connectedController,
      runningSince,
      tunInactive,
    }
  }

  return { ...base, kind: 'unknown' }
}

export function useCoreView() {
  const api = useQueryApi()
  const statusOptions = api.queries.getCoreStatusSummary()

  const summaryQuery = useQuery({
    queryKey: statusOptions.queryKey,
    queryFn: async () => await invokeQuery(statusOptions),
  })

  const serviceMode = useSetting('enable_service_mode')

  const { data: serviceStatus } = useServiceStatus()

  const switching = useServiceModeSwitching()
  const hostSwitching =
    switching || summaryQuery.data?.connectivity.kind === 'handing_off'

  const { value: enableSystemProxy } = useSetting('enable_system_proxy')

  const { data: clashSettings, dataUpdatedAt: settingsReadAt } =
    useClashSettings().query
  const enableTunMode = clashSettings?.enable_tun_mode

  const coreState = summaryQuery.data?.state
  const coreRunning =
    coreState != null && 'Running' in coreState && coreState.Running != null

  // The core reports a failed TUN listener only in its live config. It is
  // polled until the listener runs or the core turns out not to report it,
  // because a listener that fails after the start leaves no state event behind.
  const liveSettingsQuery = useQuery({
    ...api.queries.clashApiGetSettings(),
    refetchInterval: (query) =>
      enableTunMode &&
      coreRunning &&
      resolveTunInactive({
        listening: query.state.data?.['tun-enabled'],
        readAt: query.state.dataUpdatedAt,
        settingsReadAt,
      }) !== false
        ? TUN_LISTENER_POLL_INTERVAL
        : false,
  })

  const tunInactive = resolveTunInactive({
    listening: liveSettingsQuery.data?.['tun-enabled'],
    readAt: liveSettingsQuery.dataUpdatedAt,
    settingsReadAt,
  })

  const service = useMemo(
    () =>
      deriveServiceView({
        modeEnabled: serviceMode.value ?? undefined,
        coreHost: summaryQuery.data?.host,
        service: serviceStatus,
        hostSwitching,
      }),
    [serviceMode.value, summaryQuery.data?.host, serviceStatus, hostSwitching],
  )

  const view = useMemo(
    () =>
      deriveCoreView({
        summary: summaryQuery.data,
        summaryError: summaryQuery.error,
        service,
        systemProxyOn: Boolean(enableSystemProxy),
        tunOn: Boolean(enableTunMode),
        tunInactive,
      }),
    [
      summaryQuery.data,
      summaryQuery.error,
      service,
      enableSystemProxy,
      enableTunMode,
      tunInactive,
    ],
  )

  return {
    view,
    summaryError: summaryQuery.error,
    refetch: summaryQuery.refetch,
    isRefetching: summaryQuery.isRefetching,
  }
}
