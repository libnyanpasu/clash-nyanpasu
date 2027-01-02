import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'
import { hasNewerCoreVersion, type ClashCoresDetail } from '@nyanpasu/query'
import type { ClashCore_Serialize as ClashCore } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'

export type CoreChannel = 'stable' | 'alpha'

// Each family groups the stable and alpha builds of one core.
export const CORE_FAMILIES = [
  { stable: 'mihomo', alpha: 'mihomo-alpha' },
  { stable: 'clash-rs', alpha: 'clash-rs-alpha' },
  { stable: 'meow', alpha: 'meow-alpha' },
] as const satisfies readonly Record<CoreChannel, ClashCore>[]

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

export function CoreVersion({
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
}) {
  if (updaterStateLabel) {
    return <span className="text-ok font-medium">{updaterStateLabel}</span>
  }

  // A known version stays while it is checked again: a placeholder of another
  // size would move the rows below it.
  if (isLoading && !item?.slot) {
    return (
      <>
        <Skeleton
          variant="rounded"
          // On the baseline an empty inline block makes the text line taller.
          className={cn('inline-block h-4 align-middle', skeletonClassName)}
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

  if (item?.slot?.blocked) {
    return item.slot.version && <span>{item.slot.version}</span>
  }

  if (
    hasNewerCoreVersion(
      core ?? undefined,
      item?.slot?.version,
      item?.offer?.version,
    )
  ) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
        <span>{item?.slot?.version}</span>

        <ArrowForwardRounded
          className="size-3.5 shrink-0 opacity-70"
          aria-hidden
        />

        <span className="text-ok font-semibold">{item?.offer?.version}</span>
      </span>
    )
  }

  return <span>{item?.slot?.version}</span>
}
