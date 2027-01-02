import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import { ActionSwap } from '@nyanpasu/ui/action-swap-text'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'
import {
  ClashCores,
  hasNewerCoreVersion,
  type ClashCoresDetail,
} from '@nyanpasu/query'
import type { ClashCore_Serialize as ClashCore } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'

export type CoreChannel = 'stable' | 'alpha'

// Each family groups the stable and alpha builds of one core.
export const CORE_FAMILIES = [
  { stable: 'mihomo', alpha: 'mihomo-alpha' },
  { stable: 'clash-rs', alpha: 'clash-rs-alpha' },
  { stable: 'meow', alpha: 'meow-alpha' },
] as const satisfies readonly Record<CoreChannel, ClashCore>[]

export function isClashCore(value: string): value is ClashCore {
  return Object.prototype.hasOwnProperty.call(ClashCores, value)
}

export function getCoreChannel(core?: ClashCore | null): CoreChannel {
  if (core && core.endsWith('-alpha')) {
    return 'alpha'
  }

  return 'stable'
}

export function getCoreChannelLabel(channel: CoreChannel): string {
  if (channel === 'alpha') {
    return m.settings_clash_core_manager_card_channel_alpha()
  }

  return m.settings_clash_core_manager_card_channel_stable()
}

export function getCorePageTitle(core: ClashCore): string {
  const family = CORE_FAMILIES.find(
    (entry) => entry.stable === core || entry.alpha === core,
  )
  const familyName = family ? ClashCores[family.stable] : ClashCores[core]
  const channelLabel = getCoreChannelLabel(getCoreChannel(core))

  return `${familyName} ${channelLabel}`
}

function getCoreVersionKey(
  core?: ClashCore | null,
  item?: ClashCoresDetail | null,
  isLoading?: boolean,
) {
  if (isLoading && !item?.slot) {
    return 'skeleton'
  }

  if (item?.slot?.source === 'invalid') {
    return 'invalid'
  }

  if (item?.slot?.source === 'missing') {
    return 'missing'
  }

  if (item?.slot?.blocked) {
    return `blocked:${item.slot.version ?? ''}`
  }

  if (
    hasNewerCoreVersion(
      core ?? undefined,
      item?.slot?.version,
      item?.offer?.version,
    )
  ) {
    return `upgrade:${item?.slot?.version ?? ''}->${item?.offer?.version ?? ''}`
  }

  return `version:${item?.slot?.version ?? ''}`
}

export function CoreVersion({
  core,
  item,
  isLoading,
  skeletonClassName,
  suffix,
  missingLabel,
}: {
  core?: ClashCore | null
  item?: ClashCoresDetail | null
  isLoading: boolean
  skeletonClassName: string
  /** Optional metadata appended after the version (e.g. source and extra variant labels). */
  suffix?: string | null
  /** Label shown when `source === 'missing'` (e.g. "Not installed"). */
  missingLabel?: string
}) {
  const baseKey = getCoreVersionKey(core, item, isLoading)
  const contentKey = suffix ? `${baseKey}|${suffix}` : baseKey

  const renderContent = () => {
    // A known version stays while it is checked again: a placeholder of another
    // size would move the rows below it.
    if (isLoading && !item?.slot) {
      return (
        <span>
          <Skeleton
            variant="rounded"
            // On the baseline an empty inline block makes the text line taller.
            className={cn('inline-block h-4 align-middle', skeletonClassName)}
            data-slot="core-manager-skeleton"
          />
          <span className="sr-only">
            {m.settings_clash_core_manager_card_loading()}
          </span>
        </span>
      )
    }

    if (item?.slot?.source === 'invalid') {
      return (
        <span className="text-error">
          {m.settings_clash_core_manager_card_version_read_error()}
        </span>
      )
    }

    if (item?.slot?.source === 'missing') {
      return (
        <span>{missingLabel ?? m.settings_clash_core_manager_missing()}</span>
      )
    }

    const trailingSuffix = suffix ? (
      <span>
        {item?.slot?.version ? ' · ' : ''}
        {suffix}
      </span>
    ) : null

    if (item?.slot?.blocked) {
      return (
        <span>
          {item.slot.version && <span>{item.slot.version}</span>}
          {trailingSuffix}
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
        <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-0.5 tabular-nums">
          <span>{item?.slot?.version}</span>

          <ArrowForwardRounded
            className="size-3.5 shrink-0 opacity-70"
            aria-hidden
          />

          <span className="text-ok font-semibold">{item?.offer?.version}</span>

          {suffix && <span>· {suffix}</span>}
        </span>
      )
    }

    return (
      <span>
        {item?.slot?.version}
        {trailingSuffix}
      </span>
    )
  }

  return <ActionSwap contentKey={contentKey}>{renderContent()}</ActionSwap>
}
