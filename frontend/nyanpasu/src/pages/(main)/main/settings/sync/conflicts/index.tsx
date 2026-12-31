import CloudRounded from '~icons/material-symbols/cloud-rounded'
import ComputerRounded from '~icons/material-symbols/computer-rounded'
import DoneAllRounded from '~icons/material-symbols/done-all-rounded'
import { useState } from 'react'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ItemAction, ItemGroup } from '@nyanpasu/ui/item-group'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { FloatingSaveDock } from '@/components/floating-save-dock'
import { PageTitle } from '@/components/page-title'
import { UnsavedLeaveGuard } from '@/components/unsaved-leave-guard'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useSync } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import {
  SyncConflictGroup,
  type SyncConflictSide,
} from './_modules/sync-conflict-group'

export const Route = createFileRoute('/(main)/main/settings/sync/conflicts/')({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_sync_conflicts_title() } },
})

/**
 * Every open conflict with a choice per item. The choices are a draft until
 * applied, and all applied choices are consumed by one sync.
 */
function SyncConflicts() {
  const sync = useSync()
  const [choices, setChoices] = useState<Record<string, SyncConflictSide>>({})

  const conflicts = (sync.conflicts.data ?? []).filter(
    (conflict) => conflict.resolution == null,
  )
  // A choice for a conflict that has since closed no longer counts.
  const chosen = conflicts.filter((conflict) => choices[conflict.id] != null)
  const applying = sync.resolveConflicts.isPending
  const applyLabel = m.settings_sync_conflicts_apply({
    chosen: chosen.length,
    total: conflicts.length,
  })

  const chooseAll = (side: SyncConflictSide) =>
    setChoices(Object.fromEntries(conflicts.map(({ id }) => [id, side])))

  const handleApply = useLockFn(async () => {
    try {
      await sync.resolveConflicts.mutateAsync(
        chosen.map((conflict) => ({
          conflict_id: conflict.id,
          choice: choices[conflict.id],
        })),
      )
      setChoices({})
      message(m.settings_sync_conflicts_applied())

      return true
    } catch (error) {
      message(formatError(error), { kind: 'error', error })

      return false
    }
  })

  if (sync.conflicts.data && conflicts.length === 0) {
    return (
      <EmptyState
        className="flex-1"
        tone="normal"
        icon={DoneAllRounded}
        message={m.settings_sync_no_conflicts()}
        data-slot="sync-conflicts-empty"
      />
    )
  }

  return (
    <div className="flex flex-col gap-4 pb-24" data-slot="sync-conflicts">
      <p className="text-on-surface-variant px-4 text-sm">
        {m.settings_sync_conflicts_description()}
      </p>

      <ItemGroup data-slot="sync-conflicts-choose-all">
        <ItemAction
          leading={<ComputerRounded />}
          leadingVariant="tonal"
          title={m.settings_sync_conflicts_all_local()}
          showChevron={false}
          disabled={applying}
          onClick={() => chooseAll('local')}
        />

        <ItemAction
          leading={<CloudRounded />}
          leadingVariant="tonal"
          title={m.settings_sync_conflicts_all_remote()}
          showChevron={false}
          disabled={applying}
          onClick={() => chooseAll('remote')}
        />
      </ItemGroup>

      {conflicts.map((conflict) => (
        <SyncConflictGroup
          key={conflict.id}
          conflict={conflict}
          choice={choices[conflict.id]}
          disabled={applying}
          onChoose={(side) =>
            setChoices((previous) => ({ ...previous, [conflict.id]: side }))
          }
        />
      ))}

      <FloatingSaveDock
        slot="sync-conflicts-dock"
        visible={chosen.length > 0 || applying}
        dirty={chosen.length > 0}
        saving={applying}
        discardLabel={m.settings_sync_conflicts_clear()}
        saveLabel={applyLabel}
        onDiscard={() => setChoices({})}
        onSave={handleApply}
      />

      <UnsavedLeaveGuard
        dirty={chosen.length > 0}
        saving={applying}
        title={m.settings_sync_conflicts_leave_title()}
        description={m.settings_sync_conflicts_leave_description()}
        saveLabel={applyLabel}
        onSave={handleApply}
      />
    </div>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div
        className="flex flex-1 flex-col px-4 pb-4"
        data-slot="sync-conflicts-container"
      >
        <PlatformDesktop
          fallback={
            <EmptyState
              className="flex-1"
              tone="normal"
              message={m.settings_sync_desktop_only()}
            />
          }
        >
          <ReadOnlyScope permissions={['settings:write']}>
            <SyncConflicts />
          </ReadOnlyScope>
        </PlatformDesktop>
      </div>
    </>
  )
}
