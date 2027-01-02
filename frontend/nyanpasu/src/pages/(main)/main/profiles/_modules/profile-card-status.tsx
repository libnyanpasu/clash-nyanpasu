import { clamp } from 'es-toolkit'
import { motion, useReducedMotion } from 'motion/react'
import { useContext, type ReactNode } from 'react'
import { ActionSwapText } from '@nyanpasu/ui/action-swap-text'
import { Badge, type BadgeVariant } from '@nyanpasu/ui/badge'
import { StatusShape, type StatusShapeState } from '@nyanpasu/ui/status-shape'
import {
  canCallCommand,
  CapabilitiesContext,
  permits,
} from '@/components/auth/capabilities'
import { useBlockTask } from '@/components/providers/block-task-provider'
import {
  CORE_PRESENTATION,
  resolveCoreIssue,
} from '@/components/widgets/core-status/core-presentation'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import {
  useClashTraffic,
  useCoreView,
  useHasClashWSProvider,
  useRestartCore,
  type CoreView,
} from '@nyanpasu/query'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'

const MIN_TRAFFIC_BYTES_PER_SEC = 1024
const MAX_TRAFFIC_BYTES_PER_SEC = 16 * 1024 * 1024
const TRAFFIC_LOG_SPAN = Math.log10(
  MAX_TRAFFIC_BYTES_PER_SEC / MIN_TRAFFIC_BYTES_PER_SEC,
)

/** Coarse rotation periods (seconds per turn) from idle traffic to high load. */
export const TRAFFIC_TURN_BUCKETS = [16, 14, 12, 10, 9] as const

/**
 * Maps live combined bytes/s onto a coarse rotation period between 16s (idle)
 * and 9s (high traffic) on a log scale so sample jitter does not constantly
 * restart the speed transition.
 */
export function trafficTurnDuration(bytesPerSec: number): number {
  if (
    !Number.isFinite(bytesPerSec) ||
    bytesPerSec <= MIN_TRAFFIC_BYTES_PER_SEC
  ) {
    return TRAFFIC_TURN_BUCKETS[0]
  }

  const ratio = clamp(
    Math.log10(bytesPerSec / MIN_TRAFFIC_BYTES_PER_SEC) / TRAFFIC_LOG_SPAN,
    0,
    1,
  )
  const index = Math.min(
    TRAFFIC_TURN_BUCKETS.length - 1,
    Math.round(ratio * (TRAFFIC_TURN_BUCKETS.length - 1)),
  )

  return TRAFFIC_TURN_BUCKETS[index]
}

export type ProfileCardStatusKind =
  | 'idle'
  | 'active'
  | 'activating'
  | 'deactivating'
  | 'updating'
  | 'core_restarting'
  | 'update_error'
  | 'core_error'

export interface ProfileCardStatus {
  kind: ProfileCardStatusKind
  shapeState: StatusShapeState
  badgeVariant: BadgeVariant
  badgeLabel: string | null
  errorText: string | null
  showLiveTraffic: boolean
}

export interface ResolveProfileCardStatusInput {
  isActive: boolean
  isActivating: boolean
  isDeactivating: boolean
  isUpdating: boolean
  isRestartingCore: boolean
  updateFailed: boolean
  updateErrorText: string | null
  coreView: CoreView | null
}

/**
 * Maps activation, subscription sync, and core runtime state onto the single
 * status presentation shared by the featured profile card and the detail
 * overview card.
 */
export function resolveProfileCardStatus({
  isActive,
  isActivating,
  isDeactivating,
  isUpdating,
  isRestartingCore,
  updateFailed,
  updateErrorText,
  coreView,
}: ResolveProfileCardStatusInput): ProfileCardStatus {
  if (isActivating) {
    return {
      kind: 'activating',
      shapeState: 'running',
      badgeVariant: 'primary',
      badgeLabel: m.profile_card_status_activating(),
      errorText: null,
      showLiveTraffic: false,
    }
  }

  if (isDeactivating) {
    return {
      kind: 'deactivating',
      shapeState: 'running',
      badgeVariant: 'neutral',
      badgeLabel: m.profile_card_status_deactivating(),
      errorText: null,
      showLiveTraffic: false,
    }
  }

  if (!isActive) {
    if (isUpdating) {
      return {
        kind: 'updating',
        shapeState: 'running',
        badgeVariant: 'primary',
        badgeLabel: m.profile_card_status_updating(),
        errorText: null,
        showLiveTraffic: false,
      }
    }

    if (updateFailed) {
      return {
        kind: 'update_error',
        shapeState: 'error',
        badgeVariant: 'error',
        badgeLabel: m.profile_card_status_update_failed(),
        errorText: updateErrorText ?? m.profile_card_update_failed(),
        showLiveTraffic: false,
      }
    }

    return {
      kind: 'idle',
      shapeState: 'idle',
      badgeVariant: 'neutral',
      badgeLabel: null,
      errorText: null,
      showLiveTraffic: false,
    }
  }

  if (isUpdating) {
    return {
      kind: 'updating',
      shapeState: 'running',
      badgeVariant: 'primary',
      badgeLabel: m.profile_card_status_updating(),
      errorText: null,
      showLiveTraffic: true,
    }
  }

  const corePresentation = coreView ? CORE_PRESENTATION[coreView.kind] : null

  if (isRestartingCore || corePresentation?.shapeState === 'running') {
    return {
      kind: 'core_restarting',
      shapeState: 'running',
      badgeVariant: 'primary',
      badgeLabel:
        corePresentation?.pillLabel() ||
        m.dashboard_widget_core_status_restarting(),
      errorText: null,
      showLiveTraffic: false,
    }
  }

  if (coreView && corePresentation?.shapeState === 'error') {
    return {
      kind: 'core_error',
      shapeState: 'error',
      badgeVariant: 'error',
      badgeLabel:
        coreView.kind === 'unresponsive'
          ? m.profile_card_status_core_unresponsive()
          : m.profile_card_status_core_stopped(),
      errorText:
        resolveCoreIssue(coreView)?.headline ??
        m.dashboard_widget_core_issue_crashed(),
      showLiveTraffic: false,
    }
  }

  if (updateFailed) {
    return {
      kind: 'update_error',
      shapeState: 'error',
      badgeVariant: 'error',
      badgeLabel: m.profile_card_status_update_failed(),
      errorText: updateErrorText ?? m.profile_card_update_failed(),
      showLiveTraffic: true,
    }
  }

  return {
    kind: 'active',
    shapeState: 'active',
    badgeVariant: 'primary',
    badgeLabel: m.profile_is_active_label(),
    errorText: null,
    showLiveTraffic: true,
  }
}

function useCanReadTraffic() {
  const capabilities = useContext(CapabilitiesContext)
  const hasClashWS = useHasClashWSProvider()

  if (!hasClashWS) {
    return false
  }

  if (!capabilities) {
    return true
  }

  return (
    permits(capabilities.permissions, 'traffic:read') &&
    canCallCommand(capabilities, 'get_clash_ws_snapshot')
  )
}

function useCanReadCore() {
  const capabilities = useContext(CapabilitiesContext)

  if (!capabilities) {
    return true
  }

  return canCallCommand(capabilities, 'get_core_status_summary')
}

function CoreViewSubscription({
  children,
}: {
  children: (coreView: CoreView) => ReactNode
}) {
  const { view } = useCoreView()

  return <>{children(view)}</>
}

/**
 * Subscribes to `useCoreView` only when the card is active and the caller has
 * permission to read core status, avoiding unauthorized RPCs for restricted
 * WebUI viewers.
 */
export function ProfileCoreViewBridge({
  enabled,
  children,
}: {
  enabled: boolean
  children: (coreView: CoreView | null) => ReactNode
}) {
  const canReadCore = useCanReadCore()

  if (!enabled || !canReadCore) {
    return <>{children(null)}</>
  }

  return <CoreViewSubscription>{children}</CoreViewSubscription>
}

export function useProfileCoreRestart() {
  const capabilities = useContext(CapabilitiesContext)
  const restartCoreMutation = useRestartCore()

  const canRestartCore = capabilities
    ? canCallCommand(capabilities, 'restart_sidecar')
    : true

  const restartTask = useBlockTask('core-manager-restart-sidecar', async () => {
    await restartCoreMutation.mutateAsync()
  })

  return {
    canRestartCore,
    isRestartingCore: restartTask.isPending,
    handleRestartCore: async () => {
      try {
        await restartTask.execute()
      } catch (error) {
        message(formatError(error), {
          title: m.settings_clash_core_manager_card_restart_sidecar_error(),
          kind: 'error',
          error,
        })
      }
    },
  }
}

const SHAPE_TONE_CLASS: Record<StatusShapeState, string> = {
  idle: 'text-on-surface-variant',
  active: 'text-primary',
  running: 'text-primary',
  error: 'text-error',
}

const SHAPE_OPACITY_CLASS: Record<StatusShapeState, string> = {
  idle: 'opacity-8',
  active: 'opacity-12',
  running: 'opacity-12',
  error: 'opacity-18',
}

function TrafficDrivenStatusShape({
  state,
  shapeClassName,
  className,
}: {
  state: StatusShapeState
  shapeClassName: string
  className: string
}) {
  const { data } = useClashTraffic()
  const latest = data.at(-1)
  const bytesPerSec = (latest?.down ?? 0) + (latest?.up ?? 0)
  const turnDuration = trafficTurnDuration(bytesPerSec)

  return (
    <StatusShape
      state={state}
      motionConfig={
        state === 'active' ? { active: { turnDuration } } : undefined
      }
      className={className}
      shapeClassName={shapeClassName}
    />
  )
}

/**
 * Corner `StatusShape` shared by the active profile card and the detail
 * overview card. Keeps one stable `StatusShape` instance across state changes
 * so rotation angle and completion/failure ripples are preserved, while
 * isolating live traffic reads inside this leaf component.
 */
export function ProfileCardStatusShape({
  state,
  compact = false,
}: {
  state: StatusShapeState
  /** Keeps the small shape on wide cards that have no title row above the quota. */
  compact?: boolean
}) {
  const canReadTraffic = useCanReadTraffic()
  const toneClass = SHAPE_TONE_CLASS[state]
  const shapeClassName = cn(
    '-top-10 -right-10 size-36 transition-opacity duration-300 motion-reduce:transition-none',
    !compact && '@md:-top-15 @md:-right-13 @md:size-54',
    SHAPE_OPACITY_CLASS[state],
  )

  if (canReadTraffic) {
    return (
      <TrafficDrivenStatusShape
        state={state}
        className={toneClass}
        shapeClassName={shapeClassName}
      />
    )
  }

  return (
    <StatusShape
      state={state}
      className={toneClass}
      shapeClassName={shapeClassName}
    />
  )
}

export function ProfileStatusBadge({ status }: { status: ProfileCardStatus }) {
  if (!status.badgeLabel) {
    return null
  }

  return (
    <Badge
      variant={status.badgeVariant}
      size="md"
      data-slot="profile-card-status-badge"
      data-status={status.kind}
      className="transition-colors duration-300 motion-reduce:transition-none"
    >
      <ActionSwapText value={status.badgeLabel} />
    </Badge>
  )
}

function LiveRateValue({ visible }: { visible: boolean }) {
  const { data, error } = useClashTraffic()
  const reducedMotion = useReducedMotion()

  if (error != null) {
    return null
  }

  const latest = data.at(-1)
  const down = formatBytes(latest?.down ?? 0)
  const up = formatBytes(latest?.up ?? 0)

  return (
    <motion.span
      data-slot="profile-card-live-rate"
      className="inline-flex shrink-0 items-center gap-3 whitespace-nowrap tabular-nums"
      initial={false}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={
        reducedMotion
          ? M3E_MOTION.instant
          : M3E_MOTION.expressive.defaultEffects
      }
      aria-hidden={!visible || undefined}
    >
      <span>↓ {down}/s</span>
      <span>↑ {up}/s</span>
    </motion.span>
  )
}

/**
 * Smallest leaf subscriber for live download/upload speed on the active
 * profile card. Never mounted on inactive cards or for viewers without
 * `traffic:read`.
 */
export function ProfileLiveRate({ visible }: { visible: boolean }) {
  const canReadTraffic = useCanReadTraffic()

  if (!canReadTraffic) {
    return null
  }

  return <LiveRateValue visible={visible} />
}
