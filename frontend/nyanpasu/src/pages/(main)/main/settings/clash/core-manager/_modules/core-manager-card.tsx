import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import DeployedCodeUpdateOutlineRounded from '~icons/material-symbols/deployed-code-update-outline-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import SwapHorizRounded from '~icons/material-symbols/swap-horiz-rounded'
import { cva } from 'class-variance-authority'
import { motion } from 'motion/react'
import { Alert, AlertContent, AlertDescription } from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { Card } from '@nyanpasu/ui/card'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { StatusShape } from '@nyanpasu/ui/status-shape'
import { useToast } from '@nyanpasu/ui/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import {
  useCoreDownloadBusy,
  useCoreUpdateTask,
} from '@/components/activity/bridges/core-download'
import { useCapabilities } from '@/components/auth/capabilities'
import {
  useBlockTask,
  useBlockTaskContext,
} from '@/components/providers/block-task-provider'
import { CORE_PRESENTATION } from '@/components/widgets/core-status/core-presentation'
import useCoreIcon from '@/hooks/use-core-icon'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { coreBlockMessage } from '@/utils/core-compatibility'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import {
  canUpdateCoreVersion,
  ClashCores,
  ClashCoresDetail,
  ClashCoresInfo,
  hasNewerCoreVersion,
  useClashCores,
  useCoreView,
  useDeleteClashConnections,
  useSetting,
} from '@nyanpasu/query'
import type {
  BlockReason,
  ClashCore_Serialize as ClashCore,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { CoreVariants } from './core-variants'

// Every core-manager task key starts with this prefix; a pending one locks the card.
const CORE_MANAGER_TASK_PREFIX = 'core-manager-'

// Each family groups the stable and alpha builds of one core.
const CORE_FAMILIES = [
  { stable: 'mihomo', alpha: 'mihomo-alpha' },
  { stable: 'clash-rs', alpha: 'clash-rs-alpha' },
  { stable: 'meow', alpha: 'meow-alpha' },
] as const satisfies readonly Record<CoreChannel, ClashCore>[]

type CoreChannel = 'stable' | 'alpha'

// The current-core hero panel is tinted by the core's state: primary while
// running, warning/error when restarting, failing, or blocked for repair.
const currentCorePanelVariants = cva(
  [
    'rounded-extra-large-increased relative overflow-hidden p-5 sm:p-6',
    'flex flex-col gap-4',
    'transition-colors duration-300 motion-reduce:transition-none',
  ],
  {
    variants: {
      tone: {
        primary: 'bg-primary-container text-on-primary-container',
        secondary: 'bg-secondary-container text-on-secondary-container',
        tertiary: 'bg-tertiary-container text-on-tertiary-container',
        error: 'bg-error-container text-on-error-container',
        neutral: 'bg-surface-container-high text-on-surface',
      },
    },
  },
)

// The decorative state shape inherits the panel's on-container role so it
// stays balanced at low opacity across every light and dark tone.
const CURRENT_CORE_SHAPE_COLORS = {
  primary: 'text-on-primary-container',
  secondary: 'text-on-secondary-container',
  tertiary: 'text-on-tertiary-container',
  error: 'text-on-error-container',
  neutral: 'text-on-surface',
} as const

// Each core channel is a single unified tonal well inside its family card
// (`28px` card - `12px` padding = `16px` `rounded-large` concentric slot).
const coreSlotContainerVariants = cva(
  [
    'rounded-large overflow-hidden border',
    'transition-colors duration-200 motion-reduce:transition-none',
  ],
  {
    variants: {
      state: {
        default: [
          'bg-surface-container dark:bg-surface-container-high',
          'border-transparent',
        ],
        selected: [
          'bg-surface-container dark:bg-surface-container-high',
          'border-primary/35',
        ],
        blockedSelected: [
          'bg-surface-container dark:bg-surface-container-high',
          'border-error/45',
        ],
        blocked: [
          'bg-surface-container-low dark:bg-surface-container-high',
          'border-outline-variant/40',
        ],
      },
    },
    defaultVariants: {
      state: 'default',
    },
  },
)

const coreSlotTriggerVariants = cva(
  [
    'relative flex min-h-16 min-w-0 flex-1 flex-col justify-center gap-1',
    'overflow-hidden px-3.5 py-3 text-left',
    'transition-colors duration-200 motion-reduce:transition-none',
    'focus-visible:outline-primary outline-none focus-visible:outline-2 focus-visible:-outline-offset-2',
  ],
  {
    variants: {
      state: {
        default: 'text-on-surface bg-transparent',
        selected:
          'bg-secondary-container text-on-secondary-container cursor-default',
        blockedSelected:
          'bg-surface-container-highest text-on-surface cursor-not-allowed',
        blocked: 'text-on-surface-variant cursor-not-allowed bg-transparent',
      },
      interactive: {
        true: 'hover:bg-on-surface/8 active:bg-on-surface/12 cursor-pointer',
        false: 'cursor-not-allowed',
      },
    },
    compoundVariants: [
      {
        state: 'default',
        interactive: false,
        className: 'opacity-50',
      },
      {
        state: 'selected',
        interactive: false,
        className: 'cursor-default',
      },
    ],
    defaultVariants: {
      state: 'default',
      interactive: true,
    },
  },
)

const UpdateProgressBar = ({
  isPending,
  progress,
}: {
  isPending: boolean
  progress: number
}) => {
  if (!isPending) {
    return null
  }

  return (
    <motion.div
      className="pointer-events-none absolute inset-0 origin-left bg-current/10"
      initial={{ scaleX: 0 }}
      animate={{ scaleX: progress / 100 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
    />
  )
}

const CoreVersion = ({
  core,
  item,
  isLoading,
  updaterStateLabel,
  skeletonClassName,
  onTintedSurface = false,
}: {
  core?: ClashCore | null
  item?: ClashCoresDetail | null
  isLoading: boolean
  updaterStateLabel: string | null
  skeletonClassName: string
  onTintedSurface?: boolean
}) => {
  if (updaterStateLabel) {
    return (
      <span className={cn(!onTintedSurface && 'text-ok')}>
        {updaterStateLabel}
      </span>
    )
  }

  if (isLoading) {
    return (
      <>
        <Skeleton
          variant="rounded"
          className={cn('inline-block h-4', skeletonClassName)}
          data-slot="core-manager-skeleton"
        />
        <span className="sr-only">
          {m.settings_clash_core_manager_card_loading()}
        </span>
      </>
    )
  }

  if (item?.slot?.blocked) {
    return <span>{item.slot.version ?? item.currentVersion}</span>
  }

  if (item?.versionReadError) {
    return (
      <span className="text-error">
        {m.settings_clash_core_manager_card_version_read_error()}
      </span>
    )
  }

  if (
    hasNewerCoreVersion(
      core ?? undefined,
      item?.currentVersion,
      item?.latestVersion,
    )
  ) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
        <span className={cn(onTintedSurface && 'opacity-80')}>
          {item?.currentVersion}
        </span>

        <ArrowForwardRounded
          className="size-3.5 shrink-0 opacity-70"
          aria-hidden
        />

        <span
          className={cn(
            'font-semibold',
            onTintedSurface
              ? 'rounded-full bg-current/12 px-2 py-0.5 text-xs leading-4'
              : 'text-ok',
          )}
        >
          {item?.latestVersion}
        </span>
      </span>
    )
  }

  return item?.currentVersion
}

function resolveSlotContainerState({
  isSelected,
  isBlocked,
}: {
  isSelected: boolean
  isBlocked: boolean
}) {
  if (isSelected && isBlocked) return 'blockedSelected' as const
  if (isSelected) return 'selected' as const
  if (isBlocked) return 'blocked' as const
  return 'default' as const
}

function isUrgentSlotBlock(reason: BlockReason, isSelected: boolean) {
  return isSelected || reason === 'invalid_record' || reason === 'missing'
}

function CoreSlotBlockedNotice({
  reason,
  isSelected,
}: {
  reason: BlockReason
  isSelected: boolean
}) {
  const urgent = isUrgentSlotBlock(reason, isSelected)

  return (
    <div
      data-slot="core-slot-blocked"
      className={cn(
        'border-outline-variant/30 flex items-start gap-2 border-t px-3.5 py-2.5 text-xs leading-relaxed',
        urgent ? 'text-error' : 'text-on-surface-variant',
      )}
    >
      {urgent ? (
        <ErrorOutlineRounded className="mt-0.5 size-4 shrink-0" aria-hidden />
      ) : (
        <InfoOutlineRounded
          className="mt-0.5 size-4 shrink-0 opacity-80"
          aria-hidden
        />
      )}

      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {coreBlockMessage(reason)}
      </span>
    </div>
  )
}

type VariantControls = {
  repair: boolean
  onSave: (core: ClashCore, tags: string[]) => void
}

const CoreItem = ({
  repair,
  onSave,
  core,
  channel,
  item,
  locked,
  isLoading,
  onClick,
}: VariantControls & {
  core: ClashCore
  channel: CoreChannel
  item: ClashCoresDetail
  locked: boolean
  isLoading: boolean
  onClick: (core: ClashCore) => void
}) => {
  const { value: currentCore } = useSetting('core')
  const { canCall } = useCapabilities()

  const isSelected = core === currentCore
  const blockedReason = item.slot?.blocked ?? null
  const isBlocked = blockedReason !== null
  const isDisabled = locked || isBlocked || !canCall('change_clash_core')

  // The current core is updated from the current-core panel above the list.
  const canUpdate =
    !isSelected &&
    !isBlocked &&
    !item.offer?.blocked &&
    canCall('update_core') &&
    canUpdateCoreVersion(
      core,
      item.currentVersion,
      item.latestVersion,
      item.versionReadError,
    )
  const updateActionLabel = item.versionReadError
    ? m.settings_clash_core_manager_card_reinstall_core()
    : m.settings_clash_core_manager_card_click_to_update()
  const channelLabel =
    channel === 'stable'
      ? m.settings_clash_core_manager_card_channel_stable()
      : m.settings_clash_core_manager_card_channel_alpha()

  const {
    task: updateCoreTask,
    progress,
    stateLabel: updaterStateLabel,
  } = useCoreUpdateTask(core, item)

  const showMissingDownload =
    !isSelected &&
    item.slot?.source === 'missing' &&
    !item.offer?.blocked &&
    canCall('update_core')

  const slotState = resolveSlotContainerState({ isSelected, isBlocked })

  return (
    <div
      data-slot="core-manager-slot"
      className={coreSlotContainerVariants({ state: slotState })}
    >
      <div className="flex items-stretch">
        <button
          type="button"
          aria-pressed={isSelected}
          data-slot="core-manager-core"
          data-core={core}
          data-selected={isSelected}
          data-downloading={updateCoreTask.isPending}
          disabled={isDisabled}
          className={coreSlotTriggerVariants({
            state: slotState,
            interactive: !isDisabled && !isSelected,
          })}
          onClick={() => {
            if (!isSelected) {
              onClick(core)
            }
          }}
        >
          <UpdateProgressBar
            isPending={updateCoreTask.isPending}
            progress={progress}
          />

          <div className="relative flex min-w-0 items-center justify-between gap-2">
            <span
              className={cn(
                'text-xs font-semibold tracking-wide',
                !isSelected && 'text-on-surface-variant',
              )}
            >
              {channelLabel}
            </span>

            {isSelected && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-current/12 px-2 py-0.5 text-[11px] leading-4 font-semibold">
                <CheckRounded className="size-3.5" aria-hidden />
                {m.settings_clash_core_manager_card_in_use()}
              </span>
            )}
          </div>

          <p className="relative text-base leading-snug font-semibold [overflow-wrap:anywhere] whitespace-normal tabular-nums">
            <CoreVersion
              core={core}
              item={item}
              isLoading={isLoading}
              updaterStateLabel={updaterStateLabel}
              skeletonClassName="w-24"
              onTintedSurface={isSelected}
            />
          </p>
        </button>

        {canUpdate && (
          <div className="flex shrink-0 items-center pr-2.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  className="size-9 shrink-0"
                  variant="tonal"
                  icon
                  aria-label={updateActionLabel}
                  disabled={locked}
                  onClick={(e) => {
                    e.preventDefault()
                    updateCoreTask.execute()
                  }}
                  loading={updateCoreTask.isPending}
                >
                  <DeployedCodeUpdateOutlineRounded
                    className="size-5"
                    aria-hidden
                  />
                </Button>
              </TooltipTrigger>

              <TooltipContent>{updateActionLabel}</TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>

      {blockedReason && (
        <CoreSlotBlockedNotice reason={blockedReason} isSelected={isSelected} />
      )}

      {showMissingDownload && (
        <div className="px-3.5 pt-0.5 pb-3">
          <Button
            variant="tonal"
            size="sm"
            disabled={locked}
            onClick={() => updateCoreTask.execute()}
            className="h-auto min-h-10 w-full py-2 whitespace-normal"
          >
            <DownloadRounded className="size-4" aria-hidden />
            {m.settings_clash_core_manager_download_slot({ name: item.name })}
          </Button>
        </div>
      )}

      <CoreVariants
        item={item}
        repair={isSelected && (repair || isBlocked)}
        locked={locked}
        onSave={(tags) => onSave(core, tags)}
        onInstall={(enrollService) => updateCoreTask.execute(enrollService)}
      />
    </div>
  )
}

const CoreFamilyCard = ({
  family,
  repair,
  onSave,
  cores,
  locked,
  isLoading,
  onSelect,
}: VariantControls & {
  family: (typeof CORE_FAMILIES)[number]
  cores?: ClashCoresInfo
  locked: boolean
  isLoading: boolean
  onSelect: (core: ClashCore) => void
}) => {
  const icon = useCoreIcon(family.stable)

  return (
    <Card
      role="group"
      aria-label={ClashCores[family.stable]}
      data-slot="core-manager-family"
      className="flex flex-col gap-3 p-3"
    >
      <div className="flex items-center gap-3 px-1.5 pt-1">
        <img src={icon} alt="" className="size-9 shrink-0" />

        <h3 className="text-on-surface text-lg leading-tight font-bold tracking-tight">
          {ClashCores[family.stable]}
        </h3>
      </div>

      <div className="flex flex-col gap-2.5">
        {(['stable', 'alpha'] as const).map((channel) => (
          <CoreItem
            key={family[channel]}
            core={family[channel]}
            repair={repair}
            onSave={onSave}
            channel={channel}
            item={
              cores?.[family[channel]] ?? {
                name: ClashCores[family[channel]],
                currentVersion: '',
              }
            }
            locked={locked}
            isLoading={isLoading}
            onClick={onSelect}
          />
        ))}
      </div>
    </Card>
  )
}

export default function CoreManagerCard({
  repair = false,
}: { repair?: boolean } = {}) {
  const { canCall } = useCapabilities()
  const {
    query: clashCores,
    upsert: switchCore,
    restartSidecar,
    fetchRemote,
    setVariant,
  } = useClashCores({
    details: canCall('list_core_slots') && canCall('inspect_core_catalog'),
  })

  const deleteConnections = useDeleteClashConnections()

  const { value: currentCoreKey } = useSetting('core')

  const currentCoreIcon = useCoreIcon(currentCoreKey)

  const toast = useToast()

  const { view: coreView } = useCoreView()

  const presentation = CORE_PRESENTATION[coreView.kind]

  const currentCore = currentCoreKey && clashCores.data?.[currentCoreKey]

  const switchCoreTask = useBlockTask(
    'core-manager-switch',
    async (core: ClashCore) => {
      try {
        if (!currentCore?.slot?.blocked && coreView.kind === 'running')
          await deleteConnections.mutateAsync(null)

        await switchCore.mutateAsync(core)

        toast.show({
          message: m.settings_clash_core_manager_card_loading_success(),
          duration: 'short',
        })
      } catch (e) {
        console.error(e)
        message(
          `${m.settings_clash_core_manager_card_loading_error()} \n${formatError(e)}`,
          {
            kind: 'error',
            error: e,
          },
        )
      }
    },
  )

  const restartSidecarTask = useBlockTask(
    'core-manager-restart-sidecar',
    async () => {
      try {
        await restartSidecar()

        toast.show({
          message: m.settings_clash_core_manager_card_restart_sidecar_success(),
          duration: 'short',
        })
      } catch (e) {
        console.error(e)
        message(
          `${m.settings_clash_core_manager_card_restart_sidecar_error()} \n${formatError(e)}`,
          {
            kind: 'error',
            error: e,
          },
        )
      }
    },
  )

  const saveVariant = useBlockTask(
    'core-manager-variant',
    async (coreType: ClashCore, tags: string[]) => {
      try {
        await setVariant.mutateAsync({ coreType, tags })
        toast.show({
          message: m.settings_clash_core_manager_save_success(),
          duration: 'short',
        })
      } catch (error) {
        message(formatError(error), { kind: 'error', error })
      }
    },
  )

  const handleFetchRemote = useLockFn(async () => {
    try {
      await fetchRemote.mutateAsync()
    } catch (e) {
      console.error(e)
      message(formatError(e), {
        kind: 'error',
        error: e,
      })
    }
  })

  const { tasks } = useBlockTaskContext()

  const downloading = useCoreDownloadBusy()
  const isOperating =
    downloading ||
    Object.values(tasks).some(
      (task) =>
        task.status === 'pending' &&
        task.id.startsWith(CORE_MANAGER_TASK_PREFIX),
    )

  const isLoading =
    clashCores.isPending ||
    clashCores.isFetching ||
    switchCoreTask.isPending ||
    fetchRemote.isPending

  const isLocked = isOperating || clashCores.isPending || fetchRemote.isPending

  const blocked = currentCore?.slot?.blocked ?? null
  const panelTone = blocked ? 'error' : presentation.pillTone
  const shapeState = blocked ? 'error' : presentation.shapeState
  const statusPillLabel = blocked ? null : presentation.pillLabel()

  const mihomo = clashCores.data?.mihomo?.slot
  const canSwitch =
    !!blocked &&
    currentCoreKey !== 'mihomo' &&
    !!mihomo &&
    !mihomo.blocked &&
    canCall('change_clash_core')
  const canRepair =
    !!blocked && !currentCore?.offer?.blocked && canCall('update_core')
  const updatedAt = currentCore?.catalog?.updated_at
  const canUpdate =
    !blocked &&
    !currentCore?.offer?.blocked &&
    canCall('update_core') &&
    canUpdateCoreVersion(
      currentCoreKey,
      currentCore?.currentVersion,
      currentCore?.latestVersion,
      currentCore?.versionReadError,
    )
  const updateActionLabel = currentCore?.versionReadError
    ? m.settings_clash_core_manager_card_reinstall_core()
    : m.settings_clash_core_manager_card_click_to_update()

  const currentCoreUpdate = useCoreUpdateTask(currentCoreKey, currentCore)

  return (
    <div
      data-slot="core-manager-card"
      aria-busy={isLocked}
      className="flex flex-col gap-6"
    >
      <section
        data-slot="core-manager-current-core"
        data-tone={panelTone}
        className={currentCorePanelVariants({ tone: panelTone })}
      >
        <StatusShape
          state={shapeState}
          className={CURRENT_CORE_SHAPE_COLORS[panelTone]}
        />

        <UpdateProgressBar
          isPending={currentCoreUpdate.task.isPending}
          progress={currentCoreUpdate.progress}
        />

        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-[min(100%,15rem)] flex-1 items-center gap-4">
            <img
              src={currentCoreIcon}
              alt={currentCoreKey ? ClashCores[currentCoreKey] : undefined}
              className="size-14 shrink-0"
            />

            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold tracking-wide opacity-80">
                  {m.settings_clash_core_manager_card_current_core()}
                </p>

                {statusPillLabel && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-current/12 px-2 py-0.5 text-[11px] leading-4 font-semibold">
                    <span
                      className="size-1.5 rounded-full bg-current"
                      aria-hidden
                    />
                    {statusPillLabel}
                  </span>
                )}
              </div>

              <p className="text-2xl leading-tight font-bold tracking-tight">
                {currentCoreKey && ClashCores[currentCoreKey]}
              </p>

              <p className="text-sm leading-5 font-medium [overflow-wrap:anywhere] tabular-nums opacity-90">
                <CoreVersion
                  core={currentCoreKey}
                  item={currentCore}
                  isLoading={isLoading}
                  updaterStateLabel={currentCoreUpdate.stateLabel}
                  skeletonClassName="w-16"
                  onTintedSurface
                />
              </p>
            </div>
          </div>

          {!blocked && (
            <div className="relative ml-auto flex flex-wrap items-center justify-end gap-2 self-end sm:self-center">
              {canUpdate && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="raised"
                      icon
                      aria-label={updateActionLabel}
                      disabled={isLocked}
                      onClick={() => currentCoreUpdate.task.execute()}
                      loading={currentCoreUpdate.task.isPending}
                    >
                      <DeployedCodeUpdateOutlineRounded
                        className="size-5"
                        aria-hidden
                      />
                    </Button>
                  </TooltipTrigger>

                  <TooltipContent>{updateActionLabel}</TooltipContent>
                </Tooltip>
              )}

              {canCall('restart_sidecar') && (
                <Button
                  variant="flat"
                  disabled={isLocked}
                  onClick={() => restartSidecarTask.execute()}
                  loading={restartSidecarTask.isPending}
                >
                  <RestartAltRounded className="size-5" aria-hidden />
                  {m.settings_clash_core_manager_card_restart_sidecar()}
                </Button>
              )}
            </div>
          )}
        </div>

        {blocked && (
          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div
              role="alert"
              className="bg-on-surface/8 rounded-large flex min-w-[min(100%,16rem)] flex-1 items-start gap-2.5 px-3.5 py-2.5 text-sm leading-5"
            >
              <ErrorRounded className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {coreBlockMessage(blocked)}
              </span>
            </div>

            {(canSwitch || canRepair) && (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {canSwitch && (
                  <Button
                    variant="raised"
                    disabled={isLocked}
                    onClick={() => switchCoreTask.execute('mihomo')}
                  >
                    <SwapHorizRounded className="size-5" aria-hidden />
                    {m.settings_clash_core_manager_switch()}
                  </Button>
                )}

                {canRepair && (
                  <Button
                    variant="flat"
                    className={cn(
                      panelTone === 'error' && 'bg-error text-on-error',
                    )}
                    disabled={isLocked}
                    loading={currentCoreUpdate.task.isPending}
                    onClick={() => currentCoreUpdate.task.execute()}
                  >
                    <DownloadRounded className="size-5" aria-hidden />
                    {m.settings_clash_core_manager_download()}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      <section
        data-slot="core-manager-available-cores"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <h2 className="text-on-surface text-lg font-bold tracking-tight">
            {m.settings_clash_core_manager_card_available_cores()}
          </h2>

          {canCall('refresh_core_catalog') && (
            <Button
              variant="tonal"
              size="sm"
              disabled={isLocked}
              onClick={handleFetchRemote}
              loading={fetchRemote.isPending}
            >
              <RefreshRounded className="size-4" aria-hidden />
              {m.settings_clash_core_manager_card_fetch_remote()}
            </Button>
          )}
        </div>

        {fetchRemote.isError && (
          <Alert
            variant="tonal"
            tone="error"
            icon={<ErrorRounded />}
            data-slot="core-catalog-error"
          >
            <AlertContent>
              <AlertDescription>
                {m.settings_clash_core_manager_refresh_failed()}
                {updatedAt ? ` · ${new Date(updatedAt).toLocaleString()}` : ''}
              </AlertDescription>
            </AlertContent>
          </Alert>
        )}

        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] items-start gap-4">
          {CORE_FAMILIES.map((family) => (
            <CoreFamilyCard
              key={family.stable}
              family={family}
              repair={repair}
              onSave={(core, tags) => saveVariant.execute(core, tags)}
              cores={clashCores.data}
              locked={isLocked}
              isLoading={isLoading}
              onSelect={(core) => switchCoreTask.execute(core)}
            />
          ))}
        </div>
      </section>
    </div>
  )
}
