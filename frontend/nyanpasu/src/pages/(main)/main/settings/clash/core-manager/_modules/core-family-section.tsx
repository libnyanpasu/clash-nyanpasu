import CheckRounded from '~icons/material-symbols/check-rounded'
import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import DeployedCodeUpdateOutlineRounded from '~icons/material-symbols/deployed-code-update-outline-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { Alert, AlertContent, AlertDescription } from '@nyanpasu/ui/alert'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { LinearProgress } from '@nyanpasu/ui/progress'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { useCoreUpdateTask } from '@/components/activity/bridges/core-download'
import { useCapabilities } from '@/components/auth/capabilities'
import useCoreIcon from '@/hooks/use-core-icon'
import { m } from '@/paraglide/messages'
import { coreBlockMessage } from '@/utils/core-compatibility'
import {
  canUpdateCoreVersion,
  ClashCores,
  useSetting,
  type ClashCoresDetail,
  type ClashCoresInfo,
} from '@nyanpasu/query'
import type {
  BlockReason,
  ClashCore_Serialize as ClashCore,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import {
  getExtraVariantLabels,
  SOURCE_BADGE_VARIANT,
  SOURCE_LABELS,
} from './core-variants'
import {
  CORE_FAMILIES,
  CoreVersion,
  getCoreChannelLabel,
  type CoreChannel,
} from './core-version'

function isUrgentSlotBlock(reason: BlockReason) {
  return reason === 'invalid_record' || reason === 'missing'
}

function SlotTrailingAction({
  canUpdate,
  showMissingDownload,
  updateActionLabel,
  downloadLabel,
  locked,
  isPending,
  onExecute,
}: {
  canUpdate: boolean
  showMissingDownload: boolean
  updateActionLabel: string
  downloadLabel: string
  locked: boolean
  isPending: boolean
  onExecute: () => void
}) {
  if (canUpdate) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="tonal"
            size="sm"
            className="min-w-10 px-3 sm:px-4"
            aria-label={updateActionLabel}
            disabled={locked}
            loading={isPending}
            onClick={onExecute}
          >
            <DeployedCodeUpdateOutlineRounded className="size-4" aria-hidden />
            <span className="hidden sm:inline">
              {m.settings_clash_core_manager_card_update_action()}
            </span>
          </Button>
        </TooltipTrigger>

        <TooltipContent>{updateActionLabel}</TooltipContent>
      </Tooltip>
    )
  }

  if (showMissingDownload) {
    return (
      <Button
        variant="tonal"
        size="sm"
        className="min-w-10 px-3 sm:px-4"
        aria-label={downloadLabel}
        disabled={locked}
        loading={isPending}
        onClick={onExecute}
      >
        <DownloadRounded className="size-4" aria-hidden />
        <span className="hidden sm:inline">
          {m.settings_clash_core_manager_card_download_action()}
        </span>
      </Button>
    )
  }

  return null
}

function CoreSlotRow({
  core,
  channel,
  item,
  locked,
  isLoading,
  onSelect,
  onOpenVariants,
}: {
  core: ClashCore
  channel: CoreChannel
  item: ClashCoresDetail
  locked: boolean
  isLoading: boolean
  onSelect: (core: ClashCore) => void
  onOpenVariants: (core: ClashCore) => void
}) {
  const { value: currentCore } = useSetting('core')
  const { canCall } = useCapabilities()

  const isSelected = core === currentCore
  const blockedReason = item.slot?.blocked ?? null
  const isBlocked = blockedReason !== null
  const isSwitchDisabled = locked || isBlocked || !canCall('change_clash_core')

  // The current core is updated from the current-core card above the list.
  const canUpdate =
    !isSelected &&
    !isBlocked &&
    !item.offer?.blocked &&
    canCall('update_core') &&
    canUpdateCoreVersion(
      core,
      item.slot?.version,
      item.offer?.version,
      item.slot?.source === 'invalid',
    )
  const showMissingDownload =
    !isSelected &&
    item.slot?.source === 'missing' &&
    !item.offer?.blocked &&
    canCall('update_core')
  const updateActionLabel =
    item.slot?.source === 'invalid'
      ? m.settings_clash_core_manager_card_reinstall_core()
      : m.settings_clash_core_manager_card_click_to_update()
  const channelLabel = getCoreChannelLabel(channel)
  const extraVariants = getExtraVariantLabels(item)

  const {
    task: updateCoreTask,
    progress,
    indeterminate,
    stateLabel: updaterStateLabel,
  } = useCoreUpdateTask(core, item)

  // Optional downloads already carry a "Not installed" badge.
  const showInlineBlockedReason =
    !isSelected && !(showMissingDownload && blockedReason === 'missing')
  const urgentBlock = Boolean(blockedReason && isUrgentSlotBlock(blockedReason))

  return (
    <Item
      selected={isSelected}
      data-slot="core-manager-slot"
      className="min-h-18 flex-col items-stretch gap-0 p-0"
    >
      <div className="flex min-h-18 w-full min-w-0 items-center gap-2">
        <button
          type="button"
          aria-pressed={isSelected}
          data-slot="core-manager-core"
          data-core={core}
          data-selected={isSelected}
          data-downloading={updateCoreTask.isPending}
          disabled={isSwitchDisabled}
          className={cn(
            'flex min-h-18 min-w-0 flex-1 flex-col justify-center gap-1 px-5 py-3.5 text-left',
            'outline-none focus-visible:ring-2 focus-visible:ring-inset',
            'focus-visible:ring-primary transition-colors motion-reduce:transition-none',
            !isSwitchDisabled &&
              !isSelected &&
              'hover:bg-on-surface/8 active:bg-on-surface/12 cursor-pointer',
            isSelected && 'cursor-default',
            isSwitchDisabled && !isSelected && 'cursor-not-allowed opacity-65',
          )}
          onClick={() => {
            if (!isSelected) {
              onSelect(core)
            }
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base leading-snug font-medium">
              {channelLabel}
            </span>

            {isSelected && (
              <Badge variant="primary" size="sm">
                <CheckRounded aria-hidden />
                {m.settings_clash_core_manager_card_in_use()}
              </Badge>
            )}

            {item.slot && (
              <Badge variant={SOURCE_BADGE_VARIANT[item.slot.source]} size="sm">
                {SOURCE_LABELS[item.slot.source]()}
              </Badge>
            )}
          </div>

          <p
            className={cn(
              'text-sm leading-snug wrap-anywhere tabular-nums',
              'transition-opacity motion-reduce:transition-none',
              isLoading && 'opacity-60',
              isSelected
                ? 'text-on-secondary-container/85'
                : 'text-on-surface-variant',
            )}
          >
            <CoreVersion
              core={core}
              item={item}
              isLoading={isLoading}
              updaterStateLabel={
                updateCoreTask.isPending ? null : updaterStateLabel
              }
              skeletonClassName="w-24"
            />
            {extraVariants.length > 0 && (
              <span> · {extraVariants.join(' · ')}</span>
            )}
          </p>

          {showInlineBlockedReason && blockedReason && (
            <p
              data-slot="core-slot-blocked"
              className={cn(
                'text-xs leading-relaxed wrap-anywhere',
                urgentBlock ? 'text-error' : 'text-on-surface-variant',
              )}
            >
              {coreBlockMessage(blockedReason)}
            </p>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1 pr-3">
          <SlotTrailingAction
            canUpdate={canUpdate}
            showMissingDownload={showMissingDownload}
            updateActionLabel={updateActionLabel}
            downloadLabel={m.settings_clash_core_manager_download_slot({
              name: item.name,
            })}
            locked={locked}
            isPending={updateCoreTask.isPending}
            onExecute={() => updateCoreTask.execute()}
          />

          {item.slot && (
            <Button
              variant="basic"
              size="sm"
              className="min-w-10 px-3"
              data-slot="core-variants-trigger"
              aria-label={`${item.name} ${m.settings_clash_core_manager_variants()}`}
              disabled={locked}
              onClick={() => onOpenVariants(core)}
            >
              <span>{m.settings_clash_core_manager_variants()}</span>
              <ChevronRightRounded className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      </div>

      {!isSelected && updateCoreTask.isPending && (
        <div
          className="px-5 pb-3.5"
          data-slot="core-manager-slot-progress"
          aria-live="polite"
        >
          <LinearProgress
            variant="wavy"
            size="sm"
            value={progress}
            indeterminate={indeterminate}
          />

          {updaterStateLabel && (
            <p className="text-on-surface-variant mt-1.5 text-xs tabular-nums">
              {updaterStateLabel}
            </p>
          )}
        </div>
      )}
    </Item>
  )
}

function CoreFamilyGroup({
  family,
  cores,
  locked,
  isLoading,
  onSelect,
  onOpenVariants,
}: {
  family: (typeof CORE_FAMILIES)[number]
  cores?: ClashCoresInfo
  locked: boolean
  isLoading: boolean
  onSelect: (core: ClashCore) => void
  onOpenVariants: (core: ClashCore) => void
}) {
  const icon = useCoreIcon(family.stable)

  return (
    <div
      role="group"
      aria-label={ClashCores[family.stable]}
      data-slot="core-manager-family"
      className="flex flex-col gap-1.5"
    >
      <div className="flex items-center gap-2.5 px-4 pt-1">
        <img src={icon} alt="" className="size-5 shrink-0" />

        <h3 className="text-on-surface-variant text-sm font-medium">
          {ClashCores[family.stable]}
        </h3>
      </div>

      <ItemGroup>
        {(['stable', 'alpha'] as const).map((channel) => (
          <CoreSlotRow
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
            onSelect={onSelect}
            onOpenVariants={onOpenVariants}
          />
        ))}
      </ItemGroup>
    </div>
  )
}

export function CoreFamilySection({
  cores,
  locked,
  isLoading,
  canRefreshCatalog,
  isRefreshingCatalog,
  refreshCatalogError,
  updatedAt,
  onFetchRemote,
  onSelect,
  onOpenVariants,
}: {
  cores?: ClashCoresInfo
  locked: boolean
  isLoading: boolean
  canRefreshCatalog: boolean
  isRefreshingCatalog: boolean
  refreshCatalogError: boolean
  updatedAt?: string | null
  onFetchRemote: () => void
  onSelect: (core: ClashCore) => void
  onOpenVariants: (core: ClashCore) => void
}) {
  return (
    <ItemSection data-slot="core-manager-available-cores">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_clash_core_manager_card_available_cores()}
        </ItemSectionTitle>

        {canRefreshCatalog && (
          <Button
            variant="basic"
            size="sm"
            disabled={locked}
            onClick={onFetchRemote}
            loading={isRefreshingCatalog}
          >
            <RefreshRounded className="size-4" aria-hidden />
            {m.settings_clash_core_manager_card_fetch_remote()}
          </Button>
        )}
      </ItemSectionHeader>

      {refreshCatalogError && (
        <div className="mb-3">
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
        </div>
      )}

      <div className="flex flex-col gap-4">
        {CORE_FAMILIES.map((family) => (
          <CoreFamilyGroup
            key={family.stable}
            family={family}
            cores={cores}
            locked={locked}
            isLoading={isLoading}
            onSelect={onSelect}
            onOpenVariants={onOpenVariants}
          />
        ))}
      </div>
    </ItemSection>
  )
}
