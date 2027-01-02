import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import DeployedCodeUpdateOutlineRounded from '~icons/material-symbols/deployed-code-update-outline-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import PauseCircleRounded from '~icons/material-symbols/pause-circle-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import SwapHorizRounded from '~icons/material-symbols/swap-horiz-rounded'
import { AnimatePresence } from 'motion/react'
import { ActionSwap } from '@nyanpasu/ui/action-swap-text'
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
} from '@nyanpasu/ui/alert'
import { AnimatedHeight, AnimatedItem } from '@nyanpasu/ui/animated-item'
import { Badge, type BadgeVariant } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSplitAction,
} from '@nyanpasu/ui/item-group'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { StatusShape, type StatusShapeState } from '@nyanpasu/ui/status-shape'
import type { useCoreUpdateTask } from '@/components/activity/bridges/core-download'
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
import { CoreUpdateProgress } from './core-update-progress'
import { getExtraVariantLabels, SOURCE_LABELS } from './core-variants'
import {
  CoreVersion,
  getCoreChannel,
  getCoreChannelLabel,
} from './core-version'
import type { CoreOperationError } from './use-core-manager'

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
  const badge = (() => {
    if (isDownloading) {
      return {
        key: 'downloading',
        node: (
          <Badge
            variant="secondary"
            size="sm"
            data-slot="core-manager-status-badge"
          >
            <CircularProgress indeterminate className="size-3" />
            <span>{m.settings_clash_core_manager_card_loading()}</span>
          </Badge>
        ),
      }
    }

    if (blocked) {
      const label = source
        ? SOURCE_LABELS[source]()
        : m.dashboard_widget_core_status_stopped()

      return {
        key: `blocked:${source ?? 'stopped'}`,
        node: (
          <Badge
            variant="error"
            size="sm"
            data-slot="core-manager-status-badge"
          >
            <ErrorRounded aria-hidden />
            <span>{label}</span>
          </Badge>
        ),
      }
    }

    const presentation = CORE_PRESENTATION[viewKind]
    const label = presentation.pillLabel()

    if (!label) {
      return { key: null, node: null }
    }

    const variant: BadgeVariant = presentation.pillTone

    return {
      key: `view:${viewKind}`,
      node: (
        <Badge
          variant={variant}
          size="sm"
          data-slot="core-manager-status-badge"
        >
          <StatusPillIcon icon={presentation.pillIcon} />
          <span>{label}</span>
        </Badge>
      ),
    }
  })()

  return (
    <ActionSwap className="inline-grid" contentKey={badge.key}>
      {badge.node}
    </ActionSwap>
  )
}

function formatCurrentCoreFacts(
  coreKey: ClashCore,
  item?: ClashCoresDetail | null,
) {
  const parts = [getCoreChannelLabel(getCoreChannel(coreKey))]
  const source = item?.slot?.source

  if (source) {
    parts.push(SOURCE_LABELS[source]())
  }

  parts.push(...getExtraVariantLabels(item))

  return parts.join(' · ')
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
  update,
  onRestart,
  onSwitchMihomo,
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
  update: ReturnType<typeof useCoreUpdateTask>
  onRestart: () => void
  onSwitchMihomo: () => void
}) {
  const icon = useCoreIcon(coreKey)
  const isUpdating = update.task.isPending
  const presentation = CORE_PRESENTATION[viewKind]
  const panelTone: CoreTone = blocked ? 'error' : presentation.pillTone
  const shapeState: StatusShapeState = blocked
    ? 'error'
    : presentation.shapeState

  const showRepairActions = Boolean(blocked && (canRepair || canSwitch))
  const showUpdateAction = Boolean(!blocked && canUpdate)
  const showHeroActions = showRepairActions || showUpdateAction
  const isReinstall = item?.slot?.source === 'invalid'
  const updateButtonText = isReinstall
    ? m.settings_clash_core_manager_card_reinstall_core()
    : m.settings_clash_core_manager_card_update_action()

  const factsSummary = coreKey ? formatCurrentCoreFacts(coreKey, item) : null
  const showRestartButton = Boolean(canRestart && !blocked)

  return (
    <ItemSection data-slot="core-manager-current-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_clash_core_manager_card_current_core()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <div
          data-slot="core-manager-current-core"
          data-tone={panelTone}
          className={cn(
            'relative overflow-hidden p-5',
            'rounded-extra-large',
            'bg-surface-container-lowest dark:bg-surface-container text-on-surface',
          )}
        >
          <StatusShape
            state={shapeState}
            className={STATUS_SHAPE_TONE_CLASS[panelTone]}
          />

          <div className="relative flex items-center gap-4">
            <img
              src={icon}
              alt={coreKey ? ClashCores[coreKey] : undefined}
              className="size-12 shrink-0"
            />

            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-lg leading-snug font-semibold">
                  {coreKey ? ClashCores[coreKey] : null}
                </p>

                <CurrentCoreStatusBadge
                  blocked={blocked}
                  source={item?.slot?.source}
                  isDownloading={isUpdating}
                  viewKind={viewKind}
                />
              </div>

              <AnimatedHeight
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
                  skeletonClassName="w-20"
                />
              </AnimatedHeight>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {isUpdating && (
              <AnimatedItem key="progress">
                <div
                  className="relative pt-4"
                  data-slot="core-manager-current-progress"
                >
                  <CoreUpdateProgress update={update} size="md" />
                </div>
              </AnimatedItem>
            )}

            {blocked && (
              <AnimatedItem key={`blocked:${blocked}`}>
                <div className="relative pt-4">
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
                </div>
              </AnimatedItem>
            )}

            {operationError && (
              <AnimatedItem key={`error:${operationError.failedAt}`}>
                <div className="relative pt-4">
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
                </div>
              </AnimatedItem>
            )}

            {showHeroActions && (
              <AnimatedItem
                key={showRepairActions ? 'repair-actions' : 'update-action'}
                // The bleed keeps the focus outline of the buttons out of the clip.
                className="-mx-1 px-1"
              >
                <div
                  className="relative flex flex-wrap items-center gap-2 pt-4 pb-1"
                  data-slot="core-manager-hero-actions"
                >
                  {showRepairActions ? (
                    <>
                      {canRepair && (
                        <Button
                          variant="flat"
                          size="sm"
                          disabled={isLocked}
                          loading={isUpdating}
                          onClick={() => update.task.execute()}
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
                    </>
                  ) : (
                    <Button
                      variant="flat"
                      size="sm"
                      aria-label={updateActionLabel}
                      disabled={isLocked}
                      loading={isUpdating}
                      onClick={() => update.task.execute()}
                    >
                      <DeployedCodeUpdateOutlineRounded
                        className="size-4"
                        aria-hidden
                      />
                      {updateButtonText}
                    </Button>
                  )}
                </div>
              </AnimatedItem>
            )}
          </AnimatePresence>
        </div>

        {coreKey && (
          <ItemSplitAction
            data-slot="core-manager-current-variants-row"
            title={m.settings_clash_core_manager_configure_variants()}
            description={
              <AnimatedHeight>
                <ActionSwap contentKey={factsSummary}>
                  <span data-slot="core-manager-current-facts">
                    {factsSummary}
                  </span>
                </ActionSwap>
              </AnimatedHeight>
            }
            trailing={
              showRestartButton ? (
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
              ) : null
            }
          >
            <Link
              to="/main/settings/clash/core-manager/$core"
              params={{ core: coreKey }}
              data-slot="core-manager-configure-variants"
            />
          </ItemSplitAction>
        )}
      </ItemGroup>
    </ItemSection>
  )
}
