import ArrowRightAltRounded from '~icons/material-symbols/arrow-right-alt-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import DeployedCodeUpdateOutlineRounded from '~icons/material-symbols/deployed-code-update-outline-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import { cva } from 'class-variance-authority'
import { motion } from 'motion/react'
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
import { ClashCore } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'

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
      className="bg-primary/10 absolute inset-0 origin-left"
      initial={{ scaleX: 0 }}
      animate={{ scaleX: progress / 100 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
    />
  )
}

// Every core-manager task key starts with this prefix; a pending one locks the card.
const CORE_MANAGER_TASK_PREFIX = 'core-manager-'

// Each family groups the stable and alpha builds of one core.
const CORE_FAMILIES = [
  { stable: 'mihomo', alpha: 'mihomo-alpha' },
  { stable: 'clash-rs', alpha: 'clash-rs-alpha' },
  { stable: 'meow', alpha: 'meow-alpha' },
] as const satisfies readonly Record<CoreChannel, ClashCore>[]

type CoreChannel = 'stable' | 'alpha'

// The current-core panel is tinted by the core's state: the theme color while
// it runs, a calmer or warning container while it starts, restarts or stops.
const currentCorePanelVariants = cva(
  [
    'rounded-extra-large-increased relative overflow-hidden p-5',
    'flex flex-wrap items-center gap-x-4 gap-y-4',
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

// The shape takes the panel's on-container color, so it reads at low opacity on
// every tint.
const CURRENT_CORE_SHAPE_COLORS = {
  primary: 'text-on-primary-container',
  secondary: 'text-on-secondary-container',
  tertiary: 'text-on-tertiary-container',
  error: 'text-on-error-container',
  neutral: 'text-on-surface',
} as const

const CoreVersion = ({
  core,
  item,
  isLoading,
  updaterStateLabel,
  skeletonClassName,
}: {
  core?: ClashCore | null
  item?: ClashCoresDetail | null
  isLoading: boolean
  updaterStateLabel: string | null
  skeletonClassName: string
}) => {
  if (updaterStateLabel) {
    return <span className="text-ok">{updaterStateLabel}</span>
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

  if (item?.slot?.source === 'invalid') {
    return (
      <span className="text-error">
        {m.settings_clash_core_manager_card_version_read_error()}
      </span>
    )
  }

  if (
    hasNewerCoreVersion(
      core ?? undefined,
      item?.slot?.version,
      item?.offer?.version,
    )
  ) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1">
        <span>{item?.slot?.version}</span>
        <ArrowRightAltRounded />
        <span className="text-ok">{item?.offer?.version}</span>
      </span>
    )
  }

  return item?.slot?.version
}

const CoreItem = ({
  core,
  channel,
  item,
  locked,
  isLoading,
  onClick,
}: {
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

  // The current core is updated from the current-core panel above the list.
  const needsInstall =
    item.slot?.source === 'invalid' || item.slot?.source === 'missing'
  const canUpdate =
    !isSelected &&
    canCall('update_core') &&
    canUpdateCoreVersion(
      core,
      item.slot?.version,
      item.offer?.version,
      needsInstall,
    )
  const updateActionLabel = needsInstall
    ? m.settings_clash_core_manager_card_reinstall_core()
    : m.settings_clash_core_manager_card_click_to_update()

  const {
    task: updateCoreTask,
    progress,
    stateLabel: updaterStateLabel,
  } = useCoreUpdateTask(core, item)

  return (
    <Button
      variant={isSelected ? 'tonal' : 'stroked'}
      aria-pressed={isSelected}
      data-slot="core-manager-core"
      data-core={core}
      data-selected={isSelected}
      data-downloading={updateCoreTask.isPending}
      disabled={locked}
      className={cn(
        'rounded-large relative h-auto min-h-16 w-full min-w-0 overflow-hidden',
        'justify-between gap-3 px-4 py-3 text-left',
      )}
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

      <div className="relative flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold tracking-wide">
            {channel === 'stable'
              ? m.settings_clash_core_manager_card_channel_stable()
              : m.settings_clash_core_manager_card_channel_alpha()}
          </span>

          {isSelected && (
            <span className="flex items-center gap-1 text-xs font-medium">
              <CheckRounded aria-hidden />
              {m.settings_clash_core_manager_card_in_use()}
            </span>
          )}
        </div>

        <p className="text-base font-semibold [overflow-wrap:anywhere]">
          <CoreVersion
            core={core}
            item={item}
            isLoading={isLoading}
            updaterStateLabel={updaterStateLabel}
            skeletonClassName="w-24"
          />
        </p>
      </div>

      {canUpdate && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className="relative size-8"
              variant="stroked"
              icon
              aria-label={updateActionLabel}
              disabled={locked}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                updateCoreTask.execute()
              }}
              loading={updateCoreTask.isPending}
              asChild
            >
              <span>
                <DeployedCodeUpdateOutlineRounded />
              </span>
            </Button>
          </TooltipTrigger>

          <TooltipContent>{updateActionLabel}</TooltipContent>
        </Tooltip>
      )}
    </Button>
  )
}

const CoreFamilyCard = ({
  family,
  cores,
  locked,
  isLoading,
  onSelect,
}: {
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
      className="flex flex-col gap-4 p-4"
    >
      <div className="flex items-center gap-4">
        <img src={icon} alt="" className="size-10 shrink-0" />

        <h3 className="text-xl font-bold">{ClashCores[family.stable]}</h3>
      </div>

      <div className="flex flex-col gap-2">
        {(['stable', 'alpha'] as const).map((channel) => (
          <CoreItem
            key={family[channel]}
            core={family[channel]}
            channel={channel}
            item={
              cores?.[family[channel]] ?? {
                name: ClashCores[family[channel]],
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

export default function CoreManagerCard() {
  const { canCall } = useCapabilities()
  const {
    query: clashCores,
    upsert: switchCore,
    restartSidecar,
    fetchRemote,
  } = useClashCores({
    details: canCall('list_core_slots') && canCall('inspect_core_catalog'),
  })

  const deleteConnections = useDeleteClashConnections()

  const { value: currentCoreKey } = useSetting('core')

  const currentCoreIcon = useCoreIcon(currentCoreKey)

  const toast = useToast()

  const { view: coreView } = useCoreView()

  const { pillTone: panelTone, shapeState } = CORE_PRESENTATION[coreView.kind]

  const currentCore = currentCoreKey && clashCores.data?.[currentCoreKey]

  const switchCoreTask = useBlockTask(
    'core-manager-switch',
    async (core: ClashCore) => {
      try {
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

  const needsInstall =
    currentCore?.slot?.source === 'invalid' ||
    currentCore?.slot?.source === 'missing'
  const canUpdate =
    canCall('update_core') &&
    canUpdateCoreVersion(
      currentCoreKey,
      currentCore?.slot?.version,
      currentCore?.offer?.version,
      needsInstall,
    )
  const updateActionLabel = needsInstall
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

        <div className="relative flex min-w-64 flex-1 items-center gap-4">
          <img
            src={currentCoreIcon}
            alt={currentCoreKey ? ClashCores[currentCoreKey] : undefined}
            className="size-14 shrink-0"
          />

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-sm font-bold tracking-wide">
              {m.settings_clash_core_manager_card_current_core()}
            </p>

            <p className="text-2xl font-bold">
              {currentCoreKey && ClashCores[currentCoreKey]}
            </p>

            <p className="text-base [overflow-wrap:anywhere]">
              <CoreVersion
                core={currentCoreKey}
                item={currentCore}
                isLoading={isLoading}
                updaterStateLabel={currentCoreUpdate.stateLabel}
                skeletonClassName="w-16"
              />
            </p>
          </div>
        </div>

        <div className="relative ml-auto flex items-center justify-end gap-2 self-end">
          {canUpdate && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="stroked"
                  icon
                  aria-label={updateActionLabel}
                  disabled={isLocked}
                  onClick={() => currentCoreUpdate.task.execute()}
                  loading={currentCoreUpdate.task.isPending}
                >
                  <DeployedCodeUpdateOutlineRounded className="size-5" />
                </Button>
              </TooltipTrigger>

              <TooltipContent>{updateActionLabel}</TooltipContent>
            </Tooltip>
          )}

          <Button
            variant="flat"
            disabled={isLocked}
            onClick={() => restartSidecarTask.execute()}
            loading={restartSidecarTask.isPending}
          >
            <RestartAltRounded className="size-5" />

            {m.settings_clash_core_manager_card_restart_sidecar()}
          </Button>
        </div>
      </section>

      <section
        data-slot="core-manager-available-cores"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">
            {m.settings_clash_core_manager_card_available_cores()}
          </h2>

          {canCall('refresh_core_catalog') && (
            <Button
              variant="tonal"
              disabled={isLocked}
              onClick={handleFetchRemote}
              loading={fetchRemote.isPending}
            >
              <RefreshRounded className="size-5" />

              {m.settings_clash_core_manager_card_fetch_remote()}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
          {CORE_FAMILIES.map((family) => (
            <CoreFamilyCard
              key={family.stable}
              family={family}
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
