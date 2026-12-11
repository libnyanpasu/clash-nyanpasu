import CloudRounded from '~icons/material-symbols/cloud-rounded'
import ComputerRounded from '~icons/material-symbols/computer-rounded'
import type { ComponentType } from 'react'
import {
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import type { SyncConflict } from '@nyanpasu/rpc/types'

/** The two sides a conflict can keep. */
export type SyncConflictSide = 'local' | 'remote'

const SIDES = [
  {
    side: 'local',
    icon: ComputerRounded,
    label: m.settings_sync_conflict_local,
  },
  {
    side: 'remote',
    icon: CloudRounded,
    label: m.settings_sync_conflict_remote,
  },
] as const satisfies {
  side: SyncConflictSide
  icon: ComponentType
  label: () => string
}[]

/** One conflict: the item, then each side's value as a single choice. */
export function SyncConflictGroup({
  conflict,
  choice,
  disabled,
  onChoose,
}: {
  conflict: SyncConflict
  choice: SyncConflictSide | undefined
  disabled: boolean
  onChoose: (side: SyncConflictSide) => void
}) {
  const title = `${conflict.item} · ${conflict.unit}`

  return (
    <ItemSection data-slot="sync-conflict-group">
      <ItemSectionHeader>
        <ItemSectionTitle className="[overflow-wrap:anywhere]">
          {title}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup role="radiogroup" aria-label={title}>
        {SIDES.map(({ side, icon: Icon, label }) => {
          const value = side === 'local' ? conflict.local : conflict.remote

          return (
            <ItemAction
              key={side}
              role="radio"
              aria-checked={choice === side}
              leading={<Icon />}
              leadingVariant="tonal"
              title={label()}
              description={
                <span
                  className="block truncate font-mono text-xs"
                  title={value ?? undefined}
                >
                  {value ?? m.settings_sync_absent()}
                </span>
              }
              selected={choice === side}
              showChevron={false}
              disabled={disabled}
              onClick={() => onChoose(side)}
              data-slot="sync-conflict-side"
              data-side={side}
            />
          )
        })}
      </ItemGroup>
    </ItemSection>
  )
}
