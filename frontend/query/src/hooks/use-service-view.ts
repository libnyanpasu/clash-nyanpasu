import { useMemo } from 'react'
import type {
  ExecutionHost,
  ServicePhase,
  ServiceStatusSummary,
} from '@nyanpasu/rpc/types'
import { useServiceStatus } from '../ipc/use-service-status'
import { useSetting } from '../ipc/use-settings'
import { useCoreStatus } from './use-core-status'

export type ServiceViewKind =
  | 'loading'
  | 'not_installed'
  | 'stopped'
  | 'ready'
  | 'busy'
  | 'incompatible'
  | 'exhausted'
  | 'unknown'

export type ServiceBusyPhase = Extract<
  ServicePhase,
  'installing' | 'starting_daemon' | 'restarting' | 'uninstalling'
>

export interface ServiceView {
  kind: ServiceViewKind
  busy: ServiceBusyPhase | null
  /** The saved setting, not whether the service runs the core. */
  modeEnabled: boolean
  /** Where the core runs now; null while unknown. */
  coreHost: ExecutionHost | null
  /** Service mode is on while the core runs locally. */
  fallback: boolean
  /** The nyanpasu-service bundled with the app (`summary.version`). */
  bundledVersion: string | null
  /** The daemon's version when it reported one (`compat.server_version`). */
  serviceVersion: string | null
  /** Minimum service version, only for `incompatible`. */
  requiredVersion: string | null
  restartAttempts: number
  /** Uninstall is refused while the core runs on the service. */
  canUninstall: boolean
}

const isBusyPhase = (phase: ServicePhase): phase is ServiceBusyPhase =>
  phase === 'installing' ||
  phase === 'starting_daemon' ||
  phase === 'restarting' ||
  phase === 'uninstalling'

const classifyServicePhase = (
  service: ServiceStatusSummary | undefined,
): { kind: ServiceViewKind; busy: ServiceBusyPhase | null } => {
  if (!service || service.phase === 'probing') {
    return { kind: 'loading', busy: null }
  }

  if (isBusyPhase(service.phase)) {
    return { kind: 'busy', busy: service.phase }
  }

  if (
    service.phase === 'incompatible' ||
    service.compat.kind === 'incompatible' ||
    service.compat.kind === 'unparsable'
  ) {
    return { kind: 'incompatible', busy: null }
  }

  switch (service.phase) {
    case 'not_installed':
      return { kind: 'not_installed', busy: null }
    case 'daemon_stopped':
      return { kind: 'stopped', busy: null }
    case 'ready':
      return { kind: 'ready', busy: null }
    case 'exhausted':
      return { kind: 'exhausted', busy: null }
    case 'unknown':
      return { kind: 'unknown', busy: null }
  }
}

export function deriveServiceView(input: {
  modeEnabled: boolean | undefined
  coreHost: ExecutionHost | undefined
  service: ServiceStatusSummary | undefined
}): ServiceView {
  const { kind, busy } = classifyServicePhase(input.service)
  const modeEnabled = Boolean(input.modeEnabled)
  const coreHost = input.coreHost ?? null
  const fallback = modeEnabled && coreHost === 'local'
  const canUninstall =
    coreHost !== 'service' &&
    kind !== 'loading' &&
    kind !== 'busy' &&
    kind !== 'unknown' &&
    kind !== 'not_installed'

  const bundledVersion = input.service?.version ? input.service.version : null
  const compat = input.service?.compat
  const serviceVersion =
    compat &&
    (compat.kind === 'compatible' || compat.kind === 'incompatible') &&
    compat.server_version
      ? compat.server_version
      : null
  const requiredVersion =
    compat?.kind === 'incompatible' && compat.required_min
      ? compat.required_min
      : null

  return {
    kind,
    busy,
    modeEnabled,
    coreHost,
    fallback,
    bundledVersion,
    serviceVersion,
    requiredVersion,
    restartAttempts: input.service?.restart_attempts ?? 0,
    canUninstall,
  }
}

export function useServiceView(): ServiceView {
  const serviceMode = useSetting('enable_service_mode')

  const { data: coreStatus } = useCoreStatus()

  const { data: serviceStatus } = useServiceStatus()

  const modeEnabled = serviceMode.value ?? undefined
  const coreHost = coreStatus?.type

  return useMemo(
    () =>
      deriveServiceView({
        modeEnabled,
        coreHost,
        service: serviceStatus,
      }),
    [modeEnabled, coreHost, serviceStatus],
  )
}
