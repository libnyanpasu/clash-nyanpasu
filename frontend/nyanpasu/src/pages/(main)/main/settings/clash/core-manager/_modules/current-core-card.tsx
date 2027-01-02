import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import DeployedCodeUpdateOutlineRounded from '~icons/material-symbols/deployed-code-update-outline-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import PauseCircleRounded from '~icons/material-symbols/pause-circle-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import SwapHorizRounded from '~icons/material-symbols/swap-horiz-rounded'
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
} from '@nyanpasu/ui/alert'
import { Badge, type BadgeVariant } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import {
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { CircularProgress, LinearProgress } from '@nyanpasu/ui/progress'
import { StatusShape, type StatusShapeState } from '@nyanpasu/ui/status-shape'
import { RequireCapability } from '@/components/auth/capabilities'
import {
  CORE_PRESENTATION,
  type CorePillIcon,
  type CoreTone,
} from '@/components/widgets/core-status/core-presentation'
import useCoreIcon from '@/hooks/use-core-icon'
import { m } from '@/paraglide/messages'
import { coreBlockMessage } from '@/utils/core-compatibility'
import {
  ClashCores,
  type ClashCoresDetail,
  type CoreViewKind,
} from '@nyanpasu/query'
import type {
  BlockReason,
  ClashCore_Serialize as ClashCore,
  CoreSource,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import {
  SettingsCard,
  SettingsCardContent,
  SettingsCardFooter,
} from '../../../../_modules/settings-card'
import {
  getExtraVariantLabels,
  SOURCE_BADGE_VARIANT,
  SOURCE_LABELS,
} from './core-variants'
import {
  CoreVersion,
  getCoreChannel,
  getCoreChannelLabel,
} from './core-version'

export interface CoreOperationError {
  title: string
  detail: string
  failedAt: number
}

const STATUS_SHAPE_TONE_CLASS: Record<CoreTone, string> = {
  primary: 'text-primary',
  secondary: 'text-secondary',
  tertiary: 'text-tertiary',
  error: 'text-error',
  neutral: 'text-on-surface-variant',
}

function StatusPillIcon({ icon }: { icon: CorePillIcon }) {
  switch (icon) {
    case 'check':
      return <CheckCircleRounded aria-hidden />
    case 'spinner':
      return <CircularProgress indeterminate className="size-3.5" />
    case 'error':
      return <ErrorRounded aria-hidden />
    case 'pause':
      return <PauseCircleRounded aria-hidden />
    case 'help':
      return <HelpRounded aria-hidden />
    case 'none':
      return null
  }
}

function CurrentCoreStatusBadge({
  blocked,
  source,
  isDownloading,
  viewKind,
}: {
  blocked: BlockReason | null
  source?: CoreSource
  isDownloading: boolean
  viewKind: CoreViewKind
}) {
  if (isDownloading) {
    return (
      <Badge
        variant="secondary"
        size="md"
        data-slot="core-manager-status-badge"
      >
        <CircularProgress indeterminate className="size-3.5" />
        <span>{m.settings_clash_core_manager_card_loading()}</span>
      </Badge>
    )
  }

  if (blocked) {
    const label = source
      ? SOURCE_LABELS[source]()
      : m.dashboard_widget_core_status_stopped()

    return (
      <Badge variant="error" size="md" data-slot="core-manager-status-badge">
        <ErrorRounded aria-hidden />
        <span>{label}</span>
      </Badge>
    )
  }

  const presentation = CORE_PRESENTATION[viewKind]
  const label = presentation.pillLabel()

  if (!label) {
    return null
  }

  const variant: BadgeVariant = presentation.pillTone

  return (
    <Badge variant={variant} size="md" data-slot="core-manager-status-badge">
      <StatusPillIcon icon={presentation.pillIcon} />
      <span>{label}</span>
    </Badge>
  )
}

function CurrentCoreFacts({
  coreKey,
  item,
  hideSource = false,
}: {
  coreKey?: ClashCore | null
  item?: ClashCoresDetail | null
  hideSource?: boolean
}) {
  if (!coreKey) {
    return null
  }

  const channelLabel = getCoreChannelLabel(getCoreChannel(coreKey))
  const source = hideSource ? undefined : item?.slot?.source
  const extraVariants = getExtraVariantLabels(item)

  return (
    <div
      className="flex flex-wrap items-center gap-2"
      data-slot="core-manager-current-facts"
    >
      <Badge variant="outline" size="md">
        {channelLabel}
      </Badge>

      {source && (
        <Badge variant={SOURCE_BADGE_VARIANT[source]} size="md">
          {SOURCE_LABELS[source]()}
        </Badge>
      )}

      {extraVariants.map((label) => (
        <Badge key={label} variant="outline" size="md">
          {label}
        </Badge>
      ))}
    </div>
  )
}

function CurrentCoreActions({
  blocked,
  canRepair,
  canSwitch,
  canUpdate,
  canRestart,
  isLocked,
  isRestarting,
  isUpdating,
  updateActionLabel,
  isReinstall,
  onDownload,
  onSwitchMihomo,
  onRestart,
}: {
  blocked: BlockReason | null
  canRepair: boolean
  canSwitch: boolean
  canUpdate: boolean
  canRestart: boolean
  isLocked: boolean
  isRestarting: boolean
  isUpdating: boolean
  updateActionLabel: string
  isReinstall: boolean
  onDownload: () => void
  onSwitchMihomo: () => void
  onRestart: () => void
}) {
  if (blocked) {
    if (!canRepair && !canSwitch) {
      return null
    }

    return (
      <div className="flex flex-wrap items-center gap-2">
        {canRepair && (
          <Button
            variant="flat"
            size="sm"
            disabled={isLocked}
            loading={isUpdating}
            onClick={onDownload}
          >
            <DownloadRounded className="size-4" aria-hidden />
            {m.settings_clash_core_manager_download()}
          </Button>
        )}

        {canSwitch && (
          <Button
            variant="tonal"
            size="sm"
            disabled={isLocked}
            onClick={onSwitchMihomo}
          >
            <SwapHorizRounded className="size-4" aria-hidden />
            {m.settings_clash_core_manager_switch()}
          </Button>
        )}
      </div>
    )
  }

  const updateButtonText = isReinstall
    ? m.settings_clash_core_manager_card_reinstall_core()
    : m.settings_clash_core_manager_card_update_action()

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canUpdate && (
        <Button
          variant="flat"
          size="sm"
          aria-label={updateActionLabel}
          disabled={isLocked}
          loading={isUpdating}
          onClick={onDownload}
        >
          <DeployedCodeUpdateOutlineRounded className="size-4" aria-hidden />
          {updateButtonText}
        </Button>
      )}

      {canRestart && (
        <Button
          variant="tonal"
          size="sm"
          disabled={isLocked}
          loading={isRestarting}
          onClick={onRestart}
        >
          <RestartAltRounded className="size-4" aria-hidden />
          {m.settings_clash_core_manager_card_restart_sidecar()}
        </Button>
      )}
    </div>
  )
}

export function CurrentCoreCard({
  coreKey,
  item,
  viewKind,
  blocked,
  operationError,
  isLoading,
  isLocked,
  canUpdate,
  canRestart,
  canRepair,
  canSwitch,
  isRestarting,
  updateActionLabel,
  updateProgress,
  updateIndeterminate,
  updateStateLabel,
  isUpdating,
  onUpdate,
  onRestart,
  onSwitchMihomo,
  onOpenVariants,
}: {
  coreKey?: ClashCore | null
  item?: ClashCoresDetail | null
  viewKind: CoreViewKind
  blocked: BlockReason | null
  operationError: CoreOperationError | null
  isLoading: boolean
  isLocked: boolean
  canUpdate: boolean
  canRestart: boolean
  canRepair: boolean
  canSwitch: boolean
  isRestarting: boolean
  updateActionLabel: string
  updateProgress: number
  updateIndeterminate: boolean
  updateStateLabel: string | null
  isUpdating: boolean
  onUpdate: () => void
  onRestart: () => void
  onSwitchMihomo: () => void
  onOpenVariants: () => void
}) {
  const icon = useCoreIcon(coreKey)
  const presentation = CORE_PRESENTATION[viewKind]
  const panelTone: CoreTone = blocked ? 'error' : presentation.pillTone
  const shapeState: StatusShapeState = blocked
    ? 'error'
    : presentation.shapeState
  const hasVariants = Boolean(item?.slot)

  return (
    <ItemSection data-slot="core-manager-current-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_clash_core_manager_card_current_core()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <SettingsCard
        data-slot="core-manager-current-core"
        data-tone={panelTone}
        className="relative overflow-hidden"
      >
        <StatusShape
          state={shapeState}
          className={STATUS_SHAPE_TONE_CLASS[panelTone]}
        />

        <SettingsCardContent className="relative gap-4">
          <div className="flex items-start gap-4">
            <img
              src={icon}
              alt={coreKey ? ClashCores[coreKey] : undefined}
              className="size-12 shrink-0"
            />

            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-base leading-snug font-semibold">
                  {coreKey ? ClashCores[coreKey] : null}
                </p>

                <CurrentCoreStatusBadge
                  blocked={blocked}
                  source={item?.slot?.source}
                  isDownloading={isUpdating}
                  viewKind={viewKind}
                />
              </div>

              <p
                className={cn(
                  'text-on-surface-variant text-sm leading-snug wrap-anywhere tabular-nums',
                  'transition-opacity motion-reduce:transition-none',
                  isLoading && 'opacity-60',
                )}
              >
                <CoreVersion
                  core={coreKey}
                  item={item}
                  isLoading={isLoading}
                  updaterStateLabel={isUpdating ? null : updateStateLabel}
                  skeletonClassName="w-20"
                />
              </p>
            </div>
          </div>

          <CurrentCoreFacts
            coreKey={coreKey}
            item={item}
            hideSource={Boolean(blocked)}
          />

          {isUpdating && (
            <div
              className="flex flex-col gap-2"
              data-slot="core-manager-current-progress"
              aria-live="polite"
            >
              <LinearProgress
                variant="wavy"
                size="md"
                value={updateProgress}
                indeterminate={updateIndeterminate}
              />

              <p className="text-on-surface-variant text-xs tabular-nums">
                {updateStateLabel ??
                  m.settings_clash_core_manager_card_loading()}
              </p>
            </div>
          )}

          {blocked && (
            <Alert
              variant="tonal"
              tone="error"
              icon={<ErrorRounded />}
              data-slot="core-manager-current-blocked"
            >
              <AlertContent>
                <AlertDescription className="wrap-anywhere">
                  {coreBlockMessage(blocked)}
                </AlertDescription>
              </AlertContent>
            </Alert>
          )}

          {operationError && (
            <Alert
              variant="tonal"
              tone="error"
              icon={<ErrorRounded />}
              data-slot="core-manager-operation-error"
            >
              <AlertContent>
                <AlertTitle>{operationError.title}</AlertTitle>
                <AlertDescription className="wrap-anywhere">
                  {operationError.detail}
                </AlertDescription>
                <RequireCapability command="open_log_session">
                  <Button variant="tonal" className="self-start" asChild>
                    <Link
                      to="/main/logs/list"
                      search={{
                        source: 'core',
                        view: 'process',
                        at: operationError.failedAt,
                      }}
                    >
                      {m.logs_process_view()} (stdout/stderr)
                    </Link>
                  </Button>
                </RequireCapability>
              </AlertContent>
            </Alert>
          )}
        </SettingsCardContent>

        <SettingsCardFooter className="relative flex-row flex-wrap items-center justify-between gap-2 px-4 pt-0 pb-4">
          <CurrentCoreActions
            blocked={blocked}
            canRepair={canRepair}
            canSwitch={canSwitch}
            canUpdate={canUpdate}
            canRestart={canRestart}
            isLocked={isLocked}
            isRestarting={isRestarting}
            isUpdating={isUpdating}
            updateActionLabel={updateActionLabel}
            isReinstall={item?.slot?.source === 'invalid'}
            onDownload={onUpdate}
            onSwitchMihomo={onSwitchMihomo}
            onRestart={onRestart}
          />

          {hasVariants && (
            <Button
              variant="basic"
              size="sm"
              className="ml-auto"
              disabled={isLocked}
              onClick={onOpenVariants}
              data-slot="core-manager-configure-variants"
            >
              {m.settings_clash_core_manager_configure_variants()}
              <ChevronRightRounded className="size-4" aria-hidden />
            </Button>
          )}
        </SettingsCardFooter>
      </SettingsCard>
    </ItemSection>
  )
}
