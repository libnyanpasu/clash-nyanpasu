import CheckRounded from '~icons/material-symbols/check-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import SwapHorizRounded from '~icons/material-symbols/swap-horiz-rounded'
import { AnimatePresence } from 'motion/react'
import { ActionSwap } from '@nyanpasu/ui/action-swap-text'
import { Alert, AlertContent, AlertDescription } from '@nyanpasu/ui/alert'
import { AnimatedHeight, AnimatedItem } from '@nyanpasu/ui/animated-item'
import { Button } from '@nyanpasu/ui/button'
import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSplitAction,
} from '@nyanpasu/ui/item-group'
import { useCoreUpdateTask } from '@/components/activity/bridges/core-download'
import { useCapabilities } from '@/components/auth/capabilities'
import useCoreIcon from '@/hooks/use-core-icon'
import { m } from '@/paraglide/messages'
import { coreBlockMessage } from '@/utils/core-compatibility'
import {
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
import { Link } from '@tanstack/react-router'
import { CoreStateBadge } from './core-state-badge'
import { CoreUpdateProgress } from './core-update-progress'
import { getExtraVariantLabels, SOURCE_LABELS } from './core-variants'
import {
  CORE_FAMILIES,
  CoreVersion,
  getCoreChannelLabel,
  type CoreChannel,
} from './core-version'

type RowActionKind = 'download' | 'switch' | 'reinstall'

function isUrgentSlotBlock(reason: BlockReason) {
  return reason === 'invalid_record' || reason === 'missing'
}

function getRowActionKind({
  isSelected,
  item,
  canSwitchCore,
  canUpdateCore,
}: {
  isSelected: boolean
  item: ClashCoresDetail
  canSwitchCore: boolean
  canUpdateCore: boolean
}): RowActionKind | null {
  if (isSelected || !item.slot) {
    return null
  }

  const canDownload = canUpdateCore && !item.offer?.blocked

  if (item.slot.source === 'missing') {
    return canDownload ? 'download' : null
  }

  if (item.slot.source === 'invalid') {
    return canDownload ? 'reinstall' : null
  }

  if (item.slot.blocked) {
    return null
  }

  return canSwitchCore ? 'switch' : null
}

function RowActionButtonContent({ kind }: { kind: RowActionKind }) {
  switch (kind) {
    case 'download':
      return (
        <span className="inline-flex items-center justify-center gap-1.5">
          <DownloadRounded className="size-4" aria-hidden />
          <span>{m.settings_clash_core_manager_card_download_action()}</span>
        </span>
      )
    case 'reinstall':
      return (
        <span className="inline-flex items-center justify-center gap-1.5">
          <RefreshRounded className="size-4" aria-hidden />
          <span>{m.settings_clash_core_manager_card_reinstall_action()}</span>
        </span>
      )
    case 'switch':
      return (
        <span className="inline-flex items-center justify-center gap-1.5">
          <SwapHorizRounded className="size-4" aria-hidden />
          <span>{m.settings_clash_core_manager_card_switch_action()}</span>
        </span>
      )
  }
}

function CoreSlotRow({
  core,
  channel,
  item,
  locked,
  isLoading,
  onSelect,
}: {
  core: ClashCore
  channel: CoreChannel
  item: ClashCoresDetail
  locked: boolean
  isLoading: boolean
  onSelect: (core: ClashCore) => void
}) {
  const { value: currentCore } = useSetting('core')
  const { canCall } = useCapabilities()

  const isSelected = core === currentCore
  const blockedReason = item.slot?.blocked ?? null
  const source = item.slot?.source
  const channelLabel = getCoreChannelLabel(channel)
  const extraVariants = getExtraVariantLabels(item)

  const rowAction = getRowActionKind({
    isSelected,
    item,
    canSwitchCore: canCall('change_clash_core'),
    canUpdateCore: canCall('update_core'),
  })

  const update = useCoreUpdateTask(core, item)
  const updateCoreTask = update.task

  // Missing and damaged rows already state their condition in the main line.
  const showInlineBlockedReason =
    !isSelected &&
    blockedReason != null &&
    source !== 'missing' &&
    source !== 'invalid'
  const urgentBlock = Boolean(blockedReason && isUrgentSlotBlock(blockedReason))

  const descriptionSuffix =
    source && source !== 'missing' && source !== 'invalid'
      ? [SOURCE_LABELS[source](), ...extraVariants].join(' · ')
      : null

  const handleRowAction = () => {
    if (rowAction === 'switch') {
      onSelect(core)
    } else if (rowAction === 'download' || rowAction === 'reinstall') {
      updateCoreTask.execute()
    }
  }

  return (
    <ItemSplitAction
      selected={isSelected}
      data-slot="core-manager-slot"
      data-core={core}
      data-downloading={updateCoreTask.isPending ? '' : undefined}
      title={
        <span className="inline-flex flex-wrap items-center">
          <span>{channelLabel}</span>

          <CoreStateBadge visible={isSelected}>
            <CheckRounded aria-hidden />
            {m.settings_clash_core_manager_card_in_use()}
          </CoreStateBadge>
        </span>
      }
      description={
        <AnimatedHeight
          className={cn(
            'wrap-anywhere tabular-nums',
            'transition-opacity motion-reduce:transition-none',
            isLoading && 'opacity-60',
          )}
        >
          <CoreVersion
            core={core}
            item={item}
            isLoading={isLoading}
            skeletonClassName="w-24"
            suffix={descriptionSuffix}
          />

          <ActionSwap
            className={cn(
              'text-xs leading-relaxed wrap-anywhere',
              urgentBlock ? 'text-error' : 'text-on-surface-variant',
            )}
            contentKey={showInlineBlockedReason ? blockedReason : null}
          >
            {showInlineBlockedReason && blockedReason && (
              <span data-slot="core-slot-blocked" className="block pt-0.5">
                {coreBlockMessage(blockedReason)}
              </span>
            )}
          </ActionSwap>
        </AnimatedHeight>
      }
      trailing={
        rowAction ? (
          <Button
            variant="tonal"
            size="sm"
            className="min-w-24 px-3"
            data-slot="core-manager-row-action"
            data-action={rowAction}
            disabled={locked}
            loading={updateCoreTask.isPending}
            onClick={handleRowAction}
          >
            <ActionSwap className="inline-grid" contentKey={rowAction}>
              <RowActionButtonContent kind={rowAction} />
            </ActionSwap>
          </Button>
        ) : null
      }
      footer={
        !isSelected && updateCoreTask.isPending ? (
          <div data-slot="core-manager-slot-progress">
            <CoreUpdateProgress update={update} />
          </div>
        ) : null
      }
    >
      <Link
        to="/main/settings/clash/core-manager/$core"
        params={{ core }}
        data-slot="core-manager-core"
      />
    </ItemSplitAction>
  )
}

function CoreFamilyGroup({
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

      <AnimatePresence initial={false}>
        {refreshCatalogError && (
          <AnimatedItem key="catalog-error">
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
                    {updatedAt
                      ? ` · ${new Date(updatedAt).toLocaleString()}`
                      : ''}
                  </AlertDescription>
                </AlertContent>
              </Alert>
            </div>
          </AnimatedItem>
        )}
      </AnimatePresence>

      <div className="flex flex-col gap-4">
        {CORE_FAMILIES.map((family) => (
          <CoreFamilyGroup
            key={family.stable}
            family={family}
            cores={cores}
            locked={locked}
            isLoading={isLoading}
            onSelect={onSelect}
          />
        ))}
      </div>
    </ItemSection>
  )
}
